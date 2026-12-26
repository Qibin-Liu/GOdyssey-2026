// v2 调用已由宿主校验。这里只投影带有日历和来源的事实，不推算游玩时长。
export const platforms = { steam: 'Steam', nintendo: 'Switch', psn: 'PSN', xbox: 'Xbox' }
export type Platform = keyof typeof platforms
export type Span = {
  grain: string, from: string, until: string, zone: string, origin: string, coverage: string
}
type Share = {
  window: string, gameId?: string, ofWindow: string, denominator: 'source' | 'game', fraction: number
}
type Event = { id: string, kind?: string, at?: string, title?: string }
type Game = {
  id: string, title: string, device?: string, workId?: string, tags?: string[], firstPlayedOn?: string,
  lastPlayedOn?: string, lifetimeSeconds?: number,
  play?: { window: string, seconds?: number, activeDates?: string[] }[],
  unlocks?: { window: string, events: Event[] }[]
}
type Source = {
  id: string, platform: Platform, state?: string, lastSuccessAt?: string,
  completePlayWindows?: string[], games: Game[], timeShares?: Share[]
}
export type Snapshot = {
  schemaVersion: number, mode: string, reportZone: string, generatedAt?: string,
  windows: Record<string, Span>, sources: Source[]
}

export type Duration = { kind: 'unknown', seconds?: never } | { kind: 'subtotal' | 'complete', seconds: number }
export type WindowRef = Span & { id: string }
export type ShareEvidence = Share & {
  sourceId: string, source: string, period: string, part: WindowRef, whole: WindowRef
}
export type ReturnProof = { days: number, from: string, to: string, window: string }
type Timed = { span: WindowRef, seconds: number }
export type Unlock = { id: string, kind?: string, at?: string, window: string }
export type Fact = {
  work: string, title: string, tags: string[], channel: string, source: string, device: string,
  manual: boolean, gameId?: string, platform?: Platform, period?: string,
  duration: Duration, lifetime: boolean, confirmed: boolean, dates: string[], days?: number,
  dateCoverage?: boolean, shares: ShareEvidence[], events?: Unlock[], careerEvents?: Unlock[],
  unlockCoverage?: boolean, first?: string, returning?: ReturnProof, windows: WindowRef[],
  timed: Timed[], manualDate?: string
}
export type Ledger = {
  facts: Fact[], sourceShares: ShareEvidence[], channels: Map<string, Set<string>>, tags: Map<string, string[]>
}
export const pair = (source: string, game: string) => JSON.stringify([source, game])
export const compareKey = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export function group<T, K>(items: T[], key: (value: T) => K) {
  const result = new Map<K, T[]>()
  for (const item of items) {
    const k = key(item)
    if (!result.has(k)) result.set(k, [])
    result.get(k)!.push(item)
  }
  return result
}
export function total(values: Duration[], covered: boolean): Duration {
  let sum: number | undefined
  for (const value of values) {
    if (value.kind === 'unknown') continue
    if (!Number.isSafeInteger(value.seconds) || value.seconds < 0) throw new Error('invalid duration')
    sum = (sum ?? 0) + value.seconds
    if (!Number.isSafeInteger(sum)) throw new Error('invalid total')
  }
  if (sum === undefined) return { kind: 'unknown' }
  return { kind: covered && values.every(d => d.kind === 'complete') ? 'complete' : 'subtotal', seconds: sum }
}

function endOfMonth(key: string) {
  const next = new Date(key + '-01T00:00:00Z')
  next.setUTCMonth(next.getUTCMonth() + 1)
  return next.toISOString().slice(0, 10)
}
export function singleMonth(span: Span, zone: string) {
  const key = span.from.slice(0, 7)
  if (span.zone === zone && span.from < span.until && span.until <= endOfMonth(key)) return key
}
export function fullMonth(span: Span, key: string) {
  return span.from === key + '-01' && span.until === endOfMonth(key) && span.coverage === 'complete'
}

