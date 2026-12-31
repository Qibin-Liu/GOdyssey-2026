// 无头、静音、断网。只用内存个人宿主和年度合成样本，按实际请求检查轻量读图路径。
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import demo from '../demo-art.json' with { type: 'json' }
import { STRICT_WEB_CSP } from '../../web/worker/media-range-worker.mjs'
import { auditDocumentAccessibility } from './a11y-dom-auditor.mjs'
import { readerClick } from './check-reader-actions.mjs'
import { launchQuiet } from './quiet-edge.mjs'
import { loadReleaseTopicMedia } from './release-media.mjs'

process.chdir(import.meta.dirname + '/..')
const samples = process.argv.includes('--samples')
const out = '.checks/cinema-synthetic'
if (samples) mkdirSync(out, { recursive: true })

const files = loadReleaseTopicMedia()
for (const name of Object.keys(demo)) {
  if (/^[a-z0-9-]+\.(webp|woff2)$/.test(name)) files.set('media/' + name, readFileSync('demo-art/' + name))
}
const compiled = await build({
  entryPoints: ['tests/manual-preview.tsx'], format: 'iife', bundle: true, target: 'chrome105',
  define: { __READ_ONLY_WEB__: 'true', __DUEL_OPUS__: '[]' },
  outfile: 'app.js', write: false, minify: true, charset: 'utf8'
})
const css = ['app', 'manual/manual', 'experience/viewer', 'experience/dial', 'topics/stage',
  'topics/stage-fx', 'topics/ambient', 'topics/duel', 'topics/midnight', 'insights/insights', 'experience/cinema',
  'manual/archive', 'chronicle/chronicle', 'chronicle/crest', 'share/dialog', 'share/exports']
files.set('app.js', Buffer.from(compiled.outputFiles[0].contents))
files.set('app.css', Buffer.from(css.map(id => readFileSync('src/' + id + '.css', 'utf8')).join('\n')))
files.set('index.html', readFileSync('src/index.html'))
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', webp: 'image/webp',
  woff2: 'font/woff2', ogg: 'audio/ogg', mp4: 'video/mp4' }
