import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { batchPayload, blankImport, editImport, filePayload, manualPayload, positiveId } from '../src/manual/platform-input.ts'
import { combinedSwitch, switchApproximation, switchLabel } from '../src/manual/switch-reading.ts'

describe('未分机的主机读数只保留约数原文', () => {
  const base = { ...blankImport, nswTitle: '纸岛', nswDevice: combinedSwitch, nswApproxText: '玩了 5 小时以上' }
  it('批量和表单保留同一原文与设备范围，不补日期或时长', () => {
    assert.equal(switchLabel(combinedSwitch), '跨机合计或未分机')
    assert.equal(switchLabel('Switch 2'), 'Switch 2')
    for (const text of ['少しだけ', '５時間以上プレイ', '約 5 小時', '已遊玩 20 小時以上', 'Played for 80 hours or more', '至少 0 小时']) {
      const expected = { kind: 'nintendoActivity', titles: [{ title: '纸岛', device: combinedSwitch, displayPlaytimeText: text }] }
      assert.deepEqual(manualPayload('nintendo', { ...base, nswApproxText: text }), expected)
      assert.deepEqual(batchPayload('nintendo', '纸岛 | Switch / Switch 2 | | ' + text), expected)
    }
  })
  it('跨机卡拒绝混入实数、行程、矛盾上下界与空值', () => {
    for (const text of ['', '0', '0h', '1天2小时', 'over 5 hours or less', '至少 3 小时未満', '大约 3 周前', '2026-08-03']) {
      assert.equal(switchApproximation(text), false)
      assert.throws(() => manualPayload('nintendo', { ...base, nswApproxText: text }))
      assert.throws(() => batchPayload('nintendo', '纸岛 | Switch / Switch 2 | | ' + text))
    }
    for (const field of ['nswMinutes', 'nswDates', 'nswDailyDate', 'nswDailyMins']) {
      assert.throws(() => manualPayload('nintendo', { ...base, [field]: '0' }), /跨机/)
    }
    assert.throws(() => batchPayload('nintendo', '纸岛 | Switch / Switch 2 | 2026-03-01 | 至少5小时'), /跨机/)
  })
})

