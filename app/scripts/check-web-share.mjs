// 仅验收已生成的只读预览。HTTPS 响应来自内存，不监听端口、不解析域名、不连接部署服务。
import { launchQuiet } from './quiet-edge.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { checkOverview, checkSelection, filmFrame, months, openMonth } from './check-annual.mjs'
import { selectReleaseTopicMedia, verifyReleaseTopicBytes } from './release-media.mjs'

const app = fileURLToPath(new URL('../', import.meta.url))
const preview = join(app, 'preview')
const root = join(app, '..')
const origin = 'https://annual.example.invalid'
// Workers Static Assets 默认忽略 Range 并返回整件。可另测将来为媒体单独提供 206 的路径。
const ranges = process.argv.includes('--byte-ranges')
const policy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'",
  "img-src 'self'", "font-src 'self'", "media-src 'self'", "connect-src 'none'",
  "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"
].join('; ')
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.ogg': 'audio/ogg'
}

// Windows 的 lstat 无法辨别所有类型的重解析点。按祖先到叶节点的顺序核对属性，禁止递归搜索。
function plainPaths(paths) {
  if (process.platform === 'win32') {
    execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      foreach ($p in ([Console]::In.ReadToEnd() | ConvertFrom-Json)) {
        if ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) { throw '禁止重解析路径' }
      }`], { input: JSON.stringify(paths), windowsHide: true })
  }
  for (const path of paths) {
    const stat = lstatSync(path)
    assert(stat.isDirectory() || (stat.isFile() && stat.nlink === 1), '仅接受普通目录与无链接的文件')
  }
}

function snapshot() {
  const ancestors = [root]
  while (dirname(ancestors[0]) !== ancestors[0]) ancestors.unshift(dirname(ancestors[0]))
  const art = join(app, 'demo-art.json')
  const manifest = join(root, 'manifests', 'assets.json')
  plainPaths([...ancestors, app, preview, join(preview, 'media'), art, dirname(manifest), manifest])
  const demo = JSON.parse(readFileSync(art, 'utf8'))
  const topics = selectReleaseTopicMedia(JSON.parse(readFileSync(manifest, 'utf8')))
  const entries = new Map(['index.html', 'app.js', 'app.css'].map(name => [name, null]))
  for (const [name, item] of Object.entries(demo)) {
    assert(/^(?:[a-z0-9-]+\.(?:webp|woff2)|OFL\.txt)$/.test(name))
    entries.set('media/' + name, item)
  }
  for (const item of topics) entries.set(item.mediaPath, item)
  assert.equal(entries.size, 82, '普通版应有 3 个入口、36 项演示文件、43 项获批月景及原声音视频')
  const names = [...entries.keys()]
  assert.deepEqual(readdirSync(preview).sort(), ['app.css', 'app.js', 'index.html', 'media'])
  assert.deepEqual(readdirSync(join(preview, 'media')).sort(), names.filter(n => n.startsWith('media/')).map(n => n.slice(6)).sort())
  plainPaths(names.map(name => join(preview, name)))
  const files = new Map()
  for (const [name, item] of entries) {
    const bytes = readFileSync(join(preview, name))
    assert(bytes.length > 0 && mime[extname(name)], '空文件或不支持的类型 ' + name)
    if (item?.mediaPath) verifyReleaseTopicBytes(item, bytes)
    else if (item) assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256, name)
    files.set(name, bytes)
  }
  const js = files.get('app.js').toString('utf8')
  assert(js.includes('浏览器预览') && /\bmode:"synthetic"/.test(js), '缺少只读演示入口或合成快照')
  assert(!/__TAURI_INTERNALS__|local_diagnostics|__GO_LOCAL_DIAGNOSTICS__|manual_apply|platform_apply|platform_preview|manual_restore|__archiveHarness/.test(js),
    '分享页含桌面命令或测试入口')
  const [largest, body] = [...files].sort((a, b) => b[1].length - a[1].length)[0]
  const total = [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0)
  console.log(`静态文件 ${files.size} 个，含 media/ 下 ${files.size - 3} 个，共 ${total} B，最大单件 ${largest} · ${body.length} B`)
  return files
}

// Chromium 音视频只需要单段字节范围。支持起止、开放末尾及后缀，越界或多段请求一律返回 416。
function mediaRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || !(match[1] || match[2])) return
  const [, left, right] = match
  if (![Number(left), Number(right)].every(Number.isSafeInteger)) return
  const start = left ? Number(left) : Math.max(0, size - Number(right))
  const end = left && right ? Math.min(size - 1, Number(right)) : size - 1
  if (start <= end) return [start, end]
}

function response(name, body, range) {
  const ext = extname(name)
  const headers = {
    'content-security-policy': policy, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
    'content-type': mime[ext], 'content-length': String(body.length)
  }
  if (ranges && (ext === '.mp4' || ext === '.ogg')) {
    headers['accept-ranges'] = 'bytes'
    if (range !== undefined) {
      const span = mediaRange(range, body.length)
      if (!span) {
        headers['content-range'] = 'bytes */' + body.length
        headers['content-length'] = '0'
        return { status: 416, headers, body: Buffer.alloc(0) }
      }
      const [start, end] = span
      headers['content-range'] = `bytes ${start}-${end}/${body.length}`
      headers['content-length'] = String(end - start + 1)
      return { status: 206, headers, body: body.subarray(start, end + 1) }
    }
  }
  return { status: 200, headers, body }
}

function observePage() {
  const probe = window.shareProbe = { faults: [], transitions: [], mutedVideo: false }
  document.addEventListener('securitypolicyviolation', e => probe.faults.push('CSP ' + e.effectiveDirective))
  // 包括未插入 DOM 的 Audio 实例和 Web Audio。静音开关不能掩盖应用自动启动音轨。
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function (...args) {
    if (this instanceof HTMLAudioElement || !this.muted) probe.faults.push('脚本自动请求有声播放')
    return play.apply(this, args)
  }
  document.addEventListener('playing', ({ target }) => {
    if (target instanceof HTMLVideoElement && target.muted && target.loop) probe.mutedVideo = true
    else probe.faults.push('意外媒体自动播放')
  }, true)
  window.AudioContext = class extends AudioContext {
    constructor(...args) {
      super(...args)
      const inspect = () => { if (this.state === 'running') probe.faults.push('Web Audio 已自动开启') }
      inspect()
      this.addEventListener('statechange', inspect)
    }
  }
  // 用页面内实际插入并开始动画的图层记账，避免跨进程快照错过短转场。
  new MutationObserver(() => {
    const root = document.documentElement
    if (root?.dataset.gate === 'dial' && root.dataset.crossing) probe.transitions.push('dial-' + root.dataset.crossing)
    const layer = document.querySelector('[data-passage]')
    if (!layer) return
    const film = layer.querySelector('[data-film]')
    if (film && film.getAnimations().length && film.getBoundingClientRect().width > 0) {
      probe.transitions.push('film-' + film.dataset.film)
    } else if (layer.querySelector('img') && layer.getAnimations({ subtree: true }).length) {
      probe.transitions.push(layer.dataset.passage)
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-crossing', 'data-film'] })
}

async function checkReadOnly(page) {
  assert.equal(page.url(), origin + '/')
  assert.equal(await page.locator('.personal,.my-report,.save-hint,form,input[type=file],iframe,a[href],audio,.tour-controls').count(), 0)
  assert.equal(await page.getByRole('button', {
    name: /我的报告|手动补录|备份与恢复|平台与导入|管理记录|个人档案|官方直连|生成内存预览|确认写入/, includeHidden: true
  }).count(), 0)
  assert.deepEqual(await page.locator('.listening button').evaluateAll(buttons =>
    buttons.map(el => [el.getAttribute('aria-label'), el.getAttribute('aria-pressed')])),
  [['开启背景音乐', 'false'], ['开启触点音效', 'false']])
  assert(await page.evaluate(() => window.top === window && isSecureContext && !navigator.onLine &&
    !('__TAURI_INTERNALS__' in window) && !localStorage.length && !sessionStorage.length &&
    document.documentElement.scrollWidth <= innerWidth + 1), '顶层只读、离线、无持久状态或横向布局检查失败')
}

async function exercise(page) {
  const button = name => page.getByRole('button', { name, exact: true })
  const complete = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await page.waitForFunction(() => !document.querySelector('[data-crossing],[data-passage]'))
  }
  const still = async code => {
    const chapter = page.locator('.chapter[data-period="2026-' + code + '"]')
    await chapter.waitFor()
    assert.deepEqual(await chapter.locator('img[data-still]').evaluate(async img => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    }), [2560, 1440], code + ' 月 2K 底图')
    await complete()
    await checkReadOnly(page)
  }
  const back = async (code, click = false) => {
    await page.mouse.move(2, 2)
    if (click) await button('年度总览').click()
    else await page.keyboard.press('Escape')
    await checkSelection(page, code)
    await complete()
    assert(await filmFrame(page, code).evaluate(el => el === document.activeElement), '返回后胶片焦点不符')
  }
  const home = await page.goto(origin + '/')
  assert.equal(home.status(), 200)
  assert.equal(home.headers()['content-security-policy'], policy)
  await page.locator('.horizon.overview[data-motion=on]').waitFor()
  await checkOverview(page)
  await checkSelection(page, '01')
  await checkReadOnly(page)
  assert.deepEqual(await page.locator('.frames .topic-thumb img').evaluateAll(nodes =>
    Promise.all(nodes.map(async img => { await img.decode(); return [img.naturalWidth, img.naturalHeight] }))),
  months.map(() => [384, 216]))
  await button('合成演示').click()
  assert.match(await page.getByRole('dialog').innerText(), /浏览器预览.*虚构/)
  await page.keyboard.press('Escape')
  await filmFrame(page, '08').hover()
  await checkSelection(page, '08')
  await page.locator('.portal-entry').click()
  await still('08')
  await button('查看全部').click()
  assert.equal(await page.locator('dialog[open] li').count(), 9)
  await checkReadOnly(page)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowRight')
  await still('09')
  await page.keyboard.press('ArrowLeft')
  await still('08')
  await back('08')
  await page.evaluate(() => Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true }))
  await checkOverview(page)
  await openMonth(page, '10')
  await still('10')
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video?.muted && video.loop && video.videoWidth === 1920 && video.currentTime > .1
  })
  await back('10', true)
  const events = await page.evaluate(() => [...new Set(window.shareProbe.transitions)])
  console.log('已观测动效', events.join('、'))
  const expected = ['dial-enter', 'forward', 'backward', 'dial-return', 'film-expand', 'film-land']
  const missing = expected.filter(name => !events.includes(name))

  await page.evaluate(() => { delete document.startViewTransition })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.horizon.overview[data-motion=off]').waitFor()
  for (const code of months) {
    const frame = filmFrame(page, code)
    const title = (await frame.getAttribute('aria-label')).split(' · ')[1]
    const topic = await frame.locator('[data-thumb]').getAttribute('data-thumb')
    await openMonth(page, code)
    await still(code)
    assert.equal(await page.locator('.chapter').getAttribute('data-topic'), topic)
    assert.equal(await page.locator('.chapter-copy h1').textContent(), title)
    assert.equal(await page.locator('.frames button[aria-current=true] .frame-code').innerText(), code + ' 月')
    assert.equal(await page.locator('video').count(), 0)
    await back(code)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await checkSelection(page, '12')
  assert.equal(await page.locator('.portal-entry:visible,.sun-dial:visible').count(), 0)
  await checkReadOnly(page)
  await openMonth(page, '08')
  await still('08')
  await back('08', true)
  console.log('合成首页、日晷进入、双向翻页、胶片回退、十二章及返回、390×844 小屏通过')
  assert.deepEqual(missing, [], '缺少预期动效')
}

assert(!process.env.PWDEBUG, '仅允许静默无头模式')
const files = snapshot()
assert(files.size <= 20_000 && [...files.values()].every(b => b.length <= 25 * 1024 ** 2))
const probe = Buffer.from([1, 2, 3, 4])
assert.equal(response('test.mp4', probe, 'bytes=1-2').status, ranges ? 206 : 200)
assert.deepEqual(response('test.mp4', probe, 'bytes=1-2').body, ranges ? probe.subarray(1, 3) : probe)
assert.equal(response('test.mp4', probe, 'bytes=5-10').status, ranges ? 416 : 200)
console.log(ranges ? '模拟媒体单段 Range' : '模拟静态托管整件响应')
const urls = new Map([...files.keys()].map(name => [origin + '/' + name, name]))
urls.set(origin + '/', 'index.html')
const faults = []
const served = new Set()
let ranged = 0
const browser = await launchQuiet(chromium, {
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']
})
try {
  const context = await browser.newContext({
    offline: true, serviceWorkers: 'block', acceptDownloads: false, viewport: { width: 1280, height: 720 },
    reducedMotion: 'no-preference'
  })
  await context.routeWebSocket(/.*/, socket => { faults.push('WebSocket 请求'); return socket.close() })
  await context.route(/.*/, async route => {
    const request = route.request()
    const name = urls.get(request.url())
    if (!name || request.method() !== 'GET' || (request.isNavigationRequest() && name !== 'index.html')) {
      faults.push('已拒绝非白名单请求或非 GET 请求')
      return route.abort('blockedbyclient')
    }
    const reply = response(name, files.get(name), request.headers().range)
    if (reply.status === 206) ranged++
    if (reply.status === 416) faults.push('不支持的媒体范围 ' + name)
    served.add(name)
    await route.fulfill(reply)
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  context.on('page', () => faults.push('额外窗口'))
  page.on('pageerror', error => faults.push('页面错误 ' + error.message))
  page.on('download', () => faults.push('意外下载'))
  await page.addInitScript(observePage)
  try {
    await exercise(page)
    assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })
    for (const file of ['app.js', 'app.css', 'media/outfit.woff2']) assert(served.has(file), file)
    assert(!served.has('media/collector.webp') && !served.has('media/bebas-neue.woff2'))
    assert(![...served].some(name => name.endsWith('.ogg')), '未开启声音时不应请求音轨')
  } finally {
    const probe = await page.evaluate(() => window.shareProbe).catch(() => null)
    if (probe) faults.push(...probe.faults)
    console.log(`本地命中 ${served.size} 个文件，206 响应 ${ranged} 次，静音循环视频${probe?.mutedVideo ? '已播放' : '未观测到播放'}`)
    if (faults.length) console.error('分享检查异常', [...new Set(faults)])
  }
  assert.deepEqual(faults, [])
  console.log('模拟同源 HTTPS 通过，未启用音乐与音效，无平台或桌面入口、第三方请求及 CSP 违规。未部署或联网。')
} finally {
  await browser.close()
}
