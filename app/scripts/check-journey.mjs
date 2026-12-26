// 桌面前端 → Tauri MockRuntime 的真实命令 → 隔离 SQLite。无原生窗口、无网络、无玩家档案。
// 由 tools/check-quiet.ps1 -Journey 在临时目录执行。测试驱动没有档案路径或平台登录参数。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright-core'
import media from '../demo-art.json' with { type: 'json' }
import { buildSyntheticXlsx } from '../src/manual/xlsx-gameplay.ts'
import { readReleaseTopicManifest } from './release-media.mjs'
import { checkOverview } from './check-annual.mjs'

function syntheticHost() {
  const child = spawn(resolve('../target/debug/examples/synthetic_journey.exe'), ['--synthetic-only'],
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
  'manual_backup', 'manual_restore', 'platform_status', 'platform_preview', 'platform_apply'])
const imports = new Set(['steamReplay', 'psnGameplay', 'psnWrapUp', 'xboxStructured', 'nintendoActivity'])
const calls = [], errors = []
const host = syntheticHost()
let dropConfirmation = false
let browser
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true,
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
    if (!allowed.has(cmd) || (cmd === 'platform_preview' && !imports.has(args?.kind))) {
      errors.push('拦截非预期宿主调用')
      throw new Error('非合成命令')
    }
    calls.push(cmd)
    const result = await host.command(cmd, args)
    if (!result.ok) errors.push(cmd + ' ' + result.error.code)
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
  const click = (name, scope) => button(name, scope).click()
  const field = name => dialog.locator('[name="' + name + '"]')
  const fill = (name, value) => field(name).fill(value)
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
    const from = calls.length
    await page.goto(origin + '/index.html')
    await checkOverview(page)
    assert.deepEqual(calls.slice(from), ['read_demo'])
    await click('我的报告')
    await button('平台与导入').waitFor()
    assert.deepEqual(calls.slice(from + 1), refresh)
    assert.doesNotMatch(await text(), /环星假日/)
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
    await page.locator('.record-tools .result').waitFor()
    assert.equal(attempts(), before + 1)
    assert.equal(dropConfirmation, false)
    const notice = await page.locator('.record-tools .result').innerText()
    assert.match(notice, loseResponse ? /未能确认平台写入结果.*核对/ : /已写入本机档案/)
    if (loseResponse) assert.doesNotMatch(notice, /保持不变|已写入本机档案/)
    assert.deepEqual(calls.slice(-4), ['platform_apply', ...refresh])
  }
  async function restore(returning) {
    await click('备份与恢复')
    await click(returning ? '回到恢复前' : '恢复固定还原点', dialog)
    await click(returning ? '确认回到恢复前' : '确认整库恢复', dialog)
    await page.locator('.record-tools .result').waitFor()
    assert.match(await text(), returning ? /已回到恢复前/ : /已恢复全部手填记录。撤回请用「备份与恢复 → 回到恢复前」/)
    assert.deepEqual(calls.slice(-4), ['manual_restore', ...refresh])
  }

  // 一条按日未知与一条按月显式零。固定副本后再添加会被撤销的跨年记录。
  const shared = '年界站', zero = '月面来信', third = '纸舟夜游'
  await enter()
  await page.locator('.first-report').waitFor()
  await record(shared, '2026-01-01', null)
  assert.equal(await page.locator('.period-time').count(), 0)
  await click('进入 01 月')
  await page.locator('.chronicle').waitFor()
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  await click('年度总览')
  await record(zero, '2026-04', 0)
  assert.match(await page.locator('.period-time').innerText(), /已知时长小计\s*0\s*分钟/)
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
  await click('放弃预览', dialog)
  assert.deepEqual(await ledger(), before)
  assert.equal(await snapshot(), null)
  await click('重新预览已选工作表', dialog)
  await commit()
  const psn = await snapshot()
  assert.equal(psn.sources.length, 1)
  assert.equal(psn.sources[0].games.length, 1)
  assert.deepEqual(psn.sources[0].games[0].play.map(p => p.seconds).sort((a, b) => a - b), [300, 600])
  assert.doesNotMatch(JSON.stringify(psn), /绝不导入/)
  await button('管理记录 · 1 待核对').waitFor()
  await range.selectOption('2025')
  assert.match(await page.locator('.period-time').innerText(), /1\s*小时\s*35\s*分钟/)
  await range.selectOption('2026')
  assert.match(await page.locator('.period-time').innerText(), /10\s*分钟/)
  console.log('PSN 合成 Excel 放弃、重新预览、重叠及跨年分账通过。')

  await click('平台与导入')
  await fill('replayYear', '2026')
  await fill('replayCutoff', '2026-12-14')
  await fill('replayShares', '2026-02: 100%')
  await click('生成内存预览', dialog)
  await commit()
  await click('平台与导入')
  await click('Switch / Switch 2', dialog)
  await dialog.locator('.batch-paste-box summary').click()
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
  assert.match(await page.locator('.period-time').innerText(), /已知时长小计\s*10\s*分钟/)
  await page.locator('.personal-strip button').filter({ hasText: '02 月' }).click()
  assert.match(await page.locator('.chronicle').innerText(), /平台占比 100%/)
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  await click('年度总览')
  await page.locator('.personal-strip button').filter({ hasText: '03 月' }).click()
  assert.match(await page.locator('.chronicle').innerText(), /果林浮岛[\s\S]*2\s*天/)
  assert.equal(await page.locator('.chronicle .duration').count(), 0)
  await click('年度总览')
  await range.selectOption('all')
  assert.match(await text(), /已知解锁 1 项/)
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
  assert.match(await page.locator('.period-time').innerText(), /^已知时长小计\s*5\s*分钟$/)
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
  await button('管理记录 · 1 待核对').waitFor()
  assert.equal(await button('撤销上次手填').count(), 0)
  await click('切回演示')
  await checkOverview(page)
  assert.doesNotMatch(await text(), /年界站|月面来信|纸舟夜游|果林浮岛|晚风山谷/)
  assert.deepEqual(errors, [])
  console.log('固定恢复、回到恢复前、跨年撤销手填、两次重开、演示隔离通过。四源快照逐字段不变。')
} finally {
  try { await browser?.close() } finally { await host.close() }
}
