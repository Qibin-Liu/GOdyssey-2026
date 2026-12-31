import { platforms, type Fact } from '../evidence.ts'
import { manualPlatform } from '../manual/ledger.ts'
import { shareText } from '../metric-text.ts'
import type { Library, ManualList } from '../manual/model.ts'
import type { Period, PersonalReport, Ranked } from '../manual/report.ts'

export const channelNames = { ...platforms, manual: '其他手填' }
type Channel = keyof typeof channelNames

export const channelOf = (f: Fact): Channel => f.platform ?? 'manual'
export const isReplay = (f: Fact) => f.manual && f.source === 'Steam Replay' && !!f.period &&
  f.period === f.manualDate && f.duration.kind === 'unknown' && f.days === undefined
export const factsOf = (r: Ranked) => r.sources.flatMap(s => s.evidence)
export const monthKeys = (year: string) => Array.from({ length: 12 }, (_, i) => year + '-' + String(i + 1).padStart(2, '0'))
export const needsTitle = (title: string) => !title.trim() || /^(?:steam\s*#|(?:steam\s+)?appid\s*)\s*\d+$/i.test(title.trim())

// 完整度的单位是有读数的月份。月度小计（包括小计为零）不代表整月覆盖。
export function monthReading(month: Period) {
  const facts = month.rows.flatMap(factsOf)
  const ratios = [...month.sourceShares, ...month.rows.flatMap(r => r.shares)]
  const hasDates = facts.some(f => f.dates.length || f.days !== undefined || f.dateCoverage)
  const hasEvents = month.unlocks !== undefined
  const onlyShares = month.seconds === undefined && !!ratios.length && facts.every(f => f.shares.length) && !hasDates && !hasEvents
  const ratio = onlyShares && ratios.length === 1 ? ratios[0] : undefined
  const kind = month.seconds !== undefined ? month.duration.kind
    : onlyShares ? 'share'
    : ratios.length ? 'mixed'
    : facts.length && facts.every(isReplay) && !hasDates ? 'replay'
    : hasEvents && !month.played && !hasDates ? 'unlocks'
    : 'trace'
  return {
    key: month.key, kind, seconds: month.seconds, unlocks: month.unlocks,
    share: ratio?.fraction, shareDetail: ratio && shareText(ratio)
  }
}
export type MonthReading = ReturnType<typeof monthReading>

function localCards(library?: Library) {
  if (!library || !['ready', 'recovery'].includes(library.status.state)) return
  return library
}

export function coverageYears(report: PersonalReport, list: ManualList, library?: Library) {
  const years = new Set(report.years.map(y => y.key))
  for (const entry of list.entries) {
    if (entry.date && entry.counting === 'review') years.add(entry.date.slice(0, 4))
  }
  for (const card of localCards(library)?.psnCards ?? []) years.add(String(card.year))
  return [...years].sort().reverse()
}

function channelCoverage(channel: Channel) {
  return {
    channel, months: new Set<string>(), time: new Set<string>(), zero: new Set<string>(),
    dates: new Set<string>(), shares: new Set<string>(), replay: new Set<string>(),
    manual: new Set<string>(), events: new Map<string, number>(), lifetime: false, careerUnlocks: false,
    standalone: false, unavailable: false
  }
}

export function coverageForYear(report: PersonalReport, list: ManualList, year: string, library?: Library) {
  const channels = new Map((Object.keys(channelNames) as Channel[]).map(key => [key, channelCoverage(key)]))
  const recorded = report.years.find(y => y.key === year)?.months ?? []
  const readings = new Map(recorded.map(m => [m.key, monthReading(m)]))
  for (const month of recorded) {
    for (const s of month.sourceShares) {
      const platform = manualPlatform(s.source)
      if (!platform) continue
      const row = channels.get(platform)!
      row.months.add(month.key)
      row.shares.add(month.key)
    }
    for (const f of month.rows.flatMap(factsOf)) {
      const row = channels.get(channelOf(f))!
      row.months.add(month.key)
      if (f.duration.seconds !== undefined) row.time.add(month.key)
      if (f.duration.seconds === 0) row.zero.add(month.key)
      if (f.dates.length || f.days !== undefined || f.dateCoverage) row.dates.add(month.key)
      if (f.shares.length) row.shares.add(month.key)
      if (isReplay(f)) row.replay.add(month.key)
      else if (f.manual) row.manual.add(month.key)
      if (f.events) row.events.set(month.key, (row.events.get(month.key) ?? 0) + f.events.length)
    }
  }
  for (const f of report.career.rows.flatMap(factsOf)) {
    const row = channels.get(channelOf(f))!
    if (!f.period && f.duration.seconds !== undefined) row.lifetime = true
    if (f.careerEvents !== undefined) row.careerUnlocks = true
  }
  const cards = localCards(library)
  const psn = channels.get('psn')!, nintendo = channels.get('nintendo')!
  psn.standalone = !!cards?.psnCards?.some(card => String(card.year) === year)
  nintendo.standalone = !!cards?.switchCards?.length
  psn.unavailable = !!library?.psnCardsUnavailable
  nintendo.unavailable = !!library?.switchCardsUnavailable

  // 只统计现有档案里的作品和待核对条目。未提交的 Replay 预览没有持久化，不能推测漏卡数量。
  const titles = new Map(list.works.map(w => ['work:' + w.id, w.title]))
  for (const entry of list.entries) if (!titles.has('work:' + entry.workId)) titles.set('work:' + entry.workId, entry.title)
  for (const period of [...report.years, report.career]) for (const row of period.rows) titles.set(row.key, row.title)
  const review = list.entries.filter(e => e.counting === 'review')
  const months = monthKeys(year).map(key => ({
    key, reading: readings.get(key), pending: review.filter(e => e.date?.slice(0, 7) === key).length
  }))
  const status = library?.status
  return {
    year, months, recorded: recorded.length, timed: recorded.filter(m => m.seconds !== undefined).length,
    complete: recorded.filter(m => m.duration.kind === 'complete').length,
    review: review.length, missingTitles: [...titles.values()].filter(needsTitle).length,
    channels: [...channels.values()].filter(row => row.channel !== 'manual' || row.months.size || row.lifetime)
      .map(row => ({ ...row, unlocks: row.events.size ? [...row.events.values()].reduce((a, b) => a + b) : undefined })),
    status: !status || status.state === 'unavailable' ? 'unavailable'
      : status.state === 'recovery' ? 'recovery'
      : status.state === 'stale' || status.failures.length ? 'stale' : undefined
  } as const
}
export type CoverageChannel = ReturnType<typeof coverageForYear>['channels'][number]
