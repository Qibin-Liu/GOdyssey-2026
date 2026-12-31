// 只访问合成的个人档案适配器，所有下载由无头浏览器接管。
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { launchQuiet, isFixtureAsset, visitFixture } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import { checkShareDownloads, downloadBytes } from './check-share-downloads.mjs'
import { auditDocumentAccessibility } from './a11y-dom-auditor.mjs'

process.chdir(import.meta.dirname + '/..')
const browser = await launchQuiet(chromium, {
  headless: true, chromiumSandbox: true, channel: 'msedge',
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce',
    acceptDownloads: true, offline: true, serviceWorkers: 'block'
  })
  page.setDefaultTimeout(8000)
  const faults = []
  page.on('pageerror', e => faults.push(e.message))
  page.on('request', req => { if (!isFixtureAsset(req.url())) faults.push('外部请求 ' + new URL(req.url()).protocol) })
  const button = name => page.getByRole('button', { name, exact: true })
  const tool = name => readerClick(page, name)
  const dialog = page.locator('dialog[open]')
  const esc = () => page.keyboard.press('Escape')
  const size = (width, height) => page.setViewportSize({ width, height })
  const capture = async name => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    const audit = await page.evaluate(auditDocumentAccessibility, {})
    assert.ok(audit.ok && audit.checkedControls > 0, name + ' · 对比度及 ARIA 检查 ' + JSON.stringify(audit.issues))
    if (!process.argv.includes('--samples')) return
    mkdirSync('.checks/yearbook-samples', { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: '.checks/yearbook-samples/' + name + '.png', animations: 'disabled' })
  }
  const fit = async () => {
    const layout = await dialog.evaluate(d => [d, ...d.querySelectorAll('.pub-content, .pub-settings, .pub-result, .gc-content')].every(el =>
      el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1))
    assert(layout, '对话框内容不可被横向截断')
  }
  await visitFixture(page, new URL('../.checks/manual/index.html#chronicle-fixture-only', import.meta.url).href)
  await button('我的报告').click()
  const season = page.locator('.personal .year-weather')
  await season.waitFor()
  await page.locator('.personal .sun-dial').waitFor()
  assert.equal(await season.getAttribute('data-season'), 'autumn')
  await page.waitForFunction(() => [...document.images].every(i => i.complete))
  await capture('year')
  const values = await page.locator('.sun-dial [data-activity]').evaluateAll(nodes =>
    nodes.map(el => [el.dataset.month, el.dataset.activity]))
  assert.deepEqual(values, [['1', '2'], ['3', '4'], ['7', '2'], ['9', '4'], ['11', '0']])
  assert.deepEqual(await page.locator('.personal-strip .rail-platform').evaluateAll(nodes =>
    nodes.map(e => [e.parentElement.dataset.monthKey, e.dataset.platform])),
    [['2026-01', 'xbox'], ['2026-07', 'psn'], ['2026-09', 'steam']])
  assert.equal(await season.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  await page.getByLabel('报告范围').selectOption('2025')
  await page.locator('[data-season=summer]').waitFor()
  assert.equal(await page.locator('.sun-dial [data-activity]').count(), 2)
  await page.getByLabel('报告范围').selectOption('2026')

  await tool('数据完整度')
  await dialog.getByRole('heading', { name: '数据完整度' }).waitFor()
  assert.equal(await dialog.locator('.gc-calendar button').count(), 12)
  assert.match(await dialog.innerText(), /已记录 5\s*\/\s*12 个月/)
  await capture('coverage')
  await dialog.getByRole('button', { name: /^补录 2026-02/ }).click()
  assert.equal(await dialog.getByLabel('记录月份').inputValue(), '2026-02')
  await esc()
  await tool('数据完整度')
  await page.getByLabel('完整度年份').selectOption('2025')
  await dialog.getByRole('button', { name: /^查看 2025-12/ }).click()
  await page.locator('.personal.chapter[data-period="2025-12"]').waitFor()
  await esc()
  await tool('生涯编年史')
  await dialog.getByRole('heading', { name: '生涯编年史' }).waitFor()
  assert.match(await dialog.innerText(), /最早有记录 · 2024-05/)
  assert.doesNotMatch(await dialog.innerText(), /SYNTHETIC_NOTE_PRIVATE/)
  await capture('career')
  await button('年度主角收藏墙').click()
  assert.equal(await dialog.locator('.gc-medal').count(), 3)
  await capture('heroes')
  await button('作品轨迹').click()
  await dialog.getByLabel('搜索作品名').fill('月光邮局')
  await capture('journey')
  await size(390, 844)
  await fit()
  await capture('mobile-journey')
  await esc()
  await size(1440, 900)
  await page.getByLabel('报告范围').selectOption('2026')
  await tool('分享我的年度回顾')
  const share = page.getByRole('dialog', { name: '脱敏分享设置与导出' })
  const preview = share.locator('.share-preview')
  await preview.waitFor()
  await share.getByRole('button', { name: '公开 · 不公开的港湾' }).click()
  await capture('share')
  if (process.argv.includes('--samples')) {
    // 同一个公开范围导出六份样例。精选默认隐去作品名，年度全册仍采用刚选好的范围。
    const save = async (name, suffix, expected) => {
      const result = await downloadBytes(page, share, name, expected)
      assert(!result.includes('SYNTHETIC_NOTE_PRIVATE') && !result.includes('不公开的港湾'))
      writeFileSync('.checks/yearbook-samples/2026-synthetic.' + suffix, result)
      return result
    }
    for (const [name, suffix] of [
      ['下载脱敏 JSON', 'v1.json'], ['导出离线网页', 'html'], ['导出分享长图', 'poster.png'], ['导出星盘纪念章', 'seal.png']
    ]) await save(name, suffix, /^godyssey-share-2026/)
    await button('精选瞬间').click()
    assert.equal(await share.getByRole('switch', { name: '公开作品名' }).getAttribute('aria-checked'), 'false')
    const card = await save('保存竖版图片', 'moments.png', /^godyssey-moments-2026\.png$/)
    assert.deepEqual([card.readUInt32BE(16), card.readUInt32BE(20)], [1080, 1920])
    await button('30 秒回放').click()
    const film = await save('保存离线回放', 'replay.html', /^godyssey-replay-2026\.html$/)
    assert.doesNotMatch(film.toString(), /月光邮局|萤火剧场|纸船航线|潮声列车|风过钟楼/)
    await button('竖版图片').click()
    await button('范围与年鉴').click()
    console.log('同一份脱敏报告已导出年度全册四种文件、隐名竖图与 30 秒回放。')
  }
  for (const [width, height] of [[960,600], [390,844], [320,640], [740,390]]) {
    await size(width, height)
    await fit()
    if (width === 390) await capture('mobile-share')
  }
  await size(1280, 800)
  const chip = (group, name) => share.getByRole('group', { name: group }).getByRole('button', { name, exact: true })
  await chip('公开月份', '1 月').click()
  await chip('公开月份', '3 月').click()
  await chip('公开平台', 'PSN').click()
  await chip('公开平台', 'Xbox').click()
  await share.getByLabel('游玩时长').uncheck()
  const disabledTime = JSON.parse((await downloadBytes(page, share, '下载脱敏 JSON', /\.json$/)).toString('utf8'))
  assert.deepEqual(disabledTime.duration, { kind: 'unknown' })
  assert.deepEqual(disabledTime.breakdown, [])
  await share.getByLabel('游玩时长').check()
  await chip('公开平台', 'Steam').click()
  assert.equal(await preview.count(), 0)
  assert(await button('下载脱敏 JSON').isDisabled())
  await chip('公开平台', 'Steam').click()
  await share.getByLabel('分享徽标文字').fill('2026-01-31')
  await share.locator('.pub-empty').waitFor()
  assert(await button('导出分享长图').isDisabled())
  await share.getByLabel('分享徽标文字').fill('年度分享')
  await button('预览脱敏分享页').click()
  await checkShareDownloads(page, share, {
    visible: '月光邮局', seconds: 90000,
    hidden: ['不公开的港湾', '萤火剧场', '纸船航线', '潮声列车', '风过钟楼', 'SYNTHETIC_NOTE_PRIVATE']
  })
  await esc()
  await share.getByRole('button', { name: '已隐藏 · 不公开的港湾' }).waitFor()
  await esc()
  await page.getByLabel('报告范围').selectOption('2024')
  await button('连续回顾').click()
  await page.locator('.personal .end-note').waitFor({ timeout: 18000 })
  assert.deepEqual(await page.locator('.finale-seal').evaluateAll(nodes => nodes.map(n => n.dataset.month)), ['5'])
  await capture('finale')
  assert.deepEqual(await page.context().storageState({ indexedDB: true }), { cookies: [], origins: [] })
  assert.deepEqual(faults, [])
  console.log('完整度跳月和补录、生涯轨迹与收藏墙、四种文件、分享裁剪、年度天气、胶片色与稀疏终章通过。')
} finally {
  await browser.close()
}
