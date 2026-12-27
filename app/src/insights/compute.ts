import { compareKey, fullMonth, group, total, type Duration, type Fact, type ShareEvidence } from '../evidence.ts'
import type { MonthEvidence, Ranked, Totals } from '../monthly.ts'
import { spanText } from '../metric-text.ts'
import { two, type Month } from '../report.ts'
import type {
  Achievements, ActivityInsights, CareerInsights, Concentration, Contribution, CoreMetrics, Coverage,
  InsightOptions, MetricValue, MonthInsights, MonthPosition, PlatformBreakdown, PlatformMatrix,
  QuarterInsights, RhythmDimension, Scope, TagInsight, TimeLadder, TrophyGrade, WorkInsight,
  YearInsights, YearRhythmSeries
} from './model.ts'

const metric = (value: number, label: string, unit: MetricValue['unit'], scope: Scope,
  coverage: Coverage = 'observed', denominatorLabel?: string): MetricValue =>
  ({ value, label, unit, scope, coverage, denominatorLabel })
const count = (value: number, label: string, scope: Scope) => metric(value, label, 'count', scope)
const known = <T>(value: T | undefined): value is T => value !== undefined

function time(duration: Duration, scope: Scope) {
  if (duration.kind !== 'unknown') return metric(duration.seconds,
    duration.kind === 'subtotal' ? '已知时长小计' : '游玩时长', 'seconds', scope, duration.kind)
}

function sum(readings: (MetricValue | undefined)[], label: string, scope: Scope) {
  const present = readings.filter(known)
  if (present.length) return count(present.reduce((n, m) => n + m.value, 0), label, scope)
}

function sumTime(readings: (MetricValue | undefined)[], scope: Scope, complete: boolean) {
  return time(total(readings.map(m => m ? {
    kind: m.coverage === 'complete' ? 'complete' : 'subtotal', seconds: m.value
  } : { kind: 'unknown' }), complete), scope)
}

function fraction(n: number, denominator: MetricValue | undefined, label: string, scope: Scope) {
  if (!denominator || denominator.value <= 0 || n > denominator.value) return
  const basis = denominator.coverage === 'subtotal' ? '已知小计' :
    denominator.scope === 'year' ? '全年' : denominator.scope === 'month' ? '本月' : '生涯'
  return metric(n / denominator.value, label, 'fraction', scope, denominator.coverage, basis)
}

const rowFacts = (row: Ranked) => row.sources.flatMap(s => s.evidence)
const events = (f: Fact, scope: Scope) => scope === 'career' ? f.careerEvents : f.events
const ordinal = (key: string) => Number(key.slice(5))
const quarterOf = (key: string) => Math.ceil(ordinal(key) / 3)
const byTitle = (a: WorkInsight, b: WorkInsight) => compareKey(a.title, b.title) || compareKey(a.key, b.key)
const byTime = (a: WorkInsight, b: WorkInsight) =>
  (b.duration?.value ?? -1) - (a.duration?.value ?? -1) || byTitle(a, b)

function isShareMonth(m: MonthEvidence) {
  // v1 适配器的年行借用一月，只有白金占位事件，不能用于恢复轨迹或原始来源。
  const adapted = (s: ShareEvidence) => s.part.origin === 'share' || s.whole.origin === 'share'
  return m.sourceShares.some(adapted) || m.rows.some(r =>
    r.shares.some(adapted) || rowFacts(r).some(f => f.windows.some(w => w.origin === 'share') ||
      (!f.manual && !f.windows.length && f.channel === f.platform && /^g-\d+$/.test(r.key))))
}

function validDate(date: string, period?: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (period && !date.startsWith(period + '-'))) return false
  const t = Date.parse(date)
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date
}

function longest(sequence: number[]) {
  let run = 0, best = 0
  for (const [i, n] of sequence.entries()) {
    run = n === sequence[i - 1] + 1 ? run + 1 : 1
    best = Math.max(best, run)
  }
  return best
}

