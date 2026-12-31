// 只读现有全年演示。所有输入均发往临时无头页面，不构建、不保存截图或用户配置。
import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { checkOverview, checkSelection, filmFrame } from './check-annual.mjs'

const preview = new URL('../preview/', import.meta.url)
const entry = 'button.portal-entry'
const reveal = '.sun-dial .portal-reveal'
const crossing = '[data-crossing], [data-passage]'

// 从母版独立计算期望坐标，避免按钮和插画同时偏移却彼此对齐。
async function layout(page) {
  const { width, height } = page.viewportSize()
  const scale = Math.max(width / 1376, height / 768)
  const x = (width - 1376 * scale) / 2 + 909 * scale
  const y = (height - 768 * scale) / 2 + 289 * scale
  const box = await page.locator(entry).boundingBox()
  assert.ok(box && box.width > 0 && box.height > 0, '门心须有实际点击区域')
  const drift = Math.hypot(box.x + box.width / 2 - x, box.y + box.height / 2 - y)
  assert.ok(drift < 2, JSON.stringify({ width, height, x, y, box, drift }))
  const corners = [-.42, .42].flatMap(dx => [-.42, .42].map(dy => [x + box.width * dx, y + box.height * dy]))
  const metrics = await page.evaluate(({ entry, x, y, corners }) => {
    const svg = document.querySelector('.sun-dial[data-seal]')
    const eye = new DOMPoint(909, 289).matrixTransform(svg.getScreenCTM())
    const hit = (a, b) => !!document.elementFromPoint(a, b)?.closest(entry)
    return {
      aligned: Math.hypot(eye.x - x, eye.y - y) < 2,
      center: hit(x, y), corner: corners.some(point => hit(...point)),
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight
    }
  }, { entry, x, y, corners })
  assert.deepEqual(metrics, { aligned: true, center: true, corner: false, overflow: false }, width + 'px 门心配准与命中')
  return { center: [x, y], corners, drift }
}

async function selected(page, code) {
  await checkSelection(page, code)
  assert.equal(await page.locator('.sun-dial[data-seal]').getAttribute('data-seal'), String(Number(code)))
  const door = page.locator(entry)
  assert.equal(await door.count(), 1)
  assert.equal(await door.isEnabled(), true)
  assert.ok((await door.getAttribute('aria-label'))?.includes(code + ' 月'), '门心的读屏名称应跟随选月')
  const topic = await filmFrame(page, code).locator('[data-thumb]').getAttribute('data-thumb')
  assert.ok(topic)
  assert.equal(await page.locator('.sun-dial #dial-horizon').getAttribute('href'), './media/topic-' + topic + '.webp')
  return topic
}

