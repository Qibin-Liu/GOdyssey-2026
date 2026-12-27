import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import annual from '../../docs/contracts/annual.synthetic.json' with { type: 'json' }
import { platformLedger, type Snapshot } from '../src/evidence.ts'
import { careerEvidence, monthEvidence, yearEvidence } from '../src/monthly.ts'
import { derive } from '../src/report.ts'
import { computeCareerInsights, computeMonthInsights, computeYearInsights } from '../src/insights/compute.ts'
import type { MetricValue } from '../src/insights/model.ts'
import { personalReport } from '../src/manual/report.ts'
import { example, platform, sample } from './manual-data.ts'
import { monthlyLibrary } from './monthly-data.ts'

const demo = derive(annual as Snapshot)
const year = computeYearInsights(demo.year, demo.months, demo, demo.breakdown)
const august = computeMonthInsights(year, '2026-08')!
const percent = (m?: MetricValue) => (m!.value * 100).toFixed(2)
const makeSnapshot = () => structuredClone(platform.snapshot!)
function insights(snapshot: Snapshot) {
  const ledger = platformLedger(snapshot, 'personal')
  const months = monthEvidence(ledger)
  return computeYearInsights('2026', months, yearEvidence(ledger, months))
}

test('年度概览按作品和自然日去重，首玩与重返只使用日期证明', () => {
  const m = year.metrics
  assert.equal(m.duration?.value, 594 * 3600)
  assert.equal(m.duration?.coverage, 'complete')
  assert.equal(m.footprints?.value, 29)
  assert.equal(m.played?.value, 29)
  assert.equal(m.unlocks?.value, 177)
  assert.equal(m.platforms?.value, 4)
  assert.equal(m.activeDays?.value, 276)
  assert.equal(m.activeDays?.coverage, 'observed')
  assert.equal(year.activity?.dates.reduce((n, d) => n + d.works, 0), 313)
  assert.equal(year.activity?.longestStreak.value, 60)
  assert.equal(year.activity?.multiWorkDays.value, 35)
  assert.equal(year.activity?.weekendDays.value, 91)
  assert.equal(m.firstPlayed?.value, 21)
  assert.equal(m.crossMonth?.value, 22)
  assert.equal(m.longTerm?.value, 11)
  assert.equal(year.longestRun?.value, 4)
  assert.equal(Math.max(...year.works.map(w => w.months.length)), 6)
  assert.equal(year.longestReturn?.title, '潮汐之外')
  assert.equal(year.longestReturn?.gap.value, 94)
  assert.equal(year.longestReturn?.month, august.key)
  assert.equal(august.metrics.activeDays?.value, 1)
  assert.equal(august.continuity?.firstSeen.value, 1)
  assert.equal(august.continuity?.continued?.value, 2)
  assert.equal(august.continuity?.previous.value, 8)
  assert.equal(year.sanitizedShare, false)
})

test('十二个月保持自然槽位，峰值允许并列，季度作品跨月去重', () => {
  assert.deepEqual(year.rhythm.map(s => s.dimension), ['duration', 'played', 'unlocks', 'activeDays'])
  for (const s of year.rhythm) assert.deepEqual(s.points.map(p => p.key), demo.months.map(m => m.key))
  assert.equal(year.peakMonth?.key, august.key)
  assert.equal(august.metrics.duration?.value, 86 * 3600)
  assert.equal(august.position.basis, 'annual')
  assert.equal(august.position.rank, 1)
  assert.equal(percent(august.position.share), '14.48')
  assert.equal(percent(august.position.change), '44.66')
  assert.equal(year.months[8].metrics.unlocks, undefined)
  assert.equal(year.months[8].contributions.some(c => c.work.unlocks !== undefined), false)
  const unlocks = year.rhythm.find(s => s.dimension === 'unlocks')!
  assert.deepEqual(unlocks.peaks.map(p => p.key), ['2026-03', '2026-10'])
  assert.equal(unlocks.points[8].metric, undefined)
  assert.equal(year.peakQuarter?.quarter, 3)
  assert.equal(year.peakQuarter?.duration?.value, 186 * 3600 + 27 * 60)
  assert.equal(percent(year.peakQuarter?.share), '31.39')
  assert.deepEqual(year.quarters.map(q => q.played?.value), [14, 13, 14, 14])
  assert.deepEqual(year.quarters.map(q => q.unlocks?.value), [57, 34, 33, 53])
})

