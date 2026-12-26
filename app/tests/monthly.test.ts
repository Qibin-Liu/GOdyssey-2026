import test from 'node:test'
import assert from 'node:assert/strict'
import { derive, type Snapshot } from '../src/report.ts'
import { derivePersonal, personalReport } from '../src/manual/report.ts'
import { formatTime, shareText, summaryText, timeText } from '../src/metric-text.ts'
import { example, linked, platform, sample } from './manual-data.ts'
import fixture from '../../docs/contracts/example.synthetic.json' with { type: 'json' }

const library = () => {
  const lib = structuredClone(platform)
  const snap = lib.snapshot!
  const source = snap.sources[0], game = source.games[0]
  delete source.completePlayWindows
  delete game.play
  snap.windows.year = { ...snap.windows.full, grain: 'range', from: '2026-01-01', until: '2026-12-10' }
  return { lib, snap, source, game, collect: () => personalReport(sample([]), lib),
    month: () => personalReport(sample([]), lib).years[0].months[0] }
}
const share = (fraction: number, gameId?: string) => ({
  window: 'full', ofWindow: 'year', fraction, denominator: 'source' as const, gameId
})

test('个人入口即使没有任何作品也读取平台占比。未绑定可单独查看手填', async () => {
  const { lib, source } = library()
  source.games = []
  source.timeShares = [share(.23), share(.23)]
  let calls = 0
  const result = await derivePersonal({ library: async () => { calls++; return lib } }, sample([]))
  assert.equal(calls, 1)
  const m = result.report.years[0].months[0]
  assert.equal(m.period, '2026-08')
  assert.deepEqual([m.sources, m.footprintCount, m.confirmedPlayedCount, m.hero], [1, 0, 0, undefined])
  assert.deepEqual(m.sourceTotals[0].duration, { kind: 'unknown' })
  assert.equal(m.sourceShares.length, 1)
  assert.equal(m.sourceShares[0].whole.until, '2026-12-10')
  assert.equal(m.sourceShares[0].fraction, .23)
  assert.equal(shareText(m.sourceShares[0], true), 'Steam · 2026-08 平台占比 23% · 按 2026-01-01 至 2026-12-09 平台游玩时间计算 · Asia/Shanghai')
  assert.equal(summaryText(m), '平台时间占比')
  assert.equal(result.report.career.seconds, undefined)
  const standalone = await derivePersonal({ library: async () => ({
    status: { state: 'unbound', failures: [] }, snapshot: null
  }) }, sample([example()]))
  assert.equal(standalone.alert, '')
  assert.equal(standalone.report.career.seconds, 5400)
})

test('原始占比、分母对象和日历口径决定可比性，不能用多个不同比例强选主角', () => {
  const { source, game, snap, month } = library()
  source.games.push({ id: 'a', title: '游灯' })
  source.timeShares = [share(.230001, game.id), share(.23, 'a')]
  assert.equal(month().heroBasis, 'share')
  assert.equal(month().hero?.title, game.title)
  assert.deepEqual([month().played, month().seconds], [2, undefined])
  source.timeShares[0].fraction = .23
  assert.equal(month().hero?.title, '游灯')
  source.timeShares.forEach(s => { s.denominator = 'game' })
  assert.equal(month().hero, undefined)
  game.play = [{ window: 'full', activeDates: ['2026-08-12'] }]
  assert.equal(month().heroBasis, 'days')
  assert.equal(month().hero?.days, 1)
  source.timeShares.forEach(s => { s.denominator = 'source' })
  snap.windows.short = { ...snap.windows.year, until: '2026-10-30' }
  source.timeShares[1].ofWindow = 'short'
  assert.equal(month().heroBasis, 'days')
  snap.windows.short.zone = 'UTC'
  assert.equal(month().rows.length, 1)
  assert.equal(month().rows[0].shares[0].fraction, .23)
  source.timeShares = [share(.23, game.id)]
  snap.sources.push({ ...structuredClone(source), id: 'other' })
  assert.equal(month().heroBasis, 'days')
  assert.equal(month().rows[0].key, month().hero?.key)
})

