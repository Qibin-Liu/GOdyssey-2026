// 直接在内存中挂载编年史和合成档案，不依赖共享构建目录、宿主或玩家文件。
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { launchQuiet } from './quiet-edge.mjs'
import { auditDocumentAccessibility } from './a11y-dom-auditor.mjs'

process.chdir(import.meta.dirname + '/..')
const fixture = `
  import { render } from 'preact'
  import { ChroniclePanel } from './src/chronicle/panel.tsx'
  import { YearCrest } from './src/chronicle/crest.tsx'
  import { personalReport } from './src/manual/report.ts'
  import { sample, example, platform } from './tests/manual-data.ts'
  const entries = [
    ['2024-04', '月光邮局', 'Switch', 20],
    ['2025-03', '安静的站台', 'Steam', 55],
    ['2025-12', '月光邮局', 'Steam', 16],
    ['2026-01', '灯塔', 'Xbox', 14],
    ['2026-02', '灯塔', 'Steam', null],
    ['2026-03', '灯塔', 'Switch', 22],
    ['2026-05', '月光邮局', 'Xbox', 22],
    ['2026-09', '远岸灯塔', 'PSN', null],
    ['2026-11', '暖灯', 'PSN', 0]
  ].map(([date, title, source, minutes], i) => example({
    date, title, workId: title, id: 'f' + i, source, minutes, note: 'SYNTHETIC_NOTE_PRIVATE'
  }))
  const snapshot = platform.snapshot, source = snapshot.sources[0], full = snapshot.windows.full
  snapshot.windows.past = { ...full, from: '2025-08-01', until: '2025-09-01' }
  snapshot.windows.range = { ...full, grain: 'range', from: '2025-12-01', until: '2026-05-01' }
  snapshot.windows.trophy = { ...full, from: '2026-07-01', until: '2026-08-01' }
  source.platform = 'psn'
  source.completePlayWindows.push('past')
  source.games[0].play.push({ window: 'past', seconds: 0 })
  source.games.push({ id: 'r', title: '雾桥', play: [{window: 'range', activeDates: ['2025-12-04', '2026-04-02']}] },
    { id: 'p', title: '海潮', unlocks: [{ window: 'trophy', events: [{ id: 'q', kind: 'platinum' }] }] })
  const display = value => document.body.dataset.chosen = value
  const mode = window.scenario
  const library = ['main', 'crests'].includes(mode) ? platform : undefined
  let list = sample(entries)
  if (mode === 'single') list = sample(entries.slice(0, 1))
  if (mode === 'empty' || mode === 'readonly') list = sample([example({ date: undefined, precision: 'lifetime' })])
  if (mode === 'sparse') list = sample([example({ date: '2010-08', minutes: 0 }), example({ date: '2026-08', minutes: 0 })])
  if (mode === 'stress') list = sample([
    ...Array.from({ length: 57 }, (_, i) => example({
      title: 'A'.repeat(200), workId: 'SYNTHETIC_LINK', date: (1970 + i) + '-01', id: 'old' + i,
      minutes: i === 56 ? 4e13 : 3, source: i === 56 ? 'Xbox' : 'Steam', device: 'SYNTHETIC_DEVICE'
    })),
    example({ title: 'Z'.repeat(200), date: '2026-12', source: 'PSN', minutes: 4e13 }),
    ...Array.from({ length: 25 }, (_, i) => example({
      title: '远岸' + i, id: 'ep' + i, workId: 'ep' + i, date: '2026-10', source: 'Steam'
    }))
  ])
  if (mode === 'crests') list = sample([...entries,
    example({ title: 'SYNTHETIC_NAME', workId: 'SYNTHETIC_LINK', date: '2023-02', device: 'SYNTHETIC_DEVICE' })
  ])
  const report = personalReport(list, library)
  render(<div class="book">{mode === 'crests' ? report.years.map(y => <YearCrest key={y.key} year={y} />)
    : <ChroniclePanel section="career" year="2026" list={list} library={library} readOnly={mode === 'readonly'}
      report={report} close={() => display('closed')} openYear={display}
      jump={display} fill={display} manage={() => display('manage')} />}</div>, document.body)
`
const { outputFiles } = await build({
  stdin: { contents: fixture, resolveDir: process.cwd(), loader: 'tsx' },
  bundle: true, write: false, format: 'iife', target: 'chrome105', jsx: 'automatic', jsxImportSource: 'preact'
})
const css = ['src/app.css', 'src/manual/manual.css', 'src/experience/viewer.css', 'src/chronicle/chronicle.css',
  'src/chronicle/crest.css']
  .map(path => readFileSync(path, 'utf8')).join('\n')
  .replace('./media/outfit.woff2', 'data:font/woff2;base64,' + readFileSync('demo-art/outfit.woff2').toString('base64'))