test('单作集中度、阶梯和当月贡献使用秒数同口径计算，计算中不舍入', () => {
  const { top1, top3, top5 } = year.concentration
  assert.deepEqual([top1, top3, top5].map(percent), ['12.32', '27.54', '40.02'])
  assert.equal(year.works[0].title, '纸牌高塔')
  assert.equal(year.works[0].duration?.coverage, 'complete')
  assert.equal(year.ladder?.cumulative, false)
  assert.deepEqual(year.ladder?.bands.map(b => b.works.value), [1, 13, 8, 6, 1])
  assert.deepEqual(august.contributions.slice(0, 3).map(c => [c.work.title, c.reading!.value / 3600, percent(c.share)]),
    [['潮汐之外', 38, '44.19'], ['赤砂纪事', 14, '16.28'], ['雾港来信', 10, '11.63']])
  assert.equal(percent(august.top3), '72.09')
  assert.equal(august.contributions[0].work.coverId, 'tides')
})

test('按已择取的平台事实汇总，不填充 Switch 成就，标签按作品计一次', () => {
  assert.deepEqual(year.platforms.map(p => [p.platform, p.duration!.value / 3600, percent(p.share),
    p.played?.value, p.unlocks?.value]), [
    ['steam', 219, '36.87', 9, 76], ['psn', 140, '23.57', 7, 65],
    ['nintendo', 118, '19.87', 7, undefined], ['xbox', 117, '19.70', 6, 36]
  ])
  assert.equal(year.metrics.platinum?.value, 1)
  assert.equal(year.achievements.unlockedWorks?.value, 21)
  const grades = year.achievements.grades!
  assert.deepEqual([grades.bronze?.value, grades.silver?.value, grades.gold?.value, grades.platinum?.value], [38, 20, 6, 1])
  assert.deepEqual(year.achievements.platinumWorks.map(w => [w.title, w.month]), [['夜雨断桥', '2026-11']])
  assert.equal(year.tags.length, 36)
  assert.deepEqual(year.tags.slice(0, 2).map(t => [t.tag, t.works.value]), [['冒险', 5], ['合作', 4]])
})

test('同作跨平台与同平台多来源分开处理，合并后没有设备级首玩或重返结论', () => {
  const snap = makeSnapshot()
  snap.sources[0].games[0].workId = 'same'
  snap.sources[0].games[0].firstPlayedOn = '2026-08-02'
  snap.sources.push({ ...structuredClone(snap.sources[0]), id: 'second' },
    { ...structuredClone(snap.sources[0]), id: 'third', platform: 'psn' })
  const data = insights(snap)
  assert.equal(data.works.length, 1)
  assert.equal(data.metrics.firstPlayed, undefined)
  assert.equal(data.metrics.platforms?.value, 2)
  assert.equal(data.metrics.sources?.value, 3)
  assert.deepEqual(data.platforms.map(p => [p.platform, p.played?.value, p.duration!.value / 3600]),
    [['steam', 1, 6], ['psn', 1, 3]])
  assert.equal(data.tags[0].works.value, 1)
})

