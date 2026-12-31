import { compareKey, pair } from '../../app/src/evidence.ts'
import { psnVersionId } from '../../app/src/manual/psn-identity.ts'
import type { LocalAnnualCard } from '../../app/src/manual/platform.ts'
import {
  clean, conflict, dailyPlay, day, instant, integer, invalid, list, mergePlay, mergeUnlocks,
  normalized, reportDay, same, titleIds, type Draft, type Game, type Payload, type Play, type Reading
} from './studio-facts.ts'

type Gameplay = Payload<'psnGameplay'>
type Wrap = Payload<'psnWrapUp'>
type Version = NonNullable<Wrap['versions']>[number]
type Duration = NonNullable<LocalAnnualCard['duration']> & { precision?: string }
type Daily = {
  rows: number[]
  known: Map<string, number>
  unknown: Set<string>
  seconds?: number
  inconsistent: boolean
}

// 无时区日期不补零点。自 1994 年起上海一直是 +08:00，本地钟表读数和等价 UTC 时刻可直接核对。
function position(raw: string, today: string, row: number) {
  try {
    const text = clean(raw, 'playedAt', 64).replaceAll('/', '-')
    if (text.length === 10) return { date: day(text, 'playedAt', '1994-01-01', today), stamp: 'date' }
    const local = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d(?:\.\d{1,9})?)?$/.exec(text)
    const stamp = instant(local ? local[1] + 'T' + local[2] + (local[3] ?? ':00') + '+08:00' : text,
      'playedAt', '1993-12-31', Infinity)
    const date = reportDay(Date.parse(stamp))
    if (date >= '1994-01-01' && date <= today) return { date, stamp }
  } catch { /* 交给原表行号核对面板 */ }
  throw { code: 'gameplayDate', row }
}

export async function gameplay(d: Draft, input: Gameplay) {
  const rows = list(input.rows, 'rows', 200_000, 1)
  const groups = new Map<string, { title: string, days: Map<string, Daily> }>()
  let repeated = 0
  let unknown = 0
  for (const [index, row] of rows.entries()) {
    const title = clean(row.title)
    const key = normalized(title)
    if (row.totalSessions != null) integer(row.totalSessions, 'totalSessions', 0xffffffff)
    const seconds = row.durationSeconds
    if (seconds !== null) integer(seconds, 'durationSeconds', 86400)
    const { date, stamp } = position(row.playedAt, d.today, index + 1)
    if (!groups.has(key)) groups.set(key, { title, days: new Map() })
    const days = groups.get(key)!.days
    if (!days.has(date)) days.set(date, { rows: [], known: new Map(), unknown: new Set(), inconsistent: false })
    const group = days.get(date)!
    group.rows.push(index + 1)
    if (seconds === null) {
      if (group.unknown.has(stamp)) repeated++
      else { group.unknown.add(stamp); unknown++ }
    } else if (group.known.has(stamp)) {
      if (group.known.get(stamp) !== seconds) group.inconsistent = true
      else repeated++
    } else {
      group.known.set(stamp, seconds)
      group.seconds = (group.seconds ?? 0) + seconds
    }
  }
  const ids = await titleIds('psn-xlsx', groups.keys())
  const dates: number[] = []
  const skip: number[] = []
  for (const [key, { title, days }] of groups) {
    const id = ids.get(key)!
    const game: Game = d.games.get(id) ?? { id, title, device: 'PlayStation' }
    if (normalized(game.title) !== key) conflict()
    const prior = new Map(game.play?.map(row => [d.snapshot.windows[row.window].from, row.seconds]))
    const plays: Play[] = []
    for (const [date, group] of days) {
      const { seconds, known } = group
      const review = group.inconsistent || (seconds !== undefined &&
        (seconds > 86400 || (seconds > 0 && known.has('date') && known.size > 1)))
      const old = prior.get(date)
      // 已归档的只有日小计。跨批没有足够依据把当天另一次导入当成新增会话。
      const clashes = old !== undefined && (review || (seconds !== undefined && seconds !== old))
      if (review || clashes) {
        const target = clashes ? skip : dates
        for (const n of group.rows) target.push(n)
      } else {
        plays.push(dailyPlay(d, date, seconds, group.unknown.size > 0 || (seconds ?? 0) > 0))
      }
    }
    mergePlay(game, plays)
    d.games.set(id, game)
  }
  if (dates.length || skip.length) {
    const ascending = (a: number, b: number) => a - b
    throw { code: 'gameplayReview', dates: dates.sort(ascending), skip: skip.sort(ascending) }
  }
  d.notes.push('已按上海日历归并 ' + groups.size + ' 款作品的 Gameplay Online 记录。')
  if (repeated) d.notes.push('已合并 ' + repeated + ' 条重复的游玩记录。')
  const ignored = list(input.ignoredSheets, 'ignoredSheets').length
  if (ignored) d.notes.push('已忽略其他 ' + ignored + ' 张工作表。')
  if (unknown) d.warnings.push(unknown + ' 条记录的时长未知，仅保留日期。同日另有明确读数时只小计已知时长。')
}