function activity(rows: Ranked[], period?: string): ActivityInsights['dates'] {
  const works = new Map<string, Set<string>>()
  for (const row of rows) for (const date of row.dates) {
    if (!validDate(date, period)) continue
    if (!works.has(date)) works.set(date, new Set())
    works.get(date)!.add(row.key)
  }
  return [...works.keys()].sort().map(date => ({ date, works: works.get(date)!.size }))
}

function activityStats(dates: ActivityInsights['dates'], scope: Scope): ActivityInsights | undefined {
  if (!dates.length) return
  const days = dates.map(d => Date.parse(d.date) / 86400000)
  return {
    dates,
    longestStreak: metric(longest(days), '最长连续记录', 'days', scope),
    multiWorkDays: metric(dates.filter(d => d.works > 1).length, '同日多作', 'days', scope),
    weekendDays: metric(days.filter(d => [0, 6].includes(new Date(d * 86400000).getUTCDay())).length, '周末记录', 'days', scope)
  }
}

function workFromRow(row: Ranked, sanitized: boolean, period?: string, singleOrigin = true): WorkInsight {
  const scope = period ? 'month' : 'career'
  const facts = rowFacts(row)
  const platinum = facts.filter(f => f.platform === 'psn' || (sanitized && f.channel === f.platform))
    .flatMap(f => events(f, scope) ?? []).filter(e => e.kind === 'platinum').length
  const work: WorkInsight = {
    key: row.key, title: row.title, confirmed: row.confirmed, tags: [...new Set(row.tags.filter(Boolean))],
    coverId: 'id' in row && typeof row.id === 'string' ? row.id : undefined,
    duration: time(row.duration, scope),
    unlocks: known(row.unlocks) ? metric(row.unlocks, '已知解锁', 'count', scope,
      row.partialUnlocks ? 'observed' : 'complete') : undefined,
    platinum: platinum ? count(platinum, '白金', scope) : undefined,
    days: period && known(row.days) ? metric(row.days, '游玩日', 'days', scope,
      row.daysPartial ? 'observed' : 'complete') : undefined,
    months: period && row.confirmed ? [period] : [], recordedMonths: period ? [period] : [], returns: []
  }
  if (!sanitized && singleOrigin && period && facts.length === 1 && row.confirmed) {
    const first = row.first ?? facts[0].first
    const proof = row.returning ?? facts[0].returning
    if (first && validDate(first, period) && row.dates.includes(first)) work.first = first
    if (proof && validDate(proof.to, period) && validDate(proof.from) && row.dates.includes(proof.to) &&
        proof.days >= 30 && proof.from.slice(0, 7) !== period &&
        Date.parse(proof.to) - Date.parse(proof.from) === proof.days * 86400000) {
      work.returns.push({ month: period, gap: metric(proof.days, '重返间隔', 'days', scope, 'complete') })
    }
  }
  return work
}

function annualWorks(appearances: WorkInsight[], complete: boolean): WorkInsight[] {
  return [...group(appearances, w => w.key)].map(([, items]) => {
    const months = items.flatMap(w => w.months)
    return {
      ...items[0], confirmed: !!months.length, months, recordedMonths: items.flatMap(w => w.recordedMonths),
      longestRun: months.length ? count(longest(months.map(ordinal)), '连续有记录月数', 'year') : undefined,
      first: items.find(w => w.first)?.first, returns: items.flatMap(w => w.returns),
      tags: [...new Set(items.flatMap(w => w.tags))],
      duration: sumTime(items.map(w => w.duration), 'year', complete), days: undefined,
      unlocks: sum(items.map(w => w.unlocks), '已知解锁', 'year'),
      platinum: sum(items.map(w => w.platinum), '白金', 'year')
    }
  }).sort(byTime)
}