// 同一游戏同一月份先找完整区间，再找互不重叠的已知子区间。窗口 ID 不是计数键。
function chooseTimes(times: Timed[], key: string) {
  const sorted = [...times].sort((a, b) => compareKey(a.span.from, b.span.from) ||
    compareKey(b.span.until, a.span.until) || Number(b.span.coverage === 'complete') - Number(a.span.coverage === 'complete') ||
    compareKey(a.span.id, b.span.id))
  // 某个较长的窗口可能只涵盖部分数据，不能因此挡住完整、恰好衔接的子区间。
  const start = key + '-01', end = endOfMonth(key)
  const paths = new Map<string, Timed[]>([[start, []]])
  for (const time of sorted) {
    const previous = paths.get(time.span.from)
    if (!previous || time.span.coverage !== 'complete' || paths.has(time.span.until)) continue
    paths.set(time.span.until, [...previous, time])
    if (time.span.until === end) break
  }
  const selected = paths.get(end) ?? []
  let until = paths.has(end) ? end : start
  for (const time of sorted) {
    if (time.span.from < until) continue
    until = time.span.until
    selected.push(time)
  }
  const duration = total(selected.map(t => ({ kind: 'complete', seconds: t.seconds })), paths.has(end))
  return { duration, timed: selected }
}

function coveringMonths(windows: WindowRef[], zone: string) {
  const spans = windows.filter(w => w.coverage === 'complete' && singleMonth(w, zone))
  const periods = new Set<string>()
  for (const [key, groupSpans] of group(spans, w => w.from.slice(0, 7))) {
    const { duration } = chooseTimes(groupSpans.map(span => ({ span, seconds: 0 })), key)
    if (duration.kind === 'complete') periods.add(key)
  }
  return periods
}

function shareFacts(source: Source, window: (id: string) => WindowRef, zone: string) {
  const result = new Map<string, ShareEvidence>()
  for (const share of source.timeShares ?? []) {
    const part = window(share.window), whole = window(share.ofWindow)
    const period = singleMonth(part, zone)
    if (!period || whole.zone !== zone || part.from < whole.from || part.until > whole.until ||
        !['source', 'game'].includes(share.denominator) || (share.denominator === 'game' && !share.gameId) ||
        !Number.isFinite(share.fraction) || share.fraction < 0 || share.fraction > 1) continue
    const key = JSON.stringify([share.gameId, share.denominator, part.from, part.until, part.coverage,
      whole.from, whole.until, whole.coverage, share.fraction])
    if (!result.has(key)) result.set(key, {
      ...share, sourceId: source.id, source: platforms[source.platform], period, part, whole
    })
  }
  return group([...result.values()], s => s.gameId)
}

type Bucket = {
  times: Timed[], dates: Set<string>, windows: Map<string, WindowRef>, shares: ShareEvidence[],
  events: Unlock[], dateCoverage: boolean, unlockCoverage: boolean
}
const newBucket = (): Bucket => ({
  times: [], dates: new Set(), windows: new Map(), shares: [], events: [], dateCoverage: false, unlockCoverage: false
})

type CollectedUnlocks = {
  byMonth: Map<string, { events: Unlock[], spans: WindowRef[] }>
  coveredMonths: Map<string, WindowRef[]>
  careerEvents?: Unlock[]
}

