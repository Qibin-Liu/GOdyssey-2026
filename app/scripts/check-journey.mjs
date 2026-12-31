// 桌面前端 → Tauri MockRuntime 的真实命令 → 隔离 SQLite。无原生窗口、无网络、无玩家档案。
// 由 tools/check-quiet.ps1 -Journey 在临时目录执行。测试驱动没有档案路径或平台登录参数。
import { launchQuiet } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright-core'
import media from '../demo-art.json' with { type: 'json' }
import { buildSyntheticXlsx } from '../src/manual/xlsx-gameplay.ts'
import { archiveFile, mhtml, monthGroup, replayHtml } from '../tests/replay-fixture.ts'
import { readReleaseTopicManifest } from './release-media.mjs'
import { checkOverview, openMonth } from './check-annual.mjs'

process.chdir(import.meta.dirname + '/..')

function syntheticHost() {
  const executable = process.platform === 'win32' ? 'synthetic_journey.exe' : 'synthetic_journey'
  const child = spawn(resolve('../target/debug/examples', executable), ['--synthetic-only'],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let failure
  let waiting
  const fail = () => {
    failure = new Error('合成宿主意外退出或返回异常')
    waiting?.reject(failure)
  }
  const closed = new Promise(resolve => child.once('close', code => {
    if (waiting || code !== 0) fail()
    resolve()
  }))
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.stderr.on('data', fail)
  createInterface({ input: child.stdout }).on('line', line => {
    if (!waiting) return fail()
    try { waiting.resolve(JSON.parse(line)) } catch { fail() }
  })
  // 应用可并发读取。逐行匹配请求和响应，避免跨请求取错回包。
  let tail = Promise.resolve()
  function command(cmd, args = {}) {
    const response = tail.then(async () => {
      if (failure) throw failure
      const timer = setTimeout(() => { fail(); child.kill() }, 15000)
      try {
        return await new Promise((resolve, reject) => {
          waiting = { resolve, reject }
          child.stdin.write(JSON.stringify({ cmd, args }) + '\n')
        })
      } finally {
        clearTimeout(timer)
        waiting = undefined
      }
    })
    tail = response.catch(() => {})
    return response
  }
  return {
    command,
    async read(cmd) {
      const result = await command(cmd)
      assert.equal(result.ok, true, cmd)
      return result.value
    },
    async close() {
      await tail
      child.stdin.end()
      const timer = setTimeout(() => { fail(); child.kill() }, 15000)
      try { await closed } finally { clearTimeout(timer) }
      if (failure) throw failure
    }
  }
}

const origin = 'http://tauri.localhost'
const csp = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security.csp
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain', '.ogg': 'audio/ogg', '.mp4': 'video/mp4' }
const files = new Set(['index.html', 'app.js', 'app.css', ...Object.keys(media).map(k => 'media/' + k),
  ...readReleaseTopicManifest().map(entry => entry.mediaPath)])
const allowed = new Set(['read_demo', 'manual_list', 'read_library', 'manual_apply', 'manual_backup_status',
  'manual_backup', 'manual_restore', 'private_profile', 'private_notebook', 'platform_status', 'platform_preview', 'platform_apply', 'platform_discard'])
const imports = new Set(['steamReplay', 'steamReplayArchive', 'psnGameplay', 'psnWrapUp', 'xboxStructured', 'nintendoActivity'])
const calls = [], errors = [], reviews = []
const journalCalls = []
let checkingJournal = false
let host = syntheticHost()
let steamScenario = false
const sampleId = '76561199000000001', sampleKey = 'a1'.repeat(16)
let dropConfirmation = false
let transferPending = false
let browser
try {
  browser = await launchQuiet(chromium, { channel: 'msedge', headless: true, chromiumSandbox: true,
    args: ['--mute-audio', '--disable-background-networking', '--no-first-run'] })
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block', reducedMotion: 'reduce',
    viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const { origin: source, pathname } = new URL(route.request().url())
    const file = pathname.slice(1)
    if (source !== origin || !files.has(file) || route.request().method() !== 'GET') {
      errors.push('拦截非白名单请求')
      return route.abort()
    }
    return route.fulfill({ contentType: mime[extname(file)], body: readFileSync('dist/' + file),
      headers: file === 'index.html' ? { 'Content-Security-Policy': csp } : {} })
  })
  await page.exposeFunction('syntheticInvoke', async (cmd, args) => {
    if (checkingJournal && cmd === 'local_diagnostics') {
      journalCalls.push(args)
      const result = await host.command(cmd, args)
      if (!result.ok) errors.push('日志命令被拒绝')
      return result
    }
    // 浏览器核身与凭据状态仅在内存回答。传给独立测试宿主的只有请求编号和白名单范围。
    // 主动点击后由 Rust 用固定合成回包执行正式直连预览命令，不传账号或密钥字段。
    if (steamScenario) {
      if (cmd === 'platform_steam_login') {
        assert.deepEqual(Object.keys(args), ['jobId'])
        assert.match(args.jobId, /^[a-f0-9]{64}$/)
        calls.push(cmd)
        return { ok: true, value: { steamId: sampleId } }
      }
      if (cmd === 'platform_steam_key') {
        assert.deepEqual(args, { action: 'status' })
        calls.push(cmd)
        return { ok: true, value: { steamKeySaved: false } }
      }
      if (cmd === 'platform_task' && args.action === 'status') {
        return { ok: true, value: { state: 'idle', done: 0, total: 0, cancelled: false } }
      }
      if (cmd === 'platform_preview' && args.kind === 'steamOfficialLive') {
        const { scope, jobId } = args
        assert.deepEqual(args, { kind: 'steamOfficialLive', steamId: sampleId, apiKey: sampleKey,
          rememberKey: false, scope, jobId })
        calls.push(cmd)
        const result = await host.command('__steamSample', { scope, jobId })
        if (!result.ok) errors.push(cmd + ' ' + result.error.code)
        return result
      }
    }
    if (!allowed.has(cmd) || (cmd === 'platform_preview' && !imports.has(args?.kind))) {
      errors.push('拦截非预期宿主调用')
      throw new Error('非合成命令')
    }
    calls.push(cmd)
    const result = await host.command(cmd, args)
    if (!result.ok) {
      if (cmd === 'manual_list' && transferPending && result.error.code === 'transferPending') {
        transferPending = false
      } else if (cmd === 'platform_preview' && args.kind === 'psnGameplay' &&
          ['gameplayDate', 'gameplayReview'].includes(result.error.code)) reviews.push(result.error)
      else errors.push(cmd + ' ' + result.error.code)
    }
    if (cmd === 'platform_apply' && result.ok && dropConfirmation) {
      // 只丢弃已经成功落盘的应答。下一次读取必须由真实宿主提供，不注入任何报告内容。
      dropConfirmation = false
      return { ok: false, error: { code: 'unavailable' } }
    }
    return result
  })
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      const result = await window.syntheticInvoke(cmd, args)
      if (!result.ok) throw result.error
      return result.value
    } }
  })

  const dialog = page.getByRole('dialog')
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const click = (name, scope) => readerClick(page, name, scope)
  const field = name => dialog.locator('[name="' + name + '"]')
  const fill = (name, value) => field(name).fill(value)
  const assist = async (text, scope) => {
    await click('粘贴官方记录', dialog)
    if (scope) await click(scope, dialog)
    await fill('readoutText', text)
    await click('识别并核对', dialog)
    await click('填到表单', dialog)
  }
  const range = page.getByLabel('报告范围')
  const text = () => page.locator('body').innerText()
  const list = () => host.read('manual_list')
  const snapshot = async () => (await host.read('read_library')).snapshot
  const ledger = async () => (await list()).entries.map(e => [e.title, e.date, e.minutes, e.counting]).sort()
  const refresh = ['manual_list', 'read_library', 'manual_backup_status']
  const closeDialog = async () => {
    await click('关闭', dialog)
    await dialog.waitFor({ state: 'hidden' })
  }
  async function enter(reopen = false) {
    await page.goto('about:blank')
    if (reopen) await host.read('__reopen')
    else {
      // 进程启动单独受命令超时约束。页面加载前先确认这一轮确实是无预览、无账号的空白宿主。
      const initial = await host.read('platform_status')
      assert.equal(initial.hasStagedPreview, false)
      assert.deepEqual(initial.sources, [])
      assert.equal(initial.steamKeySaved, null)
    }
    const from = calls.length
    await page.goto(origin + '/index.html')
    await checkOverview(page)
    assert.deepEqual(calls.slice(from), ['read_demo'])
    await click('我的报告')
    await button('平台与导入').or(button('档案工具')).waitFor()
    assert.deepEqual(calls.slice(from + 1), refresh)
    assert.doesNotMatch(await text(), /环星假日/)
  }
  // 独立个人入口由可信宿主直接指定，无需经过演示，也不自动查询凭据。
  async function enterPersonalOnly() {
    await page.addInitScript(() => {
      if (location.protocol !== 'about:' && sessionStorage.getItem('personal-test') === 'once') {
        sessionStorage.removeItem('personal-test')
        window.__GO_PERSONAL_ONLY__ = true
      }
    })
    await page.evaluate(() => sessionStorage.setItem('personal-test', 'once'))
    await host.read('__reopen')
    const start = calls.length
    await page.reload()
    await button('档案工具').waitFor()
    assert.deepEqual(calls.slice(start), refresh)
    assert.equal(await page.title(), 'GOdyssey · 我的报告')
    assert.equal(await button('切回演示').count(), 0)
    assert.doesNotMatch(await text(), /环星假日|合成演示|切回演示/)
  }
  async function record(title, date, minutes) {
    await click('手动补录')
    await fill('title', title)
    await fill('device', 'PS5')
    await fill('source', '合成手填')
    const day = date.length === 10
    if (day) await click('按日', dialog)
    await fill(day ? 'day' : 'month', date)
    if (minutes === null) await field('unknownTime').check()
    else {
      await fill('hours', String(Math.floor(minutes / 60)))
      await fill('minutes', String(minutes % 60))
    }
    await click('保存记录', dialog)
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await range.inputValue(), date.slice(0, 4))
  }
  async function commit(loseResponse = false) {
    const attempts = () => calls.filter(name => name === 'platform_apply').length
    const before = attempts()
    dropConfirmation = loseResponse
    await click('确认写入本机档案', dialog)
    await page.locator('.reader-body > .result').waitFor()
    assert.equal(attempts(), before + 1)
    assert.equal(dropConfirmation, false)
    const notice = await page.locator('.reader-body > .result').innerText()
    assert.match(notice, loseResponse ? /未能确认平台写入结果.*核对/ : /已写入本机档案/)
    if (loseResponse) assert.doesNotMatch(notice, /保持不变|已写入本机档案/)
    const order = ['platform_apply', ...(loseResponse ? ['platform_discard'] : []), ...refresh]
    assert.deepEqual(calls.slice(-order.length), order)
  }
  async function restore(returning) {
    await click('备份与恢复')
    await click(returning ? '回到恢复前' : '恢复固定还原点', dialog)
    await click(returning ? '确认回到恢复前' : '确认整库恢复', dialog)
    await page.locator('.reader-body > .result').waitFor()
    assert.match(await text(), returning ? /已回到恢复前/ : /已恢复全部手填记录。撤回请用「备份与恢复 → 回到恢复前」/)
    assert.deepEqual(calls.slice(-4), ['manual_restore', ...refresh])
  }

  // 独立空档案。只传固定合成身份的月卡，测试驱动和当前客户端均不启用本机目录。
  await enter()
  await click('平台与导入')
  const filesForReplay = [
    archiveFile('2024.mht', mhtml(2024, replayHtml(2024, monthGroup(12, [[980001, '合成流星', '12%']])))),
    archiveFile('2025.mhtml', mhtml()),
    archiveFile('second.mhtml', mhtml(2025, replayHtml(), sampleId, 'base64'))
  ]
  const archiveInput = field('steamReplayFile')
  const beforeReplay = await list()
  const counts = () => dialog.locator('.replay-counts b').allTextContents()
  const archiveLoad = async (items = filesForReplay) => {
    await archiveInput.setInputFiles(items)
    await dialog.locator('.replay-heading').waitFor()
    assert.equal(await page.evaluate(() => window.archiveExecuted), undefined)
    assert.doesNotMatch(await dialog.innerText(), /7656119\d{10}|https?:|invalid\.invalid/)
  }
  // 现象 A：4 月完整展开凑齐年度 4 款，不能静默消除 3 月的未展开提示。
  await archiveLoad([
    archiveFile('a-mar.mhtml', mhtml(2025, replayHtml(2025, monthGroup(3, [[980001, '合成甲', '10%']], true)))),
    archiveFile('a-apr.mhtml', mhtml(2025, replayHtml(2025, monthGroup(4, [
      [980001, '合成甲', '10%'], [980002, '合成乙', '20%'], [980003, '合成丙', '30%'], [980004, '合成丁', '40%']
    ], false))))
  ])
  assert.match(await dialog.innerText(), /有未展开月份（3 月）/)
  await click('放弃预览', dialog)
  // 现象 B：同月同 AppID 原文冲突不计入“重复月卡”，明确标记冲突且 0 写入。
  await archiveLoad([
    archiveFile('b-1.mhtml', mhtml(2025, replayHtml(2025, monthGroup(3, [[980001, '合成甲', '1%']], false)))),
    archiveFile('b-2.mhtml', mhtml(2025, replayHtml(2025, monthGroup(3, [[980001, '合成甲', '2%']], false))))
  ])
  assert.deepEqual(await counts(), ['0','0','0','1'])
  assert.doesNotMatch(await dialog.innerText(), /重复月卡/)
  assert.match(await dialog.innerText(), /1 条月度足迹因同月卡片原文不一致[\s\S]*写入 0 条新增足迹/)
  assert(await button('无需写入', dialog).isDisabled())
  await click('放弃预览', dialog)

  await archiveLoad()
  assert.deepEqual(await counts(), ['2','0','1','0'])
  assert.match(await dialog.innerText(), /有未展开月份（3 月）/)
  assert.match(await dialog.innerText(), /2 张重复月卡（原文完全一致）/)
  assert.deepEqual(await list(), beforeReplay)
  await discardAndClose()
  assert.deepEqual(await list(), beforeReplay)
  await click('平台与导入')
  await archiveLoad()
  await dialog.getByLabel('补填 AppID 980002 名称').fill('合成月舟')
  assert.ok(await button('确认合并 2 条足迹', dialog).isDisabled())
  await click('重新查重（1 款）', dialog)
  await button('确认合并 3 条足迹', dialog).waitFor()
  assert.deepEqual(await counts(), ['3','0','0','0'])
  await dialog.getByLabel('筛选回顾年份').selectOption('2024')
  assert.equal(await dialog.locator('.replay-stamps span').count(), 1)
  assert.match(await dialog.innerText(), /当前筛选显示 1 条新增[\s\S]*合并整批全部 3 条新增足迹/)
  await click('确认合并 3 条足迹', dialog)
  await page.locator('.reader-body > .result').filter({ hasText: '已合并 3 条 Steam 回顾足迹' }).waitFor()
  // 确认整批撤回后再导入相同文件，回执、绑定、去重和宿主缓存都要回到空白状态。
  await click('查看导入回执')
  await dialog.locator('.move-summary summary').click()
  assert.match(await dialog.innerText(), /新增月卡\s*3/)
  assert.match(await dialog.innerText(), /合成月舟/)
  assert.doesNotMatch(await dialog.innerText(), /7656119\d{10}|\.mht|archiveExecuted/)
  await click('撤回上次导入', dialog)
  await click('取消', dialog)
  assert.equal((await list()).entries.length, 3)
  await click('撤回上次导入', dialog)
  await click('确认整批撤回', dialog)
  await page.locator('.first-report').waitFor()
  assert.deepEqual((await list()).entries, [])
  assert.equal((await host.command('private_profile', { action: 'lastImport' })).value, null)
  await click('平台与导入')
  await archiveLoad()
  assert.deepEqual(await counts(), ['2','0','1','0'])
  await dialog.getByLabel('补填 AppID 980002 名称').fill('合成月舟')
  await click('重新查重（1 款）', dialog)
  await click('确认合并 3 条足迹', dialog)
  await page.locator('.reader-body > .result').filter({ hasText: '已合并 3 条 Steam 回顾足迹' }).waitFor()
  await enter(true)
  assert.deepEqual(await host.command('private_profile', { action: 'lastImport' }), { ok: true, value: null })
  console.log('三条回顾月卡的回执、取消、整批撤回、重新导入、重开后撤回失效通过。')
  const savedReplay = await list()
  assert.equal(savedReplay.entries.length, 3)
  assert.equal(savedReplay.canUndo, false)
  assert.equal(new Set(savedReplay.entries.map(e => e.workId)).size, 2)
  assert(savedReplay.entries.every(e => e.precision === 'month' && e.minutes === null &&
    e.source === 'Steam Replay' && e.counting === 'include' && !e.days))
  assert(savedReplay.entries.some(e => e.title === '合成月舟' && e.note.includes('游戏测试 · 0%')))
  assert(savedReplay.entries.some(e => e.title === '合成流星' && e.note.includes('<1%')))
  assert.doesNotMatch(JSON.stringify(savedReplay), /7656119\d{10}|https?:|\.mht|archiveExecuted/)
  assert.equal(await snapshot(), null)
  const points = (await host.read('manual_backup_status')).points
  assert(points.some(p => p.entries === 0) && points.some(p => p.entries === 3))
  await click('平台与导入')
  assert.match(await dialog.innerText(), /3 条回顾足迹/)
  await archiveLoad()
  assert.deepEqual(await counts(), ['0','3','0','0'])
  assert(await button('无需写入', dialog).isDisabled())
  await discardAndClose()
  assert.deepEqual(await list(), savedReplay)
  assert.deepEqual(errors, [])
  await enterPersonalOnly()
  assert.deepEqual(await list(), savedReplay)
  await click('管理记录')
  assert.match(await dialog.innerText(), /合成流星/)
  await closeDialog()
  console.log('独立个人窗口只读档案，启动无演示、无凭据请求，重开后月卡一致。')
  console.log('Steam 回顾 MHTML 多年、跨文件查重、放弃、补名、确认、留存空档备份、SQLite 重开及全重复阻止写入通过。')
  await page.goto('about:blank')
  await host.close()
  host = syntheticHost()

  // 一条按日未知与一条按月显式零。固定副本后再添加会被撤销的跨年记录。
  const shared = '年界站', zero = '月面来信', third = '纸舟夜游'
  await enter()
  await page.locator('.first-report').waitFor()
  await record(shared, '2026-01-01', null)
  assert.equal(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').count(), 0)
  await click('进入 01 月')
  await page.locator('.chronicle').waitFor()
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  await click('年度总览')
  await record(zero, '2026-04', 0)
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /已知时长小计\s*0\s*分钟/)
  await click('进入 04 月')
  assert.match(await page.locator('.chronicle').innerText(), /0\s*分钟/)
  await click('年度总览')
  assert.deepEqual(await ledger(), [[shared, '2026-01-01', null, 'include'], [zero, '2026-04', 0, 'include']].sort())
  await click('备份与恢复')
  await click('保存固定还原点', dialog)
  await click('确认保存', dialog)
  await button('恢复固定还原点', dialog).waitFor()
  await closeDialog()
  await record(third, '2025-10', 90)
  const before = await ledger()
  assert.equal(before.length, 3)
  console.log('手填未知、显式零、时长小计、固定还原点和跨年手填通过。')

  // 从浏览器的文件控件喂入内存工作簿。只让 Gameplay Online 两行到达 Rust。
  const sheet = await buildSyntheticXlsx([
    { name: 'Transaction Detail', rows: [['Order', 'Amount'], ['绝不导入', '999']] },
    { name: 'Gameplay Online', rows: [['Name', 'Date Of Play', 'Session Duration'],
      // 同一 UTC 日，上海时区分别为旧年 23:45 与新年 00:05。
      [shared, '2025-12-31T15:45:00Z', '00:05:00'], [shared, '2025-12-31T16:05:00Z', '00:10:00']] }
  ])
  await click('平台与导入')
  await click('PSN', dialog)
  await field('psnXlsxFile').setInputFiles({ name: 'synthetic.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(sheet) })
  await button('放弃预览', dialog).waitFor()
  assert.match(await dialog.innerText(), /检出 1 条手填记录待核对/)
  assert.match(await dialog.innerText(), /逐日已知 15 分钟[\s\S]*2025-12-31 至 2026-01-01/)
  await click('放弃预览', dialog)
  await button('重新预览已选工作表', dialog).waitFor()
  assert.equal((await host.read('platform_status')).hasStagedPreview, false)
  assert.deepEqual(await ledger(), before)
  assert.equal(await snapshot(), null)
  await click('重新预览已选工作表', dialog)
  await commit()
  const psn = await snapshot()
  assert.equal(psn.sources.length, 1)
  assert.equal(psn.sources[0].games.length, 1)
  assert.deepEqual(psn.sources[0].games[0].play.map(p => p.seconds).sort((a, b) => a - b), [300, 600])
  assert.doesNotMatch(JSON.stringify(psn), /绝不导入/)
  await page.locator('.archive-trigger[title="管理记录 · 1 待核对"]').waitFor()
  await range.selectOption('2025')
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /1\s*小时\s*35\s*分钟/)
  await range.selectOption('2026')
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /10\s*分钟/)
  console.log('PSN 合成 Excel 放弃、重新预览、重叠及跨年分账通过。')

  await click('平台与导入')
  await fill('replayYear', '2026')
  await fill('replayCutoff', '2026-12-14')
  await fill('replayShares', '2026-02: 100%')
  await click('生成内存预览', dialog)
  await commit()
  await click('平台与导入')
  await click('Switch / Switch 2', dialog)
  await dialog.locator('.batch-paste-box:not(.advanced-file-box) summary').click()
  await fill('batchPasteText', '果林浮岛 | Switch 2 | 2026-03-03, 2026-03-05 | 至少 50 小时')
  await click('批量文本预览', dialog)
  await commit()
  await click('平台与导入')
  await click('Xbox', dialog)
  await fill('xboxTitle', '晚风山谷')
  await fill('xboxScid', '00000000-0000-4000-a000-000000000402')
  await fill('xboxMinutes', '240')
  await fill('xboxAchId', 'offline-synthetic')
  await click('生成内存预览', dialog)
  await commit(true)
  const all = await snapshot()
  const three = await ledger()
  assert.equal(all.sources.length, 4)
  assert.deepEqual(three, before.map(row => row[0] === shared ? [...row.slice(0, 3), 'review'] : row))
  await range.selectOption('2026')
  assert.equal(await page.locator('.personal-strip button').count(), 4)
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /已知时长小计\s*10\s*分钟/)
  await page.locator('.personal-strip button').filter({ hasText: '02 月' }).click()
  assert.match(await page.locator('.chronicle').innerText(), /平台占比 100%/)
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  await click('年度总览')
  await page.locator('.personal-strip button').filter({ hasText: '03 月' }).click()
  assert.match(await page.locator('.chronicle').innerText(), /果林浮岛[\s\S]*2\s*天/)
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  await click('年度总览')
  await range.selectOption('all')
  assert.match(await page.locator('.gi-career .gi-kpis > div').filter({ hasText: '已知解锁' }).innerText(), /已知解锁\s*1\s*项/)
  console.log('四个离线来源合并通过。丢失确认后只提交一次，重读可核对。占比、打卡日、无日期成就各自保留。')

  // 用同一份档案冷重开两次。恢复仅回退手填，撤销也只能触及最近一笔手填。
  const two = three.filter(row => row[0] !== third)
  await restore(false)
  assert.deepEqual(await ledger(), two)
  assert.deepEqual(await snapshot(), all)
  await enter(true)
  assert.deepEqual(await ledger(), two)
  assert.deepEqual(await snapshot(), all)
  await range.selectOption('2025')
  // PSN 提供的是局部记录。移除 90 分钟手填后只剩 5 分钟，仍应标为已知时长小计。
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /^已知时长小计\s*5\s*分钟$/)
  await restore(true)
  assert.deepEqual(await ledger(), three)
  assert.deepEqual(await snapshot(), all)
  await range.selectOption('2026')
  await click('撤销上次手填')
  await page.getByText(/已撤销上次手填/).waitFor()
  assert.deepEqual(await ledger(), two)
  assert.deepEqual(await snapshot(), all)
  await enter(true)
  assert.deepEqual(await ledger(), two)
  assert.deepEqual(await snapshot(), all)
  await page.locator('.archive-trigger[title="管理记录 · 1 待核对"]').waitFor()
  await click('档案工具')
  assert.equal(await button('撤销上次手填').count(), 0)
  await page.keyboard.press('Escape')
  // 选择表格时不能在单位未确认前发出预览。重选后不得借用旧的单位或行。
  await click('平台与导入')
  await click('PSN', dialog)
  const ambiguous = await buildSyntheticXlsx([
    { name: 'Gameplay Online', rows: [['Name', 'Date Of Play', 'Session Duration'],
      ['海风邮局', '2026-06-30 23:58:00', '90'], ['纸艇', '2026-07-01', '01:30'],
      ['零点港口', '2026-07-02', '0']] },
    { name: 'Transaction Detail', rows: [['Amount'], ['不应出现']] }
  ])
  const choose = () => field('psnXlsxFile').setInputFiles({ name: 'calendar.synthetic.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(ambiguous) })
  const attempts = () => calls.filter(n => n === 'platform_preview').length
  const beforeChoice = attempts()
  await choose()
  await field('numericUnit').waitFor()
  assert.equal(await field('numericUnit').inputValue(), '')
  assert.equal(await field('clockUnit').inputValue(), '')
  assert.equal(attempts(), beforeChoice)
  assert(await button('按所选单位预览', dialog).isDisabled())
  await field('numericUnit').selectOption('seconds')
  await field('clockUnit').selectOption('hoursMinutes')
  await click('按所选单位预览', dialog)
  await button('放弃预览', dialog).waitFor()
  const detail = dialog.locator('.platform-game-list')
  assert.match(await detail.locator('li').filter({ hasText: '海风邮局' }).innerText(), /1 分钟 30 秒.*2026-06-30/)
  assert.match(await detail.locator('li').filter({ hasText: '纸艇' }).innerText(), /1 小时 30 分钟/)
  await click('放弃预览', dialog)
  await click('清空已选表格', dialog)
  assert.equal(await field('numericUnit').count(), 0)
  assert.deepEqual(await snapshot(), all)
  await choose()
  await field('clockUnit').waitFor()
  assert.equal(await field('clockUnit').inputValue(), '')
  await click('不确定的行只记日期', dialog)
  await button('放弃预览', dialog).waitFor()
  assert.doesNotMatch(await detail.locator('li').filter({ hasText: '纸艇' }).innerText(), /小时|分钟|逐日已知/)
  assert.match(await detail.locator('li').filter({ hasText: '零点港口' }).innerText(), /逐日已知 0 分钟/)
  await commit()
  const psnRows = (await snapshot()).sources.find(s => s.platform === 'psn').games
  assert.deepEqual(psnRows.find(g => g.title === '海风邮局').play[0].activeDates, ['2026-06-30'])
  assert.equal(psnRows.find(g => g.title === '海风邮局').play[0].seconds, undefined)
  assert.equal(psnRows.find(g => g.title === '零点港口').play[0].seconds, 0)
  console.log('合成 PSN Excel 单位确认、换表、取消、日期限定与明确零值通过。')

  // 通过正式表单创建两版年度卡。旧版留存，不修改个人足迹或把汇总数字分配到月份。
  await click('平台与导入')
  await click('PSN', dialog)
  await click('2026 年度回顾与分版奖杯', dialog)
  const priorGames = (await snapshot()).sources.find(s => s.platform === 'psn').games
  await assist('2025 Wrap-Up\nTotal hours played: 71.0\n奖杯总数: 0\n查看日期: 2025-12-21', '年度回顾')
  assert.equal(await field('psnWrapRev').inputValue(), '1')
  assert.equal((await host.read('read_library')).psnCards?.length ?? 0, 0)
  await fill('psnWrapTitles', '仅年度卡标题')
  await click('生成内存预览', dialog)
  await commit()
  await click('PSN 年度卡')
  await dialog.getByText('71.0 小时', { exact: true }).waitFor()
  assert.match(await dialog.locator('.annual-card').innerText(), /奖杯 0/)
  await click('录入新版', dialog)
  assert.equal(await field('psnWrapRev').inputValue(), '2')
  assert.equal(await field('psnWrapTitles').inputValue(), '')
  await fill('psnWrapViewed', '2026-01-02')
  await fill('psnWrapHours', '70.5')
  await click('生成内存预览', dialog)
  await commit()
  await enter(true)
  const libraryWithCards = await host.read('read_library')
  assert.deepEqual(libraryWithCards.psnCards.map(c => c.duration.value), ['70.5', '71.0'])
  assert.deepEqual(libraryWithCards.snapshot.sources.find(s => s.platform === 'psn').games, priorGames)
  assert(!JSON.stringify(libraryWithCards.snapshot).includes('仅年度卡标题'))
  await click('PSN 年度卡')
  await dialog.getByText('70.5 小时', { exact: true }).waitFor()
  assert.deepEqual(libraryWithCards.psnCards[1].frequentTitles, ['仅年度卡标题'])
  await dialog.locator('.annual-card summary').press('Enter')
  await dialog.locator('.annual-card details[open]').waitFor()
  await dialog.getByText('仅年度卡标题', { exact: true }).waitFor()
  await dialog.locator('button.round.close').click()
  await dialog.waitFor({ state: 'hidden' })
  console.log('PSN 年度回顾两次修订、跨年查看、重启和逐作数据隔离通过。')
  assert.equal(libraryWithCards.switchCards[0].displayPlaytimeText, '至少 50 小时')
  await click('Switch 约数卡')
  await dialog.locator('.switch-notes').getByText('果林浮岛', { exact: true }).waitFor()
  await click('更新原文', dialog)
  assert.equal(await field('nswTitle').inputValue(), '果林浮岛')
  assert.equal(await field('nswDevice').inputValue(), 'Switch 2')
  assert.equal(await field('nswApproxText').inputValue(), '至少 50 小时')
  await fill('nswApproxText', '至少 55 小时')
  await click('生成内存预览', dialog)
  await dialog.getByText(/替换「至少 50 小时」/).waitFor()
  await commit()
  await click('平台与导入')
  await click('Switch / Switch 2', dialog)
  await fill('nswTitle', '原文岛')
  await field('nswDevice').selectOption('Switch')
  await fill('nswApproxText', '至少 25 小时')
  await click('生成内存预览', dialog)
  await dialog.getByText(/新增约数卡「至少 25 小时」/).waitFor()
  await commit()
  await enter(true)
  const afterSwitch = await host.read('read_library')
  assert.deepEqual(afterSwitch.switchCards.map(card => card.displayPlaytimeText).sort(), ['至少 25 小时', '至少 55 小时'])
  assert(!JSON.stringify(afterSwitch.snapshot).includes('原文岛'))
  assert.deepEqual(afterSwitch.snapshot.sources.find(s => s.platform === 'nintendo').games,
    libraryWithCards.snapshot.sources.find(s => s.platform === 'nintendo').games)
  assert.deepEqual(afterSwitch.psnCards, libraryWithCards.psnCards)
  await click('平台与导入')
  await click('Switch / Switch 2', dialog)
  await fill('nswMinutes', '0')
  assert(await field('nswDevice').locator('option[value="Switch / Switch 2"]').isDisabled())
  await fill('nswMinutes', '')
  await assist('游戏名称：原文岛\n已遊玩 30 小時以上')
  assert.equal(await field('nswDevice').inputValue(), '')
  await field('nswDevice').selectOption('Switch / Switch 2')
  assert.equal(await field('nswMinutes').count(), 0)
  assert.equal(await field('nswDates').count(), 0)
  assert.equal(await field('nswApproxText').inputValue(), '已遊玩 30 小時以上')
  await click('生成内存预览', dialog)
  await commit()
  await enter(true)
  const afterCombined = await host.read('read_library')
  assert.equal(afterCombined.switchCards.length, 3)
  assert.equal(afterCombined.switchCards.find(c => c.device === 'Switch / Switch 2').displayPlaytimeText, '已遊玩 30 小時以上')
  assert.deepEqual(afterCombined.snapshot.sources.find(s => s.platform === 'nintendo').games,
    afterSwitch.snapshot.sources.find(s => s.platform === 'nintendo').games)
  await click('Switch 约数卡')
  await dialog.locator('.switch-notes').getByText(/跨机合计或未分机/).first().waitFor()
  await dialog.locator('button.round.close').click()
  await dialog.waitFor({ state: 'hidden' })
  console.log('Switch 约数卡批量与单独录入、保留足迹、更新原文、重启和跨来源隔离通过。')
  await click('平台与导入')
  await click('Xbox', dialog)
  await assist('游戏名称：仅日期的清晨\n已解锁成就：越过山巅\n解锁日期：2024年8月15日')
  assert.equal(await field('xboxMinutes').inputValue(), '')
  await click('生成内存预览', dialog)
  await button('放弃预览', dialog).waitFor()
  const dateOnly = await dialog.locator('.platform-game-list li').filter({hasText: '仅日期的清晨'}).innerText()
  assert.match(dateOnly, /仅记日期解锁 1 项/)
  assert.doesNotMatch(dateOnly, /仅计生涯|小时|分钟/)
  await commit()
  await enter(true)
  await range.selectOption('2024')
  await page.locator('.personal-strip button').filter({hasText: '08 月'}).click()
  assert.match(await page.locator('.chronicle').innerText(), /仅日期的清晨/)
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  const onlyDay = (await snapshot()).sources.find(s => s.platform === 'xbox').games.find(g => g.title === '仅日期的清晨')
  assert.equal(onlyDay.unlocks[0].events[0].at ?? null, null)
  assert.equal(onlyDay.lifetimeSeconds, undefined)
  await click('年度总览')
  console.log('Xbox 仅日期成就预览、确认、跨年重启并按月展示通过。没有伪造时刻或时长。')
  const reviewFile = async rows => field('psnXlsxFile').setInputFiles({
    name: 'review.synthetic.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await buildSyntheticXlsx([{name:'Gameplay Online', rows:[
      ['Name','Date Of Play','Session Duration'], ...rows
    ]}]))
  })
  await click('平台与导入')
  await click('PSN', dialog)
  const beforeReview = await snapshot()
  await reviewFile([['原始日期','2026-02-30T15:00','00:03:00']])
  await dialog.getByText(/原表第 2 行/).waitFor()
  assert.equal(await button('按上述方式重新预览', dialog).count(), 0)
  await click('清空待核对数据', dialog)
  const mixed = [
    ['合成桥','2025-10-02T13:00','01:00:00'],
    ['只留日期','2025-10-03','00:10:00'],
    [shared,'2026-01-01','00:50:00'],
    ['只留日期','2025-10-03 12:00:00.000','00:05:00']
  ]
  await reviewFile(mixed)
  await button('按上述方式重新预览', dialog).waitFor()
  assert.match(await dialog.innerText(), /原表行号 3、5/)
  assert.match(await dialog.innerText(), /原表行号 4/)
  assert.equal((await host.read('platform_status')).hasStagedPreview, false)
  assert.deepEqual(await snapshot(), beforeReview)
  await click('按上述方式重新预览', dialog)
  await button('放弃预览', dialog).waitFor()
  assert.match(await dialog.innerText(), /2 条只记日期.*跳过 1 条/)
  await click('放弃预览', dialog)
  assert.deepEqual(await snapshot(), beforeReview)
  await reviewFile(mixed)
  await click('按上述方式重新预览', dialog)
  await commit()
  const psnGames = async () => (await snapshot()).sources.find(s => s.platform === 'psn').games
  const reviewed = await psnGames()
  assert.deepEqual(reviewed.find(g => g.title === shared), beforeReview.sources.find(s => s.platform === 'psn').games.find(g => g.title === shared))
  assert.equal(reviewed.find(g => g.title === '合成桥').play[0].seconds, 3600)
  assert.equal(reviewed.find(g => g.title === '只留日期').play[0].seconds, undefined)
  assert.deepEqual(reviewed.find(g => g.title === '只留日期').play[0].activeDates, ['2025-10-03'])
  await click('平台与导入')
  await click('PSN', dialog)
  await click('2026 年度回顾与分版奖杯', dialog)
  await assist('游戏名称：合成桥\n主机版本：PS5\n游玩时间：10 小时\n查看日：2026-01-04')
  assert.equal(await field('psnEdition').inputValue(), 'ps5')
  await click('生成内存预览', dialog)
  await dialog.getByText(/生涯只计分版累计/).waitFor()
  await commit()
  await enter(true)
  await range.selectOption('all')
  await page.getByText(/生涯只计分版累计/).waitFor()
  // Xbox 4 小时 + 本作累计 10 小时 + 原年界表 15 分钟。其余记录只提供日期或明确零。
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /14\s*小时\s*15\s*分钟/)
  await range.selectOption('2025')
  await page.locator('.personal-strip button').filter({hasText: '10 月'}).click()
  assert.match(await page.locator('.chronicle').innerText(), /合成桥/)
  assert.match(await page.locator('.chronicle .duration').first().innerText(), /1\s*小时/)
  await click('年度总览')
  console.log('PSN 原表行号、只保留冲突日期、保留旧值、导入普通行、同名累计与月度分账通过。')
  assert.deepEqual(reviews, [
    {code:'gameplayDate',row:1},
    {code:'gameplayReview',dates:[2,4],skip:[3]},
    {code:'gameplayReview',dates:[2,4],skip:[3]}
  ])
  const beforeDay = await snapshot()
  await click('平台与导入')
  await click('Switch / Switch 2', dialog)
  await click('粘贴官方记录', dialog)
  await click('同日多款', dialog)
  await fill('readoutDay', '2026-11-13')
  await field('readoutDevice').selectOption('Switch 2')
  await fill('readoutText', '起风的小镇\n1 小时 15 分\n沙漏站\n0 分钟\n指北山\n仅日期')
  await click('识别并核对', dialog)
  await click('填到表单', dialog)
  await field('batchPasteText').waitFor({ state: 'visible' })
  assert(await field('batchPasteText').evaluate(el => el === document.activeElement && el.closest('details').open))
  await click('批量文本预览', dialog)
  await button('放弃预览', dialog).waitFor()
  assert.deepEqual(await snapshot(), beforeDay)
  await commit()
  await enter(true)
  const daySnapshot = await snapshot()
  const day = daySnapshot.sources.find(s => s.platform === 'nintendo').games
  for (const [title, seconds] of [['起风的小镇', 4500], ['沙漏站', 0], ['指北山', undefined]]) {
    const game = day.find(item => item.title === title)
    assert.equal(game.play[0].seconds, seconds)
    assert.equal(daySnapshot.windows[game.play[0].window].from, '2026-11-13')
    assert.equal(daySnapshot.windows[game.play[0].window].until, '2026-11-14')
    // 零分保留在当天窗口，不据此推断活跃。只有日期的独立事实才给缺时长的游戏记一天。
    assert.deepEqual(game.play[0].activeDates, seconds === 0 ? undefined : ['2026-11-13'])
  }
  console.log('文字候选 → 确认表单 → 内存预览 → SQLite → 重开通过。Nintendo 同日三作保留 75 分、零和未知。')
  // 只从合成宿主中复制固定迁移文件。接收前没有个人库，任何路径参数都应被拒绝。
  const privateText = '合成手记 · 月台旁的萤火'
  await range.selectOption('2026')
  await click('私人回忆录')
  await dialog.locator('textarea').fill(privateText)
  await dialog.locator('textarea').press('Control+s')
  await dialog.getByText('已保存到本机私人档案。').waitFor()
  await closeDialog()
  const savedEntries = await ledger()
  const savedSlots = (await host.read('manual_backup_status')).points.map(p => [p.slot, p.entries, p.revision])
  assert(savedSlots.length > 0)
  await click('导入回执与迁移')
  await click('档案迁移', dialog)
  await click('导出迁移文件', dialog)
  await click('确认导出私人档案', dialog)
  await dialog.getByText('迁移文件已核对').waitFor()
  assert.doesNotMatch(await dialog.innerText(), /月台旁的萤火|7656119\d{10}/)
  await closeDialog()
  await page.goto('about:blank')
  assert.equal((await host.command('__newDevice', { path: 'forbidden' })).ok, false)
  await host.read('__newDevice')
  assert.equal((await host.command('__newDevice')).ok, false)
  const pendingStart = calls.length
  transferPending = true
  await page.goto(origin + '/index.html')
  await click('我的报告')
  await button('核对迁移文件').waitFor()
  assert.equal(transferPending, false)
  assert.deepEqual(calls.slice(pendingStart), ['read_demo', 'manual_list'])
  await click('核对迁移文件')
  await click('取消')
  assert.equal((await host.command('manual_list')).error.code, 'transferPending')
  await click('核对迁移文件')
  await click('确认接收档案')
  await page.locator('.reader-body > .result').filter({ hasText: '已接收个人档案' }).waitFor()
  assert.equal((await host.command('private_profile', { action: 'inspectTransfer' })).error.code, 'profileExists')
  await enter(true)
  assert.deepEqual(await ledger(), savedEntries)
  assert.deepEqual((await host.read('manual_backup_status')).points.map(p => [p.slot, p.entries, p.revision]), savedSlots)
  assert.deepEqual(await snapshot(), daySnapshot)
  await range.selectOption('2026')
  await click('私人回忆录')
  assert.equal(await dialog.locator('textarea').inputValue(), privateText)
  await click('手记目录', dialog)
  await dialog.getByLabel('搜索私人手记').fill('２０２６ 萤火')
  await click('打开 2026 年 全年心选', dialog)
  assert.equal(await dialog.locator('textarea').inputValue(), privateText)
  await closeDialog()
  console.log('四平台、手填、还原点与手记跨两个合成目录迁移，预览取消、拒绝覆盖和重开逐项比对通过。')
  await click('切回演示')
  await checkOverview(page)
  assert.doesNotMatch(await text(), /月台旁的萤火|年界站|月面来信|纸舟夜游|果林浮岛|晚风山谷|海风邮局|仅年度卡标题|仅日期的清晨|原文岛|合成桥|只留日期|起风的小镇|沙漏站|指北山/)
  assert.deepEqual(errors, [])
  console.log('固定恢复、回到恢复前、跨年撤销手填、两次重开、演示隔离通过。四源快照逐字段不变。')

  await page.goto('about:blank')
  await host.close()
  host = syntheticHost()
  steamScenario = true
  // 新进程与新档案。测试入口必须拒绝外部直连命令和向合成请求夹带的账号字段。
  for (const [cmd, args] of [
    ['platform_steam_login', {}], ['platform_steam_key', {action:'status'}], ['platform_open', {target:'steamKey'}],
    ['platform_preview', {kind:'steamOfficialLive'}], ['__steamSample', {
      scope:{mode:'singleOwned',appId:980001}, jobId:'1'.repeat(64), steamId:'forbidden'
    }]
  ]) assert.equal((await host.command(cmd, args)).ok, false)

  const readSteam = async () => {
    await fill('steamApiKey', sampleKey)
    await click('只读拉取并预览', dialog)
    await button('放弃预览', dialog).waitFor()
    assert.doesNotMatch(await dialog.innerText(), new RegExp(sampleId + '|' + sampleKey))
  }
  const connectSteam = async first => {
    if (first) await click('Steam 官方直连')
    else {
      await click('平台与导入')
      await click('官方 Web API 直连（个人版）', dialog)
    }
    await click('用 Steam 登录', dialog)
    await button('换个 Steam 账号', dialog).waitFor()
    assert.equal(await field('steamId').inputValue(), sampleId)
    assert.equal(await field('steamApiKey').inputValue(), '')
    assert.equal(await field('steamScope').inputValue(), 'single')
    await fill('steamAppId', 'https://store.steampowered.com/app/980001/synthetic/')
  }
  await enter()
  await connectSteam(true)
  await readSteam()
  assert.match(await dialog.innerText(), /合成灯塔 01/)
  assert.match(await dialog.innerText(), /生涯 2\s*小时\s*30\s*分钟/)
  assert.equal(await snapshot(), null)
  await click('放弃预览', dialog)
  await field('steamApiKey').waitFor()
  assert.equal(await field('steamApiKey').inputValue(), '')
  assert.equal(await snapshot(), null)
  await readSteam()
  await commit()
  await enter(true)
  await page.locator('.career-title').waitFor()
  assert.equal(await range.count(), 0)
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /2\s*小时\s*30\s*分钟/)
  const ownedOnly = await snapshot()
  assert.equal(ownedOnly.sources[0].games.length, 1)
  assert.equal(ownedOnly.sources[0].games[0].lifetimeSeconds, 9000)
  assert.doesNotMatch(JSON.stringify(ownedOnly), new RegExp(sampleId + '|' + sampleKey, 'i'))
  await connectSteam(false)
  await readSteam()
  await button('确认（无新增变更）', dialog).waitFor()
  await click('放弃预览', dialog)
  await dialog.getByRole('checkbox', {name:/同读已解锁/}).check()
  await readSteam()
  await commit()
  await enter(true)
  assert.equal(await range.inputValue(), '2026')
  assert.equal(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').count(), 0)
  assert.match(await text(), /已证实游玩 0 款/)
  await page.locator('.personal-strip button[aria-current=true]').click()
  assert.match(await page.locator('.chronicle').innerText(), /有解锁记录/)
  assert.doesNotMatch(await text(), /月度主角|小时|分钟|秒/)
  await click('年度总览')
  assert.equal((await snapshot()).sources[0].games[0].unlocks.length, 1)
  await connectSteam(false)
  await field('steamScope').selectOption('full')
  await dialog.getByRole('checkbox', {name:/同读已解锁/}).check()
  await readSteam()
  await click('确认并准备第 2 批', dialog)
  await field('steamPage').waitFor()
  assert.equal(await field('steamPage').inputValue(), '2')
  assert.equal(await field('steamApiKey').inputValue(), '')
  const countUnlocks = s => s.sources[0].games.reduce((n,g) => n + (g.unlocks?.length ?? 0), 0)
  assert.equal(countUnlocks(await snapshot()), 40)
  await readSteam()
  assert.equal(await button('确认并准备第 3 批', dialog).count(), 0)
  await commit()
  await enter(true)
  const whole = await snapshot()
  assert.equal(whole.sources[0].games.length, 42)
  assert.equal(countUnlocks(whole), 41)
  assert.equal(whole.sources[0].games.filter(g => g.lifetimeSeconds === 0).length, 1)
  assert.doesNotMatch(JSON.stringify(whole), new RegExp(sampleId + '|' + sampleKey, 'i'))
  assert.equal(await page.locator('.personal-strip button').count(), 2)
  assert.equal(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').count(), 0)
  await range.selectOption('all')
  assert.match(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').innerText(), /3\s*小时\s*10\s*分钟/)
  await click('切回演示')
  await checkOverview(page)
  assert.doesNotMatch(await text(), /合成灯塔/)
  assert.deepEqual(errors, [])
  console.log('Steam 合成身份与固定传输 → 正式直连 IPC → SQLite。单作放弃、150 分钟生涯、重复、单作成就、全库 42 款、40+1 成就、跨月与三次重开通过。')

  // 首次从 PSN 文件开始，随后在同一档案读 Steam 单作。没有前置手填或演示记录。
  await page.goto('about:blank')
  await host.close()
  host = syntheticHost()
  const start = calls.length
  const fourth = await buildSyntheticXlsx([
    { name: 'Summary', rows: [['忽略封面']] },
    { name: 'Transaction Detail', rows: [['Name', 'Amount'], ['忽略交易', '199']] },
    { name: 'Stars', rows: [['Name', 'Points'], ['忽略积分', '300']] },
    { name: '"Gameplay Online"', rows: [['Name', 'Date Of Play', 'Session Duration'],
      ['合成月台', '2025-12-09', '00:30:00'], ['合成车票', '2026-01-13', '90']] }
  ])
  const shownTime = async () => (await page.locator('.year-copy .gi-kpis [data-unit=seconds] dd').innerText()).replace(/\s/g, '')
  async function discardAndClose() {
    await click('放弃预览', dialog)
    await dialog.getByText('关闭', { exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal((await host.read('platform_status')).hasStagedPreview, false)
  }
  async function previewFourth(unit) {
    await click('平台与导入')
    await click('PSN', dialog)
    await field('psnXlsxFile').setInputFiles({ name: 'fourth.synthetic.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(fourth) })
    await field('numericUnit').waitFor()
    assert.equal(await field('numericUnit').inputValue(), '')
    if (unit) {
      await field('numericUnit').selectOption(unit)
      await click('按所选单位预览', dialog)
    } else await click('不确定的行只记日期', dialog)
    await button('放弃预览', dialog).waitFor()
    assert.doesNotMatch(await dialog.innerText(), /忽略封面|忽略交易|忽略积分/)
  }
  await enter()
  // 三项表结构线索可在选择时长单位之前核对。仅结构模式不应把行、标题或线索发给宿主。
  await click('平台与导入')
  await click('PSN', dialog)
  const inspected = calls.length
  await field('psnStructureOnly').check()
  await field('psnXlsxFile').setInputFiles({ name: 'fourth.synthetic.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(fourth) })
  await dialog.getByText(/表结构核对完成/).waitFor()
  assert.doesNotMatch(await dialog.innerText(), /合成月台|合成车票|忽略交易|2025-12-09/)
  assert.deepEqual(calls.slice(inspected).filter(c => c !== 'platform_status'), [])
  assert.equal((await host.read('platform_status')).hasStagedPreview, false)
  await dialog.getByText('关闭', { exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await previewFourth()
  await discardAndClose()
  await enter(true)
  assert.equal(await snapshot(), null)
  assert.equal((await host.read('platform_status')).hasStagedPreview, false)
  await previewFourth()
  await commit()
  await enter(true)
  const firstPsn = await snapshot()
  assert.doesNotMatch(JSON.stringify(firstPsn), /忽略封面|忽略交易|忽略积分|fourth\.synthetic/)
  assert.equal(firstPsn.sources[0].games.length, 2)
  assert.equal(await range.inputValue(), '2026')
  assert.equal(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').count(), 0)
  assert.equal(await button('Steam 官方直连').count(), 0)
  assert.equal(calls.slice(start).some(cmd => cmd.startsWith('platform_steam')), false)
  await connectSteam(false)
  await readSteam()
  await discardAndClose()
  assert.deepEqual(await snapshot(), firstPsn)
  await connectSteam(false)
  await readSteam()
  await commit()
  await enter(true)
  const paired = await snapshot()
  assert.deepEqual(paired.sources.find(s => s.platform === 'psn'), firstPsn.sources[0])
  const steamOnly = paired.sources.find(s => s.platform === 'steam')
  assert.equal(steamOnly.games[0].lifetimeSeconds, 9000)
  assert.equal(await page.locator('.year-copy .gi-kpis [data-unit=seconds]').count(), 0)
  await range.selectOption('all')
  assert.equal(await shownTime(), '3小时')
  // 事后确认模拟表中的 90 是分钟。重选相同工作簿只补未知值，不能翻倍或挤掉 Steam。
  await previewFourth('minutes')
  await commit()
  await enter(true)
  const finalPair = await snapshot()
  assert.equal(finalPair.sources.length, 2)
  assert.deepEqual(finalPair.sources.find(s => s.platform === 'steam'), steamOnly)
  assert.doesNotMatch(JSON.stringify(finalPair), new RegExp(sampleId + '|' + sampleKey, 'i'))
  for (const [period, expected] of [['2025', '30分钟'], ['2026', '1小时30分钟'], ['all', '4小时30分钟']]) {
    await range.selectOption(period)
    assert.equal(await shownTime(), expected)
  }
  await previewFourth('minutes')
  await button('确认（无新增变更）', dialog).waitFor()
  await discardAndClose()
  await enter(true)
  assert.deepEqual(await snapshot(), finalPair)
  assert.deepEqual(calls.slice(start).filter(cmd => cmd === 'platform_apply'), Array(3).fill('platform_apply'))
  assert.deepEqual(errors, [])
  console.log('空档案先 PSN 第四表、再 Steam 单作。放弃无写入，补单位后分年 30 和 90 分钟，生涯 270 分钟，重导无新增。')

  // 真正重开 SQLite 后使用同一报表验证完整度、跨年轨迹和保存。内存代替系统文件选择器。
  const beforeCoverage = calls.length
  await range.selectOption('2025')
  await click('数据完整度')
  assert.equal(await dialog.getByLabel('完整度年份').inputValue(), '2025')
  assert.equal(await dialog.locator('.gc-calendar button').count(), 12)
  assert.match(await dialog.locator('[data-channel=psn]').innerText(), /1 个月/)
  await page.keyboard.press('Escape')
  await click('生涯编年史')
  assert.match(await dialog.innerText(), /最早有记录 · 2025-12/)
  await page.keyboard.press('Escape')
  assert.deepEqual(calls.slice(beforeCoverage), ['private_notebook'])
  const beforeShare = calls.length
  await page.evaluate(() => {
    const written = []
    window.getSyntheticWrites = () => written
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async options => ({
      createWritable: async () => {
        let content
        return {
          async write(blob) { content = await blob.text() },
          async close() { written.push({ name: options.suggestedName, content }) },
          async abort() { throw new Error('不应中止') }
        }
      }
    }) })
  })
  await click('分享我的年度回顾')
  assert.equal(await dialog.getByLabel('分享年份').inputValue(), '2025')
  await click('下载脱敏 JSON', dialog)
  await dialog.getByText('已保存所选文件。', { exact: true }).waitFor()
  const savedShares = await page.evaluate(() => window.getSyntheticWrites())
  assert.equal(savedShares.length, 1)
  const [savedShare] = savedShares
  assert.equal(savedShare.name, 'godyssey-share-2025.v1.json')
  const publicView = JSON.parse(savedShare.content)
  assert.equal(publicView.duration.seconds, 1800)
  assert.deepEqual(publicView.months.map(m => m.key), ['2025-12'])
  assert.deepEqual(publicView.months[0].games.map(g => g.title), ['合成月台'])
  assert.doesNotMatch(savedShare.content, /合成车票|2025-12-09|忽略封面|忽略交易|忽略积分|9000|\.xlsx|psn-local|steam-local/)
  await page.keyboard.press('Escape')
  assert.deepEqual(calls.slice(beforeShare), [])
  assert.deepEqual(await snapshot(), finalPair)
  console.log('仅核对表结构无预览。SQLite 重开后完整度、编年史和指定年脱敏保存通过。编年史读取关联，分享零额外宿主调用。')

  // 仅在这一段注入正式宿主启用标志，保留上文对未启用时零诊断 IPC 的断言。
  checkingJournal = true
  await page.addInitScript(() => { window.__GO_LOCAL_DIAGNOSTICS__ = true })
  await enter(true)
  await click('平台与导入')
  await click('PSN', dialog)
  const workbook = buffer => field('psnXlsxFile').setInputFiles({
    name: 'sensitive-title.synthetic.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(buffer)
  })
  await workbook(await buildSyntheticXlsx([{ name: 'Only Transaction', rows: [['SensitiveCell']] }]))
  await dialog.getByText(/未在工作簿中找到/).waitFor()
  await workbook(fourth)
  await button('不确定的行只记日期',dialog).waitFor()
  await page.keyboard.press('F8')
  const logPanel = page.getByRole('dialog',{name:'本地诊断'})
  const events = logPanel.locator('.journal-list')
  await logPanel.getByText(/正在记录/).waitFor()
  assert.match(await events.innerText(),/DURATION_UNIT_REQUIRED/)
  assert.match(await events.innerText(),/MISSING_GAMEPLAY_ONLINE_SHEET/)
  for(const [width,height] of [[960,600],[390,800],[1280,720]]) {
    await page.setViewportSize({width,height})
    assert.equal(await logPanel.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth),true)
  }
  await page.keyboard.press('Escape')
  await button('不确定的行只记日期',dialog).waitFor()
  await click('不确定的行只记日期',dialog)
  await click('放弃预览',dialog)
  await dialog.locator('.journal-link').click()
  await logPanel.getByText(/正在记录/).waitFor()
  assert.match(await events.innerText(),/platform_preview/)
  assert.doesNotMatch(JSON.stringify(journalCalls),new RegExp('合成车票|合成月台|sensitive|Only Transaction|[.]xlsx|2025-12|2026-01|previewToken|'+sampleId+'|'+sampleKey,'i'))
  await click('暂停记录', logPanel)
  await button('恢复记录', logPanel).waitFor()
  await click('完成',logPanel)
  const first = journalCalls.length
  await enter(true)
  await page.keyboard.press('F8')
  await button('恢复记录',logPanel).waitFor()
  assert.match(await events.innerText(),/暂无事件/)
  assert.equal(journalCalls.slice(first).filter(c => c.action==='write').length,0)
  await click('恢复记录',logPanel)
  await button('暂停记录',logPanel).waitFor()
  await click('清空日志',logPanel)
  await click('取消',logPanel)
  await click('清空日志',logPanel)
  await click('确认清空',logPanel)
  await logPanel.getByText(/已清空诊断/).waitFor()
  assert.equal((await host.command('local_diagnostics',{action:'status'})).value.slot,null)
  await click('完成',logPanel)
  assert.deepEqual(await snapshot(),finalPair)
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.goto(origin + '/index.html')
  await openMonth(page,'10')
  await page.locator('[data-crossing],[data-passage]').waitFor({state:'detached'})
  await click('开启触点音效')
  await click('水下拼刀')
  await page.locator('.duel-canvas[data-phase=splash]').waitFor()
  await page.waitForTimeout(180)
  await page.keyboard.press('F8')
  await logPanel.getByText(/正在记录/).waitFor()
  for (const term of ['触发动作','已安排录音','拔刀录音起点','交锋录音起点','落水录音起点','拼刀','落水']) {
    assert((await events.innerText()).includes(term),term)
  }
  assert.doesNotMatch(await events.innerText(),/夜雨断桥|雨里接刀|2026-10|[.]ogg|[.]webp/)
  await click('完成',logPanel)
  assert.deepEqual(errors,[])
  console.log('本地诊断通过。两种 Excel 结果码、F8 与单位确认互不干扰，暂停后重启、清空与合成档案隔离。')
} finally {
  try { await browser?.close() } finally { await host.close() }
}
