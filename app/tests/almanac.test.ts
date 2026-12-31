import assert from 'node:assert/strict'
import test from 'node:test'
import { annualMedals, compareYears } from '../src/chronicle/almanac.ts'
import { careerHistory } from '../src/chronicle/career.ts'
import type { Entry, Library } from '../src/manual/model.ts'
import { personalReport } from '../src/manual/report.ts'
import { example, platform, sample } from './manual-data.ts'

function inspect(entries: Entry[], library?: Library) {
  const report = personalReport(sample(entries), library)
  const history = careerHistory(report, library)
  const gallery = annualMedals(history, report)
  const compare = (first: string, second: string) => compareYears(
    report.years.find(y => y.key === first)!, report.years.find(y => y.key === second)!, history.trails)
  return { report, history, gallery, compare }
}

function twoYears() {
  const lib = structuredClone(platform), snapshot = lib.snapshot!, source = snapshot.sources[0]
  snapshot.windows.past = { ...snapshot.windows.full, from: '2025-08-01', until: '2025-09-01' }
  source.completePlayWindows!.push('past')
  source.games[0].play!.push({ window: 'past', seconds: 0 })
  return lib
}

test('只比较两端完整且同来源的同月时长，保留零、持平、正负变化和空白', () => {
  const lib = twoYears(), source = lib.snapshot!.sources[0]
  for (const [past, now, change] of [[0, 0, 0], [0, 3601, 3601], [7200, 1, -7199]]) {
    source.games[0].play = [{ window: 'past', seconds: past }, { window: 'full', seconds: now }]
    const result = inspect([], lib).compare('2025', '2026')
    assert.equal(result.months.length, 12)
    assert.equal(result.months[0].left, undefined)
    assert.equal(result.months[0].change, undefined)
    assert.equal(result.months[7].left?.seconds, past)
    assert.equal(result.comparable, 1)
    assert.equal(result.change, change)
  }
  const other = { ...source, id: 'other', platform: 'psn' as const,
    games: [{ ...source.games[0], play: [{ window: 'past', seconds: 3600 }] }] }
  lib.snapshot!.sources.push(other)
  source.games[0].play = [{ window: 'full', seconds: 3600 }]
  const mixed = inspect([], lib).compare('2025', '2026')
  assert.equal(mixed.months[7].left?.kind, 'complete')
  assert.equal(mixed.months[7].right?.kind, 'complete')
  assert.equal(mixed.change, undefined)
  assert.equal(mixed.comparable, 0)
})

test('手填零小计、时长未知、仅解锁、平台占比和生涯累计不会被当成完整时长', () => {
  const lib = structuredClone(platform), snapshot = lib.snapshot!, source = snapshot.sources[0]
  snapshot.windows.other = { ...snapshot.windows.full, from: '2026-07-01', until: '2026-08-01' }
  source.timeShares = [{ window: 'full', ofWindow: 'full', denominator: 'source', fraction: 0 }]
  source.games = [{ id: 't', title: '只留解锁', lifetimeSeconds: 555555,
    unlocks: [{ window: 'other', events: [{ id: 'steam', kind: 'platinum' }] }] }]
  const { compare, gallery, history } = inspect([
    example({ date: '2025-07', minutes: null }), example({ date: '2025-08', minutes: 0 }),
    example({ date: '2025-09', counting: 'review' }), example({ date: '2026-08', counting: 'reference' }),
    example({ precision: 'lifetime', date: undefined, minutes: 9999999 })
  ], lib)
  const { months, comparable, change } = compare('2025', '2026')
  assert.equal(months[6].left?.kind, 'trace')
  assert.equal(months[6].right?.kind, 'unlocks')
  assert.equal(months[7].left?.kind, 'subtotal')
  assert.equal(months[7].left?.seconds, 0)
  assert.equal(months[7].right?.share, 0)
  assert.equal(months[7].right?.seconds, undefined)
  assert.equal(months[8].left, undefined)
  assert.equal(comparable, 0)
  assert.equal(change, undefined)
  assert.equal(history.years[1].marks.get(8)?.level, 0)
  assert.deepEqual(gallery[1].medals, [])
})

test('新见按全部年份首次游玩证据，跨年按关联作品，同名、空白年和零时长均不构成重逢', () => {
  const { compare, gallery } = inspect([
    example({ date: '2021-01', workId: 'old' }),
    example({ date: '2023-02', workId: 'prior' }),
    example({ date: '2023-09', workId: 'same', title: '星影', minutes: null }),
    example({ date: '2025-01', workId: 'old' }),
    example({ date: '2025-03', workId: 'new' }),
    example({ date: '2025-10', workId: 'same', title: '星影' }),
    example({ date: '2025-12', workId: 'zero', minutes: 0 })
  ])
  const result = compare('2023', '2025')
  assert.deepEqual(result.together, [{ title: '星影', from: '2023-09', to: '2025-10' }])
  assert.deepEqual(result.newWorks, [{ title: '纸月航行', to: '2025-03' }])
  assert.deepEqual(result.reunions, [])
  assert.equal(gallery[2].medals.find(m => m.kind === 'companion')?.month, '2025-01')
})

