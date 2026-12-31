import assert from 'node:assert/strict'
import test from 'node:test'
import { careerHistory } from '../src/chronicle/career.ts'
import { coverageForYear, coverageYears } from '../src/chronicle/coverage.ts'
import type { Library } from '../src/manual/model.ts'
import { personalReport } from '../src/manual/report.ts'
import { example, platform, sample } from './manual-data.ts'
import { monthlyLibrary } from './monthly-data.ts'

const covered = (library: Library = structuredClone(platform)) => {
  const list = sample([])
  const report = personalReport(list, library)
  return { coverage: coverageForYear(report, list, '2026', library), history: careerHistory(report, library) }
}

test('十二个月分别保留空白、待核、零小计、未知和回顾月卡，备查不进入统计', () => {
  const list = sample([
    example({ date: '2026-02', minutes: 0 }),
    example({ date: '2026-03', minutes: null }),
    example({ date: '2026-05', minutes: null, source: 'Steam Replay', note: '隐私金丝雀 81%' }),
    example({ date: '2026-07', counting: 'review', conflicts: [{ kind: 'possibleDuplicate' }, { kind: 'platform' }] }),
    example({ date: '2026-08', counting: 'reference' }),
    example({ date: '2025-02', counting: 'review' }),
    example({ date: '2026-10', workId: 'test', title: 'Steam #4269' }),
    example({ date: '2026-11', workId: 'test', title: 'Steam #4269' })
  ])
  const report = personalReport(list)
  const view = coverageForYear(report, list, '2026')
  assert.deepEqual(coverageYears(report, list), ['2026', '2025'])
  assert.deepEqual([view.recorded, view.timed, view.complete, view.review, view.missingTitles], [5, 3, 0, 2, 1])
  assert.equal(view.months.length, 12)
  assert.equal(view.months[0].reading, undefined)
  assert.equal(view.months[1].reading?.kind, 'subtotal')
  assert.equal(view.months[1].reading?.seconds, 0)
  assert.equal(view.months[2].reading?.seconds, undefined)
  assert.equal(view.months[2].reading?.kind, 'trace')
  assert.equal(view.months[4].reading?.kind, 'replay')
  assert.equal(view.months[4].reading?.share, undefined)
  assert.equal(view.months[6].pending, 1)
  assert.equal(view.months[7].reading, undefined)
  assert.deepEqual([...view.channels.find(c => c.channel === 'steam')!.replay], ['2026-05'])
  assert.equal(JSON.stringify(view).includes('金丝雀'), false)
})

test('平台级占比无需作品也能成月，0% 不能变成零时长或年度主角', () => {
  const lib = monthlyLibrary('ratio-fixture-only')!
  for (const value of [.23, 0]) {
    lib.snapshot!.sources[0].timeShares![0].fraction = value
    const { coverage, history } = covered(lib)
    const august = coverage.months[7].reading!
    assert.equal(august.kind, 'share')
    assert.equal(august.share, value)
    assert.equal(august.seconds, undefined)
    assert.equal(coverage.channels.find(c => c.channel === 'steam')!.shares.size, 1)
    assert.equal(history.first.key, '2026-08')
    assert.equal(history.firstTitle, undefined)
    assert.deepEqual(history.years[0].platforms, ['steam'])
    assert.equal(history.trails.length, 0)
    assert.equal(history.years[0].heroes, undefined)
    assert.equal(history.years[0].preferred.leaders.length, 0)
  }
})

test('有占比又有日期时，完整度不误判为只有占比。完整窗口的 0 与空白区分', () => {
  const mixed = covered(monthlyLibrary('monthly-fixture-only'))
  assert.equal(mixed.coverage.months[7].reading?.kind, 'mixed')
  const lib = structuredClone(platform)
  lib.snapshot!.sources[0].games[0].play![0].seconds = 0
  const { coverage, history } = covered(lib)
  assert.equal(coverage.complete, 1)
  assert.equal(coverage.months[7].reading?.seconds, 0)
  assert.equal(coverage.channels[0].zero.size, 1)
  assert.equal(history.years[0].heroes, undefined)
  assert.equal(history.trails[0].years.length, 0)
})