test('截断十二月仅标真实区间，同月的来源占比不落在某款作品上', () => {
  const { source, snap, month } = library()
  snap.windows.cut = { ...snap.windows.year, from: '2026-12-01' }
  source.timeShares = [{ ...share(0), window: 'cut' }]
  const m = month()
  assert.equal(m.key, '2026-12')
  assert.equal(m.sourceShares[0].part.until, '2026-12-10')
  assert.equal(m.sourceShares[0].fraction, 0)
  assert.match(shareText(m.sourceShares[0]), /2026-12-01 至 2026-12-09 平台占比 0%/)
  assert.equal(m.rows.length, 0)
  assert.equal(m.duration.kind, 'unknown')
})

test('显示层保留秒、明确零、未知和小计，区分仅有记录与已证实游玩', () => {
  assert.equal(formatTime(3661), '1 小时 1 分钟 1 秒')
  assert.equal(timeText({ kind: 'unknown' }), '')
  assert.equal(timeText({ kind: 'complete', seconds: 0 }), '0 分钟')
  const zero = personalReport(sample([example({ minutes: 0 })])).years[0]
  assert.equal(summaryText(zero), '已记录 1 款 · 已证实游玩 0 款 · 已知时长小计 0 分钟')
  const played = personalReport(sample([example({ minutes: null })])).years[0]
  assert.equal(summaryText(played), '已记录 1 款 · 已证实游玩 1 款')
})

test('按来源、游戏和事件去重，时刻按报告区归月，无时刻不能拆跨月范围', () => {
  const { game, snap, source, collect } = library()
  snap.windows.span = { ...snap.windows.full, grain: 'range', until: '2026-09-15', coverage: 'partial' }
  game.unlocks = [
    { window: 'span', events: [
      { id: 'before', at: '2026-08-31T15:59:59.9999999Z' }, { id: 'uncertain' },
      { id: 'after', at: '2026-08-31T16:00:00Z' }] },
    { window: 'full', events: [{ id: 'before' }, { id: 'untimed' }] }
  ]
  const [aug, sep] = collect().years[0].months
  assert.deepEqual([aug.key, aug.heroBasis, aug.unlocks, sep.key, sep.unlocks],
    ['2026-08', 'unlocks', 2, '2026-09', 1])
  assert.deepEqual([aug.footprintCount, aug.played, aug.seconds, sep.played], [1, 0, undefined, 0])
  assert.equal(aug.story.title, '有解锁记录')
  assert.equal(sep.hero?.partialUnlocks, true)
  game.workId = 'one'
  source.games.push({ ...game, id: 'second' })
  snap.sources.push({ ...structuredClone(source), id: 'second-platform', platform: 'psn' })
  const both = collect().years[0].months[0]
  assert.deepEqual([both.footprintCount, both.hero?.unlocks, both.sources], [1, 8, 2])
  snap.sources.forEach(s => { s.platform = 'nintendo' })
  assert.deepEqual(collect().years, [])
})

test('实际日历日期逐月去重，跨年范围、生涯和异时区秒数均不拆分', () => {
  const { game, snap, collect } = library()
  snap.windows.edge = { ...snap.windows.year, from: '2025-12-02', until: '2026-01-14' }
  snap.windows.other = { ...snap.windows.full, zone: 'UTC' }
  game.lifetimeSeconds = 120 * 3600
  game.play = [
    { window: 'edge', seconds: 62800, activeDates: ['2025-12-31','2026-01-01','2026-01-02'] },
    { window: 'year', activeDates: ['2026-01-01'] },
    { window: 'other', seconds: 4800, activeDates: ['2026-08-01'] }
  ]
  const report = collect()
  assert.deepEqual(report.years.map(y => [y.months[0].key, y.months[0].hero?.days, y.seconds]),
    [['2026-01', 2, undefined], ['2025-12', 1, undefined]])
  assert.equal(report.career.seconds, 120 * 3600)
  assert.equal(report.years[0].months[0].heroBasis, 'days')
})

