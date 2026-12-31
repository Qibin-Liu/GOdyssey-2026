import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import { strict as assert } from 'node:assert'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { checkOverview } from './check-annual.mjs'

process.chdir(import.meta.dirname + '/..')

const output = resolve('.checks/screens')
mkdirSync(output, { recursive: true })
const browser = await launchQuiet(chromium, {
  channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!isFixtureAsset(r.url())) errors.push('unexpected network') })
  const btn = name => page.getByRole('button', { name, exact: true })
  const click = (name, scope) => readerClick(page, name, scope)
  const modal = page.getByRole('dialog')
  const text = () => page.locator('body').innerText()
  const noTime = async () => assert.doesNotMatch(await text(), /小时|分钟|[0-9]\s*秒|时长小计|环星假日/)
  const onlyShare = async () => {
    await noTime()
    assert.doesNotMatch(await text(), /款游戏|月度主角|已证实游玩|秒|\d\s*[hms]\b/)
    assert.match(await text(), /平台占比 23%/)
  }
  const shot = async name => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(output, 'monthly-' + name + '.png'), animations: 'disabled', fullPage: true })
    const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('dialog[open],.ranking,.chapter-copy,.footprints')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => [el.className, el.scrollWidth, el.clientWidth]))
    assert.deepEqual(overflow, [], name + ' overflow ' + JSON.stringify(overflow))
  }
  const launch = async scenario => {
    await page.goto('about:blank')
    await visitFixture(page, pathToFileURL(resolve('.checks/manual/index.html')).href + '#' + scenario + '-fixture-only')
    await click('我的报告')
    await btn('进入 08 月').waitFor()
  }
  await launch('ratio')
  await onlyShare()
  await click('年度明细')
  assert.match(await modal.innerText(), /2026-12-09 平台游玩时间计算 · Asia\/Shanghai/)
  assert.equal(await page.locator('.ranking li').count(), 0)
  await page.keyboard.press('Escape')
  await click('进入 08 月')
  await onlyShare()
  await shot('share')
  await click('简版')
  await onlyShare()
  await click('查看全部')
  await noTime()
  await page.keyboard.press('Escape')
  await click('年度总览')
  await page.getByLabel('报告范围').selectOption('all')
  await onlyShare()
  await click('查看生涯明细')
  assert.match(await modal.innerText(), /2026-08 平台占比 23%/)
  await noTime()
  await launch('trophy')
  assert.match(await text(), /已证实游玩 0 款/)
  await click('进入 08 月')
  assert.match(await text(), /有解锁记录/)
  assert.doesNotMatch(await text(), /月度主角/)
  await click('查看全部')
  const detail = modal.locator('summary').first()
  await detail.focus()
  await page.keyboard.press('Enter')
  assert.match(await modal.innerText(), /2026-08-01T16:05:10Z/)
  await noTime()
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  assert.equal(await btn('查看全部').evaluate(b => b === document.activeElement), true)
  await launch('pending')
  await click('进入 08 月')
  await noTime()
  assert.match(await text(), /纸月航行/)
  assert.match(await text(), /已记录 1 款 · 已证实游玩 1 款/)
  assert.doesNotMatch(await text(), /月度主角|游玩 [0-9]+ 天/)
  await shot('trace')
  await click('年度总览')
  await click('连续回顾')
  await page.locator('.end-note').waitFor({ timeout: 14500 })
  await noTime()
  assert.match(await text(), /已证实游玩 1 款/)
  await launch('zero')
  await click('进入 08 月')
  assert.match(await text(), /已证实游玩 0 款 · 已知时长小计 0 分钟/)
  assert.doesNotMatch(await text(), /月度主角/)
  await launch('mix')
  await click('进入 08 月')
  assert.match(await text(), /已记录 2 款 · 已证实游玩 2 款 · 已知时长小计 5 小时/)
  await click('查看全部')
  assert.match(await modal.innerText(), /雨夜造船厂/)
  assert.doesNotMatch(await modal.innerText(), /0 分钟/)
  await modal.locator('.source-totals summary').click()
  assert.match(await modal.innerText(), /自定义甲 · PC · 已知时长小计 5 小时/)
  await modal.locator('summary').last().click()
  assert.match(await modal.innerText(), /2026-08-08/)
  await shot('mixed')
  for (const [width, height] of [[1280,720],[960,600],[390,844],[320,700]]) {
    await page.setViewportSize({ width, height })
    await launch('monthly')
    await shot('annual-' + width)
    await click('进入 08 月')
    await noTime()
    assert.match(await text(), /23\.0001%/)
    assert.match(await text(), /游玩\s*2\s*天/)
    await shot('full-' + width)
    const works = page.locator('.chronicle .gi-contributions li')
    assert.equal(await works.count(), 3)
    if (width >= 390) {
      assert.ok(await works.last().evaluate(el => {
        const bottom = el.getBoundingClientRect().bottom
        return bottom <= el.closest('article').getBoundingClientRect().bottom + .5 &&
          bottom <= document.querySelector('.reader-actions').getBoundingClientRect().top
      }), width + ' 长标题下第三款作品须同屏可读')
    } else {
      await works.last().scrollIntoViewIfNeeded()
      assert.ok(await works.last().evaluate(el => el.getBoundingClientRect().bottom <=
        document.querySelector('.reader-actions').getBoundingClientRect().top))
    }
    await click('简版')
    await shot('brief-' + width)
    assert.equal(await page.locator('.gi-contributions,.games').count(), 0)
    await click('查看全部')
    assert.equal(await modal.locator('li').count(), 3)
    assert.match(await modal.innerText(), /LettersFromTheSeaLettersFromTheSea/)
    assert.doesNotMatch(await modal.innerText(), /成就|解锁/)
    await modal.locator('summary').first().click()
    assert.match(await modal.innerText(), /2026-08-04、2026-08-13/)
    await shot('detail-' + width)
    await page.keyboard.press('Escape')
    await click('纯画面')
    assert.doesNotMatch(await text(), /十万盏灯|查看全部|游玩|23\.0001%/)
    await page.keyboard.press('Escape')
    await click('完整')
    await noTime()
    await click('切回演示')
    await checkOverview(page)
    assert.doesNotMatch(await text(), /十万盏灯/)
  }
  assert.deepEqual(errors, [])
  console.log('离线月报通过 · 六类合成档案 · 1280/960/390/320 · 完整/简版/纯画面 · 明细/生涯/回顾结束/演示隔离')
} finally {
  await browser.close()
}