test('年度卡、约数卡、生涯累计不造月报，平台不可用不沿用当前快照', () => {
  const lib = structuredClone(platform)
  lib.psnCards = [{ year: 2024, revision: 1, viewedOn: '2024-12-11', sourceId: 'psn' }]
  lib.switchCards = [{ title: '心屿', displayPlaytimeText: '至少 3 小时', device: 'Switch 2', sourceId: 'sw' }]
  lib.snapshot!.sources[0].games = [{ id: 'a', title: '生涯', lifetimeSeconds: 600000 }]
  const { history, coverage } = covered(lib)
  assert.equal(history.first, undefined)
  assert.equal(history.trails.length, 0)
  assert.equal(coverage.recorded, 0)
  assert.equal(coverage.channels.find(c => c.channel === 'steam')!.lifetime, true)
  assert.equal(coverage.channels.find(c => c.channel === 'nintendo')!.standalone, true)
  assert.equal(coverage.channels.find(c => c.channel === 'psn')!.standalone, false)
  const list = sample([]), report = personalReport(list, lib)
  assert.deepEqual(coverageYears(report, list, lib), ['2024'])
  assert.equal(coverageForYear(report, list, '2024', lib).channels.find(c => c.channel === 'psn')!.standalone, true)
  lib.status.state = 'unavailable'
  const { coverage: missing } = covered(lib)
  assert.equal(missing.status, 'unavailable')
  assert.equal(missing.channels.some(c => c.standalone || c.lifetime), false)
})

test('按作品 ID 串起跨年跨设备轨迹，同名不合并，缺月仅表述记录间距', () => {
  const list = sample([
    example({ date: '2026-02', device: 'PS5', source: 'PSN' }),
    example({ date: '2026-02', device: 'PS4', source: 'PSN' }),
    example({ date: '2022-12', device: 'PC', source: 'Steam', minutes: null }),
    example({ date: '2024-12', device: 'PC', source: 'Steam', minutes: 0 }),
    example({ date: '2021-01', device: '金丝雀设备', source: '金丝雀来源', workId: '金丝雀ID' }),
    example({ date: '2026-01', device: '金丝雀设备', source: '金丝雀来源', workId: 'other' })
  ])
  const history = careerHistory(personalReport(list))
  assert.deepEqual(history.years.map(y => [y.key, y.missingYears]), [['2021', 0], ['2022', 0], ['2024', 1], ['2026', 1]])
  assert.equal(history.trails.length, 3)
  assert.equal(history.first.key, '2021-01')
  assert.equal(history.firstTitle, '纸月航行')
  const longest = history.enduring[0]
  assert.deepEqual(longest.years, ['2022', '2026'])
  assert.deepEqual(longest.platforms, ['steam', 'psn'])
  assert.deepEqual(longest.devices, ['PC', 'PS5', 'PS4'])
  assert.equal(longest.points.length, 3)
  assert.equal(history.returning, undefined)
  assert.deepEqual(history.apart!.apart, { from: '2022-12', to: '2026-02', months: 38 })
  assert.equal(JSON.stringify(history).includes('金丝雀'), false)
  assert.deepEqual(history.years.at(-1)!.preferred, { leaders: ['psn'], months: 1, manual: true })
})

test('完整日期证明可跨年重逢，缺失窗口和跨设备时都不能推论整部作品', () => {
  const lib = structuredClone(platform)
  const snapshot = lib.snapshot!
  snapshot.windows.range = { ...snapshot.windows.full, grain: 'range', from: '2025-12-01', until: '2026-09-01' }
  const game = snapshot.sources[0].games[0]
  game.workId = 'shared'
  game.play = [{ window: 'range', activeDates: ['2025-12-20', '2026-01-07', '2026-08-05'] }]
  assert.deepEqual(covered(lib).history.returning?.returning, { from: '2026-01-07', to: '2026-08-05', days: 210 })
  snapshot.windows.range.coverage = 'partial'
  assert.equal(covered(lib).history.returning, undefined)
  snapshot.windows.range.coverage = 'complete'
  snapshot.windows.march = { ...snapshot.windows.full, from: '2026-03-01', until: '2026-04-01' }
  game.play.push({ window: 'march', seconds: 60 })
  assert.equal(covered(lib).history.returning, undefined)
  game.play.pop()
  snapshot.sources.push({ id: 'psn', platform: 'psn', games: [
    { id: 'ps', title: game.title, device: 'PS5', firstPlayedOn: '2026-02-01', workId: 'shared' }
  ] })
  const history = covered(lib).history
  assert.equal(history.returning, undefined)
  assert.equal(history.trails.length, 1)
  assert.deepEqual(history.years.at(-1)!.preferred.leaders, ['steam'])
})