test('生涯 120 小时与月度解锁互不挪用，单作省略集中度', () => {
  const snap = makeSnapshot()
  const source = snap.sources[0]
  source.games = [{ id: 'a', title: '生涯作品', lifetimeSeconds: 120 * 3600 }]
  const ledger = platformLedger(snap, 'personal')
  const career = computeCareerInsights(careerEvidence(ledger))
  assert.equal(career.metrics.duration?.value, 120 * 3600)
  assert.equal(career.metrics.duration?.coverage, 'subtotal')
  assert.equal(career.works[0].duration?.coverage, 'complete')
  assert.equal(career.contributions[0].share?.value, 1)
  assert.equal(career.concentration.top1, undefined)
  assert.equal(career.ladder?.bands[0].label, '50h+')
  assert.equal(career.platforms[0].duration?.value, 120 * 3600)
  assert.deepEqual(insights(snap).months, [])
  source.games[0].unlocks = [{ window: 'full', events: [{ id: 'a', at: '2026-08-07T10:00:00Z' }, { id: 'b' }, { id: 'a' }] }]
  const y = insights(snap)
  assert.equal(y.metrics.duration, undefined)
  assert.equal(y.metrics.activeDays, undefined)
  assert.equal(y.metrics.played, undefined)
  assert.equal(y.metrics.footprints?.value, 1)
  assert.equal(y.metrics.unlocks?.value, 2)
  assert.equal(y.months[0].position.rank, undefined)
  assert.equal(y.months[0].contributions[0].reading?.value, 2)
  assert.deepEqual(y.rhythm.map(s => s.dimension), ['unlocks'])
  assert.equal(y.rhythm[0].points[7].metric?.value, 2)
  assert.equal(y.rhythm[0].points[6].metric, undefined)
  assert.equal(y.ladder, undefined)
  const c = computeCareerInsights(careerEvidence(platformLedger(snap, 'personal')))
  assert.equal(c.metrics.unlocks?.value, 2)
  assert.equal(c.platforms[0].unlocks?.value, 2)
  assert.equal(c.metrics.duration?.value, 120 * 3600)
})

test('Replay 平台占比不还原成时长，跨账号、分母窗口、单作和残月不混排', () => {
  const snap = monthlyLibrary('ratio-fixture-only')!.snapshot!
  const source = snap.sources[0]
  const first = source.timeShares![0]
  snap.windows.july = { ...snap.windows.full, from: '2026-07-01', until: '2026-08-01' }
  snap.windows.june = { ...snap.windows.full, from: '2026-06-01', until: '2026-07-01' }
  snap.windows.alt = { ...snap.windows.cut, until: '2026-12-01' }
  snap.windows.partial = { ...snap.windows.full, from: '2026-09-01', until: '2026-09-10' }
  source.timeShares!.push({ ...first, window: 'july', fraction: 0 },
    { ...first, window: 'june', fraction: .41, ofWindow: 'alt' },
    { ...first, window: 'partial', fraction: .18 })
  snap.sources.push({ id: 'second', platform: 'steam', games: [], timeShares: [{ ...first, window: 'june', fraction: .58 }] })
  const y = insights(snap)
  assert.equal(y.works.length, 0)
  assert.equal(y.metrics.duration, undefined)
  assert.equal(y.metrics.played, undefined)
  assert.equal(y.capabilities.comparableShares, true)
  assert.equal(y.rhythm[0].dimension, 'replayShare')
  assert.equal(y.rhythm[0].points[5].metric, undefined)
  assert.equal(y.rhythm[0].points[6].metric?.value, 0)
  assert.equal(y.rhythm[0].points[7].metric?.value, .23)
  assert.equal(y.rhythm[0].points[8].metric, undefined)
  assert.equal(y.months.at(-1)?.replay[0].value, .18)
  assert.match(y.rhythm[0].denominatorLabel!, /2026-12-09/)
  source.games = [{ id: 'a', title: '甲' }, { id: 'b', title: '乙' }]
  source.timeShares = [{ ...first, gameId: 'a', denominator: 'game' },
    { ...first, gameId: 'b', denominator: 'game', window: 'july' }]
  snap.sources.pop()
  const games = insights(snap)
  assert.equal(games.capabilities.comparableShares, false)
  assert.deepEqual(games.rhythm.find(s => s.dimension === 'replayShare')?.peaks, [])
})