function core(works: WorkInsight[], scope: Scope, duration: MetricValue | undefined,
  unlocks: number | undefined, sources: number, facts: Fact[], dates?: ActivityInsights,
  sanitized = false): CoreMetrics {
  const played = works.filter(w => w.confirmed).length
  const platformCount = new Set(facts.map(f => f.platform).filter(known)).size
  const metrics: CoreMetrics = {
    duration,
    played: played ? count(played, '证实游玩', scope) : undefined,
    footprints: works.length ? count(works.length, '足迹作品', scope) : undefined,
    unlocks: known(unlocks) ? count(unlocks, '已知解锁', scope) : undefined,
    platinum: sum(works.map(w => w.platinum), '白金', scope),
    platforms: !sanitized && platformCount && !facts.some(f => !f.platform) &&
      new Set(facts.map(f => f.channel)).size === sources ? count(platformCount, '平台', scope) : undefined,
    sources: sources ? count(sources, '来源', scope) : undefined,
    activeDays: dates ? metric(dates.dates.length, '已知游玩日', 'days', scope) : undefined
  }
  if (scope === 'year') {
    const cross = works.filter(w => w.months.length >= 2).length
    const long = works.filter(w => w.months.length >= 3).length
    const first = works.filter(w => w.first).length
    if (cross) metrics.crossMonth = count(cross, '跨月相伴', scope)
    if (long) metrics.longTerm = count(long, '至少三个月', scope)
    if (first) metrics.firstPlayed = count(first, '年内首玩', scope)
  }
  return metrics
}

function platformMatrix(facts: Fact[], duration: MetricValue | undefined, scope: 'career' | 'year',
  sanitized = false, breakdown: PlatformBreakdown = []): PlatformMatrix {
  const complete = duration?.coverage === 'complete'
  // v1 的展示平台不能证明一款合并作品在各平台上的作品、解锁或时长归属。
  if (sanitized) {
    if (!duration || breakdown.reduce((n, item) => n + item.seconds, 0) > duration.value) return []
    return breakdown.map(({ platform, seconds }) => ({
      platform, duration: time({ kind: complete ? 'complete' : 'subtotal', seconds }, scope),
      share: fraction(seconds, duration, '时长占比', scope)
    }))
  }
  const rows: PlatformMatrix = []
  for (const [platform, items] of group(facts, f => f.platform)) {
    if (!platform) continue
    const value = total(items.map(f => f.duration), complete)
    const confirmed = items.filter(f => f.confirmed)
    const months = new Set(confirmed.map(f => f.period).filter(known))
    const unlocks = platform === 'nintendo' ? [] : items.map(f => events(f, scope)).filter(known)
    rows.push({
      platform,
      duration: time(value, scope),
      share: known(value.seconds) ? fraction(value.seconds, duration, '时长占比', scope) : undefined,
      played: confirmed.length ? count(new Set(confirmed.map(f => f.work)).size, '证实游玩', scope) : undefined,
      activeMonths: months.size ? count(months.size, '活跃月', scope) : undefined,
      unlocks: unlocks.length ? count(unlocks.reduce((n, es) => n + es.length, 0), '已知解锁', scope) : undefined
    })
  }
  return rows.filter(r => r.duration || r.played || r.unlocks)
    .sort((a, b) => (b.duration?.value ?? -1) - (a.duration?.value ?? -1) || compareKey(a.platform, b.platform))
}

function achievementStats(works: WorkInsight[], appearances: WorkInsight[], facts: Fact[], scope: Scope,
  hasDates: boolean): Achievements {
  const labels: Record<TrophyGrade, string> = { bronze: '铜杯', silver: '银杯', gold: '金杯', platinum: '白金' }
  const grades: Achievements['grades'] = {}
  if (hasDates) for (const f of facts) {
    if (f.platform !== 'psn') continue
    for (const { kind } of events(f, scope) ?? []) {
      if (kind !== 'bronze' && kind !== 'silver' && kind !== 'gold' && kind !== 'platinum') continue
      grades[kind] = count((grades[kind]?.value ?? 0) + 1, labels[kind], scope)
    }
  }
  const unlocked = works.filter(w => w.unlocks?.value).length
  return {
    grades: Object.keys(grades).length ? grades : undefined,
    unlockedWorks: unlocked ? count(unlocked, '有解锁记录', scope) : undefined,
    platinumWorks: appearances.filter(w => w.platinum).map(w => ({
      key: w.key, title: w.title, month: w.recordedMonths[0]
    }))
  }
}

