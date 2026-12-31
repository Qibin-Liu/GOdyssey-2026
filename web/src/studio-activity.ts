import { compareKey, pair } from '../../app/src/evidence.ts'
import type { LocalSwitchCard } from '../../app/src/manual/platform.ts'
import { combinedSwitch, switchApproximation } from '../../app/src/manual/switch-reading.ts'
import {
  clean, conflict, dailyPlay, day, instant, integer, invalid, lifetime, list, mergePlay,
  mergeUnlocks, normalized, same, titleIds, type Draft, type Game, type Payload, type Reading, type Source
} from './studio-facts.ts'

type Xbox = Payload<'xboxStructured'>
type Nintendo = Payload<'nintendoActivity'>
type SwitchRow = Nintendo['titles'][number]
type DeviceLog = Pick<SwitchRow, 'activeDates' | 'daily'> & { hardware: string, reportedCumulativeMinutes?: number }
type Title = { title: string, scid?: string, titleId?: string }
type Key = 'name' | 'titleId' | 'scid'
const launch = '2005-11-22'
const sinceSwitch = '2017-01-01'

function code(value: string | undefined, field: string) {
  if (value == null) return
  if (typeof value !== 'string') invalid(field)
  const text = value.trim()
  if (!text) return
  if (!/^[a-z0-9_-]{1,64}$/i.test(text)) invalid(field)
  return text.toLowerCase()
}

// 同类型的不同显式代号即使同名也不能合一。只有采用同一识别方式时才能核对历史。
export function activityIdentityIndex(source: Source, switchCards: LocalSwitchCard[]) {
  const xbox = source.platform === 'xbox'
  const field = xbox ? 'xboxIdentityConflict' : 'nintendoIdentityConflict'
  const names = new Map<string, Key>()
  const remember = (name: string, kind: Key) => {
    if (names.has(name) && names.get(name) !== kind) invalid(field)
    names.set(name, kind)
  }
  for (const old of source.games) {
    const kind = old.id.startsWith('xbox-scid-') ? 'scid' : /^(xbox|nsw)-title-[\da-f]{16}$/.test(old.id) ? 'name' : 'titleId'
    remember(normalized(old.title), kind)
  }
  if (!xbox) for (const card of switchCards) {
    if (card.sourceId === source.id) remember(normalized(card.title), card.titleId ? 'titleId' : 'name')
  }
  return remember
}

async function identities(d: Draft, rows: Title[]) {
  const xbox = d.source.platform === 'xbox'
  const field = xbox ? 'xboxIdentityConflict' : 'nintendoIdentityConflict'
  const prefix = xbox ? 'xbox-title' : 'nsw-title'
  const remember = activityIdentityIndex(d.source, d.switchCards)
  const incoming = rows.map(row => {
    const title = clean(row.title)
    const key = normalized(title)
    const scid = xbox && code(row.scid, 'scid')
    const titleId = !scid && code(row.titleId, 'titleId')
    const id = scid ? 'xbox-scid-' + scid : titleId ? (xbox ? 'xbox-tid-' : 'nsw-') + titleId : undefined
    if (!xbox && titleId && /^title-[\da-f]{16}$/.test(titleId)) invalid(field)
    remember(key, scid ? 'scid' : titleId ? 'titleId' : 'name')
    return { title, key, id }
  })
  const hashes = await titleIds(prefix, incoming.filter(item => !item.id).map(item => item.key))
  const seen = new Map<string, string>()
  return incoming.map(item => {
    const id = item.id ?? hashes.get(item.key)!
    const old = d.games.get(id)
    if (!item.id && ((old && normalized(old.title) !== item.key) || (seen.has(id) && seen.get(id) !== item.key))) invalid(field)
    seen.set(id, item.key)
    return { id, title: item.title }
  })
}

type Daily = { active: boolean, total?: number, switch?: number, switch2?: number }
type Activity = {
  game: Game
  devices: Set<string>
  seconds?: number
  days: Map<string, Daily>
  first?: string
  last?: string
  readings: Reading[]
  revoked: Set<string>
}

function activity(d: Draft, grouped: Map<string, Activity>, id: string, title: string) {
  if (!grouped.has(id)) {
    const game = d.games.get(id) ?? { id, title }
    grouped.set(id, { game, days: new Map(), devices: new Set(game.device?.split(' / ')), readings: [], revoked: new Set() })
  }
  return grouped.get(id)!
}

function cumulative(group: Activity, minutes: number | undefined, field: string) {
  if (minutes == null) return
  group.seconds = Math.max(group.seconds ?? 0, integer(minutes, field, Math.floor(Number.MAX_SAFE_INTEGER / 60)) * 60)
}

function record(group: Activity, date: string, minutes: number | undefined, field: string, key: 'total' | 'switch' | 'switch2' = 'total') {
  const reading = group.days.get(date) ?? { active: false }
  if (minutes != null) {
    integer(minutes, field, 1440)
    if (reading[key] !== undefined && reading[key] !== minutes) conflict()
    reading[key] = minutes
  }
  if (minutes !== 0) reading.active = true
  group.days.set(date, reading)
}

