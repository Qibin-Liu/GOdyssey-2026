// 只读比对本项目的未压缩 Tauri Release。绝不运行 EXE，不连接本机服务或玩家档案。
// 在隔离目录内重新构建 dist 后再运行，见 tools/check-quiet.ps1 -ReleaseUI。
import { launchQuiet } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { installDuelMeter } from './duel-meter.mjs'
import { chromium } from 'playwright-core'
import media from '../demo-art.json' with { type: 'json' }
import { assertNoReviewMedia, readReleaseTopicManifest, verifyReleaseTopicBytes } from './release-media.mjs'
import { checkOverview, checkSelection, filmFrame, months, openMonth } from './check-annual.mjs'
import { example, sample } from '../tests/manual-data.ts'
import { topics } from '../src/topics.ts'

process.chdir(import.meta.dirname + '/..')

const exe = readFileSync('src-tauri/target/release/godyssey-demo.exe')
const digest = createHash('sha256').update(exe).digest('hex')

// 只从二进制里取与本次构建的白名单文件完全相同的字节，绝不执行未知脚本。
function embedded(name, expected) {
  const at = exe.indexOf(expected)
  assert(at >= 0, 'Release 缺少本次构建内容或版本不匹配，请先重建桌面程序。文件 ' + name)
  return exe.subarray(at, at + expected.length)
}

function renderedHTML(bytes) {
  // Tauri 会按 HTML 规范序列化入口，统一 doctype、空属性和末尾换行。
  const html = bytes.toString('utf8').replaceAll('\r\n', '\n')
    .replace(/^<!doctype html>\n<html lang="zh-CN">\n  <head>/, '<!DOCTYPE html><html lang="zh-CN"><head>')
    .replace(' defer></script>', ' defer=""></script>')
    .replace(/<\/body>\n<\/html>\n$/, '\n\n</body></html>')
  return Buffer.from(html)
}

const releaseMedia = new Map(readReleaseTopicManifest().map(entry => [entry.mediaPath, entry]))
const paths = ['index.html', 'app.js', 'app.css', ...Object.keys(media).map(k => 'media/' + k),
  ...releaseMedia.keys()]
const files = new Map()
assertNoReviewMedia(exe, 'Release EXE')
for (const path of paths) {
  const bytes = readFileSync('dist/' + path)
  if (releaseMedia.has(path)) verifyReleaseTopicBytes(releaseMedia.get(path), bytes)
  assert(exe.includes('/' + path), '缺少本地资源键 ' + path)
  files.set('/' + path, embedded(path, path === 'index.html' ? renderedHTML(bytes) : bytes))
}
assert.equal(files.size, 82)
const annual = embedded('annual.synthetic.json', readFileSync('../docs/contracts/annual.synthetic.json'))
assert(!exe.includes(readFileSync('../docs/contracts/example.synthetic.json')), '普通版误打入双月演示')
const demo = JSON.parse(annual.toString('utf8'))
assert.equal(demo.mode, 'synthetic')
console.log(`Release ${files.size} 个前端文件、全年快照与构建匹配。SHA-256 ` + digest)