function tagRanking(works: WorkInsight[], scope: Scope): TagInsight[] {
  const tagged = works.filter(w => w.confirmed && w.tags.length)
  const rows = tagged.flatMap(w => w.tags.map(tag => ({ tag, work: w })))
  return [...group(rows, r => r.tag)].map(([tag, entries]) => ({
    tag, works: count(entries.length, '作品', scope),
    share: metric(entries.length / tagged.length, '题材覆盖率', 'fraction', scope, 'observed', '有标签的游玩作品'),
    duration: sumTime(entries.map(e => e.work.duration), scope, true)
  })).sort((a, b) => b.works.value - a.works.value || compareKey(a.tag, b.tag))
}

function timeLadder(works: WorkInsight[], scope: Scope): TimeLadder | undefined {
  const readings = works.map(w => w.duration).filter(known)
  if (!readings.length) return
  const cumulative = readings.some(m => m.coverage !== 'complete')
  const hours = readings.filter(m => m.value > 0).map(m => m.value / 3600)
  const zero = readings.length - hours.length
  const thresholds = [50, 20, 5, 1, 0]
  const labels = ['50h+', '20–<50h', '5–<20h', '1–<5h', '<1h']
  const bands = thresholds.flatMap((lower, i) => {
    const n = hours.filter(h => h >= lower && (cumulative || !i || h < thresholds[i - 1])).length
    if (!n) return []
    const label = cumulative ? lower ? '≥' + lower + 'h' : '>0h' : labels[i]
    return [{ label, works: count(n, '作品', scope) }]
  })
  return { cumulative, bands, zero: zero ? count(zero, cumulative ? '小计为零' : '零时长', scope) : undefined }
}

function concentration(works: WorkInsight[], duration: MetricValue | undefined, scope: Scope): Concentration {
  const timed = works.filter(w => w.duration?.value).sort(byTime)
  if (!duration || timed.length < 2) return {}
  const top = (n: number) => timed.length < n ? undefined :
    fraction(timed.slice(0, n).reduce((s, w) => s + w.duration!.value, 0), duration, '前 ' + n + ' 款', scope)
  return { top1: top(1), top3: top(3), top5: top(5) }
}

function contributions(works: WorkInsight[], duration: MetricValue | undefined, scope: 'month' | 'career'): Contribution[] {
  const dimension = works.some(w => w.duration) ? 'duration' : works.some(w => w.unlocks) ? 'unlocks' : 'days'
  const sorted = [...works].sort((a, b) =>
    (b[dimension]?.value ?? -1) - (a[dimension]?.value ?? -1) || byTitle(a, b))
  const max = sorted[0]?.[dimension]?.value
  return sorted.map(work => {
    const reading = work[dimension]
    const share = dimension === 'duration' && reading ? fraction(reading.value, duration, '时长占比', scope) : undefined
    return { work, reading, share, relative: share?.value ?? (reading && max ? reading.value / max : undefined) }
  })
}

function summary(works: WorkInsight[], appearances: WorkInsight[], facts: Fact[], metrics: CoreMetrics,
  scope: 'year' | 'career', dates?: ActivityInsights, sanitized = false, breakdown?: PlatformBreakdown) {
  return {
    works, metrics, activity: dates,
    achievements: achievementStats(works, appearances, facts, scope, !!dates),
    platforms: platformMatrix(facts, metrics.duration, scope, sanitized, breakdown),
    tags: tagRanking(works, scope),
    ladder: timeLadder(works, scope),
    concentration: concentration(works, metrics.duration, scope)
  }
}

