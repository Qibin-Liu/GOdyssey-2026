// 正式桌面页面 + 内存 IPC 替身。只核对请求和交互，不连接任何账号、凭据库或真实浏览器。
import { launchQuiet } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { chromium } from 'playwright-core'
import media from '../demo-art.json' with { type: 'json' }
import { sample } from '../tests/manual-data.ts'
import { checkOverview } from './check-annual.mjs'
import { readReleaseTopicManifest } from './release-media.mjs'

process.chdir(import.meta.dirname + '/..')

const origin = 'http://tauri.localhost'
const csp = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security.csp
const files = new Set(['index.html', 'app.js', 'app.css', ...Object.keys(media).map(k => 'media/' + k),
  ...readReleaseTopicManifest().map(item => item.mediaPath)])
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain', '.ogg': 'audio/ogg', '.mp4': 'video/mp4' }
const demo = JSON.parse(readFileSync('../docs/contracts/annual.synthetic.json', 'utf8'))
const health = JSON.parse(readFileSync('../docs/backend/manual-backup-fixtures.json', 'utf8')).initialized
const identity = '76561199000000001', fakeKey = 'a1'.repeat(16)
const jobs = new Set(), calls = [], errors = [], discarded = [], gates = []
let current, saved = false, applied = 0, previews = 0, signIn = 'wait', fetch = 'wait'
let blockStatus, statusMode = 'ok'
const success = value => ({ ok: true, value })
const failure = (code, reason) => ({ ok: false, error: { code, reason } })
const summary = {
  newGames: 53, updatedGames: 0, totalSourceGames: 53, lifetimeGames: 53, periodPlayRows: 0,
  timeShares: 0, datedUnlocks: 2, undatedUnlocks: 0, manualOverlaps: 0, unchanged: false
}
const games = Array.from({ length: 53 }, (_, i) => ({
  id: String(980000 + i), title: '明灯试作 ' + (i + 1), device: 'PC', lifetimeSeconds: i * 1800,
  periodRows: 0, activeDays: 0, datedUnlocks: 0, undatedUnlocks: 0, isNew: true
}))
function unique(id) {
  assert.match(id, /^[a-f0-9]{64}$/)
  assert(!jobs.has(id))
  jobs.add(id)
}
function wait(id, state) {
  return new Promise(done => {
    current = { id, state, done }
  })
}
const browser = await launchQuiet(chromium, { channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run'] })
try {
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce', serviceWorkers: 'block',
    viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(6500)
  page.on('pageerror', err => errors.push(err.message))
  page.on('popup', () => errors.push('网页不应打开窗口'))
  await page.route('**/*', route => {
    const { origin: source, pathname } = new URL(route.request().url())
    const file = pathname.slice(1)
    if (source !== origin || !files.has(file) || route.request().method() !== 'GET') {
      errors.push('出现非白名单请求')
      return route.abort()
    }
    return route.fulfill({ contentType: mime[extname(file)], body: readFileSync('dist/' + file),
      headers: file === 'index.html' ? { 'Content-Security-Policy': csp } : {} })
  })
  await page.exposeFunction('simulated', async (command, payload) => {
    calls.push(command)
    if (command === 'read_demo') return success(demo)
    if (command === 'manual_list') return success(sample([]))
    if (command === 'manual_backup_status') return success({ ...health, entries: 0 })
    if (command === 'read_library') return success({ status: { state: 'empty', failures: [] }, snapshot: null })
    if (command === 'platform_status') return success({ sources: [], steamKeySaved: null })
    if (command === 'platform_open') {
      assert.deepEqual(Object.keys(payload), ['target'])
      gates.push(payload.target)
      return success(null)
    }
    if (command === 'platform_steam_key') {
      assert.deepEqual(Object.keys(payload), ['action'])
      assert(['status', 'clear'].includes(payload.action))
      if (payload.action === 'status' && statusMode === 'fail') return failure('unavailable')
      if (payload.action === 'status' && statusMode === 'wait') await new Promise(resolve => { blockStatus = resolve })
      if (payload.action === 'clear') saved = false
      return success({ steamKeySaved: saved })
    }
    if (command === 'platform_steam_login') {
      unique(payload.jobId)
      assert.deepEqual(Object.keys(payload), ['jobId'])
      if (signIn === 'wait') return wait(payload.jobId, 'login')
      if (signIn === 'timeout') return failure('loginFailed', 'timeout')
      return success({ steamId: identity })
    }
    if (command === 'platform_task') {
      if (!current || current.id !== payload.jobId) return success({ state: 'idle', done: 0, total: 0, cancelled: false })
      const { state, done } = current
      const cancelled = payload.action === 'cancel'
      if (cancelled) {
        current = undefined
        setTimeout(() => done(failure('remoteFailed', 'cancelled')), 80)
      }
      return success({ state, done: 7, total: 40, cancelled })
    }
    if (command === 'platform_preview') {
      assert.equal(payload.kind, 'steamOfficialLive')
      unique(payload.jobId)
      assert.equal(payload.steamId, identity)
      const scoped = payload.scope.mode === 'singleOwned'
      if (scoped) assert.deepEqual(payload.scope, { mode: 'singleOwned', appId: 980001 })
      else assert.deepEqual(payload.scope, { mode: 'achievementPage', page: applied === 0 ? 2 : 3 })
      assert(!JSON.stringify(payload).includes('discard-me'))
      if (saved) {
        assert.equal(payload.useSavedKey, true)
        assert(!('apiKey' in payload))
      } else assert.equal(payload.apiKey, fakeKey)
      if (fetch === 'wait') return wait(payload.jobId, 'achievements')
      if (fetch === 'wrongAccount') return failure('accountMismatch')
      if (payload.rememberKey) saved = true
      const previewToken = String(++previews).padStart(64, '0')
      return success({ platform: 'steam', sourceId: 'steam-local-1', channelLabel: 'Steam 官方 Web API',
        previewToken, summary, games, notes: ['合成游戏库 · 成就第 2/3 批'], warnings: [],
        achievementBatch: scoped ? undefined : { page: payload.scope.page, pages: 3 },
        rememberedKey: payload.rememberKey || undefined })
    }
    if (command === 'platform_discard') {
      assert.deepEqual(Object.keys(payload), ['previewToken'])
      discarded.push(payload.previewToken)
      return success(true)
    }
    if (command === 'platform_apply') {
      assert.equal(payload.expectedManualVersion, applied === 1 ? 'after-page-2' : 'initial')
      assert(!discarded.includes(payload.previewToken))
      ++applied
      return success({ sources: [], list: { ...sample([]), version: 'after-page-2' } })
    }
    errors.push('非预期命令 ' + command)
    return failure('forbidden')
  })
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      const result = await window.simulated(cmd, args)
      if (!result.ok) throw result.error
      return result.value
    } }
    document.addEventListener('securitypolicyviolation', e => { throw new Error(e.effectiveDirective) })
  })
  const dialog = page.getByRole('dialog')
  const button = (name, scope = dialog) => scope.getByRole('button', { name, exact: true })
  const click = (name, scope = dialog) => readerClick(page, name, scope)
  const field = name => dialog.locator('[name="' + name + '"]')
  const fill = (name, value) => field(name).fill(value)
  const capture = async name => {
    if (process.env.GODYSSEY_CAPTURE_CONNECT === '1') await page.screenshot({ path: '.checks/connect-' + name + '.png', animations: 'disabled' })
  }
  const assistFrame = async name => {
    if (process.env.GODYSSEY_CAPTURE_ASSIST !== '1') return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: '.checks/assist-' + name + '.png', animations: 'disabled' })
  }
  await page.goto(origin + '/index.html')
  await checkOverview(page)
  await assistFrame('overview')
  assert.deepEqual(calls, ['read_demo'])
  await click('我的报告', page)
  await button('Steam 官方直连', page).waitFor()
  await capture('welcome')
  assert.equal(calls.filter(x => x === 'platform_steam_key').length, 0)
  await click('平台与导入', page)
  const personal = '官方 Web API 直连（个人版）'
  const openHub = () => click('平台与导入', page)
  const read = '只读拉取并预览'
  const login = '用 Steam 登录'
  const closeDialog = async () => {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  }
  const noOverflow = async () => {
    assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  const visible = async control => assert(await control.evaluate(el => {
    const a = el.getBoundingClientRect()
    const b = el.closest('dialog').getBoundingClientRect()
    return a.top >= b.top && a.bottom <= b.bottom && el.contains(document.elementFromPoint(a.x + a.width / 2, a.y + a.height / 2))
  }), '首屏操作应完整可见')
  await capture('replay')
  await visible(button(login))
  await visible(button('生成内存预览'))
  await noOverflow()
  await click('打开 Steam 回顾')
  await dialog.locator('.result').waitFor()
  assert.equal(calls.filter(x => x === 'platform_steam_key').length, 0)
  await click('PSN')
  await click('登录 PlayStation')
  await click('索取港服 Excel')
  await click('打开 PSN 回顾')
  const demoNames = demo.sources.flatMap(source => source.games.map(game => game.title))
  const checkExample = async () => {
    const example = await field('readoutText').getAttribute('placeholder')
    assert(example && demoNames.every(name => !example.includes(name)), '个人填表示例不可使用演示作品')
    assert.equal(await field('readoutText').inputValue(), '')
  }
  const assist = async () => {
    await click('粘贴官方记录')
    await checkExample()
  }
  const parse = () => click('识别并核对')
  const inject = () => click('填到表单')
  const unchanged = calls.slice()
  await assist()
  await fill('readoutText', '遊戲名稱：鐘樓花園\n主機：PS5\n遊玩時間：39.0 小時\n檢視日期：2026-11-03')
  await parse()
  await assistFrame('psn')
  await inject()
  assert.equal(await field('psnTitle').inputValue(), '鐘樓花園')
  assert.equal(await field('psnDurationVal').inputValue(), '39.0')
  assert.equal(await field('psnWrapViewed').inputValue(), '2026-11-03')
  await assist()
  await click('年度回顾')
  await checkExample()
  await fill('readoutText', '2026 Wrap-Up\n总时长: 0h\n奖杯总数: 2')
  await parse()
  await inject()
  await button('确认替换草稿').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await field('psnTitle').inputValue(), '鐘樓花園')
  assert.deepEqual(calls, unchanged)
  await click('Xbox')
  await click('登录 Xbox')
  await click('Xbox 电脑应用（香港）')
  await click('最近游玩说明（英文）')
  await click('微软隐私面板')
  const beforeFill = calls.slice()
  await assist()
  await fill('readoutText', 'Game: Example\nOrder ID: SYNTH\nTime played: 3h')
  await parse()
  await dialog.getByRole('alert').filter({hasText: /已清空/}).waitFor()
  assert.equal(await field('readoutText').inputValue(), '')
  assert.doesNotMatch(await dialog.innerText(), /SYNTH/)
  await fill('readoutText', 'Game: Paper Isles\nTime played: 1d 2h 30m\nAchievement name: First light\nUnlocked on: 2026-09-21')
  await assistFrame('xbox-text')
  await parse()
  await assistFrame('xbox')
  await inject()
  assert.equal(await field('xboxMinutes').inputValue(), '1590')
  assert.equal(await field('xboxAchTime').inputValue(), '2026-09-21')
  await assist()
  await fill('readoutText', '游戏：湖畔旅人\n总时长：0 分钟')
  await parse()
  await inject()
  await click('确认替换草稿')
  assert.equal(await field('xboxMinutes').inputValue(), '0')
  assert.equal(await field('xboxAchId').inputValue(), '')
  assert.equal(await field('xboxAchTime').inputValue(), '')
  assert.deepEqual(calls, beforeFill)
  await assist()
  await fill('readoutText', '不会带到另一个平台的合成记录')
  await click('Switch / Switch 2')
  await click('打开 Nintendo 账号')
  await click('游玩记录（美洲英文）')
  await click('游玩记录（日本）')
  const beforeDay = calls.slice()
  await assist()
  assert.equal(await field('readoutText').inputValue(), '')
  await click('同日多款')
  await checkExample()
  await fill('readoutDay', '2026-10-13')
  await field('readoutDevice').selectOption('Switch 2')
  await fill('readoutText', '火车花园 | 55 分钟\n纸岛 | 0 分钟\n月下花市 | 仅日期')
  await parse()
  await assistFrame('nintendo')
  for (const width of [960, 720]) {
    await page.setViewportSize({ width, height: 600 })
    await noOverflow()
    assert(await dialog.locator('.platform-pill strong').evaluateAll(nodes => nodes.every(n => n.scrollWidth <= n.clientWidth + 1)))
    assert(await dialog.locator('.readout dl').evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius) <= parseFloat(getComputedStyle(el).paddingLeft)))
    await button('填到表单').scrollIntoViewIfNeeded()
    await visible(button('填到表单'))
  }
  await assistFrame('narrow')
  await inject()
  await field('batchPasteText').waitFor({ state: 'visible' })
  assert(await field('batchPasteText').evaluate(el => el === document.activeElement && el.closest('details').open))
  assert.match(await field('batchPasteText').inputValue(), /纸岛 \| Switch 2 \| 2026-10-13=0m/)
  assert.deepEqual(calls, beforeDay)
  await page.setViewportSize({ width: 1280, height: 720 })
  console.log('三平台文字识别、隐私清空、候选核对、草稿替换与保留、跨平台隔离和短窗操作通过。填表期间无 IPC。')
  await click('Steam')
  assert(!calls.includes('platform_preview') && !calls.includes('platform_steam_key'))
  await click(login)
  await button('取消登录').waitFor()
  await capture('pending')
  await page.keyboard.press('Escape')
  assert(await dialog.isVisible())
  await click('取消登录')
  await dialog.getByText(/已取消 Steam/).waitFor()
  assert(!calls.includes('platform_preview'))
  signIn = 'timeout'
  await click(login)
  await dialog.getByText(/登录已超时/).waitFor()
  signIn = 'ok'
  await click(login)
  await dialog.getByText(/尾号 0001/).waitFor()
  await field('steamReplayFile').setInputFiles({
    name: 'foreign.synthetic.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ kind: 'steamOfficial', subject: identity.slice(0, -1) + '2', ownedJson: '{}' }))
  })
  await dialog.getByText(/回顾入口只接受/).waitFor()
  await fill('replayYear', '2025')
  await fill('replayShares', '2025-09: 77%')
  await click('换个 Steam 账号')
  await dialog.getByText(/尾号 0001/).waitFor()
  assert.equal(await field('replayYear').inputValue(), '')
  assert.equal(await field('replayShares').inputValue(), '')
  assert(!calls.includes('platform_steam_key') && !calls.includes('platform_preview'))
  await click(personal)
  assert.equal(await field('steamId').inputValue(), identity)
  await click('免 Key 年度回顾（便携通用）')
  await dialog.getByText(/尾号 0001/).waitFor()
  await click(personal)
  assert.equal(await field('steamId').inputValue(), identity)
  assert.equal(await field('steamScope').inputValue(), 'single')
  await click('如何查看 SteamID')
  await click('查看已有 Key')
  assert.deepEqual(gates, ['steamReplay', 'psnAccount', 'psnExport', 'psnWrap', 'xboxAccount', 'xboxStats',
    'xboxPlayHistory', 'xboxPrivacy', 'nintendoAccount', 'nintendoActivity', 'nintendoActivityJp', 'steamIdHelp', 'steamKey'])
  const storeUrl = 'https://store.steampowered.com/app/980001/test/?data=discard-me'
  await fill('steamAppId', storeUrl)
  assert.equal(await field('steamAppId').inputValue(), storeUrl, '切换回顾与直连后仍应能输入完整商店链接')
  await click(read)
  await dialog.getByRole('alert').filter({ hasText: /请填写本人已有的 32 位官方 Web API Key/ }).waitFor()
  assert(!calls.includes('platform_preview'))
  await fill('steamApiKey', fakeKey)
  await click('换个 Steam 账号')
  await button('换个 Steam 账号').waitFor()
  assert.equal(await field('steamApiKey').inputValue(), '')
  assert.equal(await field('steamAppId').inputValue(), '')
  await capture('steam')
  await visible(button(read))
  await fill('steamAppId', storeUrl)
  await fill('steamApiKey', fakeKey)
  fetch = 'wrongAccount'
  await click(read)
  await dialog.getByText(/另一个 Steam 账号/).waitFor()
  await field('steamScope').selectOption('full')
  await dialog.getByRole('checkbox', { name: /同读已解锁/ }).check()
  await fill('steamPage', '2')
  fetch = 'wait'
  await click(read)
  await dialog.getByText(/7 \/ 40/).waitFor()
  await capture('progress')
  await click('停止读取')
  await dialog.getByText(/已取消 Steam/).waitFor()
  assert.equal(previews, 0)
  assert.equal(applied, 0)
  fetch = 'ok'
  await dialog.getByRole('checkbox', { name: /预览成功后记住/ }).check()
  await click(read)
  await button('放弃预览').waitFor()
  assert(!((await dialog.innerText()).includes(fakeKey)))
  assert.equal(await dialog.locator('.platform-game-list li').count(), 25)
  await click('下一页')
  await click('下一页')
  assert.equal(await dialog.locator('.platform-game-list li').count(), 3)
  await dialog.getByLabel('查找预览作品').fill('980052')
  assert.equal(await dialog.locator('.platform-game-list li').count(), 1)
  await capture('library')
  await click('放弃预览')
  await dialog.getByRole('checkbox', { name: /复用本机/ }).waitFor()
  assert.equal(discarded.length, 1)
  await click(read)
  await click('确认并准备第 3 批')
  assert.equal(await field('steamPage').inputValue(), '3')
  assert.equal(await field('steamId').inputValue(), identity)
  assert.equal(previews, 2, '切换到下一批前不会自动调用官方接口')
  await click(read)
  await button('放弃预览').waitFor()
  assert.equal(await button('确认并准备第 4 批').count(), 0)
  await click('确认写入本机档案')
  await dialog.waitFor({ state: 'detached' })
  await openHub()
  await click(personal)
  await dialog.getByRole('checkbox', { name: /复用本机/ }).waitFor()
  const reuse = dialog.getByRole('checkbox', { name: /复用本机/ })
  assert.equal(await reuse.isChecked(), false)
  await click(login)
  await button('换个 Steam 账号').waitFor()
  assert.equal(await reuse.isChecked(), false)
  await reuse.check()
  await field('steamScope').selectOption('full')
  const include = dialog.getByRole('checkbox', { name: /同读已解锁/ })
  await include.check()
  await fill('steamPage', '7')
  await fill('steamId', identity.slice(0, -1) + '2')
  assert.equal(await reuse.isChecked(), false)
  assert.equal(await field('steamScope').inputValue(), 'single')
  assert.equal(await include.isChecked(), false)
  await fill('steamApiKey', fakeKey)
  await fill('steamId', identity)
  assert.equal(await field('steamApiKey').inputValue(), '')
  await reuse.check()
  await fill('steamAppId', '980001')
  await click(read)
  await button('放弃预览').waitFor()
  await closeDialog()
  assert.equal(discarded.length, 2)
  await openHub()
  await click(personal)
  await dialog.getByRole('checkbox', { name: /复用本机/ }).waitFor()
  assert.equal(await field('steamId').inputValue(), '')
  await click('清除已存 Key')
  assert(saved && await button(read).isDisabled())
  await click('保留 Key')
  assert(saved && await button(read).isEnabled())
  await click('清除已存 Key')
  await click('确认清除 Key')
  await reuse.waitFor({state: 'detached'})
  assert(!saved)
  await field('steamApiKey').waitFor()
  await click(login)
  await button('换个 Steam 账号').waitFor()
  await fill('steamAppId', '980001')
  await fill('steamApiKey', fakeKey)
  await click(read)
  await click('确认写入本机档案')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(applied, 3)
  assert.equal(previews, 5)
  statusMode = 'fail'
  await openHub()
  await click(personal)
  await button('重试检查').waitFor()
  const remember = dialog.getByRole('checkbox', { name: /预览成功后记住/ })
  assert(await remember.isDisabled())
  statusMode = 'wait'
  await click('重试检查')
  await dialog.getByText(/正在核对本机凭据状态/).waitFor()
  await fill('steamApiKey', fakeKey)
  assert(await remember.isDisabled())
  statusMode = 'ok'
  blockStatus()
  await dialog.getByText(/正在核对本机凭据状态/).waitFor({ state: 'detached' })
  assert(await remember.isEnabled() && !await remember.isChecked())
  await click('Xbox')
  await click('Steam')
  await click(personal)
  assert.equal(await field('steamApiKey').inputValue(), '')
  await closeDialog()
  await page.setViewportSize({width: 960, height: 600})
  const direct = button('Steam 官方直连', page)
  await direct.waitFor()
  await capture('welcome-960')
  assert(await page.locator('.first-choices button').evaluateAll(buttons => buttons.every(button => {
    const r = button.getBoundingClientRect()
    return r.top > 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
      button.contains(document.elementFromPoint(r.left + r.width/2, r.top + r.height/2))
  })))
  const position = calls.length
  await direct.click()
  await field('steamId').waitFor()
  await capture('direct-960')
  assert.deepEqual(calls.slice(position).sort(), ['platform_status','platform_steam_key'])
  assert.equal(await field('steamScope').inputValue(), 'single')
  assert.equal(await field('steamId').inputValue(), '')
  for (const width of [960, 540, 320]) {
    await page.setViewportSize({ width, height: 600 })
    for (const label of ['Steam', 'PSN', 'Xbox', 'Switch / Switch 2']) {
      await click(label)
      await noOverflow()
    }
  }
  await closeDialog()
  assert(!await page.evaluate(([key, id]) => [localStorage, sessionStorage].some(store =>
    Object.values(store).some(v => v.includes(key) || v.includes(id))), [fakeKey, identity]))
  assert.deepEqual(errors, [])
  console.log('官方入口 13 项、Steam 身份和读库分离、取消、超时、账号冲突、换号清空、分页与确认通过。全程内存模拟。')
} finally {
  await browser.close()
}