function install(d: Draft, grouped: Map<string, Activity>) {
  for (const group of grouped.values()) {
    const { game, days, devices, first, last, readings, revoked } = group
    const xbox = d.source.platform === 'xbox'
    mergeUnlocks(d, game, readings, revoked)
    if (!days.size && !first && !last && group.seconds === undefined && !readings.length) continue
    let repeated = 0
    const plays = Array.from(days, ([date, row]) => {
      if (row.active && first && date < first) invalid('firstPlayedOn')
      if (row.active && last && date > last) invalid('lastPlayedOn')
      // 只有明确的分机读数才可能相加。日总数优先，同值分机读数只计一次。
      const { total, switch: a, switch2: b } = row
      let minutes = total
      if (total !== undefined) {
        if (Math.max(a ?? 0, b ?? 0) > total) conflict()
      } else if (a !== undefined && b !== undefined) {
        if (a === b) repeated++
        minutes = integer(a === b ? a : a + b, 'dailyMinutes', 1440)
      } else minutes = a ?? b
      return dailyPlay(d, date, minutes !== undefined ? minutes * 60 : undefined, row.active)
    })
    if (repeated) d.warnings.push('《' + game.title + '》两台主机有 ' + repeated + ' 天读数相同，仅计一次。')
    mergePlay(game, plays)
    if (first && (!game.firstPlayedOn || first < game.firstPlayedOn)) game.firstPlayedOn = first
    if (last && (!game.lastPlayedOn || last > game.lastPlayedOn)) game.lastPlayedOn = last
    if (game.firstPlayedOn && game.lastPlayedOn && game.firstPlayedOn > game.lastPlayedOn) conflict()
    let subtotal = 0
    for (const row of game.play ?? []) {
      subtotal += row.seconds ?? 0
      for (const date of row.activeDates ?? []) {
        if (game.firstPlayedOn && date < game.firstPlayedOn) conflict()
        if (game.lastPlayedOn && date > game.lastPlayedOn) game.lastPlayedOn = date
      }
    }
    lifetime(d, game, group.seconds)
    if (game.lifetimeSeconds !== undefined && subtotal > game.lifetimeSeconds) {
      d.warnings.push('《' + game.title + '》累计时长低于已知日记录小计，请核对来源。未用小计改写累计。')
    }
    if (devices.size) game.device = !xbox && devices.size > 1 ? combinedSwitch : [...devices].sort().join(' / ')
    else if (xbox) game.device = 'Xbox'
    d.games.set(game.id, game)
  }
}

export async function xbox(d: Draft, input: Xbox) {
  const rows = list(input.titles, 'titles', 10000, 1)
  const ids = await identities(d, rows)
  const grouped = new Map<string, Activity>()
  for (const [i, row] of rows.entries()) {
    const { id, title } = ids[i]
    const group = activity(d, grouped, id, title)
    if (row.device != null) group.devices.add(clean(row.device, 'device', 64))
    cumulative(group, row.minutesPlayed, 'minutesPlayed')
    for (const session of list(row.sessions, 'sessions')) {
      record(group, day(session.date, 'playedAt', '2001-01-01', d.today), session.minutes, 'sessionMinutes')
    }
    for (const a of list(row.achievements, 'achievements')) {
      const id = clean(a.id, 'achievementId', 96)
      if ((a.unlocked !== undefined && typeof a.unlocked !== 'boolean') ||
          (a.isRevoked !== undefined && typeof a.isRevoked !== 'boolean')) invalid('achievements')
      if (a.unlockedOn != null && a.timeUnlocked != null) invalid('unlockedOn')
      if (a.isRevoked) { group.revoked.add(id); continue }
      if (a.unlocked === false) continue
      const event: Reading = { id, kind: 'achievement' }
      if (a.title != null) event.title = clean(a.title, 'achievementTitle')
      if (a.unlockedOn != null) event.day = day(a.unlockedOn, 'unlockedOn', launch, d.today)
      if (a.timeUnlocked != null) {
        const raw = clean(a.timeUnlocked, 'timeUnlocked', 64)
        if (/^(?:0000-|(?:0001|1601|1970)-01-01)/.test(raw)) invalid('sentinelTimeUnlocked')
        event.at = instant(raw, 'timeUnlocked', launch, d.now)
      }
      group.readings.push(event)
    }
  }
  install(d, grouped)
  d.notes.push('Xbox 按 SCID、TitleID 或规范化名称归并，跨设备累计取最大值。无日期成就只计生涯。')
}

function device(raw: string) {
  const key = clean(raw, 'device', 32).toLowerCase().replaceAll(' ', '')
  if (['switch', 'nintendoswitch', 'switchlite', 'switcholed'].includes(key)) return 'Switch'
  if (['switch2', 'nintendoswitch2'].includes(key)) return 'Switch 2'
  if (key === 'switch/switch2') return combinedSwitch
  invalid('device')
}

