import { personalSteamId } from '../../app/src/manual/connection.ts'
import {
  addWindow, clean, conflict, day, integer, invalid, lifetime, list, mergePlay, mergeUnlocks,
  normalized, tomorrow, type Draft, type Game, type Payload, type Play, type Reading, type Share
} from './studio-facts.ts'

const appId = (id: number) => 'steam-' + integer(id, 'appid', 0xffffffff, 1)

export function replay(d: Draft, input: Payload<'steamReplay'>) {
  const year = integer(input.year, 'year', 2030, 2022)
  const shares = list(input.monthlyShares, 'monthlyShares')
  const games = list(input.games, 'games')
  if (!games.length && !shares.length) invalid('steamReplay')
  if (input.decemberPartial !== undefined && typeof input.decemberPartial !== 'boolean') invalid('decemberPartial')
  const partial = input.decemberPartial !== false
  const cutoff = day(input.cutoffDate ?? (year + (partial ? '-12-14' : '-12-31')), 'cutoffDate', year + '-01-01', d.today)
  if (!cutoff.startsWith(year + '-') || (!partial && cutoff !== year + '-12-31')) invalid('cutoffDate')
  const end = tomorrow(cutoff)
  const whole = addWindow(d, 'replay-' + year + '-' + end, {
    from: year + '-01-01', until: end, grain: cutoff === year + '-12-31' ? 'year' : 'range'
  })

  // 月份和分母各自带上真实的截止边界，补另一年或不同覆盖范围不会改写旧窗口。
  const month = (raw: string) => {
    const key = clean(raw, 'month', 7)
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key) || !key.startsWith(year + '-') || key > cutoff.slice(0, 7)) invalid('month')
    const from = key + '-01'
    const next = new Date(from + 'T00:00:00Z')
    next.setUTCMonth(next.getUTCMonth() + 1)
    const nextMonth = next.toISOString().slice(0, 10)
    const until = nextMonth > end ? end : nextMonth
    const window = addWindow(d, 'replay-' + key + '-' + until, { from, until, grain: until < nextMonth ? 'range' : 'month' })
    return { window, from, until }
  }

  const key = (s: Share) => JSON.stringify([s.ofWindow, s.window, s.denominator, s.gameId])
  const byKey = new Map(d.source.timeShares?.map(s => [key(s), s]))
  const share = (window: string, fraction: number, gameId?: string) => {
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) invalid(gameId ? 'shareFraction' : 'fraction')
    const item: Share = {
      window, ofWindow: whole, denominator: gameId ? 'game' : 'source', fraction, ...(gameId && { gameId })
    }
    const old = byKey.get(key(item))
    if (old && old.fraction !== fraction) conflict()
    if (!old) byKey.set(key(item), item)
  }
  for (const s of shares) share(month(s.month).window, s.fraction)
  const titles = new Map<string, string>()
  for (const row of games) {
    const id = appId(row.appId)
    const title = clean(row.title)
    if (titles.has(id) && titles.get(id) !== normalized(title)) conflict()
    titles.set(id, normalized(title))
    // 回顾里的历史标题不能反向覆盖已核对的库名，也不能清掉生涯或成就。
    const game: Game = d.games.get(id) ?? { id, title, device: 'Steam' }
    const plays: Play[] = []
    for (const m of list(row.months, 'months', Infinity, 1)) {
      const { window, from, until } = month(m.month)
      if (m.shareFraction != null) share(window, m.shareFraction, id)
      const dates = [...new Set(list(m.activeDates ?? [], 'activeDates').map(
        date => day(date, 'activeDates', from, cutoff)
      ))].sort()
      if (dates.some(date => date >= until)) invalid('activeDates')
      if (m.seconds != null || dates.length) {
        plays.push({ window,
          ...(m.seconds != null && { seconds: integer(m.seconds, 'seconds') }),
          ...(dates.length && { activeDates: dates }) })
      } else if (m.shareFraction == null) invalid('gameMonthEvidence')
    }
    mergePlay(game, plays)
    d.games.set(id, game)
  }
  const sums = new Map<string | undefined, number>()
  for (const item of byKey.values()) {
    if (item.ofWindow !== whole) continue
    const sum = (sums.get(item.gameId) ?? 0) + item.fraction
    if (sum > 1.01 + 1e-12) invalid(item.gameId ? 'shareFraction' : 'monthlySharesSum')
    sums.set(item.gameId, sum)
  }
  if (byKey.size) d.source.timeShares = [...byKey.values()]
  d.notes.push('Steam Replay ' + year + ' 的统计期截至 ' + cutoff + '（含当天）。占比不换算为时长。')
}

