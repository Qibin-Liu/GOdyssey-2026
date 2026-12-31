// Studio 的结构化导入只改动预览副本。所有来源共用日期、逐日证据和解锁的归并规则。
import { compareKey, type Snapshot, type Span } from '../../app/src/evidence.ts'
import type { LocalAnnualCard, LocalSwitchCard, PlatformPreviewPayload } from '../../app/src/manual/platform.ts'

export type Payload<K extends PlatformPreviewPayload['kind']> = Extract<PlatformPreviewPayload, { kind: K }>
export type Source = Snapshot['sources'][number]
export type Game = Source['games'][number]
export type Play = NonNullable<Game['play']>[number]
export type Share = NonNullable<Source['timeShares']>[number]
type Unlock = NonNullable<Game['unlocks']>[number]['events'][number]
export type Reading = Unlock & { day?: string }
export type Archive = { snapshot: Snapshot | null, psnCards: LocalAnnualCard[], switchCards: LocalSwitchCard[] }
export type Draft = Archive & {
  snapshot: Snapshot
  source: Source
  games: Map<string, Game>
  today: string
  now: number
  notes: string[]
  warnings: string[]
}

export const zone = 'Asia/Shanghai'
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
export const reportDay = (ms: number) => calendar.format(ms)
export const normalized = (s: string) => s.trim().replace(/\p{White_Space}+/gu, ' ').toLowerCase()
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function invalid(field: string): never { throw { code: 'invalidInput', field } }
export function conflict(): never { throw { code: 'conflictingHistory' } }

export function clean(value: string, field = 'title', limit = 200): string {
  if (typeof value !== 'string') invalid(field)
  const text = value.trim()
  if (!text || text.length > 2 * limit || [...text].length > limit || /[\p{Cc}\p{Cs}]/u.test(text)) invalid(field)
  return text
}

export function integer(value: number, field: string, max = Number.MAX_SAFE_INTEGER, min = 0) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid(field)
  return value
}

export function list<T>(values: T[] | undefined, field: string, max = Infinity, min = 0): T[] {
  if (values === undefined && !min) return []
  if (!Array.isArray(values) || values.length < min || values.length > max) invalid(field)
  return values
}

export function day(raw: string, field: string, from: string, today: string) {
  const value = typeof raw === 'string' ? raw.trim().replaceAll('/', '-') : ''
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) ||
      value < from || value > today || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) invalid(field)
  return value
}

export function tomorrow(value: string) {
  return new Date(Date.parse(value + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
}

// 先核对日历和偏移，再统一为 UTC。保留毫秒以下的读数，避免把不同瞬间并为同一行。
export function instant(raw: string, field: string, from: string, now: number) {
  if (typeof raw !== 'string') invalid(field)
  const m = /^(\d{4}-\d\d-\d\d)[Tt ]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,9}))?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(raw)
  if (!m || m[4] === '-00:00') invalid(field)
  day(m[1], field, '0001-01-01', '9999-12-31')
  const ms = Date.parse(m[1] + 'T' + m[2] + m[4].toUpperCase())
  const fraction = (m[3] ?? '').replace(/0+$/, '')
  const time = ms + Number('0.' + fraction) * 1000
  if (!Number.isFinite(time) || time > now) invalid(field)
  const utc = new Date(ms).toISOString().slice(0, 19)
  if (utc.slice(0, 10) < from) invalid(field)
  return utc + (fraction ? '.' + fraction.padEnd(Math.ceil(fraction.length / 3) * 3, '0') : '') + 'Z'
}

// 对齐 Rust short_slug_hash。按规范化标题去重后分块计算，避免一次发起几十万次摘要。
export async function titleIds(tag: string, titles: Iterable<string>) {
  const keys = [...new Set(Array.from(titles, normalized))]
  const result = new Map<string, string>()
  const encoder = new TextEncoder()
  const prefix = encoder.encode(tag)
  for (let i = 0; i < keys.length; i += 128) {
    await Promise.all(keys.slice(i, i + 128).map(async key => {
      const text = encoder.encode(key)
      const bytes = new Uint8Array(16 + prefix.length + text.length)
      const lengths = new DataView(bytes.buffer)
      lengths.setUint32(0, prefix.length, true)
      bytes.set(prefix, 8)
      lengths.setUint32(8 + prefix.length, text.length, true)
      bytes.set(text, 16 + prefix.length)
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes), 0, 8)
      result.set(key, tag + '-' + Array.from(digest, b => b.toString(16).padStart(2, '0')).join(''))
    }))
  }
  return result
}