test('完整月、整月内分段和逐日明细择一，源级完整仍需声明。排序不取整', () => {
  const { source, snap, game, month } = library()
  snap.windows.a = { ...snap.windows.full, grain: 'range', until: '2026-08-17' }
  snap.windows.b = { ...snap.windows.a, from: '2026-08-17', until: '2026-09-01' }
  snap.windows.incomplete = { ...snap.windows.full, coverage: 'partial' }
  game.play = [{ window: 'a', seconds: 600 }, { window: 'b', seconds: 3001 }, { window: 'incomplete', seconds: 1500 }]
  source.games.push({ title: '同分候选', id: 'a', play: [{ window: 'full', seconds: 3600 }] })
  assert.deepEqual(month().hero?.duration, { kind: 'complete', seconds: 3601 })
  assert.deepEqual(month().duration, { kind: 'subtotal', seconds: 7201 })
  game.play.push({ window: 'full', seconds: 3601 })
  source.completePlayWindows = ['full']
  assert.deepEqual(month().duration, { kind: 'complete', seconds: 7201 })
  assert.equal(month().hero?.sources[0].evidence[0].timed.length, 1)
  game.play.at(-1)!.seconds = 3600
  assert.equal(month().hero?.title, '同分候选')
})

test('手填只记月足迹、仅解锁、部分覆盖、已知零与未知均保留区别', () => {
  const unknown = example({ minutes: null })
  const report = personalReport(sample([unknown]))
  const m = report.years[0].months[0]
  assert.deepEqual([m.played, m.footprintCount, m.hero, m.rows[0].days, report.career.seconds],
    [1, 1, undefined, undefined, undefined])
  assert.deepEqual(m.duration, { kind: 'unknown' })
  const day = { ...unknown, precision: 'day' as const, date: '2026-08-03' }
  const zero = { ...day, id: 'zero', date: '2026-08-04', minutes: 0 }
  const both = personalReport(sample([day, zero])).years[0].months[0]
  assert.deepEqual(both.hero?.dates, ['2026-08-03'])
  assert.equal(both.heroBasis, 'days')
  assert.deepEqual(both.duration, { kind: 'subtotal', seconds: 0 })
  assert.deepEqual(both.rows[0].duration, both.duration)
  assert.deepEqual(both.rows[0].sources[0].duration, both.duration)
  assert.equal(both.rows[0].sources[0].evidence.length, 2)
  const mixed = personalReport(sample([unknown, example({ id: 'other', minutes: 300, workId: 'other' })]))
  for (const scope of [mixed.career, mixed.years[0], mixed.years[0].months[0]]) {
    assert.deepEqual(scope.duration, { kind: 'subtotal', seconds: 18000 })
    assert.equal(scope.played, 2)
  }
  assert.equal(mixed.years[0].months[0].hero?.key, 'work:other')
  assert.throws(() => personalReport(sample([example({ precision: 'lifetime', minutes: null })])))
  assert.throws(() => personalReport(sample([example({ minutes: undefined })])))
})

test('手填与平台相同日期取并集，多个不可去重的手填天数逐源保留', () => {
  const { game, lib } = library()
  game.play = [{ window: 'full', activeDates: ['2026-08-04','2026-08-06'] }]
  const day = example({ workId: linked.id, date: '2026-08-06', precision: 'day', minutes: null })
  const sum = personalReport(sample([day], true), lib).years[0].months[0]
  assert.deepEqual([sum.hero?.days, sum.played, sum.sources], [2, 1, 2])
  const days = example({ minutes: null, days: 8 })
  const monthly = personalReport(sample([days, { ...days, id:'else', source:'另一台', days: 9 }])).years[0].months[0]
  assert.equal(monthly.hero, undefined)
  assert.equal(monthly.rows[0].days, undefined)
  assert.deepEqual(monthly.rows[0].sources.map(s => s.days), [8,9])
})

