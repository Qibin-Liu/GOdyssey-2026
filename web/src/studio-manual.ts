// 与桌面 overlap.rs 一样，仅以用户选定的作品或 Steam AppID 建立关联。同名只提示核对。
import { pair, type Snapshot, type Span } from '../../app/src/evidence.ts'
import { monthDays, type Conflict, type Decision, type Entry, type Input, type Work } from '../../app/src/manual/model.ts'
import { replayId } from '../../app/src/manual/replay-memory.ts'
import { clean, conflict, integer, invalid, normalized, type Game, type Share, type Source } from './studio-facts.ts'

export type Manual = { entries: Entry[], works: Work[], approvals: Map<string, Decision> }
type Match = { key: string, conflict: Conflict, rule: Decision }
type PlatformGame = { source: Source, game: Game, shares: Share[] }

// 只对候选快照内新游戏建立绑定，已确认的游戏 ID 不因批次先后、排序或重命名而改变。
export function linkGames(snapshot: Snapshot, sourceId: string, entries: Entry[]) {
  const source = snapshot.sources.find(s => s.id === sourceId)!
  const pending = new Set(source.games.filter(g => !g.workId).map(g => g.id))
  if (!pending.size) return
  const ids = new Map<string, string>()
  if (source.id === 'steam-local-1') {
    const works = new Map(source.games.filter(g => g.workId).map(g => [g.workId!, g.id]))
    for (const entry of entries) {
      const app = replayId(entry)
      if (!app) continue
      const game = 'steam-' + app
      if (!pending.has(game)) continue
      if ((ids.has(game) && ids.get(game) !== entry.workId) || (works.has(entry.workId) && works.get(entry.workId) !== game)) conflict()
      ids.set(game, entry.workId)
      works.set(entry.workId, game)
    }
  }
  for (const game of source.games) game.workId ??= ids.get(game.id) ?? 'p-' + source.id + '-' + game.id
}

function workList(entries: Entry[], snapshot: Snapshot | null) {
  const works = new Map<string, Work>()
  for (const entry of entries) {
    const id = entry.workId
    if (!works.has(id) || entry.counting !== 'reference') {
      works.set(id, { id, title: entry.title, platformGames: [] })
    }
  }
  for (const source of snapshot?.sources ?? []) {
    for (const game of source.games) {
      const id = game.workId!
      const work = works.get(id) ?? { id, title: game.title, platformGames: [] }
      work.title = game.title
      work.platformGames.push({ sourceId: source.id, gameId: game.id, platform: source.platform })
      works.set(id, work)
    }
  }
  return [...works.values()]
}

// 备注、状态、批次号和奖杯都不是时长证据。重新导入无关事实时保留原有核对结论。
function facts(e: Entry) {
  return JSON.stringify([e.id, e.workId, normalized(e.title), normalized(e.source), normalized(e.device),
    e.precision, e.date, e.minutes, e.days])
}

function evidence(e: Entry, { source, game, shares }: PlatformGame, windows: Snapshot['windows']) {
  const intersects = (w: Span) => !e.date || (e.precision === 'day' ? w.from <= e.date && e.date < w.until
    : w.from.slice(0, 7) <= e.date && e.date + '-01' < w.until)
  const onDay = (date: string) => !e.date || date.startsWith(e.date)
  const result: unknown[] = []
  if (e.minutes !== null && game.lifetimeSeconds) result.push(['lifetime', game.lifetimeSeconds])
  for (const date of [game.firstPlayedOn, game.lastPlayedOn]) if (date && onDay(date)) result.push(['day', date])
  for (const row of game.play ?? []) {
    const w = windows[row.window]
    if (!intersects(w)) continue
    if (row.seconds) result.push([w.from, w.until, w.zone, row.seconds])
    for (const date of row.activeDates ?? []) if (onDay(date)) result.push(['date', date, w.zone])
  }
  for (const share of shares) {
    if (share.fraction > 0 && intersects(windows[share.window])) result.push(share)
  }
  return result.length ? [source.id, game.id, result] : undefined
}