export function addWindow(d: Draft, id: string, span: Pick<Span, 'from' | 'until' | 'grain'>, timeZone = zone) {
  const key = d.source.id + '-' + id
  const window = { origin: 'user-import', coverage: 'partial', zone: timeZone, ...span }
  const prior = d.snapshot.windows[key]
  if (prior && !same(prior, window)) conflict()
  d.snapshot.windows[key] = window
  return key
}

export function dailyPlay(d: Draft, date: string, seconds?: number, active = seconds !== 0): Play {
  return {
    window: addWindow(d, 'day-' + date, { from: date, until: tomorrow(date), grain: 'day' }),
    ...(seconds !== undefined && { seconds }),
    ...(active && { activeDates: [date] })
  }
}

// 已知读数只允许补缺，同窗的日期另取并集。零秒和独立的日期证据可以共存。
export function mergePlay(game: Game, rows: Play[]) {
  if (!rows.length) return
  const byWindow = new Map(game.play?.map(p => [p.window, p]))
  for (const row of rows) {
    const old = byWindow.get(row.window)
    if (!old) {
      byWindow.set(row.window, row)
      continue
    }
    if (row.seconds !== undefined) {
      if (old.seconds !== undefined && old.seconds !== row.seconds) conflict()
      old.seconds = row.seconds
    }
    if (row.activeDates) old.activeDates = [...new Set([...(old.activeDates ?? []), ...row.activeDates])].sort()
  }
  game.play = [...byWindow.values()].sort((a, b) => compareKey(a.window, b.window))
}

export function lifetime(d: Draft, game: Game, seconds?: number) {
  if (seconds === undefined) return
  if (game.lifetimeSeconds !== undefined && game.lifetimeSeconds > seconds) {
    d.warnings.push(`《${game.title}》累计时长低于已确认值，保留原累计。`)
  } else {
    game.lifetimeSeconds = seconds
  }
}

// 逐游戏、逐事件核对。无日期 → 当地日期 → 绝对时刻只允许在同一证据范围内细化。
export function mergeUnlocks(d: Draft, game: Game, incoming: Reading[], revoked = new Set<string>()) {
  if (!incoming.length && !revoked.size) return
  const psn = d.source.platform === 'psn'
  const fail = () => psn ? invalid('psnTrophyConflict') : conflict()
  const known = new Map<string, { event: Unlock, window: string }>()
  for (const batch of game.unlocks ?? []) {
    for (const event of batch.events) known.set(event.id, { event, window: batch.window })
  }
  for (const { day: local, ...event } of incoming) {
    const old = known.get(event.id)
    const previous = old?.event
    const date = event.at ? reportDay(Date.parse(event.at)) : local
    if (old && previous) {
      const span = d.snapshot.windows[old.window]
      const priorDay = previous.at ? reportDay(Date.parse(previous.at)) : span.grain === 'day' ? span.from : undefined
      if (previous.kind !== event.kind || (previous.at && event.at && previous.at !== event.at) ||
          (previous.title && event.title && (psn ? normalized(previous.title) !== normalized(event.title) : previous.title !== event.title)) ||
          (date && (priorDay ? date !== priorDay : date < span.from || date >= span.until))) fail()
      const upgrade = (!previous.at && !!event.at) || (!priorDay && !!date)
      if (!upgrade) {
        if (!previous.title && event.title) previous.title = event.title
        continue
      }
      if (previous.title) event.title = previous.title
    }
    const from = event.at ? event.at.slice(0, 10) : date
    const until = tomorrow(d.today)
    const window = from
      ? addWindow(d, (event.at ? 'unlock-utc-' : 'unlock-local-') + from,
        { grain: 'day', from, until: tomorrow(from) }, event.at ? 'UTC' : zone)
      : addWindow(d, 'undated-' + until,
        { grain: 'range', from: d.source.platform === 'xbox' ? '2005-11-22' : '2003-09-12', until })
    known.set(event.id, { event, window })
  }
  for (const id of revoked) if (known.has(id)) conflict()
  if (!known.size) return
  const groups = new Map<string, Unlock[]>()
  for (const { event, window } of known.values()) {
    if (!groups.has(window)) groups.set(window, [])
    groups.get(window)!.push(event)
  }
  game.unlocks = [...groups].map(([window, events]) => ({ window, events }))
}
