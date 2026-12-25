import { fullMonth } from '../src/evidence.ts'
import type { Ranked } from '../src/monthly.ts'

export function comparableSharesSummary(rows: Ranked[]): boolean {
  const values = new Map<string, number>()
  let basis: string | undefined
  for (const row of rows) {
    for (const share of row.shares) {
      if (share.fraction <= 0 || !fullMonth(share.part, share.period)) continue
      const { whole, denominator, gameId, sourceId } = share
      const groupKey = JSON.stringify([
        sourceId,
        denominator,
        denominator === 'game' ? gameId : null,
        whole.zone,
        whole.from,
        whole.until,
        whole.coverage
      ])
      if (basis && basis !== groupKey) return false
      basis = groupKey
      if (values.has(row.key)) return false
      values.set(row.key, share.fraction)
    }
  }
  if (!values.size || rows.some(r => r.confirmed && !values.has(r.key))) return false
  return values.size > 0
}