describe('个人导入只预览本次明确提供的事实', () => {
  const replay = { ...blankImport, replayYear: '2024', replayCutoff: '2024-12-12' }
  const psn = { ...blankImport, psnTitle: '试验湾', psnVerId: 'bay', psnWrapViewed: '2025-01-02' }

  it('空表单、空白粘贴和不完整的 ID 都不能作为记录', () => {
    for (const tab of ['steam', 'psn', 'xbox', 'nintendo'] as const) {
      assert.throws(() => manualPayload(tab, blankImport))
      if (tab !== 'steam') assert.throws(() => batchPayload(tab, '  \n# 备注\n// 备注'))
    }
    for (const value of ['', ' ', '0', '1e3', '3.2', '99x']) assert.equal(positiveId(value), undefined)
    assert.equal(positiveId(' 357 '), 357)
  })

  it('Replay 的明确 0% 保留，只填代表作品时不捎带占比', () => {
    assert.throws(() => manualPayload('steam', replay), /占比/)
    assert.deepEqual(manualPayload('steam', { ...replay, replayShares: '2024-06: 0%\n2024-07: 1%' }), {
      kind: 'steamReplay', year: 2024, decemberPartial: true, cutoffDate: '2024-12-12',
      monthlyShares: [{ month: '2024-06', fraction: 0 }, { month: '2024-07', fraction: 0.01 }]
    })
    assert.deepEqual(manualPayload('steam', {
      ...replay, replayCutoff: '2024-12-31', replayTitle: '纸岛', replayAppId: '357', replayDates: '2024-11-01'
    }), {
      kind: 'steamReplay', year: 2024, decemberPartial: false, cutoffDate: '2024-12-31', monthlyShares: [],
      games: [{ appId: 357, title: '纸岛', months: [{ month: '2024-11', activeDates: ['2024-11-01'] }] }]
    })
  })

  it('改年清除上一年资料，整年替换和删后重填都不能复用旧输入', () => {
    const draft = { ...replay, replayShares: '2024-12: 0%', replayDates: '2024-12-01', replayTitle: '纸岛', replayAppId: '357' }
    assert.deepEqual(editImport(draft, 'replayYear', '2024'), draft)
    assert.deepEqual(editImport(draft, 'replayYear', '2025'), { ...blankImport, replayYear: '2025' })
    const annual = { ...psn, psnWrapYear: '2024', psnWrapHours: '0', psnWrapRev: '2', batchPasteText: '试验湾 | ps4 | 0m' }
    const cleared = editImport(annual, 'psnWrapYear', '')
    assert.deepEqual(editImport(cleared, 'psnWrapYear', '2025'), { ...blankImport, psnWrapYear: '2025' })
    for (const extra of [{ replayCutoff: '' }, { replayCutoff: '2025-12-12' }, { replayShares: '2023-12: 0%' },
      { replayDates: '2025-01-01' }, { replayDates: '2024-12-13' }, { replayDates: '2024-02-30' }, { replayAppId: '' }]) {
      assert.throws(() => manualPayload('steam', { ...draft, ...extra }))
    }
  })

  it('PSN 缺年度卡、版本、奖杯必要项时不补值，次年查看和明确的零时长可以保留', () => {
    const annual = { ...psn, psnWrapYear: '2024', psnWrapHours: '0', psnWrapRev: '2', psnDurationVal: '0' }
    for (const name of ['psnWrapYear', 'psnWrapRev', 'psnWrapViewed', 'psnTitle']) {
      assert.throws(() => manualPayload('psn', { ...annual, [name]: '' }))
    }
    assert.deepEqual(manualPayload('psn', annual), {
      kind: 'psnWrapUp',
      annual: [{ year: 2024, revision: 2, viewedOn: '2025-01-02', duration: { value: '0', unit: 'hours' } }],
      versions: [{ id: 'bay', title: '试验湾', edition: 'unspecified' }],
      lifetime: [{ version: 'bay', viewedOn: '2025-01-02', duration: { value: '0', unit: 'hours' } }]
    })
    const trophy = { ...psn, psnWrapYear: '2024', psnWrapViewed: '', psnTrophyId: 'first', psnTrophyDate: '2024-05-03' }
    assert.throws(() => manualPayload('psn', trophy), /等级/)
    assert.deepEqual(manualPayload('psn', { ...trophy, psnTrophyGrade: 'gold' }), {
      kind: 'psnWrapUp', versions: [{ id: 'bay', title: '试验湾', edition: 'unspecified' }],
      trophies: [{ version: 'bay', group: 'base', id: 'first', grade: 'gold', earnedOn: '2024-05-03' }]
    })
  })

  it('Xbox、Switch 区分未知和明确为零，不能自动指定设备或把残缺分钟截成零', () => {
    const xbox = { ...blankImport, xboxTitle: '纸岛', xboxSessionDate: '2024-09-01' }
    assert.deepEqual(manualPayload('xbox', xbox), {
      kind: 'xboxStructured', titles: [{ title: '纸岛', sessions: [{ date: '2024-09-01' }] }]
    })
    assert.deepEqual(manualPayload('xbox', { ...xbox, xboxMinutes: '0', xboxSessionMins: '0' }), {
      kind: 'xboxStructured', titles: [{ title: '纸岛', minutesPlayed: 0, sessions: [{ date: '2024-09-01', minutes: 0 }] }]
    })
    assert.throws(() => manualPayload('xbox', { ...xbox, xboxMinutes: '0.5' }))
    const ns = { ...blankImport, nswTitle: '纸岛', nswDailyDate: '2024-09-01', nswMinutes: '0', nswDailyMins: '0' }
    assert.throws(() => manualPayload('nintendo', ns), /设备/)
    assert.throws(() => manualPayload('nintendo', { ...ns, nswDevice: 'Switch', nswApproxText: '少于一小时' }), /约数/)
    assert.deepEqual(manualPayload('nintendo', { ...ns, nswDevice: 'Switch' }), {
      kind: 'nintendoActivity', titles: [{ title: '纸岛', device: 'Switch', cumulativeMinutes: 0, daily: [{ date: '2024-09-01', minutes: 0 }] }]
    })
  })

  it('文件不套用手填年月或后备年月，不允许离线 JSON 触发直连', () => {
    const html = (year: string) => '<script id="steam-replay-data">{' + year +
      '"cutoff_date":"2024-12-12","monthly_playtime":[{"month":8,"percent":0}]}</script>'
    const read = (text: string) => filePayload('steam', 'replay', 'x.html', text)
    assert.throws(() => read(html('')), /年份/)
    assert.throws(() => read(html('"year":2023,')), /截止日/)
    assert.deepEqual(read(html('"year":2024,')), {
      kind: 'steamReplay', year: 2024, decemberPartial: true, cutoffDate: '2024-12-12',
      monthlyShares: [{ month: '2024-08', fraction: 0 }]
    })
    const json = (obj: unknown) => filePayload('steam', 'replay', 'x.json', JSON.stringify(obj))
    assert.throws(() => json({ year: 2024, monthlyShares: [{ month: '2024-08', fraction: 0 }] }), /截止日/)
    for (const kind of ['steamOfficialLive', 'psnGameplay', 'other']) assert.throws(() => json({ kind }), /离线数据/)
    assert.throws(() => json({ kind: 'steamOfficial', subject: '76561199000000002', ownedJson: '{}' }), /回顾入口只接受/)
  })

  it('批量文件和粘贴路径都不补示例查看日、版本或设备', () => {
    const row = '试验湾 | | 0m'
    const dated = row + ' | 2024-11-30'
    assert.throws(() => filePayload('psn', 'wrapup', 'x.txt', dated + '\n' + row), /查看日/)
    assert.throws(() => batchPayload('psn', row), /查看日/)
    const first = batchPayload('psn', '试验湾 | 0m', '2024-11-30')
    assert.deepEqual(first, filePayload('psn', 'wrapup', 'x.txt', '# 备注\n' + dated))
    assert.deepEqual(first, {
      kind: 'psnWrapUp', versions: [{ id: 'auto-unspecified-6a6737a28adfcfe9', title: '试验湾', edition: 'unspecified' }],
      lifetime: [{ version: 'auto-unspecified-6a6737a28adfcfe9', viewedOn: '2024-11-30', duration: { value: '0', unit: 'minutes' } }]
    })
    assert.deepEqual(manualPayload('psn', { ...blankImport, psnTitle: '试验湾', psnDurationVal: '0',
      psnDurationUnit: 'minutes', psnWrapViewed: '2024-11-30' }), first)
    assert.deepEqual(filePayload('xbox', 'default', 'x.txt', '试验湾\t\t0m'), {
      kind: 'xboxStructured', titles: [{ title: '试验湾', minutesPlayed: 0 }]
    })
    assert.throws(() => batchPayload('nintendo', '纸岛 | | 2024-09-01'), /设备/)
    assert.throws(() => filePayload('nintendo', 'default', 'x.csv', 'Title,Date,Minutes\n纸岛,2024-09-01,0'), /设备/)
  })
})
