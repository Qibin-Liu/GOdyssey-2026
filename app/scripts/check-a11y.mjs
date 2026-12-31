// 全站无头离线静音 WCAG 2.2 AA 对比度与 DOM 无障碍巡检（年度 总览、12 个月景、动态字幕坞、四大核心弹窗）。
import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { filmFrame, openMonth } from './check-annual.mjs'
import { monthCodes, topics } from '../src/topics.ts'
import { sample } from '../tests/manual-data.ts'
import { auditDocumentAccessibility } from './a11y-dom-auditor.mjs'

process.chdir(import.meta.dirname + '/..')

const backupFixtures = JSON.parse(readFileSync('../docs/backend/manual-backup-fixtures.json', 'utf8'))

const browser = await launchQuiet(chromium, {
  channel: process.env.BROWSER_CHANNEL || 'msedge',
  headless: true,
  chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})

try {
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 1280, height: 760 },
    reducedMotion: 'reduce'
  })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!isFixtureAsset(r.url())) errors.push('unexpected network') })

  const assertAccessible = async (label, options = {}) => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    const report = await page.evaluate(auditDocumentAccessibility, options)
    assert.equal(
      report.ok,
      true,
      `[${label}] 无障碍或对比度未达标: ${JSON.stringify(report.issues, null, 2)}`
    )
    assert.ok(report.checkedControls > 0, `[${label}] 应至少检查 1 个可见交互控件`)
    return report
  }

  // 1. 只读离线预览：年度总览与足迹
  await visitFixture(page, pathToFileURL(resolve('preview/index.html')).href)
  await assertAccessible('preview:annual-horizon')
  await page.getByRole('button', { name: '年度足迹', exact: true }).click()
  const yearPanel = page.getByRole('dialog', { name: '年度足迹', exact: true })
  await yearPanel.waitFor()
  await assertAccessible('preview:annual-index-dialog')
  await page.keyboard.press('Escape')
  await yearPanel.waitFor({ state: 'hidden' })
  for (const label of ['作品', '解锁', '游玩日', '时长']) {
    await page.locator('.gi-tabs').getByRole('button', { name: label, exact: true }).click()
    await assertAccessible('preview:rhythm-' + label)
  }

  // 2. 进入月度章节：月度主题选择器弹窗 + 全 12 个月景（8 暗 + 4 浅 + 分栏）+ 代表性触点字幕坞
  await openMonth(page, '08')
  await page.getByRole('button', { name: '月度主题', exact: true }).click()
  await assertAccessible('preview:topic-picker-dialog')
  await page.keyboard.press('Escape')

  for (const [i, t] of topics.entries()) {
    await filmFrame(page, monthCodes[i]).click()
    await page.locator(`.chapter[data-period="2026-${monthCodes[i]}"][data-topic="${t.id}"]`).waitFor()
    await assertAccessible(`preview:monthly-${monthCodes[i]}`)
  }

  // 同一份八月报告换遍各景，保持原有长文案和触点字幕回归。
  await filmFrame(page, '08').click()
  for (const [i, t] of topics.entries()) {
    await page.getByRole('button', { name: '月度主题', exact: true }).click()
    await page.getByRole('button', { name: `${monthCodes[i]} 月 · ${t.title}`, exact: true }).click()
    await page.waitForFunction(id => document.querySelector(`.book[data-topic="${id}"]`), t.id)
    await assertAccessible(`preview:topic-${monthCodes[i]}-${t.id}`)

    if (t.id === 'one-more-floor') {
      await page.getByRole('button', { name: '收起剑牌', exact: true }).click()
      await assertAccessible('preview:topic-03-active-cards')
      await page.getByRole('button', { name: '跳过', exact: true }).click()
    } else if (t.id === 'sunset-radio') {
      await page.getByRole('button', { name: '换台', exact: true }).click()
      await assertAccessible('preview:topic-11-active-radio')
      await page.getByRole('button', { name: '跳过', exact: true }).click()
    } else if (t.id === 'twelve-chimes') {
      await page.getByRole('button', { name: '按钟点回看', exact: true }).click()
      await assertAccessible('preview:topic-12-active-dishes')
      await page.getByRole('button', { name: '跳过', exact: true }).click()
    }
  }

  // 3. 个人报告与核心模态弹窗（手动补录、平台与导入四标签及批量粘贴抽屉、预览核对页）
  await visitFixture(page, pathToFileURL(resolve('.checks/manual/index.html')).href + '#platform-hub')
  await page.getByRole('button', { name: '我的报告', exact: true }).click()
  await assertAccessible('personal:empty-state')

  await page.getByRole('button', { name: '手动补录', exact: true }).click()
  await assertAccessible('personal:manual-editor-dialog')
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await assertAccessible('personal:platform-hub-steam')
  const steam = page.getByRole('dialog')
  assert.equal(await steam.locator('[name=replayShares]').inputValue(), '')
  await steam.locator('[name=replayYear]').fill('2026')
  await steam.locator('[name=replayCutoff]').fill('2026-12-14')
  await steam.locator('[name=replayShares]').fill('2026-08: 60%\n2026-12: 40%')
  await page.getByRole('dialog').getByRole('button', { name: '生成内存预览', exact: true }).click()
  await steam.getByRole('button', { name: '放弃预览', exact: true }).waitFor()
  await assertAccessible('personal:platform-hub-preview-pane')
  await page.getByRole('dialog').getByRole('button', { name: '放弃预览', exact: true }).click()

  await page.getByRole('dialog').getByRole('button', { name: 'PSN', exact: true }).click()
  await assertAccessible('personal:platform-hub-psn-xlsx')
  await page.getByRole('dialog').getByRole('button', { name: '2026 年度回顾与分版奖杯', exact: true }).click()
  await page.getByRole('dialog').locator('.batch-paste-box:not(.advanced-file-box) summary').click()
  await assertAccessible('personal:platform-hub-psn-wrapup-batch')
  await steam.locator('.advanced-file-box summary').click()
  assert.ok(await steam.locator('.advanced-file-box input[type=file]').isVisible())
  await assertAccessible('personal:advanced-' + await steam.locator('.advanced-file-box input').getAttribute('name'))
  await page.getByRole('dialog').getByRole('button', { name: 'Xbox', exact: true }).click()
  await page.getByRole('dialog').locator('.batch-paste-box:not(.advanced-file-box) summary').click()
  await assertAccessible('personal:platform-hub-xbox-batch')
  await steam.locator('.advanced-file-box summary').click()
  assert.ok(await steam.locator('.advanced-file-box input[type=file]').isVisible())
  await assertAccessible('personal:advanced-' + await steam.locator('.advanced-file-box input').getAttribute('name'))
  await page.getByRole('dialog').getByRole('button', { name: 'Switch / Switch 2', exact: true }).click()
  await page.getByRole('dialog').locator('.batch-paste-box:not(.advanced-file-box) summary').click()
  await assertAccessible('personal:platform-hub-nintendo-batch')
  await steam.locator('.advanced-file-box summary').click()
  assert.ok(await steam.locator('.advanced-file-box input[type=file]').isVisible())
  await assertAccessible('personal:advanced-' + await steam.locator('.advanced-file-box input').getAttribute('name'))
  await page.keyboard.press('Escape')

  await page.goto('about:blank')
  await visitFixture(page, pathToFileURL(resolve('.checks/manual/index.html')).href + '#monthly-fixture-only')
  await readerClick(page, '我的报告')
  await page.locator('.gi-year').waitFor()
  await assertAccessible('personal:annual')
  await page.setViewportSize({ width: 390, height: 844 })
  await readerClick(page, '更多')
  await assertAccessible('personal:compact-header')
  await readerClick(page, '档案工具')
  await page.getByRole('dialog', { name: '档案工具' }).waitFor()
  await assertAccessible('personal:archive-tools')
  await readerClick(page, '手动补录')
  await assertAccessible('personal:compact-editor')
  await page.keyboard.press('Escape')
  await page.getByLabel('报告范围').selectOption('all')
  await assertAccessible('personal:career')

  // 4. 备份与恢复（ArchiveCenter）模态弹窗
  const archivePage = await browser.newPage({
    offline: true,
    viewport: { width: 1280, height: 760 },
    reducedMotion: 'reduce'
  })
  archivePage.setDefaultTimeout(4500)
  archivePage.on('pageerror', e => errors.push(e.message))
  const listFixture = sample([])
  await archivePage.addInitScript(({ state, list }) => {
    window.__archiveHarness = {
      async list() { return list },
      async library() { return { status: { state: 'unbound', failures: [] }, snapshot: null } },
      async apply() { return list },
      archive: {
        async status() { return state },
        async backup() { return state },
        async restore() { return { list, status: state } }
      }
    }
  }, { state: backupFixtures.saved, list: listFixture })
  await visitFixture(archivePage, pathToFileURL(resolve('.checks/manual/index.html')).href + '#backup-fixture-only')
  await archivePage.getByRole('button', { name: '我的报告', exact: true }).click()
  await archivePage.getByRole('button', { name: '备份与恢复', exact: true }).click()
  const archiveReport = await archivePage.evaluate(auditDocumentAccessibility, {})
  assert.equal(
    archiveReport.ok,
    true,
    `[personal:archive-center-dialog] 无障碍或对比度未达标: ${JSON.stringify(archiveReport.issues, null, 2)}`
  )
  await archivePage.close()

  assert.deepEqual(errors, [])
  console.log('PASS 年度总览、足迹、12 个画境、互动字幕、窄窗档案工具、补录、四平台和恢复弹窗的 WCAG AA 对比度及 ARIA 检查')
} finally {
  await browser.close()
}