test('手填平台与共享账本一致，设备名大小写不虚增数量，未填平台不按设备推测', () => {
  const list = sample([
    example({ date: '2026-01', device: 'PC', source: 'Xbox Series X' }),
    example({ date: '2026-02', device: 'pc', source: 'xCloud' }),
    example({ date: '2026-03', device: 'PC', source: '其他来源' }),
    example({ date: '2026-04', device: 'PC', source: 'STEAM REPLAY', minutes: 0 })
  ])
  const report = personalReport(list)
  const history = careerHistory(report)
  assert.deepEqual(history.trails[0].devices, ['PC'])
  assert.deepEqual(history.years[0].preferred, { leaders: ['xbox'], months: 2, manual: true })
  const view = coverageForYear(report, list, '2026')
  assert.deepEqual([...view.channels.find(c => c.channel === 'manual')!.months], ['2026-03'])
  assert.equal(view.channels.find(c => c.channel === 'steam')!.replay.size, 0)
})

test('跨机合计和设备未注明不能多算设备，平台活跃月并列保留', () => {
  const lib = structuredClone(platform)
  const source = lib.snapshot!.sources[0]
  source.games[0].workId = 'linked'
  source.games[0].device = 'PC'
  lib.snapshot!.sources.push({ id: 'sw', platform: 'nintendo', games: [
    { ...source.games[0], device: 'Switch / Switch 2' },
    { ...source.games[0], id: 'x', device: undefined }
  ] })
  const history = covered(lib).history
  assert.deepEqual(history.trails[0].devices, ['PC'])
  assert.deepEqual(history.years[0].preferred.leaders, ['steam', 'nintendo'])
  lib.snapshot!.sources[1].games[0].device = 'Switch'
  assert.deepEqual(covered(lib).history.trails[0].devices, ['PC', 'Switch'])
})

test('年度主角先看已知时长，再看游玩月数，平局保留且定位只落在有依据的月份', () => {
  const list = sample([
    example({ date: '2025-01', minutes: 5 }), example({ date: '2025-04', minutes: 12 }),
    example({ date: '2025-12', workId: 'b', title: '星光', minutes: 17 }),
    example({ date: '2026-02', minutes: null }), example({ date: '2026-05', minutes: null }),
    example({ date: '2026-05', workId: 'b', title: '星光', minutes: null }),
    example({ date: undefined, precision: 'lifetime', workId: 'b', title: '星光', minutes: 99999 })
  ])
  const history = careerHistory(personalReport(list))
  const [timed, untimed] = history.years.map(y => y.heroes!)
  assert.equal(timed.basis, 'seconds')
  assert.deepEqual(timed.winners.map(h => h.value), [1020, 1020])
  assert.deepEqual(timed.winners.map(h => h.key).sort(), ['2025-04', '2025-12'])
  assert.equal(untimed.basis, 'months')
  assert.equal(untimed.winners.length, 1)
  assert.equal(untimed.winners[0].value, 2)
  assert.equal(untimed.winners[0].key, '2026-02')
  assert.equal(history.enduring.length, 2)
})

test('仅解锁可独立成章，不折算游玩月、设备偏好或时长，零解锁也保留', () => {
  const lib = monthlyLibrary('trophy-fixture-only')!
  const { history, coverage } = covered(lib)
  assert.equal(coverage.months[7].reading!.kind, 'unlocks')
  assert.equal(history.years[0].heroes!.basis, 'unlocks')
  assert.equal(history.years[0].heroes!.winners[0].value, 1)
  assert.equal(history.years[0].played, 0)
  assert.equal(history.trails[0].points[0].seconds, undefined)
  assert.equal(history.years[0].preferred.leaders.length, 0)
  lib.snapshot!.sources[0].games[0].unlocks![0].events = []
  assert.equal(covered(lib).coverage.channels[0].unlocks, 0)
  assert.equal(covered(lib).history.years[0].heroes, undefined)
})
