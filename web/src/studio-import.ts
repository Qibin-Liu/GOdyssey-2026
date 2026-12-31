// 先在私有副本合并并生成真实差异。确认时只切换已经验证的候选，放弃或出错均不触及当前记录。
import type { Snapshot } from '../../app/src/evidence.ts'
import type {
  ConnectedSource, PlatformKind, PlatformPreview, PlatformPreviewPayload, PreviewGameRow
} from '../../app/src/manual/platform.ts'
import { nintendo, xbox } from './studio-activity.ts'
import { integer, invalid, reportDay, same, zone, type Archive, type Draft, type Game, type Source } from './studio-facts.ts'
import { gameplay, wrapUp } from './studio-psn.ts'
import { official, replay } from './studio-steam.ts'

type Structured = Exclude<PlatformPreviewPayload, { kind: 'steamOfficialLive' | 'steamReplayArchive' }>
const channels: Record<Structured['kind'], [PlatformKind, string, PlatformPreview['commitMode']]> = {
  steamReplay: ['steam', 'Steam Replay 年度回顾（离线免 Key）', 'supplementPlay'],
  steamOfficial: ['steam', 'Steam 官方 JSON 离线导入', 'accept'],
  psnGameplay: ['psn', 'PSN 官方导出表格（Gameplay Online）', 'supplementPlay'],
  psnWrapUp: ['psn', 'PSN 年度回顾与奖杯分版录入', 'accept'],
  xboxStructured: ['xbox', 'Xbox 结构化离线导入', 'accept'],
  nintendoActivity: ['nintendo', 'Nintendo Switch / Switch 2 游玩记录', 'accept']
}

// 兼容 JSON 并非经过类型检查的 TS 对象。拒绝未知列，避免拼错时长字段后悄悄降级成只有日期。
const fields: Record<string, readonly string[]> = {
  steamReplay: ['kind', 'slot', 'year', 'decemberPartial', 'cutoffDate', 'monthlyShares', 'games'],
  steamOfficial: ['kind', 'slot', 'subject', 'scope', 'ownedJson', 'achievementsJson'],
  scope: ['mode', 'appId', 'page', 'includeAchievements'],
  monthlyShares: ['month', 'fraction'],
  games: ['appId', 'title', 'months'],
  months: ['month', 'shareFraction', 'seconds', 'activeDates'],
  psnGameplay: ['kind', 'slot', 'rows', 'ignoredSheets'],
  rows: ['title', 'playedAt', 'durationSeconds', 'totalSessions'],
  psnWrapUp: ['kind', 'slot', 'annual', 'versions', 'lifetime', 'trophies'],
  annual: ['source', 'year', 'revision', 'viewedOn', 'coverage', 'duration', 'frequentTitles', 'trophyMilestones'],
  versions: ['id', 'title', 'edition'],
  lifetime: ['source', 'version', 'viewedOn', 'duration'],
  duration: ['value', 'unit', 'precision'],
  trophies: ['source', 'version', 'group', 'id', 'grade', 'earned', 'title', 'earnedAt', 'earnedOn'],
  trophyMilestones: ['kind', 'count'],
  xboxStructured: ['kind', 'slot', 'titles'],
  xboxTitles: ['title', 'titleId', 'scid', 'device', 'minutesPlayed', 'sessions', 'achievements'],
  sessions: ['date', 'minutes'],
  achievements: ['id', 'title', 'unlocked', 'isRevoked', 'timeUnlocked', 'unlockedOn'],
  nintendoActivity: ['kind', 'slot', 'titles'],
  nintendoTitles: ['title', 'titleId', 'device', 'firstPlayedOn', 'lastPlayedOn', 'cumulativeMinutes',
    'displayPlaytimeText', 'activeDates', 'daily', 'deviceLogs'],
  daily: ['date', 'minutes'],
  deviceLogs: ['hardware', 'reportedCumulativeMinutes', 'activeDates', 'daily']
}

