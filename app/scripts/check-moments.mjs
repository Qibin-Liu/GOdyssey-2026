// 只在内存构建这张合成校样。浏览器断网，桌面另存为使用模拟宿主，不读写 dist 或个人档案。
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { STRICT_WEB_CSP } from '../../web/worker/media-range-worker.mjs'
import { launchQuiet } from './quiet-edge.mjs'
import { readReleaseTopicManifest, verifyReleaseTopicBytes } from './release-media.mjs'
import { checkMovie } from './check-movie.mjs'
import { auditDocumentAccessibility } from './a11y-dom-auditor.mjs'
import { checkShareDownloads, downloadBytes } from './check-share-downloads.mjs'

process.chdir(import.meta.dirname + '/..')
const samples = process.argv.includes('--samples')
const out = '.checks/moments-synthetic'
if (samples) mkdirSync(out, { recursive: true })

const entry = `
import { render } from 'preact'
import { ShareDialog, LocalShareDialog } from './src/share/dialog.tsx'
import { example, sample } from './tests/manual-data.ts'
import { createBrowserStudioClient } from '../web/src/studio-client.ts'

const rows = [
  ['2025-04', '明信片', 'Steam', 45],
  ['2026-01', '风过钟楼', 'Xbox', 85],
  ['2026-03', '纸船航线', 'Switch', 720, 5],
  ['2026-03', '潮声列车', 'PSN', 90],
  ['2026-07', '萤火剧场', 'PSN', null],
  ['2026-09', '月光邮局', 'Steam', 1500, 11],
  ['2026-11', '风过钟楼', 'Xbox', 0]
]
const list = sample(rows.map(([date, title, source, minutes, days], i) =>
  example({ date, title, source, minutes, days, workId: title, id: 'mock' + i, note: 'PRIVATE_NOTE_NEVER_IN_EXPORT' })))
const mount = document.getElementById('app')
const props = { draft: {}, close: () => render(null, mount) }
if (location.hash === '#studio') {
  const studio = createBrowserStudioClient()
  studio.loadSyntheticSample()
  render(<div class="studio-shell"><div class="book" data-motion="off"/>
    <ShareDialog {...props} scopes={studio.getSummary().scopesByYear} project={studio.exportSanitizedShare} /></div>, mount)
} else {
  render(<div class="book personal" data-motion="on">
    <LocalShareDialog {...props} lightweight={location.hash === '#phone'} desktop={location.hash === '#desktop'} input={{ list }} /></div>, mount)
}
`
const result = await build({
  stdin: { contents: entry, loader: 'tsx', resolveDir: process.cwd() }, format: 'iife', bundle: true,
  jsx: 'automatic', jsxImportSource: 'preact', nodePaths: [process.cwd() + '/node_modules'],
  target: ['chrome105', 'safari16'], write: false, minify: true, charset: 'utf8'
})
const css = ['src/app.css', 'src/manual/manual.css', 'src/experience/viewer.css', 'src/topics/stage.css',
  'src/share/dialog.css', 'src/share/exports.css', '../web/src/web.css'].map(path => readFileSync(path, 'utf8')).join('\n')