export function computeCareerInsights(career: Totals): CareerInsights {
  const works = career.rows.map(r => workFromRow(r, false)).sort(byTime)
  const facts = career.rows.flatMap(rowFacts).filter(f => f.lifetime)
  const dates = activityStats(activity(career.rows), 'career')
  const metrics = core(works, 'career', time(career.duration, 'career'), career.unlocks, career.sources, facts, dates)
  return {
    scope: 'career', ...summary(works, works, facts, metrics, 'career', dates),
    contributions: contributions(works, metrics.duration, 'career')
  }
}

function continuity(works: WorkInsight[], history: Set<string>, previous?: Set<string>): MonthInsights['continuity'] {
  const played = works.filter(w => w.confirmed)
  if (!played.length) return
  const seen = played.filter(w => history.has(w.key)).length
  return {
    firstSeen: count(played.length - seen, '年内首次出现', 'month'),
    previous: count(seen, '此前已有记录', 'month'),
    continued: previous ? count(played.filter(w => previous.has(w.key)).length, '延续自上月', 'month') : undefined
  }
}

function monthPosition(month: MonthInsights, months: MonthInsights[], duration?: MetricValue): MonthPosition {
  const quarter = quarterOf(month.key)
  const current = month.metrics.duration
  if (!current) return { quarter, comparableMonths: 0 }
  const subtotal = current.coverage === 'subtotal'
  const comparable = months.filter(m => m.metrics.duration?.coverage === current.coverage)
  const annual = comparable.length === 12 && duration?.coverage === 'complete'
  const previous = months.find(m => ordinal(m.key) === ordinal(month.key) - 1)?.metrics.duration
  const change = !subtotal && previous?.coverage === 'complete' && previous.value > 0
    ? metric((current.value - previous.value) / previous.value, '环比', 'fraction', 'month', 'complete', '上月') : undefined
  return {
    quarter, comparableMonths: comparable.length, change,
    basis: annual ? 'annual' : subtotal ? 'subtotal' : 'comparable',
    rank: comparable.length > 1 ? 1 + comparable.filter(m => m.metrics.duration!.value > current.value).length : undefined,
    share: months.filter(m => m.metrics.duration).length > 1
      ? fraction(current.value, duration, '时长占比', 'month') : undefined
  }
}

function quarterStats(months: MonthInsights[], yearDuration?: MetricValue): QuarterInsights[] {
  return [1, 2, 3, 4].map(quarter => {
    const list = months.filter(m => quarterOf(m.key) === quarter)
    const keys = new Set(list.flatMap(m => m.contributions.filter(c => c.work.confirmed).map(c => c.work.key)))
    const duration = sumTime(list.map(m => m.metrics.duration), 'quarter', list.length === 3)
    return {
      quarter, duration, played: keys.size ? count(keys.size, '证实游玩', 'quarter') : undefined,
      unlocks: sum(list.map(m => m.metrics.unlocks), '已知解锁', 'quarter'),
      share: duration ? fraction(duration.value, yearDuration, '季度占比', 'quarter') : undefined
    }
  })
}

function series(year: string, dimension: RhythmDimension, label: string,
  values: Map<string, MetricValue>, denominatorLabel?: string): YearRhythmSeries {
  const points = Array.from({ length: 12 }, (_, i) => {
    const key = year + '-' + two(i + 1)
    return { key, metric: values.get(key) }
  })
  const observed = points.filter(p => p.metric)
  const comparable = dimension === 'duration' && observed.some(p => p.metric?.coverage === 'complete')
    ? observed.filter(p => p.metric?.coverage === 'complete') : observed
  const max = Math.max(...comparable.map(p => p.metric!.value))
  const peaks = comparable.length > 1 && max > 0 ? comparable.filter(p => p.metric!.value === max) : []
  return { dimension, label, points, peaks, denominatorLabel }
}

