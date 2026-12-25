// 先在 app 下运行 node scripts/build-gate-art.mjs。只验收独立的合成审片页。
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkOverview, checkSelection, filmFrame, months, openMonth } from './check-annual.mjs'

delete process.env.PWDEBUG
const { chromium } = await import('playwright-core')
const browser = await chromium.launch({
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const viewport = { width: 1280, height: 720 }
  const url = pathToFileURL(resolve('.checks/gate-art/index.html'))
  const page = await browser.newPage({ offline: true, viewport, reducedMotion: 'no-preference' })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!r.url().startsWith(new URL('.', url).href)) errors.push('资源越界') })
  page.on('requestfailed', () => errors.push('资源读取失败'))
  const click = name => page.getByRole('button', { name, exact: true }).click()
  const quiet = () => page.waitForFunction(() => !document.querySelector('[data-crossing],[data-passage]'))
  const transition = (direction, name) => page.waitForFunction(([direction, name]) =>
    document.documentElement.dataset.crossing === direction &&
    document.getAnimations().some(a => a.animationName === name), [direction, name])
  await page.goto(url.href)
  await page.locator('.gate-choices').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await checkOverview(page)
  assert.equal(await page.locator('.my-report').count(), 0)
  assert.equal(await page.locator('.gate-choices [aria-pressed=true]').innerText(), '日晷')
  await click('日晷初稿')
  await page.locator('.gate-veil .seal-light').waitFor()
  assert.equal(await page.locator('.sun-dial').count(), 0)
  for (const [mode, animation] of [['日晷', 'inside-stone'], ['潮汐', 'tide-rise']]) {
    await click(mode)
    for (const code of months) {
      const frame = filmFrame(page, code)
      await frame.hover()
      await checkSelection(page, code)
      const veil = page.locator((mode === '日晷' ? '.sun-dial' : '.gate-veil') + '[data-seal="' + Number(code) + '"]')
      await veil.waitFor()
      assert.equal(await veil.locator('.seal-light').count(), mode === '日晷' ? 1 : 0)
      const thumb = await frame.locator('.topic-thumb img').getAttribute('src')
      assert.match(thumb, /-thumb\.webp$/)
      const src = thumb.replace(/-thumb\.webp$/, '.webp')
      assert.equal(await page.locator('.year-window image').getAttribute('href'), src)
      if (mode === '潮汐') assert.equal(await veil.locator('image').getAttribute('href'), src)
      await openMonth(page, code)
      await transition('enter', animation)
      await quiet()
      assert.equal(await page.locator('.sun-dial,.gate-veil,.gate-choices').count(), 0)
      await page.keyboard.press('Escape')
      await transition('return', animation)
      await quiet()
      await checkSelection(page, code)
    }
    console.log(mode, '12 章双向进入与返回通过')
  }
  await openMonth(page, '03')
  await transition('enter', 'tide-rise')
  await page.keyboard.press('Escape')
  await checkSelection(page, '03')
  await quiet()
  await checkOverview(page)
  for (const label of ['原版', '典藏']) {
    await click(label)
    assert.equal(await page.locator('.sun-dial,.gate-veil').count(), 0)
    await openMonth(page, '08')
    await page.locator('[data-passage=enter]').waitFor({ state: 'attached' })
    await quiet()
    await page.keyboard.press('Escape')
    await checkSelection(page, '08')
    await quiet()
  }
  await click('沉浸')
  await click('日晷')
  await page.setViewportSize({ width: 800, height: 670 })
  await openMonth(page, '10')
  assert.equal(await page.locator('[data-crossing]').count(), 0)
  await quiet()
  await page.keyboard.press('Escape')
  await checkSelection(page, '10')
  await quiet()
  await page.setViewportSize(viewport)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.overview[data-motion=off]').waitFor()
  assert.equal(await page.locator('.sun-dial').evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  await openMonth(page, '12')
  assert.equal(await page.locator('[data-crossing],[data-passage]').count(), 0)
  await page.keyboard.press('Escape')
  await checkSelection(page, '12')
  assert.deepEqual(errors, [])
  console.log('快速返回、原版、典藏、窄窗、减少动态、离线隔离通过')
} finally {
  await browser.close()
}