// 在页面里按帧采样真实 CSS 结果。以指针事件为起点，不把 Playwright 进程间耗时算入 1100ms。
async function move(page, point, opening, reduced = false) {
  const trace = await page.evaluateHandle(({ reveal, opening }) => {
    const layer = document.querySelector(reveal)
    const opacity = () => Number(getComputedStyle(layer).opacity)
    const initial = opacity()
    const done = new Promise(resolve => {
      const timeout = setTimeout(() => resolve({ timeout: true }), 2500)
      document.addEventListener('pointermove', () => {
        const start = performance.now()
        let gradual = false
        function sample() {
          const value = opacity()
          const elapsed = performance.now() - start
          const animating = layer.getAnimations().length > 0
          if (value > 0 && value < .85) gradual = true
          if (elapsed >= 1100 || (!animating && (opening ? value >= .85 : value === 0))) {
            clearTimeout(timeout)
            resolve({ initial, value, elapsed, gradual, animating })
          } else requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      }, { once: true, capture: true })
    })
    return { done }
  }, { reveal, opening })
  try {
    await page.mouse.move(...point)
    const result = await trace.evaluate(state => state.done)
    const detail = (opening ? '渐清' : '复雾') + ' ' + JSON.stringify(result)
    assert.ok(!result.timeout && result.elapsed <= 1100, detail)
    assert.ok(opening ? result.initial === 0 && result.value >= .85 : result.initial >= .85 && result.value === 0, detail)
    assert.equal(result.gradual, !reduced, detail)
    assert.equal(result.animating, false, detail)
    return Math.round(result.elapsed)
  } finally {
    await trace.dispose()
  }
}

async function roundTrip(page, code, topic, activate, reduced = false) {
  await activate()
  await page.locator('.chapter[data-period="2026-' + code + '"][data-topic="' + topic + '"]').waitFor()
  if (reduced) assert.equal(await page.locator(crossing).count(), 0)
  await page.locator(crossing).waitFor({ state: 'detached' })
  await page.mouse.move(2, 2)
  await page.keyboard.press('Escape')
  await page.locator('.horizon.overview').waitFor()
  if (reduced) assert.equal(await page.locator(crossing).count(), 0)
  await page.locator(crossing).waitFor({ state: 'detached' })
  assert.equal(await selected(page, code), topic)
}

async function checkDesktop(page, width, height, code) {
  await page.setViewportSize({ width, height })
  await visitFixture(page, new URL('index.html', preview).href)
  await page.locator('.horizon.overview[data-motion=on]').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await checkOverview(page)
  await selected(page, '01')
  await filmFrame(page, code).hover()
  const topic = await selected(page, code)
  const { center, corners, drift } = await layout(page)
  // 椭圆外、包围矩形内的空白处不应响应悬停或点击。
  for (const corner of corners) {
    await page.mouse.move(...corner)
    assert.ok(await page.locator(reveal).evaluate(el => getComputedStyle(el).opacity === '0' && !el.getAnimations().length),
      '门外悬停不得触发渐清 ' + corner)
  }
  const outside = corners.at(-1)
  await page.mouse.click(...outside)
  await selected(page, code)
  const clear = await move(page, center, true)
  const fog = await move(page, outside, false)
  await roundTrip(page, code, topic, () => page.mouse.click(...center))
  console.log(width + '×' + height, code + ' 月', '门心偏差', drift.toFixed(2), 'px，渐清和复雾', clear, fog, 'ms')
}

async function checkWindowResize(page) {
  await page.setViewportSize({ width: 1280, height: 720 })
  await visitFixture(page, new URL('index.html', preview).href)
  await filmFrame(page, '10').hover()
  await selected(page, '10')
  // 在视频挂载的同一帧发出两个同名事件。只有窗口缩放可以取消穿门。
  const probe = await page.evaluateHandle(() => {
    const result = {}
    const observer = new MutationObserver(() => {
      const video = document.querySelector('.chapter[data-period="2026-10"] video')
      if (!video) return
      observer.disconnect()
      const root = document.documentElement
      result.before = root.dataset.crossing
      video.dispatchEvent(new Event('resize'))
      result.afterVideo = root.dataset.crossing
      window.dispatchEvent(new Event('resize'))
      result.afterWindow = root.hasAttribute('data-crossing')
    })
    observer.observe(document.querySelector('.book'), { childList: true, subtree: true })
    return result
  })
  try {
    await page.locator(entry).click()
    await page.locator('.chapter[data-period="2026-10"] video').waitFor({ state: 'attached' })
    assert.deepEqual(await probe.jsonValue(), { before: 'enter', afterVideo: 'enter', afterWindow: false })
  } finally {
    await probe.dispose()
  }
  console.log('十月视频尺寸变化保留穿门，窗口缩放立即取消转场')
}

async function checkFilmFallback(page) {
  await page.setViewportSize({ width: 1280, height: 720 })
  await visitFixture(page, new URL('index.html', preview).href)
  await filmFrame(page, '12').hover()
  await selected(page, '12')
  // 强制走无 View Transitions 的路径。在门内显影到一半时点击，同一渲染帧采集快照。
  await page.evaluate(() => {
    Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true })
  })
  await page.locator(entry).hover()
  const result = await page.evaluate(async () => {
    const original = document.querySelector('.sun-dial')
    for (const el of original.querySelectorAll('.portal-reveal,.near-mist')) {
      for (const track of el.getAnimations()) {
        if (track.transitionProperty !== 'opacity') continue
        track.currentTime = track.effect.getTiming().duration / 2
      }
    }
    const levels = node => ['.portal-reveal', '.near-mist'].map(s => Number(getComputedStyle(node.querySelector(s)).opacity))
    const before = levels(original)
    document.querySelector('.portal-entry').click()
    await new Promise(requestAnimationFrame)
    const layer = document.querySelector('[data-passage=enter]')
    const card = layer.querySelector('[data-film=expand]')
    return { before, after: levels(layer.querySelector('.sun-dial')), plates: card.querySelectorAll('[data-plate-still]').length,
      live: layer.querySelectorAll('button,video,.candle-wick,.chime-fire').length,
      duplicate: [...layer.querySelectorAll('[id]')].some(el => document.querySelectorAll('#' + CSS.escape(el.id)).length !== 1) }
  })
  assert.ok(result.before[0] > .05 && result.before[0] < .95)
  assert.deepEqual(result.after, result.before, '转场必须保留当前显影和雾的透明度')
  assert.deepEqual([result.plates, result.live, result.duplicate], [2, 0, false], '胶片与舞台都要保留静态阳伞挞')
  await page.locator(crossing).waitFor({ state: 'detached' })
  await page.keyboard.press('ArrowLeft')
  await page.locator('[data-passage=backward] [data-plate-still]').waitFor({ state: 'attached' })
  await page.locator(crossing).waitFor({ state: 'detached' })
  console.log('胶片转场通过，保留十二月静态修订、门心半显影与 SVG 标识隔离')
}

