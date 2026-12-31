// 仅在重新构建并比对完全相同的单文件上验收。断网，静音，不打开玩家浏览器配置。
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { launchQuiet } from '../../app/scripts/quiet-edge.mjs'
import { topicMedia } from '../../app/src/media.ts'
import { checkStudioImports } from './check-studio-imports.mjs'
import { annualSettings, checkProject, projectOption } from './check-project.mjs'
import { downloadBytes } from '../../app/scripts/check-share-downloads.mjs'
import { checkOfflineShare } from './check-offline-share.mjs'
import { buildFriends } from './prepare-friends.mjs'

// 旧年份的单文件可以继续记录新年。只改测试页的时间，保留真实浏览器的时区换日行为。
async function checkNewYear(page) {
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const form = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: '保存记录' }) })
  const rows = [
    { month: '2027-01', title: '新年山风', device: 'PC', source: 'Steam', minutes: 20 },
    { month: '2026-12', title: '岁末繁星', device: 'PS5', source: 'PSN', minutes: 61 }
  ]
  await page.clock.setFixedTime(new Date('2026-12-31T16:00:01Z'))
  for (const [i, row] of rows.entries()) {
    if (i) await click('档案工具')
    await page.getByRole('button', { name: /手动补录/ }).click()
    const month = form.getByLabel('记录月份')
    if (i) await month.fill(row.month)
    else assert.equal(await month.inputValue(), row.month)
    await form.getByLabel('游戏名').fill(row.title)
    await form.getByLabel('设备').fill(row.device)
    await form.getByLabel('来源').fill(row.source)
    await form.getByLabel('小时').fill(String(Math.floor(row.minutes / 60)))
    await form.getByLabel('分钟').fill(String(row.minutes % 60))
    await form.getByLabel('备注').fill('CANARY_NOTE_' + i)
    await form.getByRole('button', { name: '保存记录' }).click()
    await form.waitFor({ state: 'detached' })
  }
  await click('导出脱敏分享')
  const dialog = await annualSettings(page)
  const select = dialog.getByLabel('分享年份')
  assert.deepEqual(await select.locator('option').allTextContents(), ['2027 年', '2026 年'])
  for (const [i, { month, title, minutes }] of rows.entries()) {
    const year = month.slice(0, 4)
    await select.selectOption(year)
    const data = await downloadBytes(page, dialog, '下载脱敏 JSON', new RegExp('^godyssey-share-' + year + '\\.v1\\.json$'))
    const report = JSON.parse(data)
    assert.deepEqual(report.months.map(m => m.key), [month])
    assert.equal(report.duration.seconds, minutes * 60)
    assert.equal(report.months[0].games[0].title, title)
    assert(!data.includes(rows[1 - i].title) && !data.includes('CANARY_'))
    await click('精选瞬间')
    const card = dialog.locator('.mom-stage canvas')
    const label = await card.getAttribute('aria-label')
    assert(label.includes(year) && !label.includes(rows[1 - i].month.slice(0, 4)) && !label.includes(title))
    const png = await downloadBytes(page, dialog, '保存竖版图片', new RegExp('^godyssey-moments-' + year + '\\.png$'))
    assert(png.equals(Buffer.from(await card.evaluate(c => c.toDataURL().split(',')[1]), 'base64')))
    await click('范围与年鉴')
  }
  await click('取消')
  await projectOption(page, '清空本页数据')
  await click('确认清空')
  console.log('跨年零点的默认月份、年底补录、两个年度的隐名竖图和脱敏 JSON 分别核对通过。')
}

const { values: { memory, video, sample }, positionals } = parseArgs({
  allowPositionals: true, options: { memory: { type: 'boolean' }, video: { type: 'boolean' }, sample: { type: 'string' } }
})
assert(positionals.length === 1 && positionals[0].endsWith('.html') && !positionals[0].startsWith('-'),
  '用法 node web/scripts/check-friends.mjs 朋友版.html [--memory] [--video [--sample 新文件.mp4]]')
if (sample !== undefined) {
  assert(video && sample.endsWith('.mp4') && !existsSync(sample), '样片要求启用 --video 并指定全新的 .mp4。')
}
const input = resolve(positionals[0])
const stat = lstatSync(input)
assert(stat.isFile() && stat.size < 20 * 1024 * 1024)
const expected = await buildFriends()
assert(readFileSync(input).equals(expected), '与本地独立构建不一致，已停止。')
console.log('单文件通过独立构建逐字节核对。')
const url = memory ? 'https://friends.example.invalid/' + encodeURIComponent('朋友 版 #.html')
  : pathToFileURL(realpathSync(input)).href
