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
  const field = name => modal.locator('[name="' + name + '"]')
  const button = name => modal.getByRole('button', { name, exact: true })
  const preview = button('生成内存预览')
  const discard = button('放弃预览')
  const confirm = button('确认写入本机档案')
  const error = modal.getByRole('alert')
  async function blank(...names) {
    for (const name of names) assert.equal(await field(name).inputValue(), '', name)
  }
  async function rejectManual(message) {
    await preview.click()
    assert.match(await error.innerText(), message)
    assert.equal(await modal.locator('.platform-preview-pane').count(), 0)
  }
  assert.match(await modal.innerText(), /Steam[\s\S]*PSN[\s\S]*Xbox[\s\S]*Switch \/ Switch 2/)

  // 仅内存模拟宿主。示例不能提交，个人版初始范围不包含示例 AppID 或成就。
  const replayFields = ['replayYear', 'replayCutoff', 'replayShares', 'replayAppId', 'replayTitle', 'replayDates']
  await blank(...replayFields)
  assert.match(await field('replayShares').getAttribute('placeholder'), /60%[\s\S]*40%/)

  // 测量前不点击操作按钮，避免 Playwright 自动滚动掩盖首屏裁切。
  const closeForm = modal.locator('.platform-section > .actions .secondary')
  async function inView(control, message) {
    assert.ok(await control.evaluate(el => {
      const frame = el.closest('dialog').getBoundingClientRect()
      const box = el.getBoundingClientRect()
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
      return box.top >= frame.top && box.bottom <= frame.bottom &&
        box.left >= frame.left && box.right <= frame.right && el.contains(hit)
    }), message)
  }
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [[1280, 720], [960, 600], [320, 568]]) {
    await page.setViewportSize({ width, height })
    const viewport = width + '×' + height
    const layout = await modal.evaluate(dialog => {
      const shares = dialog.querySelector('[name=replayShares]')
      const style = getComputedStyle(shares)
      const textHeight = shares.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      return {
        lines: textHeight / parseFloat(style.lineHeight),
        overflow: dialog.scrollWidth - dialog.clientWidth,
        scroll: dialog.scrollTop
      }
    })
    assert.ok(layout.lines >= 2, viewport + ' 占比示例两行完整可读')
    assert.ok(layout.overflow <= 1, viewport + ' 导入表单无横向溢出')
    if (width === 1280) {
      assert.equal(layout.scroll, 0)
      await inView(field('replayShares'), viewport + ' 占比输入区完整可见')
      await inView(closeForm, viewport + ' 首屏关闭按钮完整可见')
      await inView(preview, viewport + ' 首屏预览按钮完整可见')
    } else {
      await field('replayShares').focus()
      for (const target of [field('replayAppId'), field('replayTitle'), field('replayDates'), closeForm, preview]) {
        await page.keyboard.press('Tab')
        assert.ok(await target.evaluate(el => el === document.activeElement), viewport + ' 表单焦点顺序')
        await inView(target, viewport + ' 键盘焦点可见且未被遮盖')
      }
      if (width === 320) assert.ok(await modal.evaluate(el => el.scrollTop > 0), '窄窗可在弹窗内滚动')
    }
  }
  await page.setViewportSize({ width: 1280, height: 760 })
  await blank(...replayFields)
  await rejectManual(/年份/)
  await button('官方 Web API 直连（个人版）').click()
  await blank('steamId', 'steamAppId')
  assert.equal(await field('steamScope').inputValue(), 'single')
  assert.equal(await modal.getByRole('checkbox', { name: /同读已解锁成就/ }).isChecked(), false)
  await button('免 Key 年度回顾（便携通用）').click()
  await field('replayYear').fill('2025')
  await field('replayCutoff').fill('2025-12-14')
  await rejectManual(/占比/)
  await field('replayShares').fill('2025-08: 0%')
  await field('steamReplayFile').setInputFiles([])
  assert.equal(await field('replayShares').inputValue(), '2025-08: 0%')
  await preview.click()
  assert.match(await modal.locator('.platform-metrics').innerText(), /占比 1 条/)
  assert.match(await modal.innerText(), /Steam Replay 2025/)
  await discard.click()
  await field('replayAppId').fill('357')
  await field('replayTitle').fill('旧年岛')
  await field('replayDates').fill('2025-08-01')
  await field('replayYear').fill('2024')
  await blank(...replayFields.slice(1))
  await field('replayShares').fill('2025-08: 0%')
  await field('replayCutoff').fill('2024-12-10')
  await rejectManual(/月份/)

  // 1. Steam Replay 离线 .html 网页导入（含 HTML 实体转义与 PII 剥离）-> 先放弃预览（验证零写入）-> 再确认入库
  const replayHtml = `<!doctype html><html><body><div id="application_config" data-replay_config="{&quot;year&quot;:2026,&quot;steamid&quot;:&quot;76561198000000001&quot;,&quot;persona_name&quot;:&quot;PrivateHandle&quot;,&quot;cutoff_date&quot;:&quot;2026-12-14&quot;,&quot;monthly_playtime&quot;:[{&quot;month&quot;:8,&quot;relative_playtime_percent&quot;:60},{&quot;month&quot;:12,&quot;relative_playtime_percent&quot;:40}],&quot;games&quot;:[{&quot;appid&quot;:4115450,&quot;name&quot;:&quot;Cobalt Spire&quot;,&quot;months&quot;:[{&quot;month&quot;:8,&quot;active_dates&quot;:[&quot;2026-08-12&quot;]}]}]}"></div></body></html>`
  const replayFile = {
    name: 'steam-replay-2026.html',
    mimeType: 'text/html',
    buffer: Buffer.from(replayHtml, 'utf8')
  }
  await field('steamReplayFile').setInputFiles(replayFile)
  await discard.waitFor()
  assert.match(await modal.innerText(), /核对平台预览差异/)
  assert.match(await modal.innerText(), /占比 2 条/)
  assert.match(await modal.innerText(), /Cobalt Spire/)
  assert.doesNotMatch(await modal.innerText(), /PrivateHandle|76561198000000001/)
  await discard.click()
  assert.match(await modal.innerText(), /未接入/)
  await blank(...replayFields)
  await rejectManual(/年份/)
  await field('steamReplayFile').setInputFiles(replayFile)
  assert.match(await modal.locator('.platform-game-list').innerText(), /Cobalt Spire/)
  await confirm.click()
  assert.match(await page.locator('body').innerText(), /Steam Replay[\s\S]*已写入本机档案/)

  // 2. PSN 年度卡不预填日期、版号或奖杯。文件不借用表单日期。
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'PSN', exact: true }).click()
  // PSN 同组同代号分版计数。只有日期的奖杯也归月，完全相同的重复行只算一次。
  await modal.getByRole('button', { name: '2026 年度回顾与分版奖杯' }).click()
  const wrapFields = ['psnWrapYear', 'psnWrapViewed', 'psnWrapRev', 'psnWrapHours', 'psnVerId',
    'psnTitle', 'psnDurationVal', 'psnTrophyGrade', 'psnTrophyDate', 'batchPasteText']
  await blank(...wrapFields)
  assert.equal(await field('psnEdition').inputValue(), 'unspecified')
  await rejectManual(/年度卡/)
  await field('psnWrapYear').fill('2025')
  await field('psnWrapHours').fill('0')
  await rejectManual(/实际查看日/)
  await field('psnWrapViewed').fill('2026-01-01')
  await field('psnWrapRev').fill('1')
  await field('psnTitle').fill('零点湾')
  await field('psnDurationVal').fill('0')
  await rejectManual(/版本代号/)
  await field('psnVerId').fill('bay')
  await preview.click()
  assert.match(await modal.locator('.platform-game-list').innerText(), /生涯 0 分钟/)
  await discard.click()
  await field('psnWrapYear').fill('2024')
  await blank(...wrapFields.slice(1))
  await field('psnWrapViewed').fill('2024-12-18')
  await field('psnWrapFile').setInputFiles({
    name: 'undated.txt', mimeType: 'text/plain', buffer: Buffer.from('试验湾 | ps5 | 0m')
  })
  assert.match(await error.innerText(), /逐行填写第四列查看日/)
  await blank(...wrapFields)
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
  await discard.click()
  await modal.getByRole('button', { name: '官方个人导出 Excel（Gameplay Online）' }).click()

  // 合成工作表可重复预览。换文件失败时，上次解析的行和按钮必须一起消失。
  const xlsxBytes = await buildSyntheticXlsx([
    { name: 'Transaction Detail', rows: [['Order', 'Amount'], ['ORD-1', '398 HKD']] },
    { name: 'Gameplay Online', rows: [['Name', 'Date Of Play', 'Session Duration'], ['Glass Harbor', '2026-08-15', '01:30:00']] },
    { name: 'Stars', rows: [['Points'], ['500']] }
  ])
  const workbook = {
    name: 'psn-personal-export.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(xlsxBytes)
  }
  await field('psnXlsxFile').setInputFiles(workbook)
  await confirm.waitFor()
  assert.match(await modal.innerText(), /忽略工作表：Transaction Detail、Stars/)
  assert.match(await modal.innerText(), /Glass Harbor/)
  await discard.click()
  const reopenSheet = button('重新预览已选工作表')
  await reopenSheet.click()
  assert.match(await modal.locator('.platform-game-list').innerText(), /Glass Harbor/)
  await discard.click()
  await field('psnXlsxFile').setInputFiles({ ...workbook, buffer: Buffer.from('invalid') })
  await error.waitFor()
  assert.equal(await reopenSheet.count(), 0)
  assert.doesNotMatch(await modal.innerText(), /已解析|Glass Harbor|确认写入本机档案/)
  await field('psnXlsxFile').setInputFiles(workbook)
  await confirm.click()
  assert.match(await page.locator('body').innerText(), /PSN[\s\S]*已写入本机档案/)

  // 3. Xbox（含 SCID 与 360 离线无时刻成就仅归生涯）
  await page.getByRole('button', { name: '平台与导入', exact: true }).click()
  await modal.getByRole('button', { name: 'Xbox', exact: true }).click()
  await blank('xboxTitle', 'xboxDevice', 'xboxMinutes', 'xboxSessionDate')
  await rejectManual(/游戏名称/)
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
  await blank('nswTitle', 'nswDevice', 'nswMinutes', 'nswDailyDate')
  await field('nswTitle').fill('零点岛')
  await field('nswMinutes').fill('0')
  await rejectManual(/设备/)
  await field('nswDevice').selectOption('Switch')
  await preview.click()
  assert.match(await modal.locator('.platform-game-list').innerText(), /Switch · 生涯 0 分钟/)
  await discard.click()
  await modal.locator('.batch-paste-box summary').click()
  await modal.locator('textarea[name="batchPasteText"]').fill(
    'Clockwork Orchard | Switch 2 | 2026-09-03, 2026-09-05 | 至少 50 小时\nInk Meadow | Switch | 2026-09-08 | 少于 1 小时'
  )
  await modal.getByRole('button', { name: '批量文本预览', exact: true }).click()
  assert.match(await modal.innerText(), /Nintendo 来源按契约隐藏且不写入系统成就/)
  assert.match(await modal.innerText(), /至少 50 小时[\s\S]*未折算为精确秒数/)
  assert.match(await modal.innerText(), /新增 2 款/)
  assert.doesNotMatch(await modal.innerText(), /零点岛/)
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