// 统一按来源、游戏与事件 ID 去重。跨月矛盾时刻在月报和生涯中均暂缓，无时刻的跨月历史事件仅保留在生涯。
function gameUnlocks(game: Game, source: Source,
  window: (id: string) => WindowRef, calendar: Intl.DateTimeFormat, zone: string): CollectedUnlocks {
  const byMonth = new Map<string, { events: Unlock[], spans: WindowRef[] }>()
  const coveredMonths = new Map<string, WindowRef[]>()
  if (source.platform === 'nintendo') return { byMonth, coveredMonths }
  const records = new Map<string, { key?: string, event: Event, span: WindowRef } | null>()
  let careerCovered = false
  for (const batch of game.unlocks ?? []) {
    const span = window(batch.window)
    const period = singleMonth(span, zone)
    if (span.coverage === 'complete') careerCovered = true
    if (period && fullMonth(span, period)) {
      if (!coveredMonths.has(period)) coveredMonths.set(period, [])
      coveredMonths.get(period)!.push(span)
    }
    for (const event of batch.events) {
      const key = event.at ? calendar.format(new Date(event.at)).slice(0, 7) : period
      const prev = records.get(event.id)
      const conflict = prev === null ||
        !!(prev && prev.key && key && prev.key !== key) ||
        !!(prev && prev.event.at && event.at && prev.event.at !== event.at)
      if (conflict) records.set(event.id, null)
      else {
        const upgrade = !prev || (!prev.event.at && !!event.at)
        records.set(event.id, {
          key: prev?.key ?? key,
          event: upgrade ? event : prev.event,
          span: upgrade ? span : prev.span
        })
      }
    }
  }
  const career: Unlock[] = []
  for (const item of records.values()) {
    if (!item) continue
    const unlock: Unlock = { id: item.event.id, kind: item.event.kind, at: item.event.at, window: item.span.id }
    career.push(unlock)
    if (!item.key) continue
    if (!byMonth.has(item.key)) byMonth.set(item.key, { events: [], spans: [] })
    const bucket = byMonth.get(item.key)!
    bucket.events.push(unlock)
    bucket.spans.push(item.span)
  }
  return {
    byMonth,
    coveredMonths,
    careerEvents: career.length || careerCovered ? career : undefined
  }
}

// 先按来源和游戏归并。无时刻的重复事件只有全部证据能确定同一月份时才采用。
function gameMonths(game: Game, shares: ShareEvidence[], unlocks: CollectedUnlocks,
  window: (id: string) => WindowRef, zone: string) {
  const months = new Map<string, Bucket>()
  const month = (key: string, span?: WindowRef) => {
    if (!months.has(key)) months.set(key, newBucket())
    const bucket = months.get(key)!
    if (span) bucket.windows.set(span.id, span)
    return bucket
  }
  for (const date of [game.firstPlayedOn, game.lastPlayedOn]) {
    if (date) month(date.slice(0, 7)).dates.add(date)
  }
  for (const p of game.play ?? []) {
    const span = window(p.window)
    if (span.zone !== zone) continue
    const key = singleMonth(span, zone)
    if (key && p.seconds !== undefined) {
      const current = month(key)
      current.times.push({ span, seconds: p.seconds })
      if (span.grain === 'day' && p.seconds > 0) current.dates.add(span.from)
    }
    if (key && p.activeDates && fullMonth(span, key)) month(key, span).dateCoverage = true
    for (const date of p.activeDates ?? []) {
      if (span.from <= date && date < span.until) month(date.slice(0, 7), span).dates.add(date)
    }
  }
  for (const share of shares) month(share.period, share.part).shares.push(share)
  for (const [period, spans] of unlocks.coveredMonths) {
    for (const span of spans) month(period, span).unlockCoverage = true
  }
  for (const [key, item] of unlocks.byMonth) {
    const bucket = month(key)
    for (const span of item.spans) bucket.windows.set(span.id, span)
    bucket.events.push(...item.events)
  }
  return months
}

function returns(game: Game, months: Map<string, Bucket>, window: (id: string) => WindowRef, zone: string) {
  const proofs = new Map<string, ReturnProof>()
  const history = [...months.values()].flatMap(m => [...m.dates]).sort()
  for (let i = 1; i < history.length; i++) {
    const from = history[i - 1], to = history[i]
    if (from.slice(0, 7) === to.slice(0, 7)) continue
    const days = (Date.parse(to) - Date.parse(from)) / 86400000
    if (days < 30) continue
    const proof = game.play?.find(p => {
      const w = window(p.window)
      return w.zone === zone && w.coverage === 'complete' && w.from <= from && to < w.until &&
        p.activeDates?.includes(from) && p.activeDates.includes(to)
    })
    if (proof) proofs.set(to.slice(0, 7), { days, from, to, window: proof.window })
  }
  return proofs
}