const files = new Map([
  ['/index.html', readFileSync('src/index.html')],
  ['/app.js', Buffer.from(result.outputFiles[0].contents)],
  ['/app.css', Buffer.from(css)],
  ['/media/outfit.woff2', readFileSync('demo-art/outfit.woff2')]
])
for (const entry of readReleaseTopicManifest().filter(e => ['background', 'thumbnail'].includes(e.role))) {
  const bytes = readFileSync(entry.diskPath)
  verifyReleaseTopicBytes(entry, bytes)
  files.set('/' + entry.mediaPath, bytes)
}
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', webp: 'image/webp', woff2: 'font/woff2' }
const origin = 'https://moments-fixture.invalid'
const browser = await launchQuiet(chromium, {
  headless: true, chromiumSandbox: true, channel: 'msedge',
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 850 }, reducedMotion: 'no-preference',
    acceptDownloads: true, offline: true, serviceWorkers: 'block'
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const faults = []
  let noArt = false
  page.on('pageerror', e => faults.push(e.message))
  page.on('console', msg => { if (msg.type() === 'error' && !noArt) faults.push(msg.text()) })
  await page.addInitScript(() => {
    if (location.hash === '#unsupported') Object.defineProperty(window, 'VideoEncoder', { value: undefined })
    if (location.hash === '#busy') {
      window.VideoFrame ??= class {}
      window.VideoEncoder = class {
        static async isConfigSupported() { return { supported: true } }
        constructor() { throw new Error('模拟设备编码资源占用') }
      }
    }
    if (location.hash === '#phone') {
      window.systemCalls = []
      Object.defineProperty(navigator, 'canShare', { value: ({ files }) => files?.[0].type === 'image/png' })
      Object.defineProperty(navigator, 'share', { value: async data => {
        const file = data.files[0]
        window.systemCalls.push([Object.keys(data), data.files.length, file.name, file.type, file.size])
        if (window.cancelShare) throw new DOMException('Cancelled', 'AbortError')
        const current = document.querySelector('.mom-preview canvas').toDataURL('image/png').split(',')[1]
        const blob = await new Promise(resolve => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.readAsDataURL(file)
        })
        window.fileMatches = current === blob
      } })
    }
    const original = CanvasRenderingContext2D.prototype.fillText
    window.painted = []
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      if (this.canvas.closest('.mom-preview')) window.painted.push(String(args[0]))
      return original.apply(this, args)
    }
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const body = files.get(url.pathname)
    if (url.origin !== origin || url.search || route.request().method() !== 'GET' || !body) {
      faults.push('非白名单请求 ' + url.pathname)
      return route.abort()
    }
    if (noArt && url.pathname.endsWith('.webp')) return route.fulfill({ status: 404 })
    const headers = url.pathname === '/index.html' ? { 'Content-Security-Policy': STRICT_WEB_CSP } : {}
    return route.fulfill({ body, headers, contentType: types[url.pathname.split('.').at(-1)] })
  })
  const share = page.getByRole('dialog', { name: '脱敏分享设置与导出' })
  const button = name => page.getByRole('button', { name, exact: true })
  const card = page.locator('button.mom-stage canvas')
  const player = page.locator('.mom-preview')
  const pick = group => share.getByRole('group', { name: group })
  const titles = page.getByRole('switch', { name: '公开作品名' })
  const size = (width, height) => page.setViewportSize({ width, height })
  const sample = async name => {
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.querySelectorAll('dialog[open]')].flatMap(el => el.getAnimations().map(a => a.finished)))
    })
    const audit = await page.evaluate(auditDocumentAccessibility, {})
    assert.ok(audit.ok && audit.checkedControls > 0, name + ' · ' + JSON.stringify(audit.issues))
    if (samples) await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' })
  }
  const fit = async () => {
    const bad = await share.evaluate(root => [root, ...root.querySelectorAll(
      '.pub-scroll,.mom-studio,.mom-choices,.mom-preview,.mom-player,.pub-content,.pub-settings,.pub-result,.pub-actions'
    )].filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1)
      .map(el => [el.className, el.scrollWidth, el.clientWidth]))
    assert.deepEqual(bad, [])
    const overlap = await share.evaluate(root => {
      const top = root.querySelector('.pub-actions').getBoundingClientRect().top
      return ['.pub-content', '.pub-result', '.pub-settings'].filter(sel =>
        root.querySelector(sel).getBoundingClientRect().bottom > top + 1)
    })
    assert.deepEqual(overlap, [], '全册预览和设置不得覆盖导出按钮')
  }
  const open = async (hash = '') => {
    await page.goto(origin + '/index.html' + hash)
    await page.reload()
    await card.waitFor()
  }
  await open()
  assert.equal(await titles.getAttribute('aria-checked'), 'false')
  assert.match(await card.getAttribute('aria-label'), /01 月.*03 月.*09 月.*25 小时/)
  assert.doesNotMatch(await player.innerText(), /风过钟楼|纸船航线|月光邮局|PRIVATE_NOTE/)
  const paint = () => page.evaluate(() => window.painted.splice(0).join(' '))
  const anonymous = await paint()
  assert.match(anonymous, /25 小时/)
  assert.doesNotMatch(anonymous, /风过钟楼|纸船航线|月光邮局|PRIVATE_NOTE/)
  await sample('desktop')
  for (const [width, height] of [[960,600], [740,390], [320,640], [390,844], [360,740]]) {
    await size(width, height)
    await fit()
    if (width === 320 || width === 360) await sample('mobile-' + width)
  }
  const png = await downloadBytes(page, share, '保存竖版图片', /^godyssey-moments-2026\.png$/)
  assert.equal(png.readUInt32BE(16), 1080)
  assert.equal(png.readUInt32BE(20), 1920)
  assert.equal(await card.evaluate(c => c.toDataURL('image/png').split(',')[1]), png.toString('base64'))
  if (samples) writeFileSync(out + '/three-moments.png', png)
  await button('30 秒回放').click()
  const replay = () => downloadBytes(page, share, '保存离线回放', /^godyssey-replay-2026\.html$/)
  const film = await replay()
  if (samples) writeFileSync(out + '/replay.html', film)
  if (process.argv.includes('--video')) {
    const video = await checkMovie(page)
    if (samples) writeFileSync(out + '/replay.mp4', video)
  }
  await button('竖版图片').click()
  await button('放大查看图片').click()
  await page.getByRole('dialog', { name: '大图预览' }).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.mom-edit').click()
  await sample('picker')
  const choice = n => pick('精选月份').getByRole('button', { name: new RegExp('^' + n + ' 月') })
  await choice('07').click()
  await page.getByText('最多选三个月，先取消一个就能换。').waitFor()
  await choice('01').click()
  await choice('03').click()
  await choice('09').click()
  await page.getByText('请至少保留一个月。').waitFor()
  await choice('07').click()
  await choice('09').click()
  await choice('11').click()
  await button('查看这两幕').click()
  await card.waitFor()
  assert.match(await card.getAttribute('aria-label'), /07 月，1 款游戏。11 月，1 款游戏，已知时长小计 0 分钟/)
  await sample('unknown-zero')
  const knownZero = await paint()
  assert.match(knownZero, /0 分钟/)
  assert.doesNotMatch(knownZero, /萤火剧场|风过钟楼/)
  await titles.click()
  assert.match(await card.getAttribute('aria-label'), /萤火剧场.*风过钟楼/)
  await sample('names')
  assert.match(await paint(), /萤火剧场.*风过钟楼/)
  await button('30 秒回放').click()
  await fit()
  await sample('replay-mobile')
  assert.equal(await player.getAttribute('data-state'), 'ready')
  await button('播放').click()
  await button('暂停').click()
  assert.equal(await player.getAttribute('data-state'), 'paused')
  await button('从头看').click()
  await button('暂停').click()
  await paint()
  await titles.click()
  await button('保存离线回放').waitFor()
  assert.doesNotMatch(await paint(), /萤火剧场|风过钟楼/)
  const sparse = await replay()
  if (samples) writeFileSync(out + '/unknown-zero.html', sparse)
  assert.doesNotMatch(sparse.toString('utf8'), /萤火剧场|风过钟楼|月光邮局|PRIVATE_NOTE_NEVER_IN_EXPORT/)
  assert.match(sparse.toString('utf8'), /07 月，1 款游戏。11 月，1 款游戏，已知时长小计 0 分钟/)
  const html = film.toString('utf8')
  assert.doesNotMatch(html, /萤火剧场|风过钟楼|月光邮局|潮声列车|纸船航线|PRIVATE_NOTE_NEVER_IN_EXPORT|<audio|<video|<iframe|unsafe-inline|http(?:s)?:\/\//)
  assert.match(html, /script-src 'sha256-.*connect-src 'none'/)
  files.set('/film.html', film)
  await page.goto(origin + '/film.html')
  await page.locator('main[data-state=ready]').waitFor()
  assert.equal(await page.locator('img').count(), 7)
  await page.evaluate(() => Promise.all([...document.images].map(i => i.decode())))
  await sample('offline')
  await button('播放').click()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.notEqual(await page.locator('main').getAttribute('data-state'), 'playing')
  await button('从头看').click()
  const seek = async value => page.locator('input[type=range]').evaluate((bar, n) => {
    bar.value = n
    bar.dispatchEvent(new Event('input'))
  }, value)
  await seek(8)
  await button('暂停').click()
  await sample('offline-playing')
  assert.equal(await page.locator('main').getAttribute('data-state'), 'paused')
  await page.getByLabel('精简动效').check()
  await seek(11)
  assert.equal(await page.locator('img:visible').evaluate(image => image.style.transform), 'none')
  await seek(29.92)
  await button('继续').click()
  await page.locator('main[data-state=ended]').waitFor()
  await button('重看').click()
  await button('暂停').click()
  assert.equal(await page.locator('[data-clock]').innerText(), '00:00 / 00:30')
  if (process.argv.includes('--full-playback')) {
    await page.getByLabel('精简动效').uncheck()
    const start = performance.now()
    await button('从头看').click()
    await page.locator('main[data-state=ended]').waitFor({ timeout: 38000 })
    const seconds = (performance.now() - start) / 1000
    assert.ok(seconds >= 29.9 && seconds < 35, '真实播放时间偏差过大')
    assert.equal(await page.locator('[data-clock]').innerText(), '00:30 / 00:30')
    assert.equal(await page.locator('img:visible').getAttribute('data-shot'), '0')
    console.log('完整静音回放用时 ' + seconds.toFixed(2) + ' 秒')
  }
  await size(1280, 800)
  await open()
  await titles.click()
  await button('范围与年鉴').click()
  await fit()
  await sample('settings')
  await pick('公开月份').getByRole('button', { name: '1 月', exact: true }).click()
  await pick('公开月份').getByRole('button', { name: '3 月', exact: true }).click()
  await pick('公开平台').getByRole('button', { name: 'PSN', exact: true }).click()
  await pick('公开平台').getByRole('button', { name: 'Xbox', exact: true }).click()
  await card.waitFor()
  assert.equal(await titles.getAttribute('aria-checked'), 'false')
  assert.match(await card.getAttribute('aria-label'), /一个瞬间。09 月，1 款游戏，已知时长小计 25 小时，.*11 天/)
  await share.getByLabel('游玩时长').uncheck()
  await share.getByLabel('活跃天数').uncheck()
  assert.doesNotMatch(await card.getAttribute('aria-label'), /时长|分钟|小时|秒|天/)
  await share.getByLabel('游玩时长').check()
  await share.getByLabel('活跃天数').check()
  await checkShareDownloads(page, share, {
    visible: '月光邮局', seconds: 90000, hidden: ['PRIVATE_NOTE_NEVER_IN_EXPORT', '萤火剧场', '风过钟楼', '纸船航线', '潮声列车']
  })
  await share.getByLabel('分享年份').selectOption('2025')
  await card.waitFor()
  assert.match(await card.getAttribute('aria-label'), /2025 年.*04 月/)
  await share.getByLabel('分享年份').selectOption('2026')
  await card.waitFor()
  await button('精选瞬间').click()
  await sample('single')
  await titles.click()
  assert.match(await card.getAttribute('aria-label'), /月光邮局/)
  await pick('公开月份').getByRole('button', { name: '3 月', exact: true }).click()
  await card.waitFor()
  await choice('09').click()
  await pick('公开作品').getByRole('button', { name: '公开 · 纸船航线' }).click()
  assert.match(await player.innerText(), /请重新选择精选月份/)
  assert(await button('保存竖版图片').isDisabled())
  await choice('09').click()
  await card.waitFor()
  await titles.click()
  assert.doesNotMatch(await card.getAttribute('aria-label'), /纸船航线|潮声列车/)
  await size(320, 640)
  await button('范围与年鉴').click()
  await button('选择导出格式').click()
  assert(await button('下载脱敏 JSON').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1))
  await size(1280, 800)
  await open('#studio')
  await button('30 秒回放').click()
  assert(await share.getByLabel('精简动效').isChecked())
  assert(await share.getByLabel('精简动效').isDisabled())
  await sample('studio-replay')
  await page.locator('.book').evaluate(book => { book.dataset.motion = 'on' })
  assert(!await share.getByLabel('精简动效').isChecked())
  assert(!await share.getByLabel('精简动效').isDisabled())
  await size(320, 640)
  const backgrounds = new Set(readReleaseTopicManifest().filter(e => e.role === 'background').map(e => '/' + e.mediaPath))
  const art = []
  const track = req => { if (backgrounds.has(new URL(req.url()).pathname)) art.push(req.url()) }
  page.on('request', track)
  await open('#phone')
  await button('系统分享').waitFor()
  await sample('phone-share')
  await button('系统分享').click()
  await page.getByText('已交给系统分享。').waitFor()
  assert.equal(await page.evaluate(() => window.fileMatches), true)
  const [native] = await page.evaluate(() => window.systemCalls)
  assert.deepEqual(native.slice(0, 4), [['files'], 1, 'godyssey-moments-2026.png', 'image/png'])
  await titles.click()
  await page.evaluate(() => { window.cancelShare = true })
  await button('系统分享').click()
  await page.getByText('已取消分享。').waitFor()
  assert.notEqual(await page.evaluate(() => window.systemCalls[1][4]), native[4])
  await titles.click()
  await button('30 秒回放').click()
  assert.equal(await button('系统分享').count(), 0)
  page.off('request', track)
  assert.deepEqual(art, [], '轻量分享不得重新读取大幅原画')
  await size(1280, 800)
  await open('#desktop')
  await page.evaluate(() => {
    window.showSaveFilePicker = async options => ({
      createWritable: async () => ({
        write: async blob => { window.saved = [options.suggestedName, blob.type, blob.size] },
        close: async () => {}, abort: async () => {}
      })
    })
  })
  await button('保存竖版图片').click()
  await page.getByText('已保存所选文件。').waitFor()
  const [name, mime, length] = await page.evaluate(() => window.saved)
  assert.equal(name, 'godyssey-moments-2026.png')
  assert.equal(mime, 'image/png')
  assert.ok(length > 10000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await button('30 秒回放').click()
  assert(await share.getByLabel('精简动效').isDisabled())
  assert(await share.getByLabel('精简动效').isChecked())
  if (process.argv.includes('--video')) {
    await button('生成 MP4').click()
    await button('保存 MP4').waitFor({ timeout: 125000 })
    assert.equal(await button('系统分享').count(), 0)
    await button('保存 MP4').click()
    await page.getByText('已保存视频。').waitFor()
    const [name, mime, length] = await page.evaluate(() => window.saved)
    assert.equal(name, 'godyssey-replay-2026.mp4')
    assert.equal(mime, 'video/mp4')
    assert(length > 10000)
    await button('返回回放').click()
  }
  await page.evaluate(() => { window.showSaveFilePicker = async () => { throw new DOMException('cancel', 'AbortError') } })
  await button('保存离线回放').click()
  await page.getByText('已取消保存。').waitFor()
  await open('#unsupported')
  await button('30 秒回放').click()
  assert.equal(await button('生成 MP4').count(), 0)
  assert((await replay()).length > 1024)
  await open('#busy')
  await button('30 秒回放').click()
  await button('生成 MP4').click()
  await page.getByText('暂时无法生成 MP4').waitFor()
  assert.equal(await button('保存 MP4').count(), 0)
  await button('返回回放').click()
  assert((await replay()).length > 1024)
  noArt = true
  await open()
  await page.getByText(/缺失月景已用主题色代替/).waitFor()
  await sample('fallback')
  assert.deepEqual(faults, [])
  assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })
  console.log('静默合成验收通过 · 320px 至桌面、选月、脱敏、1080×1920、30 秒离线静音回放、原四种格式与模拟另存为。')
} finally {
  await browser.close()
}
