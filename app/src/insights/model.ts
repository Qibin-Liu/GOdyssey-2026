import type { Platform } from '../evidence.ts'

export type Coverage = 'complete' | 'subtotal' | 'observed'
export type Scope = 'month' | 'quarter' | 'year' | 'career' | 'window'
export type MetricValue = {
  value: number
  unit: 'seconds' | 'count' | 'days' | 'fraction'
  coverage: Coverage
  scope: Scope
  label: string
  denominatorLabel?: string
}

export type CoreMetrics = Partial<Record<
  'duration' | 'played' | 'footprints' | 'unlocks' | 'platinum' | 'platforms' | 'sources' |
  'activeDays' | 'crossMonth' | 'longTerm' | 'recordedMonths' | 'firstPlayed', MetricValue>>

export type InsightCapabilities = {
  duration: boolean
  comparableMonths: boolean
  comparableShares: boolean
  confirmedWorks: boolean
  unlocks: boolean
  calendarDates: boolean
  platforms: boolean
  tags: boolean
  firstPlayed: boolean
  returning: boolean
}

export type RhythmDimension = 'duration' | 'played' | 'footprints' | 'unlocks' | 'activeDays' | 'replayShare'
export type RhythmPoint = { key: string, metric?: MetricValue }
export type YearRhythmSeries = {
  dimension: RhythmDimension
  label: string
  points: RhythmPoint[]
  peaks: RhythmPoint[]
  denominatorLabel?: string
}

export type PlatformRow = {
  platform: Platform
  duration?: MetricValue
  share?: MetricValue
  played?: MetricValue
  unlocks?: MetricValue
  activeMonths?: MetricValue
}
export type PlatformMatrix = PlatformRow[]
export type QuarterInsights = {
  quarter: number
  duration?: MetricValue
  share?: MetricValue
  played?: MetricValue
  unlocks?: MetricValue
}

export type ActivityInsights = {
  dates: { date: string, works: number }[]
  longestStreak: MetricValue
  multiWorkDays: MetricValue
  weekendDays: MetricValue
}
export type TrophyGrade = 'bronze' | 'silver' | 'gold' | 'platinum'
export type Achievements = {
  grades?: Partial<Record<TrophyGrade, MetricValue>>
  unlockedWorks?: MetricValue
  platinumWorks: { key: string, title: string, month?: string }[]
}
export type TagInsight = { tag: string, works: MetricValue, share: MetricValue, duration?: MetricValue }
export type TimeLadder = {
  cumulative: boolean
  bands: { label: string, works: MetricValue }[]
  zero?: MetricValue
}
export type Concentration = { top1?: MetricValue, top3?: MetricValue, top5?: MetricValue }

// 输出只持有画图所需的值。没有 Ledger、适配器占位事件、内部来源或窗口引用。
export type WorkInsight = {
  key: string
  title: string
  coverId?: string
  confirmed: boolean
  duration?: MetricValue
  unlocks?: MetricValue
  days?: MetricValue
  platinum?: MetricValue
  first?: string
  returns: { month: string, gap: MetricValue }[]
  tags: string[]
  months: string[]          // 证实游玩
  recordedMonths: string[]  // 包括仅有解锁、明确零读数等足迹
  longestRun?: MetricValue
}
export type Contribution = {
  work: WorkInsight
  reading?: MetricValue
  share?: MetricValue
  relative?: number
}
export type MonthPosition = {
  quarter: number
  basis?: 'annual' | 'comparable' | 'subtotal'
  rank?: number
  comparableMonths: number
  share?: MetricValue
  change?: MetricValue
}
export type MonthInsights = {
  key: string
  metrics: CoreMetrics
  position: MonthPosition
  continuity?: { firstSeen: MetricValue, continued?: MetricValue, previous: MetricValue }
  contributions: Contribution[]
  top3?: MetricValue
  replay: MetricValue[]
}

type OverviewInsights = {
  metrics: CoreMetrics
  works: WorkInsight[]
  platforms: PlatformMatrix
  concentration: Concentration
  ladder?: TimeLadder
  tags: TagInsight[]
  achievements: Achievements
  activity?: ActivityInsights
}

export type CareerInsights = OverviewInsights & {
  scope: 'career'
  contributions: Contribution[]
}

export type YearInsights = OverviewInsights & {
  scope: 'year'
  year: string
  sanitizedShare: boolean
  capabilities: InsightCapabilities
  months: MonthInsights[]
  rhythm: YearRhythmSeries[]
  quarters: QuarterInsights[]
  peakMonth?: MonthInsights
  peakQuarter?: QuarterInsights
  longestRun?: MetricValue
  longestReturn?: { title: string, month: string, gap: MetricValue }
}

export type PlatformBreakdown = ReadonlyArray<{ platform: Platform, seconds: number }>
export type InsightOptions = { sanitizedShare?: boolean }