export function secondsOf(duration: Duration) {
  const { value, unit, precision } = duration
  if (precision !== undefined && precision !== 'displayed') invalid('precision')
  if (unit !== 'hours' && unit !== 'minutes') invalid('unit')
  if (typeof value !== 'string' || value.length > 24 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(value)) invalid('durationValue')
  const scale = 10n ** BigInt(value.split('.')[1]?.length ?? 0)
  const seconds = (BigInt(value.replace('.', '')) * (unit === 'hours' ? 3600n : 60n) + scale / 2n) / scale
  return integer(Number(seconds), 'durationValue')
}

export const grades = new Set(['bronze', 'silver', 'gold', 'platinum'])

export function newestAnnualFirst(a: LocalAnnualCard, b: LocalAnnualCard) {
  return b.year - a.year || b.revision - a.revision || compareKey(a.sourceId, b.sourceId)
}

function annual(d: Draft, input: Wrap) {
  const batch = list(input.annual, 'annualLimit', 128)
  if (!batch.length) return
  const sourceId = d.source.id
  const existing = d.psnCards.filter(card => card.sourceId === sourceId)
  const cards = new Map(existing.map(card => [card.year + '/' + card.revision, card]))
  for (const raw of batch) {
    const card: typeof raw & { source?: string, coverage?: string } = raw
    if ((card.source !== undefined && card.source !== 'wrap-up') ||
        (card.coverage !== undefined && card.coverage !== 'partial')) invalid('annual')
    const year = integer(card.year, 'annual', 2030, 2018)
    const revision = integer(card.revision, 'revision', Number.MAX_SAFE_INTEGER, 1)
    const viewedOn = day(card.viewedOn, 'viewedOn', year + '-01-01', d.today)
    if (card.duration != null) secondsOf(card.duration)
    const frequent = list(card.frequentTitles ?? [], 'annualLimit', 20).map(name => clean(name, 'frequentTitles'))
    const kinds = new Set<string>()
    const trophies = list(card.trophyMilestones ?? [], 'annualLimit', 5).map(({ kind, count }) => {
      if ((!grades.has(kind) && kind !== 'all') || kinds.has(kind)) invalid('trophyMilestones')
      kinds.add(kind)
      return { kind, count: integer(count, 'trophyMilestones') }
    }).sort((a, b) => compareKey(a.kind, b.kind))
    if (!card.duration && !frequent.length && !trophies.length) invalid('annual')
    const entry: LocalAnnualCard = {
      sourceId, year, revision, viewedOn,
      duration: card.duration ? { value: card.duration.value, unit: card.duration.unit } : null,
      frequentTitles: frequent.length ? frequent : null,
      trophyMilestones: trophies.length ? trophies : null
    }
    const key = year + '/' + revision
    if (cards.has(key) && !same(cards.get(key), entry)) conflict()
    cards.set(key, entry)
  }
  if (cards.size > 128) invalid('annualLimit')
  const ordered = [...cards.values()].sort(newestAnnualFirst)
  if (ordered.some((card, i) => i && ordered[i - 1].year === card.year && ordered[i - 1].viewedOn < card.viewedOn)) conflict()
  const added = cards.size - existing.length
  d.notes.push(added ? '将新增 ' + added + ' 张年度卡。同年只看最新修订，原修订保留备查。' : '这些年度卡已保存。')
  if (added) d.psnCards = [...d.psnCards.filter(card => card.sourceId !== sourceId), ...ordered]
    .sort(newestAnnualFirst)
}

const devices = { ps4: 'PS4', ps5: 'PS5', combined: 'PS4 / PS5', unspecified: 'PlayStation' }
function ref(id: string, field: string) {
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(id)) invalid(field)
  return id
}