const { chromium } = createRequire(resolve(import.meta.dirname, '../../app/package.json'))('playwright-core')
const browser = await launchQuiet(chromium, {
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--no-first-run', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND']
})
const faults = []
let clip
try {
  const wide = { width: 1280, height: 760 }
  const context = await browser.newContext({
    offline: true, serviceWorkers: 'block', acceptDownloads: true,
    viewport: wide, reducedMotion: 'no-preference', timezoneId: 'Asia/Shanghai'
  })
  await context.routeWebSocket(/.*/, socket => { faults.push('WebSocket'); return socket.close() })
  const page = await context.newPage()
  page.setDefaultTimeout(16000)
  page.on('pageerror', e => faults.push(e.message.slice(0, 120)))
  const main = r => r.url() === url && r.resourceType() === 'document' && r.method() === 'GET' &&
    r.isNavigationRequest() && r.frame() === page.mainFrame()
  context.on('request', r => {
    if (!main(r) && !/^(?:blob:|data:)/.test(r.url())) faults.push('未知请求 ' + new URL(r.url()).protocol)
  })
  if (memory) {
    console.log('只在断网内存源提供这一个 HTML 文件，不验证 file:。')
    await context.route(/.*/, route => main(route.request())
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: expected }) : route.abort())
  }
  await page.exposeFunction('reportPolicy', directive => faults.push('CSP ' + directive))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => window.reportPolicy(e.effectiveDirective))
    // 记录实际开始播放的内嵌音轨。保留浏览器的原始 play() 和解码路径。
    const play = HTMLMediaElement.prototype.play
    window.audioTracks = []
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) this.addEventListener('playing', () => {
        if (this.currentSrc.startsWith('data:audio/mp4;base64,')) window.audioTracks.push(this)
      }, { once: true })
      return play.call(this)
    }
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const empty = page.getByRole('heading', { name: '从一款游戏开始' })
  const overview = page.locator('.horizon.overview')
  const start = button('生成我的报告')
  await page.goto(url)
  await overview.waitFor()
  const history = await page.evaluate(() => window.history.length)
  assert.equal(await page.locator('.frames button').count(), 12)
  assert.equal(await page.locator('.personal,form,input[type=file],iframe,a[href]').count(), 0)
  assert.equal(await page.evaluate(() => window.audioTracks.length), 0)
  const sizes = await page.evaluate(async () => {
    await document.fonts.ready
    const fonts = await document.fonts.load('16px Outfit')
    if (!fonts.length || !fonts.every(font => font.status === 'loaded')) throw new Error('内嵌字体加载失败')
    await Promise.all(Array.from(document.images, el => el.decode()))
    const sizes = {}
    const files = JSON.parse(document.querySelector('#media-pack').textContent)
    for (const [name, src] of Object.entries(files)) {
      if (!name.endsWith('.webp')) continue
      const image = new Image()
      image.src = src
      await image.decode()
      sizes[name] = [image.naturalWidth, image.naturalHeight]
    }
    return sizes
  })
  assert.equal(Object.keys(sizes).length, 58)
  for (const [key, src] of topicMedia) {
    if (key.endsWith('.background')) assert.deepEqual(sizes[src], key.includes('ink-rain') ? [2560, 1440] : [1440, 810], key)
    if (key.endsWith('.thumbnail')) assert.deepEqual(sizes[src], [384, 216], key)
  }
  for (const width of [1280, 960, 959, 390, 320]) {
    await page.setViewportSize({ width, height: width < 400 ? 568 : 760 })
    await page.locator(width < 960 ? '.reader-header[data-compact]' : '.reader-header:not([data-compact])').waitFor()
    assert.equal(await start.count(), 1)
    if (width < 960) assert.equal(await page.locator('.reader-range .cover-label').innerText(), '合成演示')
    assert(await start.evaluate(el => {
      const box = el.getBoundingClientRect()
      return !el.closest('dialog') && box.left >= 0 && box.right <= innerWidth && box.height >= 44 &&
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
    }), '制作入口须直接可见且文字完整，屏宽 ' + width)
  }
  await page.locator('.frames [data-month-key="2026-10"]').click()
  await page.locator('.chapter[data-period="2026-10"]').waitFor()
  await button('观赏').waitFor()
  await click('更多')
  await start.waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.header-dialog[open]').waitFor({ state: 'hidden' })
  await page.setViewportSize(wide)
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video?.muted && video.videoWidth === 1024 && video.currentTime > .08
  })
  await click('开启背景音乐')
  await page.waitForFunction(() => window.audioTracks.length >= 2 && window.audioTracks.every(a => a.currentTime > .05))
  await click('关闭背景音乐')
  await page.keyboard.press('Escape')
  await overview.waitFor()
  assert.deepEqual(faults, [])
  console.log('全年、58 张图片、字体、五档宽度、十月视频与两条混音轨道实播通过。')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 568 })
  await start.click()
  await empty.waitFor()
  assert.equal(page.url(), url)
  assert.equal(await button('保存工程').count(), 0)
  await page.setViewportSize(wide)
  await checkProject(page)
  await checkStudioImports(page)
  if (video) await page.emulateMedia({ reducedMotion: 'no-preference' })
  clip = await checkOfflineShare(page, { compact: true, video })
  await projectOption(page, '查看分享年报')
  await click('离开并清空')
  await overview.waitFor()
  assert(await start.evaluate(el => el === document.activeElement))
  await start.click()
  await empty.waitFor()
  assert.equal(await button('保存工程').count(), 0)
  assert.equal(await page.evaluate(() => window.history.length), history)
  await click('载入虚构示例')
  await button('开始我的报告').waitFor()
  await page.reload()
  await overview.waitFor()
  await page.clock.setFixedTime(new Date('2026-12-31T15:59:59Z'))
  await start.click()
  await empty.waitFor()
  assert.equal(await button('保存工程').count(), 0)
  await checkNewYear(page)
  await empty.waitFor()
  assert.equal(await page.evaluate(() => sessionStorage.length), 0)
  assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })
  assert.equal(page.url(), url)
  assert.deepEqual(faults, [])
  console.log('隐名竖图、七帧回放、清空、重开与刷新隔离通过。零外发请求，零 CSP 违规。')
} finally {
  await browser.close()
  if (faults.length) console.error(faults.slice(0, 8))
}
if (sample) {
  assert(clip?.length)
  writeFileSync(sample, clip, { flag: 'wx' })
  assert(readFileSync(sample).equals(clip))
  console.log('已保存虚构示例的隐名 MP4，共 ' + clip.length + ' 字节。')
}