test('手填未知时长保留足迹，未列出日期的天数不做日期并集，断月不算延续', () => {
  const report = personalReport(sample([
    example({ date: '2026-03', minutes: null, days: 12 }),
    example({ id: 'e2', date: '2026-05', minutes: null })
  ]))
  const y = report.years[0]
  const data = computeYearInsights(y.key, y.months, y)
  assert.equal(data.metrics.duration, undefined)
  assert.equal(data.metrics.activeDays, undefined)
  assert.equal(data.metrics.sources?.value, 1)
  assert.equal(data.metrics.platforms, undefined)
  assert.equal(data.metrics.played?.value, 1)
  assert.equal(data.metrics.crossMonth?.value, 1)
  assert.equal(data.metrics.firstPlayed, undefined)
  assert.equal(data.longestReturn, undefined)
  assert.equal(data.longestRun?.value, 1)
  assert.equal(data.months[0].contributions[0].reading?.value, 12)
  assert.equal(data.months[1].continuity?.continued, undefined)
  assert.equal(data.months[1].continuity?.previous.value, 1)
  assert.equal(computeMonthInsights(data, '2026-04'), undefined)
  assert.equal(data.tags.length, 0)
  assert.deepEqual(data.platforms, [])
})

test('明确零分钟与零解锁都保留，分母为零时不输出贡献率或环比', () => {
  const report = personalReport(sample([example({ minutes: 0 })]))
  const y = report.years[0]
  const data = computeYearInsights(y.key, y.months, y)
  assert.equal(data.metrics.duration?.value, 0)
  assert.equal(data.months[0].metrics.duration?.value, 0)
  assert.equal(data.months[0].contributions[0].share, undefined)
  assert.equal(data.ladder?.zero?.value, 1)
  assert.equal(data.rhythm[0].points[7].metric?.value, 0)
  assert.equal(data.peakMonth, undefined)
  const snap = makeSnapshot()
  snap.windows.july = { ...snap.windows.full, from: '2026-07-01', until: '2026-08-01' }
  snap.sources[0].completePlayWindows!.push('july')
  snap.sources[0].games[0].play!.push({ window: 'july', seconds: 0 })
  snap.sources[0].games[0].unlocks = [{ window: 'july', events: [] }]
  const withZero = insights(snap)
  assert.equal(withZero.metrics.unlocks?.value, 0)
  assert.equal(withZero.months[0].metrics.unlocks?.value, 0)
  assert.equal(withZero.months[1].position.change, undefined)
  assert.equal(withZero.months[1].position.basis, 'comparable')
  assert.equal(withZero.months[1].position.comparableMonths, 2)
})

test('部分年度与月度小计分开排名，缺月不作环比，小计采用累计时长门槛', () => {
  const months = [demo.months[7], demo.months[5], demo.months[4]]
  const subset = computeYearInsights(demo.year, months, demo)
  assert.equal(subset.metrics.duration?.coverage, 'subtotal')
  assert.equal(subset.months[2].position.basis, 'comparable')
  assert.equal(subset.months[2].position.rank, 1)
  assert.equal(subset.months[2].position.change, undefined)
  assert.equal(subset.months[2].position.share?.denominatorLabel, '已知小计')
  assert.equal(subset.peakQuarter, undefined)
  assert.equal(subset.quarters[2].duration?.coverage, 'subtotal')
  assert.equal(subset.ladder?.cumulative, true)
  const partial = months.map(m => ({ ...m, duration: { kind: 'subtotal' as const, seconds: m.seconds! } }))
  const y = computeYearInsights(demo.year, partial, demo)
  assert.equal(y.months[2].position.basis, 'subtotal')
  assert.equal(y.months[2].position.rank, 1)
  assert.equal(y.months[1].position.change, undefined)
  const unknown = { ...months[0], duration: { kind: 'unknown' as const }, seconds: undefined }
  const single = computeYearInsights(demo.year, [unknown], demo)
  const contributions = single.months[0].contributions
  assert.equal(single.metrics.duration, undefined)
  assert.equal(single.months[0].top3, undefined)
  assert.equal(contributions[0].share, undefined)
  assert.equal(contributions[0].relative, 1)
  assert.equal(contributions[1].relative, 14 / 38)
})