test('每次跨年重逢都保留两端，不能拿生涯最长间隔代替选中两年，部分日期不成立', () => {
  const lib = structuredClone(platform), snapshot = lib.snapshot!, game = snapshot.sources[0].games[0]
  snapshot.windows.long = { ...snapshot.windows.full, grain: 'range', from: '2022-10-01', until: '2026-09-01' }
  game.play = [{ window: 'long', activeDates: ['2022-10-10', '2023-01-10', '2026-08-10'] }]
  const { compare, history, gallery } = inspect([], lib)
  assert.equal(history.returning?.returning?.to, '2026-08-10')
  assert.deepEqual(compare('2022', '2023').reunions,
    [{ title: game.title, from: '2022-10-10', to: '2023-01-10', days: 92 }])
  assert.equal(compare('2022', '2026').reunions.length, 0)
  assert.equal(gallery.filter(y => y.medals.some(m => m.kind === 'reunion')).length, 2)
  snapshot.windows.long.coverage = 'partial'
  assert.deepEqual(inspect([], lib).compare('2022', '2023').reunions, [])
})

test('四平台与常青需要明确的作品游玩依据，勋章按达成月定位，补录后重算', () => {
  const entries = [
    example({ source: 'Steam', date: '2025-01' }),
    example({ source: 'PSN', date: '2025-02', minutes: null }),
    example({ source: 'Xbox', date: '2025-03' }),
    example({ source: '其他', device: 'Switch', date: '2025-04', note: 'SYNTHETIC_NOTE_PRIVATE' }),
    example({ source: 'Switch', date: '2025-05', minutes: 0 }),
    example({ source: 'Switch', date: '2025-06', minutes: null })
  ]
  const { gallery } = inspect(entries)
  assert.deepEqual(gallery[0].medals.map(m => [m.kind, m.month]),
    [['start', '2025-01'], ['evergreen', '2025-03'], ['platforms', '2025-06']])
  assert.equal(JSON.stringify(gallery).includes('SYNTHETIC_NOTE_PRIVATE'), false)
  assert.deepEqual(inspect(entries.slice(0, 5)).gallery[0].medals.map(m => m.kind), ['start', 'evergreen'])
  assert.deepEqual(inspect([entries[0], entries[2], entries[3]]).gallery[0].medals.map(m => m.kind), ['start'])
  const year = Array.from({ length: 12 }, (_, i) => example({ date: '2024-' + String(i + 1).padStart(2, '0') }))
  assert.equal(inspect(year).gallery[0].medals.find(m => m.kind === 'calendar')?.month, '2024-12')
})

test('首枚有据白金只认最早可定位的 PSN 月份，不推测同月先后、生涯白金或年度卡', () => {
  const lib = twoYears(), snapshot = lib.snapshot!, source = snapshot.sources[0]
  source.platform = 'psn'
  lib.psnCards = [{ year: 2020, revision: 1, sourceId: 'stub', viewedOn: '2020-12-12' }]
  snapshot.windows.range = { ...snapshot.windows.full, grain: 'range', from: '2024-01-01', until: '2025-01-01' }
  const trophy = { id: 'a', kind: 'platinum' }
  source.games = [
    { id: 'one', title: '霜河', unlocks: [{ window: 'full', events: [trophy] },
      { window: 'range', events: [{ id: 'career', kind: 'platinum' }] }] },
    { id: 'two', title: '雾桥', unlocks: [{ window: 'past', events: [trophy, trophy] }] }
  ]
  const { gallery, history } = inspect([], lib)
  assert.equal(gallery.length, 2)
  assert.equal(gallery[0].medals[0].month, '2025-08')
  assert.match(gallery[0].medals[0].detail, /雾桥/)
  assert.equal(gallery[1].medals.length, 0)
  assert.equal(history.years[0].played, 0)
  source.games[0].unlocks!.push({ window: 'past', events: [{ ...trophy, id: 'b' }] })
  const tied = inspect([], lib).gallery[0].medals[0]
  assert.match(tied.detail, /2 枚，未分先后/)
  assert.doesNotMatch(tied.detail, /雾桥|霜河/)
})

test('同月多枚有明确时刻的白金按时间排序，快照不可用时不残留旧奖章', () => {
  const lib = twoYears(), source = lib.snapshot!.sources[0]
  source.platform = 'psn'
  source.games = ['2026-08-02T07:00:00Z', '2026-08-01T07:00:00Z'].map((at, index) => ({
    id: 'ps-' + index, title: index ? '清晨' : '傍晚', unlocks: [
      { window: 'full', events: [{ id: 'p', kind: 'platinum', at }] }
    ]
  }))
  const entry = example({ date: '2026-01' })
  const medal = inspect([entry], lib).gallery[0].medals.find(m => m.kind === 'platinum')
  assert.match(medal!.detail, /清晨/)
  lib.status.state = 'unavailable'
  assert.deepEqual(inspect([entry], lib).gallery[0].medals.map(m => m.kind), ['start'])
})