function replayEvidence(months: MonthEvidence[], sanitized: boolean) {
  const byMonth = new Map<string, MetricValue[]>()
  const groups = new Map<string, { key: string, reading: MetricValue, source: boolean }[]>()
  function add(s: ShareEvidence, title?: string) {
    const { whole, part, period, sourceId, denominator, gameId } = s
    const complete = fullMonth(part, period)
    const subject = title ? '《' + title + '》' : s.source
    const basis = (denominator === 'game' ? '本作' : s.source + ' 平台') + '回顾周期'
    const reading = metric(s.fraction, subject + (complete ? '' : ' · 部分月份'), 'fraction', 'window',
      complete && whole.coverage === 'complete' && !sanitized ? 'complete' : 'observed',
      sanitized ? basis : basis + ' · ' + spanText(whole))
    if (!byMonth.has(period)) byMonth.set(period, [])
    byMonth.get(period)!.push(reading)
    // 适配后的平台名和模拟 UTC 窗口不足以证明同一个账户、同一个分母。
    if (sanitized || !complete || part.zone !== whole.zone || !sourceId || (denominator === 'game' && !gameId)) return
    const basisKey = JSON.stringify([sourceId, denominator, gameId, whole.zone, whole.from, whole.until, whole.coverage])
    if (!groups.has(basisKey)) groups.set(basisKey, [])
    groups.get(basisKey)!.push({ key: period, reading, source: !gameId })
  }
  for (const month of months) {
    for (const s of month.sourceShares) if (s.period === month.key) add(s)
    for (const row of month.rows) for (const s of row.shares) if (s.period === month.key) add(s, row.title)
  }
  // 同一月份有矛盾读数时只保留原始读数。主图优先平台级，再选覆盖月份最多的同一作品。
  const choices = [...groups.values()].filter(items => new Set(items.map(i => i.key)).size === items.length)
    .sort((a, b) => Number(b[0].source) - Number(a[0].source) || b.length - a.length ||
      compareKey(a[0].reading.label, b[0].reading.label))
  const best = choices[0]
  return { byMonth, best }
}