const origin = 'https://cinema-fixture.invalid'
const browser = await launchQuiet(chromium, {
  headless: true, chromiumSandbox: true, channel: 'msedge',
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const context = await browser.newContext({
    offline: true, hasTouch: true, serviceWorkers: 'block', reducedMotion: 'no-preference',
    viewport: { width: 1366, height: 768 }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  const faults = [], requests = []
  let light = false
  page.on('pageerror', error => faults.push(error.message))
  page.on('console', msg => { if (msg.type() === 'error') faults.push(msg.text()) })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const name = url.pathname.slice(1)
    const body = files.get(name)
    if (url.origin !== origin || url.search || route.request().method() !== 'GET' || !body) {
      faults.push('未知请求 ' + name)
      return route.abort()
    }
    requests.push(name)
    if (light && name.startsWith('media/topic-') && !name.endsWith('-thumb.webp')) faults.push('轻量模式加载 ' + name)
    const headers = name === 'index.html' ? { 'Content-Security-Policy': STRICT_WEB_CSP } : {}
    return route.fulfill({ body, headers, contentType: types[name.split('.').at(-1)] })
  })
  await page.addInitScript(() => {
    window.clocks = []
    window.tracks = []
    window.AudioContext = class extends AudioContext {
      constructor(...args) { super(...args); window.clocks.push(this) }
    }
    window.Audio = class extends Audio {
      constructor(...args) { super(...args); this.muted = true; window.tracks.push(this) }
    }
  })

  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => readerClick(page, name)
  const wait = selector => page.locator(selector).first().waitFor()
  const settings = page.getByRole('dialog', { name: '回顾设置' })
  const progress = () => page.locator('.tour-controls progress').evaluate(el => el.value)
  const frame = code => page.locator('.frames button[data-month-key="2026-' + code + '"]')
  const size = (width, height) => page.setViewportSize({ width, height })
  const shot = async name => {
    if (samples) await page.screenshot({ path: out + '/' + name + '.png' })
  }
  const fit = async () => {
    await page.evaluate(() => document.fonts.ready)
    const selectors = '.reader-header,.tour-settings,.reader-actions,.reader-rail,.tour-dialog[open],.header-dialog[open]'
    const rows = await page.evaluate(selectors => [...document.querySelectorAll(selectors)]
      .filter(node => node.scrollWidth > node.clientWidth + 1 || node.getBoundingClientRect().right > innerWidth + 1)
      .map(node => [innerWidth, node.className, node.clientWidth, node.scrollWidth]), selectors)
    assert.deepEqual(rows, [])
    const overlap = await page.evaluate(() => {
      const targets = [...document.querySelectorAll('.reader-header button, .reader-actions button')]
        .filter(node => node.offsetWidth && !node.closest('dialog'))
      return targets.filter((a,i) => {
        const box = a.getBoundingClientRect()
        return targets.slice(i + 1).some(b => {
          const next = b.getBoundingClientRect()
          return Math.min(box.right, next.right) - Math.max(box.left, next.left) > 1 &&
            Math.min(box.bottom, next.bottom) - Math.max(box.top, next.top) > 1
        })
      }).map(node => [innerWidth, node.title, node.textContent])
    })
    assert.deepEqual(overlap, [])
    if (page.viewportSize().width >= 960) {
      assert.ok(await button('轻量模式').evaluate(node => {
        const range = document.createRange()
        range.selectNodeContents(node)
        return node.clientWidth >= node.scrollWidth && range.getBoundingClientRect().height < 26
      }), '轻量开关文字须在一行内完整可见')
    }
  }
  const idle = async () => {
    await page.waitForFunction(() => document.querySelector('.book')?.dataset.idle === 'true' &&
      ['.reader-header', '.reader-actions', '.reader-rail'].every(sel => {
        const style = getComputedStyle(document.querySelector(sel))
        return style.opacity === '0' && style.pointerEvents === 'none'
      }))
  }
  const awake = () => page.waitForFunction(() => getComputedStyle(document.querySelector('.reader-actions')).opacity === '1')
  const lightMode = async state => {
    const compact = page.viewportSize().width < 960
    if (compact) {
      await click('声画')
      await fit()
      await shot('light-settings-' + page.viewportSize().width)
    }
    if (!state) light = false
    await click('轻量模式')
    assert.equal(await button('轻量模式').getAttribute('aria-pressed'), String(state))
    if (compact) await page.keyboard.press('Escape')
    light = state
  }

  await page.goto(origin + '/index.html#topics-fixture-only')
  await wait('.gi-year')
  assert.equal(await button('轻量模式').getAttribute('aria-pressed'), 'false')
  assert.ok(requests.includes('media/topic-arcadia-open.webp'))
  assert.ok(!requests.some(item => /\.(mp4|ogg)$/.test(item)))
  await fit()
  await size(1440, 900)
  await fit()
  await shot('header-1440')
  await size(1366, 768)
  await click('开启背景音乐')
  await click('开启触点音效')
  await page.waitForFunction(() => window.clocks.length && window.tracks.length)
  await lightMode(true)
  await wait('.book[data-lightweight=true][data-motion=off]')
  await page.waitForFunction(() => window.clocks.every(clock => clock.state === 'closed') &&
    window.tracks.every(track => track.paused && !track.hasAttribute('src')))
  assert.equal(await page.locator('.listening').count(), 0)
  await frame('10').hover()
  await wait('.sun-dial[data-seal="10"]')
  assert.match(await page.locator('#dial-horizon').getAttribute('href'), /-thumb\.webp$/)
  await frame('10').click()
  await wait('[data-topic=ink-rain] img[data-still="theme.ink-rain.thumbnail"]')
  await page.locator('.primary-touch').click()
  await wait('.stage-caption')
  assert.equal(await page.locator('video,.duel-canvas').count(), 0)
  await click('跳过')
  await shot('light-ink')
  await page.locator('.topic-image img[data-still]').dispatchEvent('error')
  assert.equal(await page.locator('.topic-image img').count(), 0)
  assert.ok(await page.locator('.topic-image > svg').count())
  for (let index = 1; index <= 12; index++) {
    const code = String(index).padStart(2, '0')
    await frame(code).click()
    await wait('[data-period="2026-' + code + '"] img[data-still$=".thumbnail"]')
    assert.equal(await page.locator('video,.listening,.duel-canvas').count(), 0)
  }
  await click('月度主题')
  await page.locator('[data-choice=ink-rain]').click()
  await wait('[data-topic=ink-rain] img[data-still="theme.ink-rain.thumbnail"]')
  await click('月度主题')
  await click('恢复本月默认')
  await wait('[data-topic=twelve-chimes] img[data-still="theme.twelve-chimes.thumbnail"]')
  await click('年度总览')
  assert.deepEqual(faults, [])
  console.log('轻量模式已核验十二个月、日晷、手选主题、十月触点、主动停音与媒体请求')

  await click('连续回顾')
  await wait('.book[data-view=short][data-period="2026-01"]')
  await page.waitForFunction(() => document.querySelector('progress')?.value > .02)
  await click('暂停回顾')
  const pausedAt = await progress()
  for (const [width, height] of [[1366,768], [960,600], [978,620], [900,550], [470,740], [390,844], [350,700], [320,640]]) {
    await size(width, height)
    await wait(width >= 960 ? '.reader-header:not([data-compact])' : '.reader-header[data-compact]')
    await fit()
    if ([320,390,1366].includes(width)) await shot('control-' + width)
  }
  await click('回顾设置 · 每章 9 秒')
  await settings.waitFor()
  await fit()
  const audit = await page.evaluate(auditDocumentAccessibility, {})
  assert.ok(audit.ok, JSON.stringify(audit.issues).slice(0, 450))
  await shot('settings-320')
  await click('18 秒')
  assert.equal(await progress(), pausedAt)
  await page.keyboard.press('Escape')
  await button('继续回顾').waitFor()
  assert.ok(await button('回顾设置 · 每章 18 秒').evaluate(button => button === document.activeElement))
  await click('继续回顾')
  await idle()
  await shot('idle-320')
  assert.ok(await page.locator('.chapter-copy').evaluate(node => node.scrollHeight <= node.clientHeight + 1),
    '窄窗收起工具栏后，简版正文应使用释放的空间')
  await page.touchscreen.tap(150, 230)
  await awake()
  await idle()
  await page.mouse.move(88, 150)
  await awake()
  await idle()
  await page.keyboard.press('Tab')
  await awake()
  assert.ok(await page.evaluate(() => document.activeElement.matches('button:focus-visible')))
  await page.waitForTimeout(2600)
  assert.equal(await page.locator('.book[data-idle=true]').count(), 0)
  await click('回顾设置 · 每章 18 秒')
  assert.equal(await button('沉浸观影').getAttribute('aria-pressed'), 'true')
  await click('沉浸观影')
  await click('6 秒')
  await settings.getByRole('button', { name: '继续回顾' }).click()
  await click('下一章')
  await wait('[data-period="2026-02"]')
  const start = performance.now()
  await page.waitForTimeout(2700)
  assert.ok(await progress() > .30 && await progress() < .80)
  assert.equal(await page.locator('.book[data-idle=true]').count(), 0)
  await wait('[data-period="2026-03"]')
  const duration = performance.now() - start
  assert.ok(duration > 4900 && duration < 8200, String(duration))
  await click('纯画面')
  await wait('[data-view=raw]')
  await page.keyboard.press('Escape')
  await wait('[data-view=short]')
  await button('继续回顾').waitFor()
  await click('结束连续回顾')
  await click('年度总览')
  await lightMode(false)
  await wait('.book[data-motion=on]')
  await size(960,600)
  await wait('.reader-header:not([data-compact])')
  await fit()
  await button('开启背景音乐').waitFor()
  await button('开启触点音效').waitFor()
  await frame('10').click()
  await wait('[data-topic=ink-rain] img[data-still="theme.ink-rain.background"]')
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry =>
    entry.name.endsWith('topic-ink-rain-plate.webp')))
  assert.ok(requests.some(name => name.endsWith('.mp4')))
  const film = await page.locator('.topic-image video').elementHandle()
  await lightMode(true)
  await wait('img[data-still="theme.ink-rain.thumbnail"]')
  assert.equal(await page.locator('.topic-image video').count(), 0)
  assert.ok(await film.evaluate(video => video.paused && !video.hasAttribute('src')))
  await film.dispose()
  console.log('触控、鼠标和键盘唤回、焦点保持、暂停改速、纯画面与档位实测通过，6 秒档用时 ' + Math.round(duration) + ' ms')

  await click('年度总览')
  await size(1440, 900)
  await lightMode(false)
  await click('连续回顾')
  await wait('[data-period="2026-01"]')
  await click('回顾设置 · 每章 6 秒')
  await click('沉浸观影')
  await click('关闭')
  await frame('12').click()
  await wait('[data-period="2026-12"]')
  await click('继续回顾')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await button('继续回顾').waitFor()
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await wait('.book[data-motion=on]')
  await button('继续回顾').waitFor()
  await click('继续回顾')
  await idle()
  await shot('immersive-1440')
  await wait('.end-note')
  await awake()
  await fit()
  await shot('ending-1440')
  await click('再看一次')
  await wait('[data-period="2026-01"]')
  await click('结束连续回顾')
  console.log('原画动效下后台暂停、恢复、沉浸、终章、再看一次与 1440px 控件布局通过')

  // 重新载入后恢复默认。稀疏档案按实际月份推进，未知和已知零值均保持不变。
  light = false
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await wait('.book[data-motion=off]')
  await click('我的报告')
  await wait('.personal .reader-header')
  await fit()
  await shot('header-960')
  assert.equal(await button('轻量模式').getAttribute('aria-pressed'), 'false')
  assert.ok(await button('系统已减少动效').isDisabled())
  await lightMode(true)
  assert.equal(await page.locator('.frames button').count(), 3)
  await click('连续回顾')
  await wait('.personal[data-period="2026-03"]')
  assert.doesNotMatch(await page.locator('.reader-body').innerText(), /0 分钟/)
  const since = performance.now()
  await idle()
  assert.equal(await page.locator('.reader-header').evaluate(node => getComputedStyle(node).transitionDuration), '0s')
  await shot('idle-960')
  await wait('.personal[data-period="2026-08"]')
  const normal = performance.now() - since
  assert.ok(normal > 7950 && normal < 12000, String(normal))
  await page.mouse.move(42,62)
  await awake()
  await click('暂停回顾')
  await click('下一章')
  await wait('.personal[data-period="2026-11"]')
  assert.match(await page.locator('.reader-body').innerText(), /0 分钟/)
  assert.deepEqual(await context.storageState({ indexedDB: true }), { cookies: [], origins: [] })
  assert.deepEqual(faults, [])
  console.log('稀疏三月、八月、十一月，零与未知、低动效、默认 9 秒档、无持久化通过，首章用时 ' + Math.round(normal) + ' ms')
} finally {
  await browser.close()
}