test('可比月份只加总完整交集，单边有时长或夹有未知的月份不进入同期增减', () => {
  const lib = twoYears(), snapshot = lib.snapshot!, source = snapshot.sources[0]
  for (const [name, year, seconds] of [['old', '2025', 7200], ['new', '2026', 600]] as const) {
    snapshot.windows[name] = { ...snapshot.windows.full, from: year + '-11-01', until: year + '-12-01' }
    source.completePlayWindows!.push(name)
    source.games[0].play!.push({ window: name, seconds })
  }
  const result = inspect([example({ date: '2026-06', minutes: 10 })], lib).compare('2025', '2026')
  assert.equal(result.comparable, 2)
  assert.equal(result.change, 10800 - 6600)
  assert.equal(result.months[5].change, undefined)
  const withGap = inspect([example({ date: '2026-11', minutes: null })], lib).compare('2025', '2026')
  assert.equal(withGap.months[10].right?.kind, 'subtotal')
  assert.equal(withGap.months[10].change, undefined)
  assert.equal(withGap.comparable, 1)
  assert.equal(withGap.change, 10800)
})

test('完整两年的时长只加总同月，平台顺序和并列不影响口径，年份必须不同且有序', () => {
  const lib = structuredClone(platform), snapshot = lib.snapshot!, source = snapshot.sources[0]
  source.games[0].play = []
  source.completePlayWindows = []
  for (let i = 0; i < 24; i++) {
    const from = new Date(Date.UTC(2024, i, 1)).toISOString().slice(0, 10)
    const until = new Date(Date.UTC(2024, i + 1, 1)).toISOString().slice(0, 10)
    snapshot.windows[from] = { ...snapshot.windows.full, from, until }
    source.completePlayWindows.push(from)
    source.games[0].play.push({ window: from, seconds: i < 12 ? 3600 : 3660 })
  }
  const second = structuredClone(source)
  second.id = 'second'
  second.platform = 'xbox'
  snapshot.sources.push(second)
  const { compare, report, history } = inspect([], lib)
  assert.throws(() => compare('2025', '2025'), RangeError)
  assert.throws(() => compare('2025', '2024'), RangeError)
  assert.equal(report.years[0].duration.kind, 'complete')
  assert.equal(report.years[1].duration.kind, 'complete')
  assert.equal(history.years[0].preferred.leaders.length, 2)
  assert.equal(history.years[0].marks.get(2)?.platform, undefined)
  assert.equal(history.years[0].heroes?.winners.length, 2)
  report.years[0].months[0].sourceTotals.reverse()
  const compared = compare('2024', '2025')
  assert.equal(compared.comparable, 12)
  assert.equal(compared.change, 12 * 120)
  assert.ok(compared.months.every(m => m.change === 120))
  const channels = report.years[0].months[1].sourceTotals
  channels[0] = channels[1]
  assert.equal(compare('2024', '2025').comparable, 11)
})

test('只有月度零读数和平台占比的年份不选主角、不给游玩勋章，也不凭空补齐空白年份', () => {
  const lib = structuredClone(platform), source = lib.snapshot!.sources[0]
  source.timeShares = [{ window: 'full', ofWindow: 'full', denominator: 'source', fraction: .375 }]
  source.games = []
  const { history, compare, gallery } = inspect([example({ date: '2010-08', minutes: 0 })], lib)
  const result = compare('2010', '2026')
  assert.equal(history.years[1].missingYears, 15)
  assert.ok(history.years.every(y => !y.heroes && !y.preferred.leaders.length && y.marks.get(8)?.level === 0))
  assert.ok(gallery.every(y => !y.medals.length))
  assert.equal(result.months[7].left?.seconds, 0)
  assert.equal(result.months[7].right?.share, .375)
  assert.equal(result.change, undefined)
  assert.deepEqual([...result.together, ...result.newWorks, ...result.reunions], [])
})

test('同名作品跨五十余年按关联键区分，只有日期证据才产生重逢，手填记录不暴露自定义标识', () => {
  const title = '灯'.repeat(200)
  const entries = Array.from({ length: 57 }, (_, i) => example({
    title, id: 'id-' + i, workId: 'SYNTHETIC_WORK_ID', date: (1970 + i) + '-01', device: 'SYNTHETIC_DEVICE'
  }))
  const { history, gallery, compare } = inspect([...entries, example({
    title, id: 'new', date: '2026-12', workId: 'SYNTHETIC_OTHER_ID', note: 'SYNTHETIC_NOTE'
  })])
  assert.equal(history.years.length, 57)
  assert.equal(history.trails.length, 2)
  assert.equal(history.trails[0].points.length, 57)
  assert.equal(gallery.filter(y => y.medals.some(m => m.kind === 'companion')).length, 56)
  const result = compare('1970', '2026')
  assert.deepEqual(result.together, [{ title, from: '1970-01', to: '2026-01' }])
  assert.deepEqual(result.newWorks, [{ title, to: '2026-12' }])
  assert.deepEqual(result.reunions, [])
  assert.doesNotMatch(JSON.stringify({ history, gallery, result }), /SYNTHETIC_/)
})