const browser = await launchQuiet(chromium, {
  headless: true, chromiumSandbox: true, channel: 'msedge',
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
try {
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce', serviceWorkers: 'block', locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => errors.push('unexpected request ' + new URL(r.url()).protocol))
  const dialog = page.getByRole('dialog', { name: '生涯编年史' })
  const button = name => dialog.getByRole('button', { name, exact: true })
  const chosen = () => page.locator('body').getAttribute('data-chosen')
  const keyboard = async key => { await key.focus(); await key.press('Enter') }
  const mount = async scenario => {
    await page.setContent('<!doctype html><html lang="zh-CN"><body></body></html>')
    await page.addStyleTag({ content: css })
    await page.evaluate(s => { window.scenario = s }, scenario)
    await page.addScriptTag({ content: outputFiles[0].text })
    if (scenario !== 'crests') await dialog.waitFor()
    await page.evaluate(() => document.fonts.ready)
  }
  const verifyFit = async tab => {
    const fit = await dialog.evaluate(el => [el, ...el.querySelectorAll(
      '.sheet, .gc-content, .gc-volume, .gc-volume-title, table, button, .gc-meeting, summary')]
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
      .map(node => node.className || node.tagName))
    assert.deepEqual(fit, [], page.viewportSize().width + 'px · ' + tab + ' 横向截断 ' + JSON.stringify(fit))
  }
  await mount('main')
  assert.equal(await dialog.locator('.gc-volume').count(), 3)
  assert.equal(await dialog.locator('.gc-volume[aria-current] [data-level="0"]').count(), 2)
  assert.doesNotMatch(await dialog.innerText(), /SYNTHETIC_NOTE_PRIVATE/)
  await keyboard(dialog.locator('.gc-volume').last())
  assert.equal(await chosen(), '2024')
  const tabs = ['历年书架', '年份比较', '年度收藏馆', '跨年时间轴', '作品轨迹', '年度主角收藏墙']
  for (const [width, height] of [[1440, 930], [960, 600], [740, 390], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height })
    for (const tab of tabs) {
      await button(tab).click()
      await verifyFit(tab)
      const audit = await page.evaluate(auditDocumentAccessibility, {
        contrastSelectors: ['.gc-nav button', '.gc-note', '.gc-award b', '.gc-award small', '.gc-meetings p', '.gc-vacant']
      })
      assert.ok(audit.ok && audit.checkedControls > 0, width + 'px · ' + tab + JSON.stringify(audit.issues))
      if (process.argv.includes('--samples') && [1440, 320].includes(width) && tabs.indexOf(tab) < 3) {
        mkdirSync('.checks/almanac', { recursive: true })
        await page.screenshot({ path: '.checks/almanac/' + width + '-' + tabs.indexOf(tab) + '.png', animations: 'disabled' })
      }
    }
  }
  await keyboard(dialog.locator('.gc-facts-toggle'))
  assert.ok(await dialog.locator('.gc-facts').isVisible())
  await keyboard(dialog.locator('.gc-facts-toggle'))
  assert.ok(!await dialog.locator('.gc-facts').isVisible())
  await button('年份比较').click()
  assert.equal(await dialog.locator('.gc-periods tbody tr').count(), 12)
  assert.match(await dialog.innerText(), /1 个月可比/)
  assert.match(await dialog.innerText(), /多 3 小时/)
  assert.match(await dialog.innerText(), /相隔 119 天/)
  await keyboard(dialog.getByRole('button', { name: /^查看 2025-08 · 0 分钟/ }))
  assert.equal(await chosen(), '2025-08')
  if (process.argv.includes('--samples')) {
    await dialog.locator('.gc-content').evaluate(el => { el.scrollTop = el.scrollHeight })
    await page.screenshot({ path: '.checks/almanac/320-table.png', animations: 'disabled' })
  }
  await dialog.getByLabel('较早年份').selectOption('2024')
  await dialog.getByLabel('较晚年份').selectOption('2025')
  assert.match(await dialog.innerText(), /暂无可比的同月时长/)
  assert.equal(await dialog.locator('.gc-periods thead th').count(), 3)
  await button('年度收藏馆').click()
  await keyboard(dialog.locator('[data-medal=platinum]'))
  assert.equal(await chosen(), '2026-07')
  await dialog.locator('[data-medal=platforms]').click()
  assert.equal(await chosen(), '2026-04')
  await dialog.getByRole('button', { name: '翻开 2025 年报' }).click()
  assert.equal(await chosen(), '2025')
  await page.keyboard.press('Escape')
  assert.equal(await chosen(), 'closed')
  await mount('single')
  await button('年份比较').click()
  assert.match(await dialog.innerText(), /目前只有一个年份/)
  await mount('empty')
  await keyboard(button('补录月份'))
  assert.equal(await chosen(), '2026-01')
  await mount('readonly')
  assert.equal(await button('补录月份').count(), 0)
  assert.equal(await dialog.locator('.gc-nav').count(), 0)

  await mount('sparse')
  assert.equal(await dialog.locator('.gc-volume [data-level="0"]').count(), 2)
  await button('年份比较').click()
  assert.equal(await dialog.locator('.gc-month-bars').count(), 0)
  assert.equal(await dialog.locator('.gc-periods button[data-reading=subtotal]').count(), 2)
  assert.match(await dialog.innerText(), /暂无可比的同月时长/)
  await button('年度收藏馆').click()
  assert.equal(await dialog.locator('.gc-award').count(), 0)
  await button('跨年时间轴').click()
  assert.match(await dialog.innerText(), /其间 15 年暂无月度记录/)
  await button('年度主角收藏墙').click()
  assert.equal(await dialog.locator('.gc-blank').count(), 2)

  await mount('stress')
  for (const [width, height] of [[1440, 900], [320, 640]]) {
    await page.setViewportSize({ width, height })
    for (const tab of tabs) {
      await button(tab).click()
      await verifyFit(tab)
      assert.doesNotMatch(await dialog.evaluate(el => el.outerHTML), /SYNTHETIC_/)
    }
  }
  const hero = dialog.locator('.gc-medal').last()
  const firstHero = await hero.getAttribute('aria-label')
  await dialog.getByLabel('切换 2026 年并列主角').selectOption('1')
  assert.notEqual(await hero.getAttribute('aria-label'), firstHero)
  await keyboard(hero)
  assert.deepEqual([await chosen(), firstHero.slice(-7)].sort(), ['2026-01', '2026-12'])
  await button('历年书架').click()
  const cover = dialog.locator('.gc-volume').first()
  assert.equal(await dialog.locator('.gc-volume').count(), 57)
  assert.match(await cover.getAttribute('aria-label'), /2 款并列/)
  assert.equal(await cover.locator('.gc-volume-title small').innerText(), '等 2 款并列')
  assert.equal(await cover.getAttribute('data-channel'), null)
  await button('年份比较').click()
  await button('继续查看新见作品').click()
  assert.equal(await dialog.locator('.gc-meetings').nth(1).locator('.gc-meeting').count(), 14)
  await dialog.getByLabel('较早年份').selectOption('1970')
  assert.equal(await dialog.locator('.gc-meetings').nth(1).locator('.gc-meeting').count(), 4)
  await verifyFit('跨 57 年')
  await button('作品轨迹').click()
  await button('再看 10 款').click()
  assert.equal(await dialog.locator('.gc-work').count(), 20)
  await dialog.getByLabel('筛选作品轨迹').selectOption('跨年游玩')
  assert.equal(await dialog.locator('.gc-work').count(), 1)
  assert.equal(await dialog.locator('.gc-point').count(), 57)
  await dialog.getByLabel('搜索作品名').fill('远岸')
  assert.match(await dialog.innerText(), /暂无作品轨迹/)
  await dialog.getByLabel('筛选作品轨迹').selectOption('全部')
  assert.equal(await dialog.locator('.gc-work').count(), 10)

  await mount('crests')
  const crests = page.locator('.gc-year-crest')
  assert.deepEqual(await crests.evaluateAll(items => items.map(x => x.dataset.crestSeason)),
    ['autumn', 'summer', 'spring', 'winter'])
  assert.deepEqual(await crests.first().locator('[data-crest-month]').evaluateAll(
    items => items.map(x => Number(x.dataset.crestMonth))), [1, 2, 3, 4, 5, 7, 8, 9, 11])
  assert.equal(await crests.first().locator('[data-crest-month="1"]').getAttribute('data-crest-platform'), 'xbox')
  assert.equal(await crests.nth(1).locator('[data-crest-month="12"]').getAttribute('data-crest-platform'), null)
  assert.equal(await crests.first().locator('[data-depth="0"]').count(), 2)
  assert.doesNotMatch(await crests.evaluateAll(items => items.map(x => x.outerHTML).join('')), /SYNTHETIC_|灯塔|月光邮局|work:/)
  assert.equal(await crests.evaluateAll(items => items.flatMap(x => x.getAnimations({ subtree: true })).length), 0)
  assert.deepEqual(errors, [])
  console.log('生涯编年史 · 六个视图、五种窗口、四季印记、勋章跳转、57 年长档案、并列、稀疏与只读回退、键盘、对比度和零请求检查通过。')
} finally {
  await browser.close()
}