// 保留随包页面使用的来源和 CSP。请求由 Playwright 在内存响应，未命中一律拒绝。
const origin = 'http://tauri.localhost'
const csp = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.security.csp
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain', '.ogg': 'audio/ogg', '.mp4': 'video/mp4' }
const list = sample([
  example({ id: 'a', workId: 'w1', date: '2026-03', minutes: null, title: '三月信箱' }),
  example({ id: 'b', workId: 'w2', date: '2026-08', minutes: 90 }),
  example({ id: 'c', workId: 'w3', date: '2026-11', minutes: 0, title: '十一月夜航' })
])
const health = JSON.parse(readFileSync('../docs/backend/manual-backup-fixtures.json', 'utf8')).initialized
const replies = new Map([
  ['read_demo', demo], ['manual_list', list],
  ['platform_status', { libraryState: 'empty', sources: [], hasStagedPreview: false, steamKeySaved: null }],
  ['read_library', { status: { state: 'empty', failures: [] }, snapshot: null }],
  ['manual_backup_status', { ...health, entries: list.entries.length, revision: '3' }]
])
const calls = []
const errors = []
const browser = await launchQuiet(chromium, { channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run'] })
try {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block', reducedMotion: 'reduce',
    viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const { origin: source, pathname } = new URL(route.request().url())
    if (source !== origin || !files.has(pathname) || route.request().method() !== 'GET') {
      errors.push('拦截非白名单请求')
      return route.abort()
    }
    return route.fulfill({ contentType: mime[extname(pathname)], body: files.get(pathname),
      headers: pathname === '/index.html' ? { 'Content-Security-Policy': csp } : {} })
  })
  await page.exposeFunction('offlineRead', (cmd, args) => {
    calls.push(cmd)
    if (cmd === 'platform_steam_key' && args?.action === 'status' && Object.keys(args).length === 1) {
      return { steamKeySaved: true }
    }
    if (!replies.has(cmd) || !args || Object.keys(args).length) {
      errors.push('拦截非预期宿主调用')
      throw new Error('Unexpected call')
    }
    return replies.get(cmd)
  })
  await page.addInitScript(installDuelMeter)
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = { invoke: window.offlineRead }
    window.musicTracks = []
    window.Audio = class extends Audio {
      constructor() { super(); window.musicTracks.push(this) }
    }
    window.cspErrors = []
    document.addEventListener('securitypolicyviolation', e => window.cspErrors.push(e.effectiveDirective))
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = (name, scope) => readerClick(page, name, scope)
  const text = () => page.locator('body').innerText()
  const waitStill = async index => {
    const stage = topics[index]
    const still = page.locator('.topic-image img[data-still="' + stage.assets.background + '"]')
    await still.waitFor()
    assert.deepEqual(await still.evaluate(async img => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    }), [2560, 1440], stage.title)
  }
  const stop = () => page.waitForFunction(() => !document.querySelector('[data-passage],[data-crossing]'))
  await page.goto(origin + '/index.html')
  await checkSelection(page, '01')
  await checkOverview(page)
  assert.equal(await page.locator('.gate-choices,.gate-veil').count(), 0)
  const thumbs = await page.locator('.frames .topic-thumb img').evaluateAll(imgs =>
    Promise.all(imgs.map(async img => { await img.decode(); return [img.naturalWidth, img.naturalHeight] })))
  assert.deepEqual(thumbs, months.map(() => [384, 216]))

  for (const [i, code] of months.entries()) {
    await filmFrame(page, code).hover()
    await checkSelection(page, code)
    assert.equal(await page.locator('.sun-dial').getAttribute('data-seal'), String(i + 1))
    assert.equal(await page.locator('.sun-dial .seal-light').count(), 1)
    const art = await page.locator('.year-window image').getAttribute('href')
    assert.equal(art, './media/topic-' + topics[i].id + '.webp')
    await openMonth(page, code)
    await waitStill(i)
    assert.equal(await page.locator('.topic-image img').first().getAttribute('src'), art)
    assert.equal(await page.locator('[data-crossing],[data-passage]').count(), 0)
    await page.keyboard.press('Escape')
    await checkSelection(page, code)
    assert(await filmFrame(page, code).evaluate(el => el === document.activeElement))
  }

  // 开着动效跳月，光标留在原先的一月位置。返回不应重新选中一月。
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('.book[data-motion=on]').waitFor()
  await filmFrame(page, '01').hover()
  const portal = page.locator('button.portal-entry')
  const focused = () => page.waitForFunction(() =>
    Number(getComputedStyle(document.querySelector('.portal-reveal')).opacity) >= .9)
  await portal.hover()
  await focused()
  await portal.click()
  await page.locator('.chapter[data-period="2026-01"]').waitFor()
  await page.waitForFunction(() => document.documentElement.dataset.crossing === 'enter' &&
    document.getAnimations().some(a => a.animationName === 'inside-stone'))
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await waitStill(5)
  await page.keyboard.press('Escape')
  await checkSelection(page, '06')
  await stop()
  await checkSelection(page, '06')
  await page.setViewportSize({ width: 960, height: 600 })
  await openMonth(page, '11')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await waitStill(11)
  await stop()
  await page.locator('.midnight').waitFor()
  await click('按钟点回看')
  await page.locator('.stage-caption .stage-channels').getByRole('button', {name:'01',exact:true}).click()
  assert.match(await page.locator('.stage-caption').innerText(),/海湾阳伞挞/)
  await click('跳过')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 720 })
  await stop()
  await checkSelection(page, '12')
  assert.deepEqual(calls, ['read_demo'])
  console.log('Release 页面通过全年 12 组石门、胶片与 2K 月景匹配，门心点击、快速翻月、首尾边界与返回定位正确。')

  // 合成个人页只有三个非连续的月份。验证未知、90 分钟与显式零不会被演示污染。
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openMonth(page, '03')
  await click('月度主题')
  await click('10 月 · ' + topics[9].title)
  await waitStill(9)
  await page.keyboard.press('Escape')
  await checkSelection(page, '03')
  assert.equal(await page.locator('.sun-dial').getAttribute('data-seal'), '3')
  assert.equal(await page.locator('.sun-dial image').getAttribute('href'), './media/topic-' + topics[9].id + '.webp')
  await portal.click()
  await page.locator('.chapter[data-period="2026-03"]').waitFor()
  await waitStill(9)
  assert.equal(await page.locator('video').count(),0)
  assert.equal(await page.evaluate(() => window.musicTracks.length),0)
  await page.emulateMedia({ reducedMotion:'no-preference' })
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return v?.muted && v.loop && v.currentTime > 0 && v.videoWidth === 1920
  })
  await click('开启背景音乐')
  await page.waitForFunction(() => window.musicTracks.filter(t => t.currentTime > 0 && t.loop).length === 2)
  await click('开启触点音效')
  await click('水下拼刀')
  await page.locator('.duel-canvas[data-phase=locked][data-plate=ready]').waitFor()
  await page.locator('.duel-canvas[data-phase=splash]').waitFor()
  assert.deepEqual(await page.evaluate(() => window.duelMeter.inspect().map(x=>x[0])), ['draw','clash','drop'])
  await click('我的报告')
  // 到落水帧时，拔刀和刀击已自然结束。切页时仍在播放的水声必须被主动停止。
  await page.waitForFunction(() => window.musicTracks.every(t => t.paused) &&
    window.duelMeter.clips.every(c => c.ended || c.stopped))
  assert(await page.evaluate(() => window.duelMeter.clips.some(c => c.name === 'drop' && c.stopped)))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  console.log('Release 十月五轨、静音视频与十二月海湾阳伞挞通过，离开演示已释放声音。')
  await page.locator('.personal .frames button').first().waitFor()
  assert.equal(await page.locator('.personal .frames button').count(), 3)
  await click('平台与导入')
  const imports = page.getByRole('dialog')
  await imports.locator('[name="steamReplayFile"]').setInputFiles({
    name: 'offline-only.synthetic.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ kind: 'steamOfficialLive' }))
  })
  await imports.getByText(/文件不能发起联网请求/).waitFor()
  assert.deepEqual(calls.slice(4), ['platform_status'])
  await imports.getByRole('button', { name: '官方 Web API 直连（个人版）' }).click()
  await imports.getByText(/复用本机 Windows 凭据管理器/).waitFor()
  await imports.getByRole('button', {name:'用 Steam 登录', exact:true}).waitFor()
  assert.equal(await imports.locator('[name=steamId]').inputValue(), '')
  assert.equal(await imports.locator('[name=steamScope]').inputValue(), 'single')
  assert.equal(await imports.locator('[name=steamApiKey]').inputValue(), '')
  assert.equal(await imports.getByRole('checkbox', {checked:true}).count(), 0)
  await imports.getByRole('button', {name:'清除已存 Key', exact:true}).click()
  await imports.getByRole('button', {name:'保留 Key', exact:true}).click()
  assert.deepEqual(calls.slice(4), ['platform_status', 'platform_steam_key'])
  await page.keyboard.press('Escape')
  await imports.waitFor({ state: 'detached' })
  for (const [position, i] of [2, 7, 10].entries()) {
    await page.locator('.personal .frames button').nth(position).hover()
    await page.locator('.personal .sun-dial[data-seal="' + (i + 1) + '"]').waitFor()
    assert.equal(await page.locator('.personal .sun-dial image').getAttribute('href'), './media/topic-' + topics[i].id + '.webp')
  }
  assert.doesNotMatch(await text(), /594\s*小时|环星假日|纸牌高塔|年度足迹.*177/)
  await page.locator('.personal .frames button').first().hover()
  await portal.hover()
  await focused()
  await portal.click()
  await page.locator('.personal.chapter[data-period="2026-03"]').waitFor()
  await waitStill(2)
  assert.match(await text(), /三月信箱/)
  assert.doesNotMatch(await text(), /小时|分钟/)
  await page.keyboard.press('ArrowRight')
  await waitStill(7)
  assert.match(await text(), /1\s*小时\s*30\s*分钟/)
  await page.keyboard.press('ArrowRight')
  await waitStill(10)
  assert.match(await text(), /0\s*分钟/)
  await click('切回演示')
  await checkSelection(page, '01')
  await checkOverview(page)
  await openMonth(page, '03')
  await waitStill(2)
  assert.doesNotMatch(await text(), /三月信箱|纸月航行|十一月夜航/)
  assert.deepEqual(calls, ['read_demo', 'manual_list', 'read_library', 'manual_backup_status',
    'platform_status', 'platform_steam_key', 'read_demo'])
  const beforePlayback = [...calls]
  assert.deepEqual(await page.evaluate(() => window.cspErrors), [])
  assert.deepEqual(errors, [])
  console.log('合成个人档案与演示往返隔离通过。无外部请求、无写入、无 CSP 违规。IPC 为内存模拟。')

  // 真实时钟完整看一遍，不快进、不点下一章。与按键逐章测试互补。
  await page.keyboard.press('Escape')
  await checkSelection(page, '03')
  await page.setViewportSize({ width: 960, height: 600 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('.book[data-motion=on]').waitFor()
  const started = performance.now()
  await click('连续回顾')
  for (const [i, month] of months.entries()) {
    await page.locator('.chapter[data-period="2026-' + month + '"]').waitFor({ timeout: 18000 })
    await waitStill(i)
    await stop()
    const progress = await page.locator('[data-slot=tour] .tour-controls button span').innerText()
    assert.equal(progress.replace(/\s/g, ''), (i + 1) + '/12')
    assert.equal(await button('开启触点音效').getAttribute('aria-pressed'), 'false')
    assert(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 &&
      document.documentElement.scrollWidth <= innerWidth + 1), month + ' 月连续回顾溢出窗口')
    if (i % 3 === 2) console.log('连续回顾已自动进入 ' + month + ' 月')
  }
  const end = page.locator('.end-note')
  await end.waitFor({ timeout: 18000 })
  assert.match(await end.innerText(), /594\s*小时/)
  const elapsed = (performance.now() - started) / 1000
  assert(elapsed >= 107, '未按每章 9 秒完整播放')
  await click('年度总览')
  await stop()
  await checkSelection(page, '12')
  assert.deepEqual(calls, beforePlayback, '播放期间不应请求宿主')
  assert.deepEqual(await page.evaluate(() => window.cspErrors), [])
  assert.deepEqual(errors, [])
  console.log('Release 全年自动播放到终章，用时 ' + elapsed.toFixed(1) + ' 秒，返回保留十二月。')
} finally {
  await browser.close()
}