function checkFields(value: unknown, platform: PlatformKind, context: string) {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) checkFields(item, platform, context)
    return
  }
  for (const [key, item] of Object.entries(value)) {
    const field = key.trim().toLowerCase()
    if (['path', 'filepath', 'file', 'sql', 'cookie', 'npsso', 'apikey', 'password'].includes(field)) {
      throw { code: 'forbiddenField', field: 'pathOrSecret' }
    }
    if (platform === 'psn' && ['transaction detail', 'transactiondetail', 'transactions', 'purchases', 'stars', 'starspoints'].includes(field)) {
      throw { code: 'forbiddenField', field: 'psnDisallowedSection' }
    }
    if (platform === 'nintendo' && ['unlocks', 'achievements', 'trophies'].includes(field)) {
      throw { code: 'forbiddenField', field: 'unlocks' }
    }
    checkFields(item, platform, key === 'titles' ? platform + 'Titles' : key)
    if (context !== 'achievementsJson' && (!Object.hasOwn(fields, context) || !fields[context].includes(key))) invalid('payload')
  }
}

export function connected(snapshot: Snapshot | null): ConnectedSource[] {
  return snapshot?.sources.map(s => ({
    sourceId: s.id, platform: s.platform, state: s.state ?? 'ok',
    gameCount: s.games.length,
    lifetimeGames: s.games.filter(g => g.lifetimeSeconds !== undefined).length,
    periodGames: s.games.filter(g => g.play?.length).length,
    unlockEvents: s.games.reduce((sum, g) => sum + (g.unlocks?.reduce((n, u) => n + u.events.length, 0) ?? 0), 0),
    timeShares: s.timeShares?.length ?? 0
  })) ?? []
}

function gameRow(d: Draft, game: Game, old: Game | undefined, newShare: boolean): PreviewGameRow {
  const dates = new Set<string>()
  for (const date of [game.firstPlayedOn, game.lastPlayedOn]) if (date) dates.add(date)
  let daySeconds: number | undefined
  for (const p of game.play ?? []) {
    for (const date of p.activeDates ?? []) dates.add(date)
    const window = d.snapshot.windows[p.window]
    if (window.grain === 'day' && p.seconds !== undefined) {
      daySeconds = (daySeconds ?? 0) + p.seconds
      if (p.seconds > 0) dates.add(window.from)
    }
  }
  let datedUnlocks = 0
  let undatedUnlocks = 0
  let dayOnlyUnlocks = 0
  for (const batch of game.unlocks ?? []) {
    for (const ev of batch.events) {
      if (ev.at) datedUnlocks++
      else {
        undatedUnlocks++
        if (d.snapshot.windows[batch.window].grain === 'day') dayOnlyUnlocks++
      }
    }
  }
  const active = [...dates].sort()
  return {
    id: game.id, title: game.title, device: game.device,
    ...(game.lifetimeSeconds !== undefined && { lifetimeSeconds: game.lifetimeSeconds }),
    periodRows: game.play?.length ?? 0, activeDays: active.length,
    ...(daySeconds !== undefined && { daySeconds }),
    ...(active.length > 0 && { firstDay: active[0], lastDay: active.at(-1) }),
    datedUnlocks, undatedUnlocks, dayOnlyUnlocks,
    isNew: !old, isUpdated: !!old && (newShare || !same(old, game))
  }
}