function resolveVersions(d: Draft, rows: Version[]) {
  const byTitle = new Map<string, string[]>()
  for (const game of d.games.values()) {
    if (!game.id.startsWith('psn-ver-')) continue
    const key = pair(normalized(game.title), game.device!)
    if (!byTitle.has(key)) byTitle.set(key, [])
    byTitle.get(key)!.push(game.id)
  }
  const versions = new Map<string, Game>()
  const seen = new Map<string, boolean>()
  for (const row of rows) {
    const title = clean(row.title)
    if (!Object.hasOwn(devices, row.edition)) invalid('edition')
    const device = devices[row.edition]
    const key = pair(normalized(title), device)
    const id = 'psn-ver-' + ref(row.id, 'versionId')
    const automatic = row.id === psnVersionId(title, row.edition)
    if (versions.has(row.id)) invalid('psnVersionConflict')
    if (seen.has(key) && (automatic || seen.get(key))) invalid('psnVersionAmbiguous')
    seen.set(key, automatic)
    let previous = d.games.get(id)
    if (!previous && automatic && byTitle.has(key)) {
      const matches = byTitle.get(key)!
      if (matches.length !== 1) invalid('psnVersionAmbiguous')
      previous = d.games.get(matches[0])
      d.notes.push('《' + title + '》按名称与版别沿用已有代号。')
    }
    if (previous && (normalized(previous.title) !== normalized(title) || previous.device !== device)) invalid('psnVersionConflict')
    versions.set(row.id, previous ?? { id, title, device })
  }
  return versions
}

export function wrapUp(d: Draft, input: Wrap) {
  const rows = list(input.versions, 'versions')
  const totals = list(input.lifetime, 'lifetime')
  const trophies = list(input.trophies, 'trophies')
  if (!input.annual?.length && !rows.length && !totals.length && !trophies.length) invalid('psnWrapUp')
  annual(d, input)
  const versions = resolveVersions(d, rows)
  const seen = new Map<string, string>()
  for (const item of totals) {
    const game = versions.get(item.version)
    if (!game || ('source' in item && item.source !== 'game-details')) invalid('lifetime')
    const viewedOn = day(item.viewedOn, 'viewedOn', '2013-01-01', d.today)
    const seconds = secondsOf(item.duration)
    const key = JSON.stringify([viewedOn, item.duration.value, item.duration.unit])
    if ((seen.has(game.id) && seen.get(game.id) !== key) || (game.lifetimeSeconds ?? 0) > seconds) invalid('psnLifetimeConflict')
    seen.set(game.id, key)
    game.lifetimeSeconds = seconds
  }
  const readings = new Map<string, Reading[]>()
  for (const item of trophies) {
    const game = versions.get(item.version)
    if (!game || ('earned' in item && item.earned !== true) ||
        ('source' in item && item.source !== 'trophy-details')) invalid('trophies')
    if (!grades.has(item.grade)) invalid('grade')
    if ((item.earnedOn != null) === (item.earnedAt != null)) invalid('trophyDateOrInstant')
    const id = ref(item.group, 'group') + ':' + ref(item.id, 'trophyId')
    if (!readings.has(game.id)) readings.set(game.id, [])
    readings.get(game.id)!.push({
      id, kind: item.grade,
      ...(item.title != null && { title: clean(item.title, 'trophyTitle') }),
      ...(item.earnedAt != null ? { at: instant(item.earnedAt, 'earnedAt', '2008-01-01', d.now) }
        : { day: day(item.earnedOn!, 'earnedOn', '2008-01-01', d.today) })
    })
  }
  for (const game of versions.values()) {
    mergeUnlocks(d, game, readings.get(game.id) ?? [])
    if (game.lifetimeSeconds !== undefined || game.unlocks) d.games.set(game.id, game)
  }
  checkPsnLifetimeScope(d.games.values())
  d.notes.push('分版累计只计生涯，年度卡不拆分为月份或奖杯事件。')
}

// 按归并后的完整来源核对，重放旧版、补奖杯和恢复工程均不能绕过生涯范围检查。
export function checkPsnLifetimeScope(games: Iterable<Game>) {
  const scope = new Map<string, string>()
  for (const game of games) {
    if (!game.id.startsWith('psn-ver-') || game.lifetimeSeconds === undefined) continue
    const key = normalized(game.title)
    const group = game.device === 'PS4' || game.device === 'PS5' ? 'split' : game.device!
    if (scope.has(key) && scope.get(key) !== group) invalid('psnLifetimeScopeConflict')
    scope.set(key, group)
  }
}
