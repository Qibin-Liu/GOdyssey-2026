import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { checkOverview } from './check-annual.mjs'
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

  // 1. Steam Replay 离线 .html 网页导入（含 HTML 实体转义与 PII 剥离）-> 先放弃预览（验证零写入）-> 再确认入库
  const replayHtml = `<!doctype html><html><body><div id="application_config" data-replay_config="{&quot;year&quot;:2026,&quot;steamid&quot;:&quot;76561198000000001&quot;,&quot;persona_name&quot;:&quot;PrivateHandle&quot;,&quot;cutoff_date&quot;:&quot;2026-12-14&quot;,&quot;monthly_playtime&quot;:[{&quot;month&quot;:8,&quot;relative_playtime_percent&quot;:60},{&quot;month&quot;:12,&quot;relative_playtime_percent&quot;:40}],&quot;games&quot;:[{&quot;appid&quot;:4115450,&quot;name&quot;:&quot;Cobalt Spire&quot;,&quot;months&quot;:[{&quot;month&quot;:8,&quot;active_dates&quot;:[&quot;2026-08-12&quot;]}]}]}"></div></body></html>`
  await modal.locator('input[name="steamReplayFile"]').setInputFiles({
    name: 'steam-replay-2026.html',
    mimeType: 'text/html',
    buffer: Buffer.from(replayHtml, 'utf8')
  })
  await modal.getByRole('button', { name: '放弃预览', exact: true }).waitFor()
  assert.match(await modal.innerText(), /核对平台预览差异/)
  assert.match(await modal.innerText(), /占比 2 条/)
  assert.match(await modal.innerText(), /Cobalt Spire/)
  assert.doesNotMatch(await modal.innerText(), /PrivateHandle|76561198000000001/)
  await modal.getByRole('button', { name: '放弃预览', exact: true }).click()
  assert.match(await modal.innerText(), /未接入/)

  await modal.getByRole('button', { name: '生成内存预览', exact: true }).click()
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()
  assert.match(await page.locator('body').innerText(), /Steam Replay[\s\S]*已写入本机档案/)

  // 2. PSN 官方导出 .xlsx 真实二进制上传（含 Transaction Detail 与 Stars 自动忽略）
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'PSN', exact: true }).click()
  // PSN 同组同代号分版计数。只有日期的奖杯也归月，完全相同的重复行只算一次。
  await modal.getByRole('button', { name: '2026 年度回顾与分版奖杯' }).click()
  const dayOnly = { version: 'bay-ps4', group: 'base', id: 'clear', grade: 'gold', earnedOn: '2026-08-31' }
  await modal.locator('input[name="psnWrapFile"]').setInputFiles({
    name: 'psn-dates.synthetic.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      versions: [
        { id: 'bay-ps4', title: '雾湾旧航', edition: 'ps4' },
        { id: 'bay-ps5', title: '雾湾新航', edition: 'ps5' }
      ],
      trophies: [dayOnly, dayOnly, { ...dayOnly, id: 'start', earnedOn: '2026-08-01' },
        { version: 'bay-ps5', group: 'base', id: 'clear', grade: 'gold', earnedAt: '2026-09-01T01:15:00+10:00' }]
    }))
  })
  const games = modal.locator('.platform-game-list li')
  assert.match(await modal.locator('.platform-metrics').innerText(), /精确时刻奖杯 1 项 · 仅记日期奖杯 2 项（按日期归月）/)
  const daily = await games.filter({ hasText: '雾湾旧航' }).innerText()
  const instant = await games.filter({ hasText: '雾湾新航' }).innerText()
  assert.match(daily, /仅记日期奖杯 2 项（按日期归月）/)
  assert.doesNotMatch(daily, /精确时刻/)
  assert.match(instant, /精确时刻奖杯 1 项/)
  assert.doesNotMatch(instant, /仅记日期/)
  assert.doesNotMatch(await modal.innerText(), /无时刻仅计生涯|生涯无日期解锁/)
  await modal.getByRole('button', { name: '放弃预览', exact: true }).click()
  await modal.getByRole('button', { name: '官方个人导出 Excel（Gameplay Online）' }).click()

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

  // 4. Switch / Switch 2 多行批量粘贴（含「至少 50 小时」约数不虚构秒数、精确分钟与零成就）
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'Switch / Switch 2', exact: true }).click()
  await modal.locator('.batch-paste-box summary').click()
  await modal.locator('textarea[name="batchPasteText"]').fill(
    'Clockwork Orchard | Switch 2 | 2026-09-03, 2026-09-05 | 至少 50 小时\nInk Meadow | Switch | 2026-09-08 | 少于 1 小时'
  )
  await modal.getByRole('button', { name: '批量文本预览', exact: true }).click()
  assert.match(await modal.innerText(), /Nintendo 来源按契约隐藏且不写入系统成就/)
  assert.match(await modal.innerText(), /至少 50 小时[\s\S]*未折算为精确秒数/)
  assert.match(await modal.innerText(), /新增 2 款/)
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()

  // 5. 四个来源全部点亮，无横向滚动溢出，切回演示仍完整显示全年
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('报告范围').selectOption('all')
  const careerText = await page.locator('body').innerText()
  assert.match(careerText, /4\s*个来源/)
  assert.match(careerText, /已知解锁 1 项/)

  await page.getByRole('button', { name: '切回演示', exact: true }).click()
  const demoText = await page.locator('body').innerText()
  await checkOverview(page)
  assert.doesNotMatch(demoText, /Glass Harbor|Clockwork Orchard|Velvet Lantern/)
  assert.deepEqual(errors, [])
  console.log('PASS: headless offline 4-platform hub preview, cancel, xlsx filter, apply, career & demo isolation.')
} finally {
  await browser.close()
}