export function computeYearInsights(year: string, input: ReadonlyArray<MonthEvidence>, yearStats: Totals,
  breakdown: PlatformBreakdown = [], options: InsightOptions = {}): YearInsights {
  const periods = [...new Map(input.filter(m => m.key === m.period && m.key.slice(0, 4) === year &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(m.key)).map(m => [m.key, m])).values()]
    .sort((a, b) => compareKey(a.key, b.key))
  const sanitized = !!options.sanitizedShare || periods.some(isShareMonth)
  const replay = replayEvidence(periods, sanitized)
  const history = new Set<string>()
  const byMonth = new Map<number, Set<string>>()
  const factsByMonth = new Map(periods.map(m => [m.key, m.rows.flatMap(rowFacts).filter(f => f.period === m.key)]))
  const allFacts = [...factsByMonth.values()].flat()
  // 同一个作品的不同设备可能只在不同月份出现。单设备首玩或重返不能据此推广到整款作品。
  const linked = new Set<string>()
  for (const [work, facts] of group(allFacts, f => f.work)) {
    if (facts.some(f => f.channel !== facts[0].channel || f.gameId !== facts[0].gameId ||
      f.device !== facts[0].device)) linked.add(work)
  }
  const appearances: WorkInsight[] = []
  const calendar: ActivityInsights['dates'] = []
  const months = periods.map((m): MonthInsights => {
    const facts = factsByMonth.get(m.key)!
    const covers = new Map((m as Partial<Month>).games?.map(g => [g.key, g.id]))
    const works = m.rows.map(r => {
      const work = workFromRow(r, sanitized, m.key, !linked.has(r.key))
      work.coverId ??= covers.get(r.key)
      return work
    })
    for (const work of works) appearances.push(work)
    const dates = sanitized ? [] : activity(m.rows, m.key)
    calendar.push(...dates)
    const metrics = core(works, 'month', time(m.duration, 'month'), m.unlocks, m.sources, facts,
      activityStats(dates, 'month'), sanitized)
    const related = continuity(works, history, byMonth.get(ordinal(m.key) - 1))
    const played = new Set(works.filter(w => w.confirmed).map(w => w.key))
    byMonth.set(ordinal(m.key), played)
    for (const key of played) history.add(key)
    return {
      key: m.key, metrics, continuity: related, position: { quarter: quarterOf(m.key), comparableMonths: 0 },
      contributions: contributions(works, metrics.duration, 'month'),
      top3: concentration(works, metrics.duration, 'month').top3, replay: replay.byMonth.get(m.key) ?? []
    }
  })

  // 月份是年度口径的唯一入口。生涯行和 v1 的占位年行都不参与聚合。
  const duration = time(total(periods.map(m => m.duration),
    periods.length === 12 && yearStats.duration.kind === 'complete'), 'year')
  const works = annualWorks(appearances, duration?.coverage === 'complete')
  const dates = activityStats(calendar, 'year')
  const unlocks = sum(months.map(m => m.metrics.unlocks), '已知解锁', 'year')
  const sourceCount = sanitized ? (periods.length ? yearStats.sources : 0) :
    new Set(periods.flatMap(m => m.sourceTotals.map(s => s.key))).size
  const metrics = core(works, 'year', duration, unlocks?.value, sourceCount, allFacts, dates, sanitized)
  if (months.length) metrics.recordedMonths = count(months.length, '有记录月份', 'year')
  for (const m of months) m.position = monthPosition(m, months, duration)
  const quarters = quarterStats(months, duration)
  const comparable = quarters.filter(q => q.duration?.coverage === 'complete')
    .sort((a, b) => b.duration!.value - a.duration!.value)
  const peakQuarter = comparable.length > 1 && comparable[0].duration!.value > comparable[1].duration!.value
    ? comparable[0] : undefined

  const rhythm: YearRhythmSeries[] = []
  const add = (dimension: Exclude<RhythmDimension, 'replayShare'>, label: string) => {
    const values = new Map<string, MetricValue>()
    for (const m of months) {
      const reading = m.metrics[dimension]
      if (reading) values.set(m.key, reading)
    }
    if (values.size) rhythm.push(series(year, dimension, label, values))
  }
  add('duration', '时长')
  add('played', '作品')
  add('unlocks', '解锁')
  add('activeDays', '游玩日')
  if (!metrics.played && !metrics.unlocks && !duration) add('footprints', '足迹')
  if (replay.best) {
    const first = replay.best[0].reading
    const shares = series(year, 'replayShare', '占比', new Map(replay.best.map(r => [r.key, r.reading])),
      first.label + ' · 占' + first.denominatorLabel)
    if (!duration && !metrics.unlocks) rhythm.unshift(shares)
    else rhythm.push(shares)
  }
  const peak = rhythm.find(s => s.dimension === 'duration')?.peaks[0]
  const longestReturn = works.flatMap(w => w.returns.map(r => ({ ...r, title: w.title })))
    .sort((a, b) => b.gap.value - a.gap.value)[0]
  const longestRun = works.reduce((n, w) => Math.max(n, w.longestRun?.value ?? 0), 0)
  const data = summary(works, appearances, allFacts, metrics, 'year', dates, sanitized, breakdown)
  return {
    ...data, scope: 'year', year, sanitizedShare: sanitized, months, rhythm, quarters, peakQuarter,
    peakMonth: peak && months.find(m => m.key === peak.key), longestReturn,
    longestRun: longestRun ? count(longestRun, '最长连续月数', 'year') : undefined,
    capabilities: {
      duration: !!duration, comparableMonths: months.some(m => known(m.position.rank)),
      comparableShares: (replay.best?.length ?? 0) > 1, confirmedWorks: !!metrics.played,
      unlocks: !!metrics.unlocks, calendarDates: !!dates, platforms: !!data.platforms.length,
      tags: !!data.tags.length, firstPlayed: !!metrics.firstPlayed, returning: !!longestReturn
    }
  }
}

export function computeMonthInsights(yearInsights: YearInsights, monthKey: string): MonthInsights | undefined {
  return yearInsights.months.find(m => m.key === monthKey)
}
