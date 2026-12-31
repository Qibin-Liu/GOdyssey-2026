import type { Platform } from '../evidence.ts'
import type { MonthEvidence } from '../monthly.ts'

export type Imprint = { level: number, platform?: Platform }
export type YearMarks = ReadonlyMap<number, Imprint>

// 明确游玩过的作品每平台只算一次。并列或来源不明时保持中性，不能把设备或解锁当成游玩证据。
export function leadingPlatform(month: MonthEvidence) {
  const counts = new Map<Platform | undefined, number>()
  for (const row of month.rows) {
    const found = new Set<Platform | undefined>()
    for (const source of row.sources) {
      for (const fact of source.evidence) if (fact.confirmed) found.add(fact.platform)
    }
    for (const p of found) counts.set(p, (counts.get(p) ?? 0) + 1)
  }
  const sorted = [...counts].sort((a, b) => b[1] - a[1])
  return sorted[0]?.[1] !== sorted[1]?.[1] ? sorted[0]?.[0] : undefined
}

// 亮度只表示本年各月的已确认游玩作品数。0 档留下淡刻，缺月不点亮。
export function yearMarks(months: readonly MonthEvidence[]): YearMarks {
  const peak = Math.max(1, ...months.map(m => m.confirmedPlayedCount))
  return new Map(months.map(month => [Number(month.key.slice(-2)), {
    level: Math.ceil(4 * month.confirmedPlayedCount / peak), platform: leadingPlatform(month)
  }]))
}

export const seasons = ['spring', 'summer', 'autumn', 'winter'] as const
export function seasonFor(year: string) {
  return seasons[Number(year) % seasons.length]
}
