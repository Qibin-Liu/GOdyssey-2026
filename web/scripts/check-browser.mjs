// 只打开已经与独立构建逐字节比对的合成离线包。默认直接用 file:，不放宽文件访问。
// 禁用 file: 的隔离机可显式选 --memory 测交互。两种模式均不起服务，不改页面、资源或 CSP。
import assert from 'node:assert/strict'
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchQuiet } from '../../app/scripts/quiet-edge.mjs'
import { topicMedia } from '../../app/src/media.ts'
import { downloadBytes } from '../../app/scripts/check-share-downloads.mjs'
import { checkStudioImports } from './check-studio-imports.mjs'
import { checkProject, projectOption } from './check-project.mjs'
import { browserKit } from './prepare-browser.mjs'

const memory = process.argv[3] === '--memory'
assert(process.argv.length === (memory ? 4 : 3) && process.argv[2] && !process.argv[2].startsWith('-'),
  '请指定全新生成或刚解压的浏览器双击版目录。受管隔离机可在目录后加 --memory。')
const input = resolve(process.argv[2])
assert(lstatSync(input).isDirectory())
const root = realpathSync(input)
const expected = await browserKit()
const address = name => memory
  ? new URL(name, 'https://browser.example.invalid/' + encodeURIComponent('离线 验收 #') + '/').href
  : pathToFileURL(join(root, name)).href
const urls = new Map()
for (const folder of ['', 'media/']) {
  const entries = readdirSync(join(root, folder), { withFileTypes: true })
  if (!folder) assert(entries.some(e => e.isDirectory() && e.name === 'media'))
  for (const entry of entries) {
    if (!folder && entry.name === 'media') continue
    const name = folder + entry.name, path = join(root, name)
    assert(entry.isFile() && expected.has(name), '目录中有未知条目，停止验收。')
    assert(readFileSync(path).equals(expected.get(name)), '文件和当前完整构建不一致，停止验收。')
    urls.set(address(name), name)
  }
}
assert.equal(urls.size, expected.size)
console.log('合成浏览器版与独立构建逐字节相同，共 ' + urls.size + ' 个文件。')