test('同作月天数与平台实际日期无法去重时逐源保留，天数不单边选主角', () => {
  const { game, lib, source } = library()
  game.play = [{ window: 'full', activeDates: ['2026-08-04', '2026-08-06'] }]
  const list = sample([example({ workId: linked.id, minutes: null, days: 8 })], true)
  const month = () => personalReport(list, lib).years[0].months[0]
  const mixed = month()
  assert.deepEqual(mixed.rows[0].dates, ['2026-08-04', '2026-08-06'])
  assert.deepEqual(mixed.rows[0].sources.map(s => s.days), [2, 8])
  assert.deepEqual([mixed.rows[0].days, mixed.hero, mixed.seconds, mixed.played], [undefined, undefined, undefined, 1])

  const rival: typeof game = { id: 'rival', title: '游灯',
    play: [{ window: 'full', activeDates: ['2026-08-01', '2026-08-02', '2026-08-03'] }] }
  source.games.push(rival)
  assert.equal(month().hero, undefined)
  game.unlocks = [{ window: 'full', events: [{ id: 'one' }] }]
  const unlocked = month()
  assert.deepEqual([unlocked.heroBasis, unlocked.hero?.title], ['unlocks', game.title])

  source.timeShares = [share(.4, game.id), share(.6, rival.id)]
  const shared = month()
  assert.deepEqual([shared.heroBasis, shared.hero?.title], ['share', rival.title])
  rival.play = [{ window: 'full', seconds: 60 }]
  source.timeShares = [share(.8, game.id), share(.2, rival.id)]
  const timed = month()
  assert.deepEqual([timed.heroBasis, timed.hero?.title], ['seconds', rival.title])
})

test('手填按月与按日或另一份月天数冲突，保留逐源证据且不受输入顺序影响', () => {
  const monthly = example({ minutes: null, days: 8 })
  const daily = example({ id: 'day', precision: 'day', date: '2026-08-03', minutes: null, source: '乙' })
  const other = example({ id: 'month', minutes: null, days: 7, source: '乙' })
  const rival = example({ id: 'rival', workId: 'rival', title: '游灯', minutes: null, days: 3 })
  for (const second of [daily, other]) {
    for (const entries of [[monthly, second, rival], [rival, second, monthly]]) {
      const month = personalReport(sample(entries)).years[0].months[0]
      const row = month.rows.find(r => r.title === monthly.title)!
      assert.equal(row.days, undefined)
      assert.equal(row.sources.find(s => s.source === monthly.source)?.days, 8)
      assert.equal(row.sources.find(s => s.source === second.source)?.days, second.days ?? 1)
      assert.equal(month.hero, undefined)
    }
  }
  const sameSource = personalReport(sample([monthly, { ...daily, source: monthly.source }, rival])).years[0].months[0]
  const combined = sameSource.rows.find(r => r.title === monthly.title)!.sources[0]
  assert.deepEqual([combined.days, sameSource.hero], [undefined, undefined])
  assert.deepEqual(combined.evidence.map(f => [f.days, f.manualDate]), [[8, '2026-08'], [undefined, '2026-08-03']])
})