function index<T>() {
  const data = new Map<string, T[]>()
  const insert = (key: string, value: T) => {
    if (!data.has(key)) data.set(key, [])
    data.get(key)!.push(value)
  }
  return {
    add(entry: { title: string, workId?: string }, value: T) {
      insert('title:' + normalized(entry.title), value)
      insert('work:' + entry.workId, value)
    },
    find(e: Entry) {
      return new Set([...(data.get('title:' + normalized(e.title)) ?? []), ...(data.get('work:' + e.workId) ?? [])])
    }
  }
}

function conflicts(entries: Entry[], snapshot: Snapshot | null) {
  const manual = index<Entry>()
  const platforms = index<PlatformGame>()
  for (const entry of entries) if (entry.counting !== 'reference') manual.add(entry, entry)
  for (const source of snapshot?.sources ?? []) {
    const shares = new Map<string, Share[]>()
    for (const s of source.timeShares ?? []) if (s.gameId) {
      if (!shares.has(s.gameId)) shares.set(s.gameId, [])
      shares.get(s.gameId)!.push(s)
    }
    for (const game of source.games) platforms.add(game, { game, source, shares: shares.get(game.id) ?? [] })
  }
  return (e: Entry) => {
    const result: Match[] = []
    if (e.counting === 'reference') return result
    const own = facts(e)
    for (const other of manual.find(e)) {
      if (other.id === e.id || (e.date && other.date && !e.date.startsWith(other.date) && !other.date.startsWith(e.date))) continue
      const linked = e.workId === other.workId
      const lifetime = e.precision === 'lifetime' || other.precision === 'lifetime'
      if (linked && lifetime && (e.minutes === null || other.minutes === null)) continue
      const kind = !linked ? 'possibleDuplicate' : lifetime ? 'lifetime' : e.precision === other.precision ? 'samePeriod' : 'dayMonth'
      const rule = linked && lifetime && normalized(e.source) === normalized(other.source)
        ? e.precision === other.precision ? 'reference' : 'covered' : 'independent'
      const peer = facts(other)
      result.push({ key: own < peer ? pair(own, peer) : pair(peer, own), conflict: { kind, entryId: other.id }, rule })
    }
    for (const item of platforms.find(e)) {
      const proof = evidence(e, item, snapshot!.windows)
      if (proof) result.push({
        key: JSON.stringify([own, proof]), rule: 'independent',
        conflict: { kind: 'platform', sourceId: item.source.id, gameId: item.game.id }
      })
    }
    return result
  }
}

export function projectManual(entries: Entry[], prior: Map<string, Decision>, snapshot: Snapshot | null): Manual {
  if (!entries.length) return { entries, works: workList(entries, snapshot), approvals: new Map() }
  const matches = conflicts(entries, snapshot)
  const approvals = new Map<string, Decision>()
  const covered = new Map<string, string>()
  const totals = new Set<string>()
  const next = entries.map(entry => {
    const pending: Conflict[] = []
    for (const m of matches(entry)) {
      if (m.rule === 'reference' || prior.get(m.key) !== m.rule) pending.push(m.conflict)
      else {
        approvals.set(m.key, m.rule)
        if (m.rule === 'covered' && entry.precision !== 'lifetime') covered.set(entry.id, m.conflict.entryId!)
      }
    }
    const counting: Entry['counting'] = entry.counting === 'reference' ? 'reference' : pending.length ? 'review' : 'include'
    if (entry.precision === 'lifetime' && counting === 'include') totals.add(entry.id)
    return { ...entry, counting, conflicts: pending, includeLifetime: counting === 'include' }
  })
  for (const entry of next) if (totals.has(covered.get(entry.id)!)) entry.includeLifetime = false
  return { entries: next, works: workList(next, snapshot), approvals }
}