async function checkReduced(page) {
  await visitFixture(page, new URL('index.html', preview).href)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.horizon.overview[data-motion=off]').waitFor()
  await filmFrame(page, '08').hover()
  const topic = await selected(page, '08')
  const { center, corners } = await layout(page)
  await move(page, center, true, true)
  await move(page, corners[0], false, true)
  assert.equal(await page.locator('.sun-dial').evaluate(svg => svg.getAnimations({ subtree: true }).length), 0)
  // 用 Tab 实际抵达门心，不能由全局 Enter 的兜底导航代替按钮。
  for (let i = 0; i < 32 && !await page.locator(entry + ':focus-visible').count(); i++) {
    await page.keyboard.press('Tab')
  }
  assert.equal(await page.locator(entry + ':focus-visible').count(), 1, 'Tab 无法到达门心')
  assert.ok(await page.locator(reveal).evaluate(el => Number(getComputedStyle(el).opacity) >= .85))
  await roundTrip(page, '08', topic, () => page.keyboard.press('Enter'), true)
  console.log('减少动效、键盘聚焦、Enter 入章与 Esc 返回通过')
}

async function checkHidden(page) {
  await page.setViewportSize({ width: 390, height: 844 })
  await checkSelection(page, '08')
  assert.equal(await page.locator('.sun-dial:visible, button.portal-entry:visible').count(), 0, '窄窗不应显示门心')
  console.log('390px 窄窗隐藏门心，选月保持通过')
}

assert.ok(!process.env.PWDEBUG, '仅允许静默无头模式')
const browser = await launchQuiet(chromium, {
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const page = await browser.newPage({ offline: true, reducedMotion: 'no-preference', serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (!isFixtureAsset(request.url(), 'preview')) errors.push('请求超出只读预览范围')
  })
  await checkDesktop(page, 1280, 720, '03')
  await checkDesktop(page, 960, 600, '09')
  await checkDesktop(page, 2560, 1080, '12')
  await checkWindowResize(page)
  await checkFilmFallback(page)
  await checkReduced(page)
  await checkHidden(page)
  assert.deepEqual(errors, [])
  console.log('只读演示门心验收通过，无页面错误或外部请求')
} finally {
  await browser.close()
}