function switchCards(d: Draft, additions: LocalSwitchCard[]) {
  if (!additions.length) return
  const key = (card: LocalSwitchCard) => pair(card.titleId ? 'id:' + card.titleId : 'name:' + normalized(card.title), card.device)
  const prior = new Map(d.switchCards.filter(c => c.sourceId === d.source.id).map(c => [key(c), c]))
  const seen = new Set<string>()
  let changed = false
  for (const card of additions) {
    const id = key(card)
    const old = prior.get(id)
    if (seen.has(id) && !same(old, card)) conflict()
    seen.add(id)
    if (old && normalized(old.title) !== normalized(card.title)) conflict()
    if (same(old, card)) continue
    const label = '《' + card.title + '》' + card.device
    d.notes.push(label + (old ? ' 确认后将替换「' + old.displayPlaytimeText + '」为' : ' 将新增约数卡') + '「' + card.displayPlaytimeText + '」。')
    prior.set(id, card)
    changed = true
  }
  if (prior.size > 256) invalid('switchNoteLimit')
  if (changed) d.switchCards = [...d.switchCards.filter(c => c.sourceId !== d.source.id), ...prior.values()]
    .sort((a, b) => compareKey(a.title, b.title) || compareKey(a.device, b.device) || compareKey(a.sourceId, b.sourceId))
}

export async function nintendo(d: Draft, input: Nintendo) {
  const rows: (SwitchRow & { deviceLogs?: DeviceLog[] })[] = list(input.titles, 'titles', 5000, 1)
  const ids = await identities(d, rows)
  const grouped = new Map<string, Activity>()
  const additions: LocalSwitchCard[] = []
  let count = 0
  for (const [i, row] of rows.entries()) {
    const { id, title } = ids[i]
    const logs = list(row.deviceLogs, 'deviceLogs')
    const devices = logs.map(log => device(log.hardware))
    const hardware = row.device != null ? device(row.device) : undefined
    const approx = row.displayPlaytimeText != null
    if (approx) {
      if (++count > 256) invalid('switchNoteLimit')
      const text = clean(row.displayPlaytimeText!, 'displayPlaytimeText', 120)
      d.warnings.push('《' + title + '》约数不折算为精确秒数。')
      if (!hardware || row.cumulativeMinutes != null || logs.some(log => log.reportedCumulativeMinutes != null) ||
          !(switchApproximation(text) || switchApproximation(text.replace(/^游玩\s*/, '')))) {
        d.notes.push('《' + title + '》未保存约数卡，请核对设备、约数原文及是否混填了精确累计。')
      } else {
        const titleId = code(row.titleId, 'titleId')
        additions.push({ sourceId: d.source.id, title, device: hardware, displayPlaytimeText: text, ...(titleId && { titleId }) })
      }
      if (!row.firstPlayedOn && !row.lastPlayedOn &&
          [row, ...logs].every(part => !list(part.activeDates, 'activeDates').length && !list(part.daily, 'daily').length)) continue
    }
    const group = activity(d, grouped, id, title)
    if (hardware) group.devices.add(hardware)
    const first = row.firstPlayedOn != null ? day(row.firstPlayedOn, 'firstPlayedOn', sinceSwitch, d.today) : undefined
    const last = row.lastPlayedOn != null ? day(row.lastPlayedOn, 'lastPlayedOn', sinceSwitch, d.today) : undefined
    if (first && last && first > last) invalid('lastPlayedOn')
    if (first && (!group.first || first < group.first)) group.first = first
    if (last && (!group.last || last > group.last)) group.last = last
    if (!approx) cumulative(group, row.cumulativeMinutes, 'cumulativeMinutes')
    const collect = (part: Pick<SwitchRow, 'activeDates' | 'daily'>, key: 'total' | 'switch' | 'switch2') => {
      for (const raw of list(part.activeDates, 'activeDates')) {
        record(group, day(raw, 'activeDates', sinceSwitch, d.today), undefined, 'dailyMinutes', key)
      }
      for (const entry of list(part.daily, 'daily')) {
        record(group, day(entry.date, 'playedAt', sinceSwitch, d.today), entry.minutes, 'dailyMinutes', key)
      }
    }
    collect(row, 'total')
    for (const [j, log] of logs.entries()) {
      const hw = devices[j]
      group.devices.add(hw)
      if (!approx) cumulative(group, log.reportedCumulativeMinutes, 'reportedCumulativeMinutes')
      collect(log, hw === 'Switch' ? 'switch' : hw === 'Switch 2' ? 'switch2' : 'total')
    }
  }
  switchCards(d, additions)
  install(d, grouped)
  d.notes.push('Switch 和 Switch 2 的同步累计取最大值，约数卡仅在本页查看。')
}