test('强制脱敏不产生日期、重返、奖杯等级和未授权平台拆分', () => {
  const y = computeYearInsights(demo.year, demo.months, demo, [], { sanitizedShare: true })
  assert.equal(y.metrics.activeDays, undefined)
  assert.equal(y.activity, undefined)
  assert.equal(y.longestReturn, undefined)
  assert.equal(y.metrics.firstPlayed, undefined)
  assert.equal(y.achievements.grades, undefined)
  assert.equal(y.metrics.platinum?.value, 1)
  assert.deepEqual(y.platforms, [])
  assert.equal(y.rhythm.some(s => s.dimension === 'activeDays'), false)
  assert.equal(y.months.some(m => m.metrics.activeDays), false)
  assert.equal(y.works.some(w => w.first || w.returns.length), false)
  assert.doesNotMatch(JSON.stringify(y), /\d{4}-\d{2}-\d{2}/)
  assert.equal(y.metrics.crossMonth?.value, 22)
  const snap = makeSnapshot()
  snap.sources[0].platform = 'psn'
  snap.sources[0].games[0].unlocks = [{ window: 'full', events: [{ id: 'cup', kind: 'gold' }] }]
  const noDates = insights(snap)
  assert.equal(noDates.achievements.grades, undefined)
  assert.equal(noDates.metrics.unlocks?.value, 1)
})

test('同一作品分月在不同设备出现时，不能把单设备首玩推为作品首玩', () => {
  const snap = makeSnapshot()
  snap.sources[0].games[0].workId = 'linked'
  snap.sources.push({
    id: 'second', platform: 'psn',
    games: [{ id: 'ps', title: '纸月航行', workId: 'linked', firstPlayedOn: '2026-09-09' }]
  })
  const data = insights(snap)
  assert.equal(data.metrics.crossMonth?.value, 1)
  assert.equal(data.months[1].continuity?.continued?.value, 1)
  assert.equal(data.months[1].contributions[0].work.first, undefined)
  assert.equal(data.metrics.firstPlayed, undefined)
})

test('月份裁剪后只在所选年月内按日期取并集，不带入其他年份或无效日期', () => {
  const m = demo.months[7]
  const selected = { ...m, rows: m.rows.map(r => ({ ...r, dates: [...r.dates, '2025-08-01', '2026-09-01', '2026-08-32'] })) }
  const data = computeYearInsights('2026', [selected, selected], demo)
  assert.equal(data.months.length, 1)
  assert.equal(data.metrics.activeDays?.value, 1)
  assert.equal(data.metrics.duration?.value, 86 * 3600)
  assert.deepEqual(data.activity?.dates, [{ date: '2026-08-08', works: 1 }])
})

test('洞察组件和样式可独立在内存打包，预览依赖隔离且动态样式都是对象', async () => {
  const root = new URL('../', import.meta.url)
  const result = await build({
    absWorkingDir: fileURLToPath(root), entryPoints: ['src/insights/components.tsx', 'src/insights/compute.ts',
      'src/insights/insights.css'], outdir: 'memory', bundle: true, write: false, metafile: true,
    target: 'chrome105', jsx: 'automatic', jsxImportSource: 'preact'
  })
  assert.deepEqual(result.warnings, [])
  const inputs = Object.keys(result.metafile.inputs)
  assert.equal(inputs.some(name => name.includes('src/manual/')), false)
  const source = readFileSync(new URL('src/insights/components.tsx', root), 'utf8')
  assert.doesNotMatch(source, /\bstyle\s*=(?!\s*\{\{)/)
})
