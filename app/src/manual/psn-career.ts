import { pair, type Ledger, type Snapshot } from '../evidence.ts'

type Reading = { id: string, title: string, lifetimeSeconds?: number }
const key = (title: string) => title.trim().replace(/\p{White_Space}+/gu, ' ').toLowerCase()

// Gameplay Online 不提供版别。相同标题只用于阻止重复相加，绝不改作品 ID 或合并奖杯。
export function psnCoverage(games: readonly Reading[]) {
  const cumulative = new Set(games.filter(g => g.id.startsWith('psn-ver-') && g.lifetimeSeconds !== undefined)
    .map(g => key(g.title)))
  return games.filter(g => g.id.startsWith('psn-xlsx-') && cumulative.has(key(g.title)))
}

export function guardCareer(ledger: Ledger, snapshot?: Snapshot) {
  const sheets = new Set<string>()
  const versions = new Set<string>()
  let count = 0
  for (const source of snapshot?.sources ?? []) {
    if (source.platform !== 'psn') continue
    const covered = psnCoverage(source.games)
    if (!covered.length) continue
    const titles = new Set(covered.map(g => key(g.title)))
    count += titles.size
    for (const sheet of covered) sheets.add(pair('platform:' + source.id, sheet.id))
    for (const game of source.games) {
      if (game.id.startsWith('psn-ver-') && game.lifetimeSeconds !== undefined && titles.has(key(game.title))) {
        versions.add(pair('platform:' + source.id, game.id))
      }
    }
  }
  if (!count) return 0
  // 仅改变本次统计的生涯取值。即便后续月份出现新增记录，仍不把它们再加到累计读数上。
  for (const fact of ledger.facts) {
    if (fact.platform !== 'psn' || !fact.gameId || !fact.lifetime) continue
    const id = pair(fact.channel, fact.gameId)
    if (sheets.has(id)) fact.lifetime = false
    if (versions.has(id) && fact.duration.kind === 'complete') {
      fact.duration = { kind: 'subtotal', seconds: fact.duration.seconds }
    }
  }
  return count
}

export const coverageHint = (count: number) =>
  'PSN 有 ' + count + ' 个同名标题同时出现在逐日表和分版累计中。生涯只计分版累计，逐日记录仍用于年份和月份。'