function diff(d: Draft, prior: Source | undefined, changedCards: boolean) {
  const old = new Map(prior?.games.map(g => [g.id, g]))
  const shares = d.source.timeShares ?? []
  const added = shares.slice(prior?.timeShares?.length ?? 0)
  const newShares = new Set(added.map(s => s.gameId))
  const games = d.source.games.map(game => gameRow(d, game, old.get(game.id), newShares.has(game.id)))
  const newGames = games.filter(g => g.isNew).length
  const updatedGames = games.filter(g => g.isUpdated).length
  const summary = {
    newGames, updatedGames,
    totalSourceGames: games.length,
    lifetimeGames: games.filter(g => g.lifetimeSeconds !== undefined).length,
    periodPlayRows: games.reduce((n, g) => n + g.periodRows, 0),
    timeShares: shares.length,
    datedUnlocks: games.reduce((n, g) => n + g.datedUnlocks, 0),
    undatedUnlocks: games.reduce((n, g) => n + g.undatedUnlocks, 0),
    dayOnlyUnlocks: games.reduce((n, g) => n + (g.dayOnlyUnlocks ?? 0), 0),
    manualOverlaps: 0,
    unchanged: !newGames && !updatedGames && !added.length && !changedCards
  }
  return { games, summary }
}

function trimWindows(snapshot: Snapshot) {
  const used = new Set<string>()
  for (const src of snapshot.sources) {
    for (const share of src.timeShares ?? []) {
      used.add(share.ofWindow)
      used.add(share.window)
    }
    for (const game of src.games) {
      for (const p of game.play ?? []) used.add(p.window)
      for (const u of game.unlocks ?? []) used.add(u.window)
    }
  }
  for (const id of Object.keys(snapshot.windows)) if (!used.has(id)) delete snapshot.windows[id]
}

async function prepare(input: Structured, current: Archive, previewToken: string, owners: ReadonlyMap<string, string>) {
  if (!Object.hasOwn(channels, input.kind)) invalid('kind')
  const [platform, channelLabel, commitMode] = channels[input.kind]
  checkFields(input, platform, input.kind)
  const sourceId = platform + '-local-' + integer(input.slot ?? 1, 'slot', 64, 1)
  const prior = current.snapshot?.sources.find(s => s.id === sourceId)
  const now = Date.now()
  const snapshot: Snapshot = current.snapshot ? structuredClone(current.snapshot) : {
    schemaVersion: 2, mode: 'personal', reportZone: zone, windows: {}, sources: []
  }
  snapshot.generatedAt = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z')
  let source = snapshot.sources.find(s => s.id === sourceId)
  if (!source) {
    source = { id: sourceId, platform, state: 'ok', games: [] }
    snapshot.sources.push(source)
  }
  const draft: Draft = {
    ...current, snapshot, source, now, today: reportDay(now), games: new Map(source.games.map(g => [g.id, g])),
    notes: [], warnings: []
  }
  let owner: string | undefined
  switch (input.kind) {
    case 'steamReplay': replay(draft, input); break
    case 'steamOfficial': owner = official(draft, input, owners.get(sourceId)); break
    case 'psnGameplay': await gameplay(draft, input); break
    case 'psnWrapUp': wrapUp(draft, input); break
    case 'xboxStructured': await xbox(draft, input); break
    case 'nintendoActivity': await nintendo(draft, input); break
  }
  source.games = [...draft.games.values()]
  trimWindows(snapshot)
  const { psnCards, switchCards, notes, warnings } = draft
  const changedCards = psnCards !== current.psnCards || switchCards !== current.switchCards
  if (changedCards) {
    const cards = (platform === 'psn' ? psnCards : switchCards).filter(c => c.sourceId === sourceId)
    if (new TextEncoder().encode(JSON.stringify(cards)).length > 256 * 1024) invalid(platform === 'psn' ? 'annualLimit' : 'switchNoteLimit')
  }
  const preview: PlatformPreview = {
    previewToken, platform, sourceId, channelLabel, commitMode, notes, warnings, ...diff(draft, prior, changedCards)
  }
  return { preview, owner, archive: { snapshot, psnCards, switchCards } }
}

export async function planImport(input: Structured, current: Archive, token: string, owners: ReadonlyMap<string, string>) {
  try {
    // 后续的摘要计算是异步的。票据只对应调用当时的输入，不能由调用者事后改写。
    return await prepare(structuredClone(input), current, token, owners)
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') throw error
    invalid('payload')
  }
}