export function platformLedger(snapshot: Snapshot | undefined, mode: 'personal' | 'synthetic',
  links = new Map<string, { id: string, title: string }>()): Ledger {
  const ledger: Ledger = { facts: [], sourceShares: [], channels: new Map(), tags: new Map() }
  if (!snapshot && mode === 'personal') return ledger
  if (!snapshot || snapshot.schemaVersion !== 2 || snapshot.mode !== mode || !snapshot.sources.length) {
    throw new Error('unexpected v2 snapshot')
  }
  const { reportZone: zone } = snapshot
  const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const spans = new Map<string, WindowRef>()
  for (const [id, span] of Object.entries(snapshot.windows)) {
    if ((span.origin === 'synthetic') !== (mode === 'synthetic')) throw new Error('unexpected origin')
    spans.set(id, { ...span, id })
  }
  const window = (id: string) => {
    const span = spans.get(id)
    if (!span) throw new Error('missing window')
    return span
  }
  for (const source of snapshot.sources) {
    const channel = 'platform:' + source.id
    const label = platforms[source.platform]
    ledger.channels.set(channel, coveringMonths((source.completePlayWindows ?? []).map(window), zone))
    const shares = shareFacts(source, window, zone)
    ledger.sourceShares.push(...shares.get(undefined) ?? [])
    for (const game of source.games) {
      const key = pair(source.id, game.id)
      const linked = links.get(key)
      const work = linked ? 'work:' + linked.id : game.workId ? 'shared:' + game.workId : 'game:' + key
      const tags = game.tags ?? []
      ledger.tags.set(work, [...new Set([...(ledger.tags.get(work) ?? []), ...tags])])
      const base = {
        work, title: linked?.title ?? game.title, channel, source: label, device: game.device ?? label,
        manual: false, gameId: game.id, platform: source.platform, tags
      }
      const lifetime = game.lifetimeSeconds !== undefined
      const unlocks = gameUnlocks(game, source, window, calendar, zone)
      const months = gameMonths(game, shares.get(game.id) ?? [], unlocks, window, zone)
      const proofs = returns(game, months, window, zone)
      let careerEventsPending = unlocks.careerEvents
      const hasMonthlyPlay = [...months.values()].some(b =>
        b.dates.size > 0 || b.shares.some(s => s.fraction > 0) || b.times.some(t => t.seconds > 0))
      if (lifetime) {
        ledger.facts.push({
          ...base, lifetime: true, confirmed: game.lifetimeSeconds! > 0 || hasMonthlyPlay,
          dates: [], shares: [], windows: [], timed: [],
          duration: { kind: 'complete', seconds: game.lifetimeSeconds! }, careerEvents: careerEventsPending
        })
        careerEventsPending = undefined
      }
      for (const [period, b] of months) {
        const { duration, timed } = chooseTimes(b.times, period)
        for (const t of timed) b.windows.set(t.span.id, t.span)
        const dates = [...b.dates].sort()
        ledger.facts.push({
          ...base, period, duration, lifetime: !lifetime, timed, dates, dateCoverage: b.dateCoverage,
          confirmed: !!duration.seconds || dates.length > 0 || b.shares.some(s => s.fraction > 0),
          first: game.firstPlayedOn?.startsWith(period + '-') ? game.firstPlayedOn : undefined,
          returning: proofs.get(period), shares: b.shares, windows: [...b.windows.values()],
          events: b.events.length || b.unlockCoverage ? b.events : undefined,
          careerEvents: !lifetime ? careerEventsPending : undefined,
          unlockCoverage: b.unlockCoverage
        })
        if (!lifetime) careerEventsPending = undefined
      }
      if (!lifetime && careerEventsPending !== undefined) {
        ledger.facts.push({
          ...base, lifetime: true, confirmed: false, dates: [], shares: [], windows: [], timed: [],
          duration: { kind: 'unknown' }, careerEvents: careerEventsPending
        })
      }
    }
  }
  return ledger
}
