import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdirSync, copyFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { checkReaderLayout } from './check-reader-layout.mjs'
import { annualTime, checkOverview, checkSelection, filmFrame, months, openMonth, visitFromIndex } from './check-annual.mjs'

process.chdir(import.meta.dirname + '/..')

const output = resolve('.checks/screens')
mkdirSync(output, { recursive: true })
const browser = await launchQuiet(chromium, {
  channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, offline: true })
  page.setDefaultTimeout(4500)
  const errors = []
  const requests = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!isFixtureAsset(r.url())) requests.push(r.url()) })
  const visit = kind => visitFixture(page, pathToFileURL(resolve(kind, 'index.html')).href)
  const button = name => page.getByRole('button', { name, exact: true })
  const text = () => page.locator('body').innerText()
  const assertNoOverflow = async () => {
    const bounds = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - innerWidth,
      y: document.documentElement.scrollHeight - innerHeight
    }))
    assert.equal(bounds.x, 0, JSON.stringify(bounds))
    if (page.viewportSize().width >= 960) assert.equal(bounds.y, 0, JSON.stringify(bounds))
  }
  async function shot(name) {
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.querySelectorAll('img')].filter(i => i.offsetWidth).map(i => i.decode()))
    })
    await page.screenshot({ path: resolve(output, name + '.png'), animations: 'disabled', fullPage: true })
    await assertNoOverflow()
  }

  await visit('preview')
  await page.locator('.horizon.overview').waitFor()
  await checkOverview(page)
  await checkSelection(page, '01')
  assert.ok(await button('上一个月').isDisabled())
  assert.equal(await button('我的报告').count(), 0)
  assert.equal(await button('备份与恢复').count(), 0)
  await shot('A1')
  await button('合成演示').click()
  assert.match(await page.getByRole('dialog').innerText(), /合成记录|虚构|合成数据/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowLeft')
  await checkSelection(page, '01')
  for (const code of months.slice(1, 9)) {
    await page.keyboard.press('ArrowRight')
    await checkSelection(page, code)
  }
  await checkOverview(page)
  await checkSelection(page, '09')
  await shot('overview-09')
  await button('进入 09 月').click()
  await page.locator('[data-topic=autumn-rise]').waitFor()
  assert.match(await text(), /9 月 3 日/)
  assert.match(await text(), /19\s*小时/)
  assert.match(await text(), /12\s*天/)
  assert.doesNotMatch(await text(), /成就|解锁/)
  await shot('09')
  const skin = button('月度主题')
  const original = await page.locator('.chapter-copy').innerText()
  await skin.click()
  await button('03 月 · 再贪一层').click()
  await page.locator('[data-topic=one-more-floor]').waitFor()
  assert.equal(await page.locator('.chapter-copy').innerText(), original)
  await filmFrame(page, '08').click()
  assert.equal(await skin.locator('span').textContent(), '五塔传声')
  assert.match(await text(), /94 天/)
  assert.match(await text(), /38\s*小时/)
  assert.match(await text(), /16\s*项成就/)
  await shot('08')
  await button('查看全部').click()
  assert.equal(await page.locator('dialog[open] li').count(), 9)
  await page.keyboard.press('ArrowRight')
  assert.match(await page.getByRole('dialog').innerText(), /86 小时/)
  await shot('08-list')
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'hidden' })
  await page.keyboard.press('ArrowRight')
  assert.equal(await skin.locator('span').textContent(), '再贪一层')
  await skin.click()
  await button('恢复本月默认').click()
  await page.locator('[data-topic=autumn-rise]').waitFor()
  await button('查看全部').click()
  assert.equal(await page.locator('dialog[open] li').count(), 6)
  await button('关闭').click()
  await page.keyboard.press('Escape')
  await page.locator('.horizon.overview').waitFor()
  await checkSelection(page, '09')
  await button('减少动效').click()
  await page.locator('[data-motion="off"]').waitFor()
  await button('开启动效').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('[data-motion="off"]').waitFor()
  await button('打开 08 月 · 重返深蓝').click()
  await page.locator('[data-topic=five-towers]').waitFor()
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
  await button('年度总览').click()
  await checkSelection(page, '08')
  // 逐张点击全年胶片，而非仅用主题选择器更换同一章的画面。
  for (const code of months) {
    const title = (await filmFrame(page, code).getAttribute('aria-label')).split(' · ')[1]
    await openMonth(page, code)
    assert.equal((await page.locator('.chapter-copy h1').textContent()).trim(), title)
    assert.equal((await page.locator('.frames button[aria-current="true"] .frame-code').innerText()).trim(), code + ' 月')
    assert.equal(await button('上一个月').isDisabled(), code === '01')
    assert.equal(await button('下一个月').isDisabled(), code === '12')
    assert.equal(await page.locator('[data-passage]').count(), 0)
    assert.ok((await page.locator('.chapter-copy .identity strong').textContent()).trim())
    await assertNoOverflow()
    await page.keyboard.press('Escape')
    await checkSelection(page, code)
    assert.ok(await filmFrame(page, code).evaluate(el => el === document.activeElement))
  }
  await page.keyboard.press('ArrowRight')
  await checkSelection(page, '12')
  await page.keyboard.press('ArrowLeft')
  await checkSelection(page, '11')
  await page.keyboard.press('ArrowRight')
  await checkSelection(page, '12')
  await visitFromIndex(page, '潮汐之外', '08', shot)
  await button('年度总览').click()
  await checkSelection(page, '08')
  await openMonth(page, '12')
  await page.keyboard.press('Escape')
  await checkSelection(page, '12')
  await button('进入 12 月').click()
  await page.keyboard.press('ArrowRight')
  await page.locator('.chapter[data-period="2026-12"]').waitFor()
  await button('年度总览').click()
  for (const [width, height] of [[1280, 720], [960, 600], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await checkSelection(page, '12')
    await shot('A1-' + width)
    await openMonth(page, '08')
    await shot('08-' + width)
    await button('年度总览').click()
    await checkSelection(page, '08')
    if (width === 390) await visitFromIndex(page, '小镇团圆饭', '12', shot)
    else await openMonth(page, '12')
    await shot('12-' + width)
    await button('年度总览').click()
    await checkSelection(page, '12')
  }
  await checkReaderLayout(page)
  await button('年度足迹').click()
  await page.locator('.gi-matrix').getByRole('button', { name: '潮汐之外，回看 8 月游玩', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await page.locator('.chapter[data-period="2026-08"]').waitFor()
  assert.equal(await page.locator('.chapter-copy .identity strong').textContent(), '《潮汐之外》')
  // 缺图、缺字体的离线副本只用来检验静态回退，不改正常构建目录。
  mkdirSync('.checks/no-art', { recursive: true })
  for (const file of ['app.js', 'app.css', 'index.html']) {
    copyFileSync('preview/' + file, '.checks/no-art/' + file)
  }
  await visit('.checks/no-art')
  await openMonth(page, '08')
  await page.locator('[data-topic=five-towers] .topic-art svg[data-vector=five-towers]').waitFor()
  await page.locator('.art img').waitFor({ state: 'detached' })
  assert.match(await text(), /16\s*项成就/)
  await filmFrame(page, '09').click()
  assert.match(await text(), /游玩\s*12\s*天/)
  await visit('dist')
  await page.getByRole('alert').waitFor()
  assert.match(await text(), /无法读取桌面演示/)
  assert.doesNotMatch(await text(), /潮汐之外|环星假日/)
  assert.doesNotMatch(await text(), annualTime)
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('全年 12 张胶片、年度足迹 29 款与 77 个月份入口、月份首尾、焦点、主题、列表、动效、视口与无宿主错误页通过。未调用真实 IPC。')
} finally {
  await browser.close()
}