function fits(entries: Entry[], candidate: Entry) {
  let total: number | undefined
  let details = 0
  for (const other of entries) {
    if (other.counting === 'reference' || other.minutes === null || other.workId !== candidate.workId ||
        normalized(other.source) !== normalized(candidate.source)) continue
    if (other.precision === 'lifetime') {
      if (total !== undefined) return false
      total = other.minutes
    } else details += other.minutes
  }
  return total !== undefined && total >= details
}

export function checkedEntry(input: Input, id: string, workId: string): Entry {
  const { precision, minutes, date, days } = input
  const title = clean(input.title)
  const source = clean(input.source, 'source', 80)
  const device = clean(input.device, 'device', 80)
  if (minutes !== null) integer(minutes, 'minutes', Math.floor(Number.MAX_SAFE_INTEGER / 60))
  const max = date ? monthDays(date.slice(0, 7)) : 0
  if (precision === 'lifetime') {
    if (minutes === null) invalid('minutes')
    if (date !== undefined) invalid('date')
  } else if (precision === 'month') {
    if (!max || date!.length !== 7) invalid('date')
  } else if (precision === 'day') {
    if (!max || !/^\d{4}-\d\d-\d\d$/.test(date!)) invalid('date')
    integer(Number(date!.slice(-2)), 'date', max, 1)
  } else invalid('precision')
  if (days !== undefined) {
    if (precision !== 'month') invalid('days')
    integer(days, 'days', max, minutes === 0 ? 0 : 1)
  }
  if (input.note !== undefined && (typeof input.note !== 'string' || [...input.note].length > 2000)) invalid('note')
  const status = input.status ? clean(input.status, 'status', 80) : undefined
  return {
    id, workId, title, source, device, precision, minutes, ...(date && { date }), ...(days !== undefined && { days }),
    ...(status && { status }), ...(input.note && { note: input.note }), counting: 'include', includeLifetime: true, conflicts: []
  }
}

export type Prompt = { choices: Decision[], conflicts: Conflict[] }
export function editManual(current: Manual, snapshot: Snapshot | null, candidate: Entry, answer?: Decision): Manual | Prompt {
  const old = current.entries.find(e => e.id === candidate.id)
  const replacement = old ? current.entries.map(e => e.id === old.id ? candidate : e) : [...current.entries, candidate]
  const work = current.works.find(w => w.id === candidate.workId)
  // 纯手填作品的改名对所有关联月份生效。否则编辑较早的一条时，后一条旧名会再次出现在分享页。
  const entries = work && !work.platformGames.length && work.title !== candidate.title
    ? replacement.map(e => e !== candidate && e.workId === work.id && e.counting !== 'reference'
      ? { ...e, title: candidate.title } : e)
    : replacement
  const approvals = new Map(current.approvals)
  const pending = conflicts(entries, snapshot)(candidate).filter(m => approvals.get(m.key) !== m.rule)
  if (answer === 'reference' || (!pending.length && old?.counting === 'reference' && facts(old) === facts(candidate))) {
    candidate.counting = 'reference'
  } else if (pending.length) {
    const needsCoverage = pending.some(m => m.rule === 'covered')
    const blocked = pending.some(m => m.rule === 'reference') || (needsCoverage && !fits(entries, candidate))
    if (blocked) return { choices: ['reference'], conflicts: pending.map(m => m.conflict) }
    if (!answer && pending.some(m => m.rule === 'independent')) {
      return { choices: ['independent', 'reference'], conflicts: pending.filter(m => m.rule === 'independent').map(m => m.conflict) }
    }
    if (needsCoverage && answer !== 'covered') {
      return { choices: ['covered', 'reference'], conflicts: pending.filter(m => m.rule === 'covered').map(m => m.conflict) }
    }
    for (const m of pending) approvals.set(m.key, m.rule)
  }
  return projectManual(candidate.counting === 'reference' ? replacement : entries, approvals, snapshot)
}