const { chromium } = createRequire(resolve(import.meta.dirname, '../../app/package.json'))('playwright-core')
const browser = await launchQuiet(chromium, {
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']
})
const faults = []
try {
  const context = await browser.newContext({
    offline: true, serviceWorkers: 'block', acceptDownloads: true,
    viewport: { width: 1280, height: 760 }, reducedMotion: 'no-preference'
  })
  await context.routeWebSocket(/.*/, socket => { faults.push('WebSocket'); return socket.close() })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const index = address('index.html')
  const studio = address('studio.html')
  const start = index + '?synthetic#test'
  if (memory) {
    console.log('使用断网内存响应验收交互。此模式不验证 file: 双击打开。')
    const types = new Map([['.html', 'text/html; charset=utf-8'], ['.webp', 'image/webp'],
      ['.ogg', 'audio/ogg'], ['.m4a', 'audio/mp4'], ['.mp4', 'video/mp4']])
    await context.route(/.*/, route => {
      const request = route.request()
      const url = request.url()
      const name = urls.get(url === start.split('#')[0] || url === start ? index : url)
      const contentType = name && types.get(extname(name))
      if (request.method() !== 'GET' || !contentType) {
        faults.push('未知资源或请求方式')
        return route.abort()
      }
      return route.fulfill({ contentType, body: expected.get(name) })
    })
  }
  page.on('pageerror', e => faults.push(e.message.slice(0, 160)))
  context.on('request', req => {
    const u = req.url()
    if (!urls.has(u) && u !== start.split('#')[0] && u !== start && !/^(?:blob:|data:)/.test(u)) {
      faults.push('意外请求 ' + new URL(u).protocol)
    }
  })
  await page.exposeFunction('reportPolicy', directive => faults.push('CSP ' + directive))
  await page.addInitScript(() => document.addEventListener('securitypolicyviolation', event => window.reportPolicy(event.effectiveDirective)))
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const empty = page.getByRole('heading', { name: '从一款游戏开始' })
  await page.goto(start)
  await page.locator('.horizon.overview').waitFor()
  assert.equal(await page.locator('.frames button').count(), 12)
  assert.equal(await page.locator('.personal,form,input[type=file],iframe,a[href]').count(), 0)
  const images = [...expected.keys()].filter(name => name.endsWith('.webp'))
  const sizes = await page.evaluate(async names => {
    await document.fonts.ready
    const fonts = await document.fonts.load('16px Outfit')
    if (!fonts.length || !fonts.every(font => font.status === 'loaded')) throw new Error('内嵌字体加载失败')
    await Promise.all(Array.from(document.images, el => el.decode()))
    const sizes = {}
    for (const name of names) {
      const photo = new Image()
      photo.src = './' + name
      await photo.decode()
      sizes['./' + name] = [photo.naturalWidth, photo.naturalHeight]
    }
    return sizes
  }, images)
  for (const [key, src] of topicMedia) {
    if (key.endsWith('.background')) assert.deepEqual(sizes[src], [2560, 1440], key)
    if (key.endsWith('.thumbnail')) assert.deepEqual(sizes[src], [384, 216], key)
  }
  await page.locator('.frames [data-month-key="2026-10"]').click()
  await page.locator('.chapter[data-period="2026-10"]').waitFor()
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video?.muted && video.videoWidth === 1920 && video.currentTime > 0.08
  })
  // 浏览器进程始终静音。只在点击后检查同级媒体目录中的音轨是否能加载。
  await Promise.all([
    page.waitForResponse(response => /\/media\/topic-ink-rain-bgm\.(?:ogg|m4a)$/.test(response.url()) && response.ok()),
    click('开启背景音乐')
  ])
  await click('关闭背景音乐')
  await page.keyboard.press('Escape')
  await page.locator('.horizon.overview').waitFor()
  assert.deepEqual(faults, [])
  console.log('合成全年、' + images.length + ' 张图片、内嵌字体、十月视频与本机音轨加载通过。')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await click('生成我的报告')
  await page.waitForURL(studio)
  await empty.waitFor()
  assert.equal(page.url(), studio)
  await checkProject(page)
  await checkStudioImports(page)
  await click('载入虚构示例')
  // 同源模拟也要证明真的画了内嵌原图，防止静默走到纯色后备，或误用同目录的外部文件。
  await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.drawImage
    const painted = new Set()
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
      if (source instanceof HTMLImageElement && this.canvas.width === 1080) painted.add(source)
      return original.call(this, source, ...args)
    }
    window.endImageTrace = () => {
      CanvasRenderingContext2D.prototype.drawImage = original
      return [...painted].map(image => [image.src.startsWith('data:image/webp;base64,'), image.naturalWidth, image.naturalHeight])
    }
  })
  await click('导出脱敏分享')
  const dialog = page.getByRole('dialog', { name: '脱敏分享设置与导出' })
  const card = dialog.locator('button.mom-stage canvas')
  await card.waitFor()
  assert.equal(await dialog.getByRole('switch', { name: '公开作品名' }).getAttribute('aria-checked'), 'false')
  const picture = await downloadBytes(page, dialog, '保存竖版图片', /^godyssey-moments-2026\.png$/)
  assert.equal(picture.readUInt32BE(16), 1080)
  assert.equal(picture.readUInt32BE(20), 1920)
  assert(picture.equals(Buffer.from(await card.evaluate(c => c.toDataURL().split(',')[1]), 'base64')))
  await click('30 秒回放')
  const movie = (await downloadBytes(page, dialog, '保存离线回放', /^godyssey-replay-2026\.html$/)).toString('utf8')
  assert.equal((movie.match(/data:image\/jpeg;base64,/g) ?? []).length, 7)
  assert(!/星港回声|风与纸帆|冬夜旧电台|私人手记|file:\/|https?:\/\//.test(movie))
  const painted = await page.evaluate(() => window.endImageTrace())
  assert(painted.length >= 3)
  for (const frame of painted) assert.deepEqual(frame, [true, 2560, 1440])
  await click('取消')
  await projectOption(page, '查看分享年报')
  await click('离开并清空')
  await page.waitForURL(index)
  await page.locator('.horizon.overview').waitFor()
  await page.goBack()
  await empty.waitFor()
  assert.equal(page.url(), studio)
  assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })
  assert.deepEqual(faults, [])
  console.log((memory ? '内存模拟' : '本机文件') + '互跳、隐名竖图、七帧静音回放、清空和后退隔离通过。零外发请求，零 CSP 违规。')
} finally {
  await browser.close()
  if (faults.length) console.error(faults.slice(0, 8))
}