type Reply = { steamid?: string, steamID?: string, steamId?: string }
type Owned = Reply & { appid: number, name?: string, playtime_forever?: number }
type Stats = Reply & {
  appid?: number
  gameName?: string
  success?: boolean
  achievements?: { apiname: string, name?: string, achieved: number, unlocktime?: number }[]
}

function parse<T>(raw: string, field: string): T {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > 8 * 1024 * 1024) invalid(field)
  try { return JSON.parse(raw) as T } catch { invalid(field) }
}

// 仅兼容受信任的合成 IPC。选文件入口仍只接受 Replay，网页不发起账号请求。
export function official(d: Draft, input: Payload<'steamOfficial'>, bound?: string) {
  const owner = personalSteamId(input.subject)
  if (!owner) invalid('steamId')
  const verify = (data: Reply) => {
    if ([bound, data.steamId, data.steamID, data.steamid].some(id => id !== undefined && id !== owner)) {
      throw { code: 'accountMismatch' }
    }
  }
  const reply = parse<Reply & { response: Reply & { game_count?: number, games?: Owned[] } }>(input.ownedJson, 'ownedJson')
  verify(reply)
  verify(reply.response)
  const games = list(reply.response.games, 'games')
  const count = reply.response.game_count
  if ((!games.length || count !== undefined) && count !== games.length) invalid('game_count')
  const stats = input.achievementsJson ?? {}
  if (Object.keys(stats).length > 500) invalid('achievementsJson')
  const scope = input.scope
  if (scope.mode === 'singleOwned' || scope.mode === 'singleWithAchievements') {
    if (games.length > 1 || games.some(g => g.appid !== scope.appId)) invalid('appid')
  } else if (scope.mode === 'achievementPage') integer(scope.page, 'achievementPage', 65535, 1)
  else if (scope.mode !== 'fullLibrary') invalid('scope')
  if ((scope.mode === 'singleOwned' || (scope.mode === 'fullLibrary' && !scope.includeAchievements)) &&
      Object.keys(stats).length) invalid('achievementsJson')
  const seen = new Set<string>()
  for (const raw of games) {
    verify(raw)
    const id = appId(raw.appid)
    const key = String(raw.appid)
    if (seen.has(key)) invalid('appid')
    seen.add(key)
    const previous = d.games.get(id)
    const title = raw.name?.trim() ? clean(raw.name) : previous?.title ?? 'Steam #' + raw.appid
    const game: Game = previous ?? { id, title, device: 'Steam' }
    const readings: Reading[] = []
    if (stats[key] !== undefined) {
      const { playerstats } = parse<{ playerstats: Stats }>(stats[key], 'achievementsJson')
      verify(playerstats)
      if (playerstats.appid !== undefined && playerstats.appid !== raw.appid) invalid('appid')
      if (playerstats.success === false || (playerstats.gameName && raw.name && playerstats.gameName.trim() !== title)) {
        d.warnings.push('《' + title + '》成就资料无法核对，保留原有记录。')
      } else {
        const events = new Map<string, string>()
        for (const a of list(playerstats.achievements, 'achievements')) {
          const name = clean(a.apiname, 'apiname')
          const fact = JSON.stringify([integer(a.achieved, 'achieved', 1), a.unlocktime])
          if (events.has(name) && events.get(name) !== fact) invalid('apiname')
          events.set(name, fact)
          if (!a.achieved) continue
          const event: Reading = { id: name, kind: 'achievement' }
          if (a.name?.trim()) event.title = clean(a.name, 'achievementTitle')
          if (a.unlocktime != null && a.unlocktime !== 0) {
            const ts = integer(a.unlocktime, 'unlocktime', Math.floor(d.now / 1000), Date.parse('2003-09-12') / 1000)
            event.at = new Date(ts * 1000).toISOString().replace('.000Z', 'Z')
          }
          readings.push(event)
        }
      }
    }
    if (raw.playtime_forever === undefined && !readings.length) continue
    game.title = title
    if (raw.playtime_forever !== undefined) {
      lifetime(d, game, integer(raw.playtime_forever, 'playtime_forever', Math.floor(Number.MAX_SAFE_INTEGER / 60)) * 60)
    }
    mergeUnlocks(d, game, readings)
    d.games.set(id, game)
  }
  if (Object.keys(stats).some(key => !seen.has(key))) invalid('achievementsJson')
  d.notes.push('Steam 官方 JSON 仅在本页内存核验。未返回的累计时长和解锁继续保留。')
  return owner
}
