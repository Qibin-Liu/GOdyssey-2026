import assert from 'node:assert/strict'
import { checkShareDownloads, downloadBytes } from '../../app/scripts/check-share-downloads.mjs'
import { annualSettings, projectOption } from './check-project.mjs'

export async function checkStudioImports(page) {
  const btn = name => page.getByRole('button', { name, exact: true })
  const hub = page.locator('dialog.platform-hub')
  const clear = async () => {
    await projectOption(page, '清空本页数据')
    const sheet = page.getByRole('dialog', { name: '清空本页数据？' })
    assert(await sheet.getByRole('button', { name: '取消' }).evaluate(el => el === document.activeElement))
    await sheet.getByRole('button', { name: '先保存工程' }).waitFor()
    await sheet.getByRole('button', { name: '确认清空' }).click()
    await page.getByRole('heading', { name: '从一款游戏开始' }).waitFor()
    assert.equal(await btn('导入回执').count(), 0)
    assert.equal(await btn('保存工程').count(), 0)
  }
  const open = async () => {
    if (!await btn('平台与导入').isVisible()) await btn('档案工具').click()
    await btn('平台与导入').click()
    await hub.locator('[name=steamReplayFile]').waitFor()
    assert.equal(await hub.locator('[name=steamApiKey]').count(), 0)
    assert.doesNotMatch(await hub.innerText(), /官方 Web API 直连/)
  }
  const read = async (platform, body, expected, unchanged = false) => {
    await open()
    const psn = platform === 'psn'
    if (psn) await hub.getByRole('button', { name: 'PSN', exact: true }).click()
    await hub.locator(psn ? '[name=psnXlsxFile]' : '[name=steamReplayFile]').setInputFiles({
      name: psn ? 'table.csv' : 'steam.json',
      mimeType: psn ? 'text/csv' : 'application/json',
      buffer: Buffer.from(psn ? 'Name,Date Of Play,Seconds\n' + body : JSON.stringify(body))
    })
    const metric = hub.locator('.platform-metrics')
    await metric.waitFor()
    assert.match(await metric.innerText(), expected)
    assert.doesNotMatch(await hub.innerText(), /确认写入本机档案/)
    await btn(unchanged ? '确认（无新增变更）' : '确认加入本页').click()
    await hub.waitFor({ state: 'detached' })
    await page.locator('.personal .reader-body').waitFor()
    if (!unchanged) await page.getByText(/已加入本页，刷新后清空/).waitFor()
  }
  const replay = (year, games) => ({
    kind: 'steamReplay', year, cutoffDate: year + '-12-14', decemberPartial: true,
    games: games.map(([appId, title, m]) => ({ appId, title, months: [{ month: year + '-03', ...m }] }))
  })
  const pack = replay(2025, [[980001, '仅有占比的隐私作品', { shareFraction: .65 }], [980002, '雾港远航', { seconds: 7200 }]])
  await read('steam', pack, /新增 2 款 · 更新 0 款/)
  await read('steam', replay(2024, [[980003, '另一个年份', { seconds: 3600 }]]), /合并后共 3 款/)
  await read('steam', pack, /新增 0 款 · 更新 0 款/, true)
  await btn('导入回执').click()
  const receipt = page.getByRole('region', { name: '最近一次导入' })
  assert.match(await receipt.innerText(), /本次没有变更/)
  assert.equal(await btn('撤回上次导入').count(), 0)
  await page.keyboard.press('Escape')
  await page.getByLabel('报告范围').selectOption('2024')
  for (const entry of ['分享我的年度回顾', '导出脱敏分享']) {
    await btn(entry).click()
    const share = await annualSettings(page)
    assert.equal(await share.getByLabel('分享年份').inputValue(), '2024')
    assert.doesNotMatch(await share.locator('.share-preview').innerText(), /雾港远航|仅有占比的隐私作品/)
    await btn('取消').click()
  }
  await page.getByLabel('报告范围').selectOption('2025')
  await btn('导出脱敏分享').click()
  const share = await annualSettings(page)
  assert.deepEqual(await share.getByLabel('分享年份').locator('option').allTextContents(), ['2025 年', '2024 年'])
  await share.getByRole('button', { name: '公开 · 仅有占比的隐私作品' }).click()
  await share.getByLabel('分享年份').selectOption('2024')
  await share.getByRole('button', { name: '公开 · 另一个年份' }).waitFor()
  await share.getByLabel('分享年份').selectOption('2025')
  await share.getByRole('button', { name: '已隐藏 · 仅有占比的隐私作品' }).waitFor()
  await checkShareDownloads(page, share, { visible: '雾港远航', seconds: 7200,
    hidden: ['仅有占比的隐私作品', '另一个年份', '980001', '980002', '2025-03-01'] })
  await btn('取消').click()
  await clear()
  await read('psn', '庭院序曲,2025-01-02,1800\n庭院序曲,2025-01-02,1800', /新增 1 款 · 更新 0 款/)
  await read('psn', '跨月星光,2025-01-31T18:30:00Z,1200', /合并后共 2 款/)
  await btn('导出脱敏分享').click()
  await annualSettings(page)
  const result = JSON.parse((await downloadBytes(page, share, '下载脱敏 JSON', /\.json$/)).toString('utf8'))
  assert.deepEqual(result.months.map(m => [m.key, m.duration.seconds, m.games[0].title]),
    [['2025-01', 1800, '庭院序曲'], ['2025-02', 1200, '跨月星光']])
  await btn('取消').click()
  await clear()
  console.log('Studio 跨年补入、重放、纯占比隐藏、四种下载、PSN 去重与跨月归日通过。')
}
