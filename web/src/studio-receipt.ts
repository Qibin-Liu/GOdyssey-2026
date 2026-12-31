import { stamp } from '../../app/src/manual/model.ts'
import type { LocalSwitchCard, PlatformPreview } from '../../app/src/manual/platform.ts'
import { normalized, same, type Archive } from './studio-facts.ts'
import type { Manual } from './studio-manual.ts'

type State = { archive: Archive, manual: Manual }

export function importReceipt(before: State, after: State, preview: PlatformPreview) {
  const { sourceId, summary, channelLabel, replay } = preview
  const source = (state: State) => state.archive.snapshot?.sources.find(s => s.id === sourceId)
  const old = source(before), current = source(after)
  const prior = new Map(old?.games.map(game => [game.id, game]))
  const changed = new Set(preview.games.filter(g => g.isNew || g.isUpdated).map(g => g.id))
  let addedPeriods = 0, updatedPeriods = 0, addedUnlocks = 0, updatedUnlocks = 0, lifetimeReadings = 0
  for (const game of current?.games ?? []) {
    if (!changed.has(game.id)) continue
    const previous = prior.get(game.id)
    if (game.lifetimeSeconds !== previous?.lifetimeSeconds) lifetimeReadings++
    const periods = new Map(previous?.play?.map(row => [row.window, row]))
    for (const row of game.play ?? []) {
      if (!periods.has(row.window)) addedPeriods++
      else if (!same(periods.get(row.window), row)) updatedPeriods++
    }
    // 只有日期的解锁补充了确切时刻时，更新同一事件，不能记成一次新解锁。
    const events = new Map(previous?.unlocks?.flatMap(batch =>
      batch.events.map(event => [event.id, [batch.window, event]] as const)))
    for (const batch of game.unlocks ?? []) for (const event of batch.events) {
      if (!events.has(event.id)) addedUnlocks++
      else if (!same(events.get(event.id), [batch.window, event])) updatedUnlocks++
    }
  }
  const key = (c: LocalSwitchCard) => JSON.stringify([c.sourceId, c.device, c.titleId ?? null, c.titleId ? null : normalized(c.title)])
  const cards = new Map(before.archive.switchCards.map(c => [key(c), c]))
  const updatedCards = after.archive.switchCards.filter(c => cards.has(key(c)) && !same(cards.get(key(c)), c)).length
  const addedCards = after.archive.switchCards.length - before.archive.switchCards.length +
    after.archive.psnCards.length - before.archive.psnCards.length
  const pending = new Set(before.manual.entries.filter(e => e.counting === 'review').map(e => e.id))
  const reviews = after.manual.entries.filter(e => e.counting === 'review' && !pending.has(e.id)).length
  const changedTitles = replay
    ? replay.rows.filter(row => row.status === 'new').map(row => row.title!)
    : preview.games.filter(g => changed.has(g.id)).map(g => g.title)
  return {
    token: stamp(), channelLabel, unchanged: summary.unchanged,
    newGames: summary.newGames, updatedGames: summary.updatedGames,
    addedEntries: after.manual.entries.length - before.manual.entries.length,
    addedPeriods, updatedPeriods, addedUnlocks, updatedUnlocks, lifetimeReadings,
    addedShares: (current?.timeShares?.length ?? 0) - (old?.timeShares?.length ?? 0),
    addedCards, updatedCards, reviews, titles: [...new Set(changedTitles)].slice(0, 4)
  }
}

export type ImportReceipt = ReturnType<typeof importReceipt>
