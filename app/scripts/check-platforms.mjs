import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { checkOverview } from './check-annual.mjs'
import { buildSyntheticXlsx } from '../src/manual/xlsx-gameplay.ts'
import { example, platform, sample } from '../tests/manual-data.ts'
import { archiveFile, mhtml, monthGroup, replayHtml as makeReplayPage } from '../tests/replay-fixture.ts'

process.chdir(import.meta.dirname + '/..')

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

  await visitFixture(page, pathToFileURL(resolve('.checks/manual/index.html')).href + '#platform-hub')
  await page.getByRole('button', { name: '我的报告', exact: true }).click()
  await readerClick(page, '平台与导入')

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

  // MHTML 路径只用合成归档。包含脚本、远程样式和图片的主部件不得执行或联网。
  const replayInput = field('steamReplayFile')
  const syntheticPage = makeReplayPage()
  // 把第一块读操作停在异步边界。旧文件即使最后才返回，也不能覆盖新预览或解除新任务的锁。
  async function beginSlowRead() {
    await page.evaluate(() => {
      const original = Blob.prototype.arrayBuffer
      Blob.prototype.arrayBuffer = function () {
        Blob.prototype.arrayBuffer = original
        return new Promise(resolve => { window.finishReplayRead = () => resolve(original.call(this)) })
      }
    })
    await replayInput.setInputFiles(archiveFile('slow.mhtml', mhtml()))
    await button('取消读取').waitFor()
    await page.waitForFunction(() => typeof window.finishReplayRead === 'function')
  }
  async function finishSlowRead() {
    await page.evaluate(() => {
      window.finishReplayRead()
      delete window.finishReplayRead
    })
  }
  await beginSlowRead()
  await button('取消读取').click()
  await finishSlowRead()
  await modal.getByText(/已取消读取/).waitFor()
  assert.equal(await modal.locator('.replay-review').count(), 0)
  await beginSlowRead()
  await replayInput.setInputFiles(archiveFile('latest.mhtml', mhtml(2025,
    makeReplayPage(2025, monthGroup(7, [[980300, '晚到的夏夜', '3%']])))))
  await discard.waitFor()
  await finishSlowRead()
  assert.match(await modal.innerText(), /晚到的夏夜/)
  assert.doesNotMatch(await modal.innerText(), /合成流星|已取消读取/)
  await discard.click()
  await beginSlowRead()
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'detached' })
  await finishSlowRead()
  await readerClick(page, '平台与导入')
  await replayInput.waitFor()
  assert.equal(await modal.locator('.replay-review').count(), 0)
  for (const [bad, hint] of [
    [mhtml().slice(0, -7), /归档不完整/],
    [mhtml(2025, syntheticPage.replace('12 月 14 日', '12 月 32 日')), /截止日/],
    [mhtml(2025, syntheticPage.replace('shared.fastly.', 'fake.')), /封面原址/],
    [mhtml(2025, syntheticPage.replace('0%', '130%')), /百分比/],
    [mhtml(2025, syntheticPage.replace('3 月', '1 月').replace('1 月 1 日第','4 月 1 日第')), /统计截止日/]
  ]) {
    await replayInput.setInputFiles(archiveFile('replay.mhtml',bad))
    await error.filter({ hasText: hint }).waitFor()
    assert.equal(await modal.locator('.replay-review').count(), 0)
  }
  await replayInput.setInputFiles([archiveFile('a.mhtml',mhtml()),
    archiveFile('b.MHT',mhtml(2025, syntheticPage, '76561199000000002'))])
  await error.filter({ hasText: /账号/ }).waitFor()
  await blank(...replayFields)
  const many = Array.from({ length: 19 }, (_, i) => [930001 + i, '合成时光' + i, i + '%'])
  const dropBody = makeReplayPage(2025, monthGroup(3, many, true) + monthGroup(5, [[930001,'合成时光0','<1%']]))
  await modal.locator('.replay-file').evaluate((label, contents) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([contents], 'replay.synthetic.mhtml'))
    label.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, mhtml(2025, dropBody))
  await discard.waitFor()
  assert.match(await modal.innerText(), /19 款游戏/)
  assert.match(await modal.innerText(), /年报列出 4 款/)
  assert.equal(await page.evaluate(() => window.archiveExecuted), undefined)
  assert.ok(await modal.locator('.replay-heading').evaluate(e => e === document.activeElement))
  assert.deepEqual(await modal.locator('.replay-counts b').allTextContents(), ['20','0','0','0'])
  assert.equal(await modal.locator('.replay-games li').count(), 16)
  await button('下一页').click()
  assert.equal(await modal.locator('.replay-games li').count(), 3)
  const search = modal.getByLabel('搜索回顾游戏')
  await search.fill('930001')
  assert.equal(await modal.locator('.replay-games li').count(), 1)
  assert.equal(await modal.locator('.replay-stamps span').count(), 2)
  await button('修改 AppID 930001 名称').click()
  const rename = modal.getByLabel('补填 AppID 930001 名称')
  await rename.fill('https://invalid.invalid/never')
  await error.filter({ hasText: /名称/ }).waitFor()
  assert(await button('确认合并 20 条足迹').isDisabled())
  assert(await button('重新查重（1 款）').isDisabled())
  await rename.fill('合成改名')
  await button('重新查重（1 款）').click()
  await modal.getByText('合成改名', { exact: true }).waitFor()
  await modal.getByLabel('筛选查重结果').selectOption('overlap')
  await modal.getByText('未找到符合条件的月卡').waitFor()
  await modal.getByLabel('筛选查重结果').selectOption('new')
  for (const [width,height] of [[1280,720], [960,600], [320,568]]) {
    await page.setViewportSize({ width,height })
    assert(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '月卡预览没有横向溢出 ' + width)
    for (const el of [search, button('下一页'), discard, button('确认合并 20 条足迹')]) {
      await el.focus()
      await inView(el, width + ' 月卡预览键盘操作不被遮挡')
    }
  }
  await discard.click()
  await page.setViewportSize({ width: 1280, height: 760 })
  await replayInput.setInputFiles(archiveFile('demo.MHT',mhtml()))
  await discard.waitFor()
  assert.deepEqual(await modal.locator('.replay-counts b').allTextContents(), ['1','0','1','0'])
  assert.equal(await button('从本机 Steam 补名').count(), 0)
  await modal.getByLabel('补填 AppID 980002 名称').fill('合成临时游戏')
  await button('重新查重（1 款）').click()
  await button('确认合并 2 条足迹').waitFor()
  await discard.click()
  await blank(...replayFields)
  assert.deepEqual(errors, [])
  console.log('MHTML 拖放、账号与来源核验、分页、补名、改名、窄屏键盘、放弃不写入通过。')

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
  await field('steamReplayFile').waitFor()
  assert.equal(await modal.locator('.platform-pill.connected').count(), 0)
  assert.deepEqual(await modal.locator('.platform-pill small').allTextContents(),
    ['读库或回顾', '表格或回顾', '时长与成就', '足迹与约数'])
  await blank(...replayFields)
  await rejectManual(/年份/)
  await field('steamReplayFile').setInputFiles(replayFile)
  assert.match(await modal.locator('.platform-game-list').innerText(), /Cobalt Spire/)
  await confirm.click()
  assert.match(await page.locator('body').innerText(), /Steam Replay[\s\S]*已写入本机档案/)

  // 2. PSN 年度卡不预填日期、版号或奖杯。文件不借用表单日期。
  await readerClick(page, '平台与导入')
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
  await preview.click()
  assert.match(await modal.locator('.platform-game-list').innerText(), /零点湾[\s\S]*生涯 0 分钟/)
  await discard.click()
  await field('psnVerId').fill('bay')
  await preview.click()
  assert.match(await modal.locator('.platform-game-list').innerText(), /生涯 0 分钟/)
  await discard.click()
  await field('psnWrapYear').fill('2024')
  await blank(...wrapFields.slice(1))
  await field('psnWrapViewed').fill('2024-12-18')
  await modal.locator('.advanced-file-box summary').click()
  assert.ok(await field('psnWrapFile').isVisible())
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
  await field('psnStructureOnly').check()
  const probe = await buildSyntheticXlsx([{ name: 'Gameplay Online', rows: [
    ['Name', 'Date Of Play', 'Session Duration', 'Title ID', 'System'],
    ['PRIVATE_NAME_XLSX', '2025-06-01', '37777', 'TEST111111', 'PS4'],
    ['PRIVATE_NAME_XLSX', '2025-07-02', '38888', 'TEST111111', 'PS5']
  ] }])
  await field('psnXlsxFile').setInputFiles({ ...workbook, buffer: Buffer.from(probe) })
  await modal.getByText(/表结构核对完成/).waitFor()
  assert.equal(await confirm.count(), 0)
  const details = modal.locator('.psn-structure')
  assert.match(await details.innerText(), /同名同号跨月出现[\s\S]+PS4.*PS5/)
  assert.doesNotMatch(await modal.innerText(), /PRIVATE_NAME_XLSX|TEST111111|2025-06-01|37777|38888/)
  await field('psnXlsxFile').setInputFiles({ ...workbook, buffer: Buffer.from('invalid') })
  await modal.getByText(/无法核对表结构/).waitFor()
  assert.equal(await details.count(), 0)
  await field('psnStructureOnly').uncheck()
  await field('psnXlsxFile').setInputFiles(workbook)
  await confirm.waitFor()
  await details.locator('summary').click()
  assert.match(await details.innerText(), /titleId 未识别列/)
  assert.doesNotMatch(await details.innerText(), /Glass Harbor|Stars|Transaction Detail|2026-08-15|01:30/)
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
  assert.equal(await details.count(), 0)
  assert.doesNotMatch(await modal.innerText(), /已解析|Glass Harbor|确认写入本机档案/)
  await field('psnXlsxFile').setInputFiles(workbook)
  await confirm.click()
  assert.match(await page.locator('body').innerText(), /PSN[\s\S]*已写入本机档案/)

  // 3. Xbox（含 SCID 与 360 离线无时刻成就仅归生涯）
  await readerClick(page, '平台与导入')
  await modal.getByRole('button', { name: 'Xbox', exact: true }).click()
  await blank('xboxTitle', 'xboxDevice', 'xboxMinutes', 'xboxSessionDate')
  await rejectManual(/游戏名称/)
  await modal.locator('input[name="xboxTitle"]').fill('Velvet Lantern')
  await modal.locator('input[name="xboxScid"]').fill('00000000-0000-4000-a000-000000000402')
  await modal.locator('input[name="xboxMinutes"]').fill('240')
  await modal.locator('input[name="xboxAchId"]').fill('ach-360-offline')
  await modal.getByRole('button', { name: '生成内存预览', exact: true }).click()
  assert.match(await modal.innerText(), /无日期解锁 1 项（仅计生涯）/)
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()

  // 4. Switch / Switch 2 多行批量粘贴（含「至少 50 小时」约数不虚构秒数、精确分钟与零成就）
  await readerClick(page, '平台与导入')
  await modal.getByRole('button', { name: 'Switch / Switch 2', exact: true }).click()
  await blank('nswTitle', 'nswDevice', 'nswMinutes', 'nswDailyDate')
  await field('nswTitle').fill('零点岛')
  await field('nswMinutes').fill('0')
  await rejectManual(/设备/)
  await field('nswDevice').selectOption('Switch')
  await preview.click()
  assert.match(await modal.locator('.platform-game-list').innerText(), /Switch · 生涯 0 分钟/)
  await discard.click()
  await modal.locator('.batch-paste-box:not(.advanced-file-box) summary').click()
  await modal.locator('textarea[name="batchPasteText"]').fill(
    'Clockwork Orchard | Switch 2 | 2026-09-03, 2026-09-05 | 至少 50 小时\nInk Meadow | Switch | 2026-09-08 | 少于 1 小时'
  )
  await modal.getByRole('button', { name: '批量文本预览', exact: true }).click()
  assert.match(await modal.innerText(), /Switch 系列仅记录游玩活动/)
  assert.doesNotMatch(await modal.locator('.platform-game-list').innerText(), /成就|奖杯|解锁/)
  assert.match(await modal.innerText(), /至少 50 小时[\s\S]*未折算为精确秒数/)
  assert.match(await modal.innerText(), /新增 2 款/)
  assert.doesNotMatch(await modal.innerText(), /零点岛/)
  await modal.getByRole('button', { name: '确认写入本机档案', exact: true }).click()

  // 5. 四个来源全部点亮，无横向滚动溢出，切回演示仍完整显示全年
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.getByLabel('报告范围').selectOption('all')
  const careerText = await page.locator('body').innerText()
  assert.match(careerText, /已知解锁\s*1 项/)
  await readerClick(page, '查看生涯明细')
  assert.match(await modal.locator('.save-hint').innerText(), /4\s*个来源/)
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: '切回演示', exact: true }).click()
  const demoText = await page.locator('body').innerText()
  await checkOverview(page)
  assert.doesNotMatch(demoText, /Glass Harbor|Clockwork Orchard|Velvet Lantern/)

  // 6. 复用隔离页的内存宿主。首笔已经写入但回包失败，后续模拟版本冲突、旧票据和成功。
  await page.goto('about:blank')
  await page.addInitScript(({ prior, latest, library }) => {
    const calls = []
    const probe = window.platformProbe = { calls }
    const failures = ['unavailable', 'versionConflict', 'stalePreview']
    let revision = 1, issued = 0
    function list() { return { ...(revision === 1 ? prior : latest), version: 'v' + revision } }
    window.__archiveHarness = {
      async list() {
        calls.push('manual_list')
        if (revision === 2) await new Promise(resolve => { probe.release = resolve })
        return list()
      },
      async library() {
        calls.push('read_library')
        return revision === 1 ? { status: { state: 'empty', failures: [] }, snapshot: null } : library
      },
      platform: {
        async status() { return { sources: [] } },
        async preview() {
          const previewToken = 'p' + (++issued)
          if (issued === 1) throw { code: 'invalidInput', field: 'monthlySharesSum' }
          return {
            previewToken, platform: 'steam', sourceId: 'stub', channelLabel: '合成回顾',
            games: [], notes: [], warnings: [],
            summary: { newGames: 1, updatedGames: 0, totalSourceGames: 1, lifetimeGames: 0,
              periodPlayRows: 1, timeShares: 0, datedUnlocks: 0, undatedUnlocks: 0, manualOverlaps: 0, unchanged: false }
          }
        },
        async apply({ previewToken, expectedManualVersion }) {
          calls.push([previewToken, expectedManualVersion])
          const code = failures[revision - 1]
          revision++
          if (code) throw { code }
          return { list: list(), sources: [] }
        }
      }
    }
  }, {
    prior: sample([example({ title: '旧年岛', date: '2025-12', minutes: 0 })]),
    latest: sample([example({ title: '新年岛', minutes: null })], true),
    library: platform
  })
  await visitFixture(page, pathToFileURL(resolve('.checks/manual/index.html')).href + '#backup-fixture-only')
  await page.getByRole('button', { name: '我的报告', exact: true }).click()
  const openHub = () => readerClick(page, '平台与导入')
  const calls = () => page.evaluate(() => window.platformProbe.calls)
  const reads = ['manual_list', 'read_library']
  const expected = [...reads]
  await openHub()
  await field('steamReplayFile').setInputFiles(replayFile)
  assert.match(await error.innerText(), /占比合计超过/)
  await field('steamReplayFile').setInputFiles(replayFile)
  await discard.click()
  assert.deepEqual(await calls(), expected, '预览失败和放弃均留在表单，不提交或重读')
  const messages = [/未能确认平台写入结果.*核对/, /版本已变化.*核对/, /预览已失效.*核对/, /已写入本机档案/]
  for (const [i, message] of messages.entries()) {
    if (i) await openHub()
    await field('steamReplayFile').setInputFiles(replayFile)
    await confirm.evaluate(el => { el.click(); el.click() })
    if (!i) {
      await page.getByText('正在读取本机个人档案…', { exact: true }).waitFor()
      assert.equal(await modal.count(), 0)
      assert.equal(await page.getByLabel('报告范围').count(), 0)
      assert.deepEqual(await calls(), [...expected, ['p3', 'v1'], 'manual_list'])
      await page.evaluate(() => window.platformProbe.release())
    }
    const notice = await page.locator('.reader-body > .result').innerText()
    assert.match(notice, message)
    assert.doesNotMatch(notice, /保持不变|未作修改/)
    expected.push(['p' + (i + 3), 'v' + (i + 1)], ...reads)
    assert.deepEqual(await calls(), expected, '仅一次提交，顺序重读，并使用新票据和最新手填版本')
    assert.equal(await page.getByLabel('报告范围').inputValue(), '2026')
    assert.match(await page.locator('.personal .gi-kpis').innerText(), /3\s*小时/)
  }
  assert.deepEqual(errors, [])
  console.log('PASS: headless offline 4-platform hub preview, cancel, xlsx filter, apply, career & demo isolation.')
} finally {
  await browser.close()
}
