import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdirSync, copyFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const output = resolve('.checks/screens')
mkdirSync(output, { recursive: true })
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, offline: true })
  page.setDefaultTimeout(4500)
  const errors = []
  const requests = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!r.url().startsWith('file:')) requests.push(r.url()) })
  const visit = kind => page.goto(pathToFileURL(resolve(kind, 'index.html')).href)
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
  assert.match(await text(), /8 月、9 月小计/)
  assert.match(await text(), /127\s*小时/)
  assert.equal(await page.locator('.frames button').count(), 2)
  assert.equal(await button('我的报告').count(), 0)
  assert.equal(await button('备份与恢复').count(), 0)
  await shot('A1')
  await button('合成演示').click()
  assert.match(await page.getByRole('dialog').innerText(), /账号连接尚未开放/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowRight')
  await button('典藏').click()
  await button('进入 09 月').waitFor()
  await shot('A2')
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
  await button('08 月').click()
  assert.equal(await skin.innerText(), '五塔传声')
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
  assert.equal(await skin.innerText(), '再贪一层')
  await skin.click()
  await button('恢复本月默认').click()
  await page.locator('[data-topic=autumn-rise]').waitFor()
  await button('查看全部').click()
  assert.equal(await page.locator('dialog[open] li').count(), 6)
  await button('关闭').click()
  await page.keyboard.press('Escape')
  await page.locator('.collector.overview').waitFor()
  await button('进入 09 月').waitFor()
  await page.keyboard.press('1')
  await button('减少动效').click()
  await page.locator('[data-motion="off"]').waitFor()
  await button('开启动效').click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('[data-motion="off"]').waitFor()
  await button('打开 08 月 · 重返深蓝').click()
  await page.locator('[data-topic=five-towers]').waitFor()
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
  await button('年度总览').click()
  for (const [width, height] of [[1280, 720], [960, 600], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await shot('A1-' + width)
    await button('进入 08 月').click()
    await shot('08-' + width)
    await button('年度总览').click()
  }
  // 缺图、缺字体的离线副本只用来检验静态回退，不改正常构建目录。
  mkdirSync('.checks/no-art', { recursive: true })
  for (const file of ['app.js', 'app.css', 'index.html']) {
    copyFileSync('preview/' + file, '.checks/no-art/' + file)
  }
  await visit('.checks/no-art')
  await button('进入 08 月').click()
  await page.locator('[data-topic=five-towers] .topic-art svg[data-vector=five-towers]').waitFor()
  await page.locator('.art img').waitFor({ state: 'detached' })
  assert.match(await text(), /16\s*项成就/)
  await button('09 月').click()
  assert.match(await text(), /游玩\s*12\s*天/)
  await visit('dist')
  await page.getByRole('alert').waitFor()
  assert.match(await text(), /无法读取桌面演示/)
  assert.doesNotMatch(await text(), /潮汐之外|127/)
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('离线浏览器预览、主题与月份、完整列表、快捷键、动效、视口及无宿主错误页通过。未调用真实 IPC。')
} finally {
  await browser.close()
}
