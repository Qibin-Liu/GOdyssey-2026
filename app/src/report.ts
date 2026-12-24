import { fullMonth, platformLedger, platforms, total, type Platform, type Snapshot } from './evidence.ts'
import { monthEvidence, storyFor, yearEvidence, type MonthEvidence, type Ranked } from './monthly.ts'

export { platforms }
export type { Snapshot } from './evidence.ts'
export type RecordView = Ranked & { work: string, id: string, platform: Platform, device: string }
export type Month = Omit<MonthEvidence, 'hero'> & { number: number, games: RecordView[], hero?: RecordView }
export const two = (n: number) => String(n).padStart(2, '0')

export function duration(seconds: number) {
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: '小时' }
  if (seconds % 60 === 0) return { value: seconds / 60, unit: '分钟' }
  return { value: seconds, unit: '秒' }
}

function demoMonth(month: MonthEvidence): Month {
  const games = month.rows.map((row): RecordView => {
    const first = row.sources[0].evidence[0]
    return { ...row, work: row.key, id: first.gameId!, platform: first.platform!,
      device: row.sources.map(s => s.device).join('、'),
      // 演示中跨月重返的两端不是整月天数。保留日期以便核对故事。
      days: row.returning && row.daysPartial ? undefined : row.days }
  })
  return { ...month, number: Number(month.key.slice(5)), games,
    hero: games.find(g => g.key === month.hero?.key), story: storyFor(month, true) }
}

export function derive(snapshot: Snapshot) {
  const ledger = platformLedger(snapshot, 'synthetic')
  // 只有演示按策展月窗筛选。个人报告保留所有可证明月份。
  const selected = new Set(Object.values(snapshot.windows).flatMap(w => {
    const key = w.from.slice(0, 7)
    return w.grain === 'month' && w.zone === snapshot.reportZone && fullMonth(w, key) ? [key] : []
  }))
  const evidence = monthEvidence(ledger, selected)
  const year = evidence[0]?.key.slice(0, 4)
  if (!year || evidence.some(m => !m.key.startsWith(year + '-'))) throw new Error('expected a single demo year')
  const months = evidence.map(demoMonth)
  const stats = yearEvidence(ledger, evidence)
  const duration = total(months.map(m => m.duration), true)
  const breakdown = duration.kind === 'complete' ? (Object.keys(platforms) as Platform[]).flatMap(platform => {
    const matching = stats.sourceTotals.filter(s => s.evidence[0]?.platform === platform)
    const { seconds } = total(matching.map(s => s.duration), true)
    return seconds === undefined ? [] : [{ platform, seconds }]
  }) : []
  return { ...stats, year, months, range: months.map(m => m.number + ' 月').join('、'),
    duration, seconds: duration.seconds, breakdown }
}
export type Report = ReturnType<typeof derive>
