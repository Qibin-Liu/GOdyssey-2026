import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { buildSyntheticXlsx } from '../src/manual/xlsx-gameplay.ts'

const browser = await chromium.launch({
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
  page.on('request', r => { if (!r.url().startsWith('file:')) errors.push('unexpected network') })

  await page.goto(pathToFileURL(resolve('.checks/manual/index.html')).href + '#platform-hub')
  await page.getByRole('button', { name: '我的报告', exact: true }).click()
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()

  const modal = page.getByRole('dialog')
  assert.match(await modal.innerText(), /Steam[\s\S]*PSN[\s\S]*Xbox[\s\S]*Switch \/ Switch 2/)

  // 1. Steam Replay 预览 -> 先放弃预览（验证零写入）-> 再重新预览确认入库
  await modal.getByRole('button', { name: '生成内存预览', exact: true }).click()
  assert.match(await modal.innerText(), /核对平台预览差异/)
  assert.match(await modal.innerText(), /占比 2 条/)
  await modal.getByRole('button', { name: '放弃预览', exact: true }).click()
  assert.match(await modal.innerText(), /未接入/)

  await modal.getByRole('button', { name: '生成内存预览', exact: true }).click()
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()
  assert.match(await page.locator('body').innerText(), /Steam Replay[\s\S]*已写入本机档案/)

  // 2. PSN 官方导出 .xlsx 真实二进制上传（含 Transaction Detail 与 Stars 自动忽略）
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'PSN', exact: true }).click()
  const xlsxBytes = await buildSyntheticXlsx([
    { name: 'Transaction Detail', rows: [['Order', 'Amount'], ['ORD-1', '398 HKD']] },
    { name: 'Gameplay Online', rows: [['Name', 'Date Of Play', 'Session Duration'], ['Glass Harbor', '2026-08-15', '01:30:00']] },
    { name: 'Stars', rows: [['Points'], ['500']] }
  ])
  await modal.locator('input[name="psnXlsxFile"]').setInputFiles({
    name: 'psn-personal-export.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(xlsxBytes)
  })
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).waitFor()
  assert.match(await modal.innerText(), /忽略工作表：Transaction Detail、Stars/)
  assert.match(await modal.innerText(), /Glass Harbor/)
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()
  assert.match(await page.locator('body').innerText(), /PSN[\s\S]*已写入本机档案/)

  // 3. Xbox（含 SCID 与 360 离线无时刻成就仅归生涯）
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'Xbox', exact: true }).click()
  await modal.locator('input[name="xboxTitle"]').fill('Velvet Lantern')
  await modal.locator('input[name="xboxScid"]').fill('00000000-0000-4000-a000-000000000402')
  await modal.locator('input[name="xboxMinutes"]').fill('240')
  await modal.locator('input[name="xboxAchId"]').fill('ach-360-offline')
  await modal.getByRole('button', { name: '生成内存预览', exact: true }).click()
  assert.match(await modal.innerText(), /无时刻仅计生涯 1 项/)
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()

  // 4. Switch / Switch 2（含「至少 50 小时」约数不虚构秒数、零成就）
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'Switch / Switch 2', exact: true }).click()
  await modal.locator('input[name="nswTitle"]').fill('Clockwork Orchard')
  await modal.locator('input[name="nswApproxText"]').fill('至少 50 小时')
  await modal.locator('input[name="nswDates"]').fill('2026-09-03')
  await modal.getByRole('button', { name: '生成内存预览', exact: true }).click()
  assert.match(await modal.innerText(), /Nintendo 来源按契约隐藏且不写入系统成就/)
  assert.match(await modal.innerText(), /至少 50 小时[\s\S]*未折算为精确秒数/)
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()

  // 5. 核对年度与生涯汇总：4 个来源全部点亮，无横向滚动溢出，切回演示仍为 127 小时
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('报告范围').selectOption('all')
  const careerText = await page.locator('body').innerText()
  assert.match(careerText, /4\s*个来源/)
  assert.match(careerText, /已知解锁 1 项/)

  await page.getByRole('button', { name: '切回演示', exact: true }).click()
  const demoText = await page.locator('body').innerText()
  assert.match(demoText, /127/)
  assert.doesNotMatch(demoText, /Glass Harbor|Clockwork Orchard|Velvet Lantern/)
  assert.deepEqual(errors, [])
  console.log('PASS: headless offline 4-platform hub preview, cancel, xlsx filter, apply, career & demo isolation.')
} finally {
  await browser.close()
}