test('零天与缺少天数的作品不妨碍按日历去重或单独采用月天数', () => {
  const zero = example({ minutes: 0, days: 0 })
  const empty = example({ id: 'unknown', workId: 'unknown', title: '游灯', minutes: null })
  const daily = example({ id: 'day', precision: 'day', date: '2026-08-03', minutes: null, source: '乙' })
  const dates = personalReport(sample([zero, empty, daily, { ...daily, id: 'again', source: '丙' }])).years[0].months[0]
  assert.deepEqual([dates.heroBasis, dates.hero?.days, dates.seconds], ['days', 1, 0])
  assert.deepEqual(dates.hero?.sources.map(s => s.days), [0, 1, 1])
  const monthly = example({ id: 'month', minutes: null, days: 8, source: '乙' })
  const counted = personalReport(sample([zero, empty, monthly])).years[0].months[0]
  assert.deepEqual([counted.heroBasis, counted.hero?.days], ['days', 8])
  const zeros = personalReport(sample([zero, { ...zero, id: 'second', source: '乙' }])).years[0].months[0]
  assert.deepEqual([zeros.rows[0].days, zeros.hero, zeros.played], [0, undefined, 0])
  assert.deepEqual(personalReport(sample([])).years, [])
})

test('演示只选审定两个月。相同合成内容进入个人模式时保留五月日期', () => {
  const demo = derive(fixture as Snapshot)
  assert.deepEqual(demo.months.map(m => m.key), ['2026-08', '2026-09'])
  assert.equal(demo.seconds, 127 * 3600)
  const snap = structuredClone(fixture) as Snapshot
  snap.mode = 'personal'
  Object.values(snap.windows).forEach(w => { w.origin = 'user-import' })
  const year = personalReport(sample([]), { ...platform, snapshot: snap }).years[0]
  assert.deepEqual(year.months.map(m => m.key), ['2026-05','2026-08','2026-09'])
  assert.equal(year.months[0].seconds, undefined)
  assert.deepEqual(year.duration, { kind:'subtotal', seconds:127 * 3600 })
})

test('生涯解锁与生涯时长独立聚合，覆盖重复事件、同号异集合、无时刻历史事件、零与未知', () => {
  const { game, snap, lib, collect } = library()
  snap.windows.partialRange = { ...snap.windows.year, coverage: 'partial' }
  game.play = [{ window: 'full', seconds: 1200 }]
  game.unlocks = [
    { window: 'partialRange', events: [
      { id: 'set-a:7', at: '2026-08-10T04:00:00Z' },
      { id: 'set-a:7', at: '2026-08-10T04:00:00Z' },
      { id: 'set-b:7', at: '2026-09-02T04:00:00Z' },
      { id: 'legacy:undated' }
    ] },
    { window: 'full', events: [{ id: 'set-a:7' }] }
  ]
  const withoutLifetime = collect()
  assert.equal(withoutLifetime.career.unlocks, 3)
  assert.equal(withoutLifetime.career.seconds, 1200)

  game.lifetimeSeconds = 37800
  const withLifetime = collect()
  assert.equal(withLifetime.career.unlocks, 3)
  assert.equal(withLifetime.career.seconds, 37800)
  assert.deepEqual(withLifetime.years[0].months.map(m => [m.key, m.unlocks, m.seconds]),
    [['2026-08', 1, 1200], ['2026-09', 1, undefined]])

  // 关联手填生涯记录不覆盖或冲掉平台生涯解锁
  const manualLifetime = example({ workId: linked.id, precision: 'lifetime', date: undefined, minutes: 30 })
  const combined = personalReport(sample([manualLifetime], true), lib)
  assert.equal(combined.career.unlocks, 3)
  assert.equal(combined.career.seconds, 39600)

  // 完整窗口空列表保留明确 0，部分窗口空列表保持未知
  delete game.play
  game.lifetimeSeconds = 0
  game.unlocks = [{ window: 'full', events: [] }]
  const explicitZero = collect()
  assert.deepEqual([explicitZero.career.seconds, explicitZero.career.unlocks], [0, 0])

  game.lifetimeSeconds = 3600
  game.unlocks = [{ window: 'partialRange', events: [] }]
  const unknownUnlocks = collect()
  assert.deepEqual([unknownUnlocks.career.seconds, unknownUnlocks.career.unlocks], [3600, undefined])
})
