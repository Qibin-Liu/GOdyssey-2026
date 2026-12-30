// 朋友自助网页制作站（Studio）纯前端内存状态机：
// - 全部手填记录、四平台离线导入快照、PSN 年度卡、Switch 约数卡仅驻留于当前标签页内存
// - 严禁读写 localStorage / sessionStorage / IndexedDB / Cookie，严禁发起任何网络请求（connect-src 'none'）
// - 支持完整手填增删改撤、重叠确认、四平台两阶段离线预览入库、一键清空内存，以及「先裁剪、后重聚合」脱敏分享 JSON 导出
import { pair, singleMonth } from '../../app/src/evidence.ts'
import type { Snapshot } from '../../app/src/report.ts'
import type {
  Client,
  Conflict,
  Decision,
  Entry,
  Input,
  Library,
  ManualList,
  Request,
  Work
} from '../../app/src/manual/model.ts'
import type {
  ConnectedSource,
  LocalAnnualCard,
  LocalSwitchCard,
  PlatformClient,
  PlatformPreview,
  PlatformPreviewPayload
} from '../../app/src/manual/platform.ts'
import {
  assertNoPrivacyCanaries,
  projectShareReport,
  type ShareSelectionOptions
} from '../projector/redact.ts'
import type { ShareReportV1 } from '../contracts/share-report.v1.ts'
import { planMemoryArchive, replayId } from '../../app/src/manual/replay-memory.ts'

const REPORT_ZONE = 'Asia/Shanghai'
const XBOX_360_LAUNCH_DATE = '2005-11-22'
const STEAM_UNLOCK_MIN_EPOCH = 1199145600 // 2008-01-01T00:00:00Z

function normalizeTitle(title: string): string {
  return title.trim().replace(/\s+/gu, ' ').toLowerCase()
}

function nextCalendarDay(day: string): string {
  const dt = new Date(day + 'T00:00:00Z')
  dt.setUTCDate(dt.getUTCDate() + 1)
  return dt.toISOString().slice(0, 10)
}

function endOfMonth(period: string): string {
  const dt = new Date(period + '-01T00:00:00Z')
  dt.setUTCMonth(dt.getUTCMonth() + 1)
  return dt.toISOString().slice(0, 10)
}

function isValidIsoDay(day: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)) return false
  const dt = new Date(day + 'T00:00:00Z')
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === day
}

function todayIsoInZone(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: REPORT_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date())
  const y = parts.find(p => p.type === 'year')?.value ?? '2026'
  const m = parts.find(p => p.type === 'month')?.value ?? '12'
  const d = parts.find(p => p.type === 'day')?.value ?? '31'
  return `${y}-${m}-${d}`
}

function parseExactDurationSeconds(valueText: string, unit: 'hours' | 'minutes'): number {
  const trimmed = valueText.trim()
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed)
  if (!match) throw { code: 'invalidInput', field: 'duration' }
  const whole = BigInt(match[1]!)
  const fracStr = match[2] ?? ''
  if (fracStr.length > 6) throw { code: 'invalidInput', field: 'duration' }
  const scale = 10n ** BigInt(fracStr.length)
  const numer = whole * scale + (fracStr ? BigInt(fracStr) : 0n)
  const factor = unit === 'hours' ? 3600n : 60n
  const totalNumer = numer * factor
  const rounded = (totalNumer + scale / 2n) / scale
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw { code: 'invalidInput', field: 'duration' }
  return Number(rounded)
}

function randomHex(bytes = 16): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('')
}

export type StudioSummary = {
  epoch: number
  manualCount: number
  sourceCount: number
  availableYears: string[]
  titlesByYear: ReadonlyMap<string, string[]>
}

export type BrowserStudioController = {
  readonly client: Client
  subscribe: (fn: () => void) => () => void
  getSummary: () => StudioSummary
  wipeAll: () => void
  loadSyntheticSample: () => void
  exportSanitizedShare: (options: ShareSelectionOptions) => ShareReportV1
}

type UndoFrame = {
  entries: Entry[]
  works: Work[]
}

export function createBrowserStudioClient(): BrowserStudioController {
  let epoch = 1
  let versionNum = 0
  let workSeq = 0
  let entries: Entry[] = []
  let works: Work[] = []
  let undoFrame: UndoFrame | undefined
  let pendingOverlap: { epoch: number, requestId: string, token: string } | undefined
  const receipts = new Map<string, string>()

  let snapshot: Snapshot | null = null
  let sources: ConnectedSource[] = []
  let psnCards: LocalAnnualCard[] = []
  let switchCards: LocalSwitchCard[] = []
  let staged: { epoch: number, preview: PlatformPreview, commit: () => void } | undefined
  let steamOwner: string | undefined
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const fn of listeners) fn()
  }

  const currentList = (): ManualList => ({
    version: 'studio-v' + versionNum,
    canUndo: !!undoFrame,
    entries: structuredClone(entries),
    works: structuredClone(works)
  })

  const ensureSnapshot = (): Snapshot => snapshot
    ? structuredClone(snapshot)
    : {
        schemaVersion: 2,
        mode: 'personal',
        generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        reportZone: REPORT_ZONE,
        windows: {},
        sources: []
      }

  // 对齐桌面端 overlap::Catalog::new 的作品标题派生优先级：
  // 1. 若 snapshot 中存在与 w.platformGames 匹配的平台游戏（按 sourceId + gameId 匹配），优先取官方平台标题；
  // 2. 否则（无关联平台游戏，纯手填或 MHTML 回顾作品），取关联记录中最新有效的标题（非备查优先）；
  // 3. 无平台绑定且无任何记录引用的孤立空 Work 自动清理，避免在内存与列表中残留旧私密标题。
  const refreshWorkTitles = () => {
    const platformTitles = new Map<string, string>()
    if (snapshot) {
      for (const src of snapshot.sources) {
        for (const game of src.games) {
          const trimmed = game.title.trim()
          if (trimmed) {
            platformTitles.set(pair(src.id, game.id), trimmed)
          }
        }
      }
    }

    const nextWorks: Work[] = []
    for (const w of works) {
      let matchedPlatformTitle: string | undefined
      for (let i = w.platformGames.length - 1; i >= 0; i--) {
        const pg = w.platformGames[i]!
        const foundTitle = platformTitles.get(pair(pg.sourceId, pg.gameId))
        if (foundTitle) {
          matchedPlatformTitle = foundTitle
          break
        }
      }
      if (matchedPlatformTitle !== undefined) {
        nextWorks.push(w.title === matchedPlatformTitle ? w : { ...w, title: matchedPlatformTitle })
        continue
      }

      const linkedEntries = entries.filter(e => e.workId === w.id)
      if (linkedEntries.length > 0) {
        const activeEntries = linkedEntries.filter(e => e.counting !== 'reference')
        const chosen = (activeEntries.length > 0 ? activeEntries.at(-1) : linkedEntries.at(-1))!
        const manualTitle = chosen.title.trim() || w.title
        nextWorks.push(w.title === manualTitle ? w : { ...w, title: manualTitle })
        continue
      }

      if (w.platformGames.length > 0) {
        nextWorks.push(w)
      }
    }
    works = nextWorks
  }

  const ensureWorkForTitle = (title: string, requestedWorkId?: string): string => {
    const trimmed = title.trim()
    if (requestedWorkId) {
      const byId = works.find(w => w.id === requestedWorkId)
      if (byId) {
        if (byId.platformGames.length === 0 && trimmed && byId.title !== trimmed) {
          works = works.map(w => w.id === byId.id ? { ...w, title: trimmed } : w)
        }
        return byId.id
      }
    }
    const norm = normalizeTitle(trimmed)
    const existing = works.find(w => normalizeTitle(w.title) === norm)
    if (existing) return existing.id
    const id = 'work-' + (++workSeq) + '-' + randomHex(4)
    works = [...works, { id, title: trimmed, platformGames: [] }]
    return id
  }

  const linkPlatformWork = (sourceId: string, gameId: string, platform: string, title: string): string => {
    const trimmed = title.trim()
    const norm = normalizeTitle(trimmed)
    const replay = sourceId === 'steam-local-1'
      ? entries.find(e => replayId(e) && 'steam-' + replayId(e) === gameId)
      : undefined
    let found = works.find(w => w.platformGames.some(pg => pg.sourceId === sourceId && pg.gameId === gameId))
      ?? works.find(w => w.id === replay?.workId)
      ?? works.find(w => normalizeTitle(w.title) === norm &&
          !entries.some(e => e.workId === w.id && replayId(e)))
    if (!found) {
      found = {
        id: 'work-' + (++workSeq) + '-' + randomHex(4),
        title: trimmed,
        platformGames: [{ sourceId, gameId, platform }]
      }
      works = [...works, found]
    } else {
      const hasBinding = found.platformGames.some(pg => pg.sourceId === sourceId && pg.gameId === gameId)
      found = {
        ...found,
        title: trimmed || found.title,
        platformGames: hasBinding
          ? found.platformGames
          : [...found.platformGames, { sourceId, gameId, platform }]
      }
      works = works.map(w => w.id === found!.id ? found! : w)
    }
    return found.id
  }

  const detectManualConflict = (entry: Input, editingId?: string): { conflict: Conflict, choices: Decision[] } | undefined => {
    const norm = normalizeTitle(entry.title)
    const work = entry.workId
      ? works.find(w => w.id === entry.workId)
      : works.find(w => normalizeTitle(w.title) === norm)

    if (work && work.platformGames.length > 0) {
      const pg = work.platformGames[0]!
      return {
        conflict: { kind: 'platform', sourceId: pg.sourceId, gameId: pg.gameId },
        choices: ['independent', 'reference']
      }
    }

    for (const other of entries) {
      if (other.id === editingId || other.counting === 'reference') continue
      const sameTitle = (work && other.workId === work.id) || normalizeTitle(other.title) === norm
      if (!sameTitle) continue

      if (entry.precision === 'lifetime' || other.precision === 'lifetime') {
        return {
          conflict: { kind: 'lifetime', entryId: other.id },
          choices: entry.precision === 'lifetime' ? ['covered', 'independent', 'reference'] : ['independent', 'reference']
        }
      }
      if (entry.precision === other.precision && entry.date === other.date) {
        return {
          conflict: { kind: 'samePeriod', entryId: other.id },
          choices: ['independent', 'reference']
        }
      }
      const entryMonth = entry.date?.slice(0, 7)
      const otherMonth = other.date?.slice(0, 7)
      if (entryMonth && entryMonth === otherMonth && entry.precision !== other.precision) {
        return {
          conflict: { kind: 'dayMonth', entryId: other.id },
          choices: ['independent', 'reference']
        }
      }
    }
    return undefined
  }

  const platformClient: PlatformClient = {
    async status() {
      return {
        libraryState: sources.length > 0 ? 'ready' : 'empty',
        sources: structuredClone(sources),
        hasStagedPreview: Boolean(staged && staged.epoch === epoch),
        steamKeySaved: null
      }
    },

    async discard(previewToken: string) {
      const capturedEpoch = epoch
      if (capturedEpoch !== epoch) {
        throw { code: 'versionConflict' }
      }
      if (staged && staged.epoch === capturedEpoch && staged.preview.previewToken === previewToken) {
        staged = undefined
        return true
      }
      return false
    },

    async preview(payload: PlatformPreviewPayload): Promise<PlatformPreview> {
      const capturedEpoch = epoch
      if (staged && (staged.epoch !== capturedEpoch || payload.kind === 'steamReplayArchive' || staged.preview.replay)) {
        staged = undefined
      }
      if (payload.kind === 'steamOfficialLive') {
        throw { code: 'forbidden' }
      }
      const token = randomHex(32)
      const today = todayIsoInZone()

      if (payload.kind === 'steamReplayArchive') {
        const owner = payload.subject
        if (steamOwner && owner !== steamOwner) throw { code: 'accountMismatch' }
        const plan = planMemoryArchive(payload, currentList(), snapshot, token)
        if (!steamOwner && (entries.length > 0 || snapshot !== null) && plan.entries.length > 0) {
          plan.preview.warnings.push(
            `已有本页记录尚未核对 Steam 账号归属。确认合并后将在本页绑定账号尾号 ${owner.slice(-4)}。`
          )
        }
        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview: plan.preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            entries = [...entries, ...plan.entries]
            works = [...works, ...plan.works]
            steamOwner = owner
            undoFrame = pendingOverlap = undefined
            refreshWorkTitles()
          }
        }
        return structuredClone(plan.preview)
      }

      if (payload.kind === 'steamReplay') {
        const year = payload.year
        if (!Number.isSafeInteger(year) || year < 2015 || year > 2100) {
          throw { code: 'invalidInput', field: 'year' }
        }
        const shares = payload.monthlyShares ?? []
        const shareSum = shares.reduce((s, item) => s + item.fraction, 0)
        if (shareSum > 1.005 || shares.some(s => !Number.isFinite(s.fraction) || s.fraction < 0 || s.fraction > 1)) {
          throw { code: 'invalidInput', field: 'monthlySharesSum' }
        }
        const replayGames = payload.games ?? []
        const sourceId = `steam-local-${payload.slot ?? 1}`
        const periodRows = replayGames.reduce((n, g) => n + g.months.length, 0)
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'steam',
          sourceId,
          channelLabel: 'Steam Replay 年度回顾（离线免 Key）',
          commitMode: 'supplementPlay',
          summary: {
            newGames: replayGames.length,
            updatedGames: 0,
            totalSourceGames: replayGames.length,
            lifetimeGames: 0,
            periodPlayRows: periodRows,
            timeShares: shares.length,
            datedUnlocks: 0,
            undatedUnlocks: 0,
            manualOverlaps: 0,
            unchanged: false
          },
          games: replayGames.map(g => ({
            id: `steam-${g.appId}`,
            title: g.title.trim(),
            device: 'Steam',
            periodRows: g.months.length,
            activeDays: g.months.reduce((n, m) => n + (m.activeDates?.length ?? 0), 0),
            datedUnlocks: 0,
            undatedUnlocks: 0,
            isNew: true
          })),
          notes: [`Steam Replay ${year} 离线回顾仅在本页内存解析，不会上传到服务器。`],
          warnings: []
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            const snap = ensureSnapshot()
            const yearWinId = `${sourceId}-replay-${year}`
            const decPartial = payload.decemberPartial !== false
            const yearUntil = decPartial
              ? (payload.cutoffDate && isValidIsoDay(payload.cutoffDate) ? nextCalendarDay(payload.cutoffDate) : `${year}-12-16`)
              : `${year + 1}-01-01`
            snap.windows[yearWinId] = {
              origin: 'user-import',
              grain: decPartial ? 'range' : 'year',
              coverage: decPartial ? 'partial' : 'complete',
              zone: REPORT_ZONE,
              from: `${year}-01-01`,
              until: yearUntil
            }

            const timeShares: NonNullable<Snapshot['sources'][number]['timeShares']> = []
            const ensureMonthWin = (monthKey: string) => {
              const wid = `${sourceId}-replay-${monthKey}`
              const isPartialDec = decPartial && monthKey === `${year}-12`
              snap.windows[wid] = {
                origin: 'user-import',
                grain: isPartialDec ? 'range' : 'month',
                coverage: isPartialDec ? 'partial' : 'complete',
                zone: REPORT_ZONE,
                from: `${monthKey}-01`,
                until: isPartialDec ? yearUntil : endOfMonth(monthKey)
              }
              return wid
            }

            for (const s of shares) {
              const wid = ensureMonthWin(s.month)
              timeShares.push({
                window: wid,
                ofWindow: yearWinId,
                denominator: 'source',
                fraction: s.fraction
              })
            }

            const games: Snapshot['sources'][number]['games'] = replayGames.map(g => {
              const gameId = `steam-${g.appId}`
              const workId = linkPlatformWork(sourceId, gameId, 'steam', g.title)
              const play: NonNullable<Snapshot['sources'][number]['games'][number]['play']> = []
              for (const m of g.months) {
                const wid = ensureMonthWin(m.month)
                if (m.shareFraction !== undefined) {
                  timeShares.push({
                    window: wid,
                    gameId,
                    ofWindow: yearWinId,
                    denominator: 'game',
                    fraction: m.shareFraction
                  })
                }
                if (m.seconds !== undefined || (m.activeDates && m.activeDates.length > 0)) {
                  play.push({
                    window: wid,
                    ...(m.seconds !== undefined ? { seconds: m.seconds } : {}),
                    ...(m.activeDates?.length ? { activeDates: [...new Set(m.activeDates)].sort() } : {})
                  })
                }
              }
              return {
                id: gameId,
                title: g.title.trim(),
                device: 'Steam',
                workId,
                ...(play.length ? { play } : {})
              }
            })

            snap.sources = [
              ...snap.sources.filter(s => s.id !== sourceId),
              {
                id: sourceId,
                platform: 'steam',
                state: 'ok',
                games,
                ...(timeShares.length ? { timeShares } : {})
              }
            ]
            snapshot = snap
            sources = [
              ...sources.filter(s => s.sourceId !== sourceId),
              {
                sourceId,
                platform: 'steam',
                state: 'ok',
                gameCount: games.length,
                lifetimeGames: 0,
                periodGames: games.filter(g => (g.play?.length ?? 0) > 0).length,
                unlockEvents: 0,
                timeShares: timeShares.length
              }
            ]
          }
        }
        return structuredClone(preview)
      }

      if (payload.kind === 'steamOfficial') {
        const owner = payload.subject.trim()
        if ((payload.slot ?? 1) === 1 && steamOwner && steamOwner !== owner) throw { code: 'accountMismatch' }
        if (!/^7656119\d{10}$/.test(payload.subject.trim())) {
          throw { code: 'invalidInput', field: 'steamId' }
        }
        let parsedOwned: { response?: { games?: Array<{ appid: number, name?: string, playtime_forever?: number }> } }
        try {
          parsedOwned = JSON.parse(payload.ownedJson) as typeof parsedOwned
        } catch {
          throw { code: 'invalidInput', field: 'ownedJson' }
        }
        const rawGames = parsedOwned?.response?.games ?? []
        const sourceId = `steam-local-${payload.slot ?? 1}`
        const achMap = payload.achievementsJson ?? {}
        let totalDatedUnlocks = 0
        let totalUndatedUnlocks = 0

        const prepared = rawGames
          .filter(g => Number.isSafeInteger(g.appid) && g.appid > 0)
          .map(g => {
            const title = (g.name ?? `Steam #${g.appid}`).trim()
            const lifetimeSeconds = Math.max(0, Math.trunc(g.playtime_forever ?? 0)) * 60
            const dated: Array<{ id: string, at: string }> = []
            const undated: Array<{ id: string }> = []
            const achRaw = achMap[String(g.appid)]
            if (achRaw) {
              const achObj = JSON.parse(achRaw) as {
                playerstats?: { achievements?: Array<{ apiname: string, achieved: number, unlocktime?: number }> }
              }
              for (const a of achObj.playerstats?.achievements ?? []) {
                if (a.achieved !== 1 || !a.apiname) continue
                if (a.unlocktime && a.unlocktime >= STEAM_UNLOCK_MIN_EPOCH) {
                  dated.push({ id: a.apiname, at: new Date(a.unlocktime * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') })
                } else {
                  undated.push({ id: a.apiname })
                }
              }
            }
            totalDatedUnlocks += dated.length
            totalUndatedUnlocks += undated.length
            return { appid: g.appid, title, lifetimeSeconds, dated, undated }
          })

        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'steam',
          sourceId,
          channelLabel: 'Steam 官方 JSON 离线导入',
          commitMode: 'accept',
          summary: {
            newGames: prepared.length,
            updatedGames: 0,
            totalSourceGames: prepared.length,
            lifetimeGames: prepared.length,
            periodPlayRows: 0,
            timeShares: 0,
            datedUnlocks: totalDatedUnlocks,
            undatedUnlocks: totalUndatedUnlocks,
            manualOverlaps: 0,
            unchanged: false
          },
          games: prepared.map(g => ({
            id: `steam-${g.appid}`,
            title: g.title,
            device: 'Steam',
            lifetimeSeconds: g.lifetimeSeconds,
            periodRows: 0,
            activeDays: 0,
            datedUnlocks: g.dated.length,
            undatedUnlocks: g.undated.length,
            isNew: true
          })),
          notes: ['Steam 官方 JSON 已在本页内存完成离线核验。'],
          warnings: []
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            const snap = ensureSnapshot()
            if (sourceId === 'steam-local-1') steamOwner = owner
            const careerWin = `${sourceId}-career`
            snap.windows[careerWin] = {
              origin: 'user-import',
              grain: 'range',
              coverage: 'complete',
              zone: REPORT_ZONE,
              from: '2008-01-01',
              until: nextCalendarDay(today)
            }
            const games: Snapshot['sources'][number]['games'] = prepared.map(g => {
              const gameId = `steam-${g.appid}`
              const workId = linkPlatformWork(sourceId, gameId, 'steam', g.title)
              const events = [
                ...g.dated.map(d => ({ id: d.id, kind: 'achievement', at: d.at })),
                ...g.undated.map(u => ({ id: u.id, kind: 'achievement' }))
              ]
              return {
                id: gameId,
                title: g.title,
                device: 'Steam',
                workId,
                lifetimeSeconds: g.lifetimeSeconds,
                ...(events.length ? { unlocks: [{ window: careerWin, events }] } : {})
              }
            })
            snap.sources = [
              ...snap.sources.filter(s => s.id !== sourceId),
              { id: sourceId, platform: 'steam', state: 'ok', games }
            ]
            snapshot = snap
            sources = [
              ...sources.filter(s => s.sourceId !== sourceId),
              {
                sourceId,
                platform: 'steam',
                state: 'ok',
                gameCount: games.length,
                lifetimeGames: games.length,
                periodGames: 0,
                unlockEvents: totalDatedUnlocks + totalUndatedUnlocks,
                timeShares: 0
              }
            ]
          }
        }
        return structuredClone(preview)
      }

      if (payload.kind === 'psnGameplay') {
        if (!Array.isArray(payload.rows) || payload.rows.length === 0) {
          throw { code: 'invalidInput', field: 'rows' }
        }
        const sourceId = `psn-local-${payload.slot ?? 1}`
        const byTitle = new Map<string, {
          title: string
          device: string
          byDay: Map<string, { seconds: number | null, hasRow: boolean }>
        }>()

        for (const row of payload.rows) {
          const title = row.title?.trim()
          if (!title) throw { code: 'invalidInput', field: 'title' }
          const day = row.playedAt?.trim().slice(0, 10) ?? ''
          if (!isValidIsoDay(day)) throw { code: 'gameplayDate' }
          if (day > today) throw { code: 'invalidInput', field: 'playedAt' }
          if (row.durationSeconds !== null) {
            if (!Number.isSafeInteger(row.durationSeconds) || row.durationSeconds < 0 || row.durationSeconds > 86400) {
              throw { code: 'invalidInput', field: 'durationSeconds' }
            }
          }
          const norm = normalizeTitle(title)
          let bucket = byTitle.get(norm)
          if (!bucket) {
            bucket = { title, device: 'PlayStation', byDay: new Map() }
            byTitle.set(norm, bucket)
          }
          const prev = bucket.byDay.get(day)
          if (!prev) {
            bucket.byDay.set(day, { seconds: row.durationSeconds, hasRow: true })
          } else if (prev.seconds !== null && row.durationSeconds !== null) {
            if (prev.seconds + row.durationSeconds > 86400) {
              throw { code: 'invalidInput', field: 'durationSeconds' }
            }
            prev.seconds += row.durationSeconds
          } else {
            prev.seconds = null
          }
        }

        const grouped = [...byTitle.values()]
        const totalPeriodRows = grouped.reduce((s, g) => s + g.byDay.size, 0)
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'psn',
          sourceId,
          channelLabel: 'PSN 官方导出表格（Gameplay Online）',
          commitMode: 'supplementPlay',
          summary: {
            newGames: grouped.length,
            updatedGames: 0,
            totalSourceGames: grouped.length,
            lifetimeGames: 0,
            periodPlayRows: totalPeriodRows,
            timeShares: 0,
            datedUnlocks: 0,
            undatedUnlocks: 0,
            manualOverlaps: 0,
            unchanged: false
          },
          games: grouped.map((g, idx) => {
            const days = [...g.byDay.keys()].sort()
            const knownSeconds = [...g.byDay.values()].reduce((acc, d) => acc + (d.seconds ?? 0), 0)
            return {
              id: `psn-gp-${idx + 1}`,
              title: g.title,
              device: g.device,
              periodRows: days.length,
              daySeconds: knownSeconds,
              firstDay: days[0],
              lastDay: days.at(-1),
              activeDays: days.filter(d => g.byDay.get(d)!.seconds !== 0).length,
              datedUnlocks: 0,
              undatedUnlocks: 0,
              isNew: true
            }
          }),
          notes: payload.ignoredSheets?.length
            ? [`已按隐私边界忽略工作表：${payload.ignoredSheets.join('、')}`]
            : ['PSN Gameplay Online 表格已在本页内存离线核验。'],
          warnings: []
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            const snap = ensureSnapshot()
            const games: Snapshot['sources'][number]['games'] = grouped.map((g, idx) => {
              const gameId = `psn-gp-${idx + 1}`
              const workId = linkPlatformWork(sourceId, gameId, 'psn', g.title)
              const play = [...g.byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, info]) => {
                const wid = `${sourceId}-day-${day}`
                snap.windows[wid] = {
                  origin: 'user-import',
                  grain: 'day',
                  coverage: 'partial',
                  zone: REPORT_ZONE,
                  from: day,
                  until: nextCalendarDay(day)
                }
                return {
                  window: wid,
                  ...(info.seconds !== null ? { seconds: info.seconds } : {}),
                  ...(info.seconds !== 0 ? { activeDates: [day] } : {})
                }
              })
              return {
                id: gameId,
                title: g.title,
                device: g.device,
                workId,
                play
              }
            })
            snap.sources = [
              ...snap.sources.filter(s => s.id !== sourceId),
              { id: sourceId, platform: 'psn', state: 'ok', games }
            ]
            snapshot = snap
            sources = [
              ...sources.filter(s => s.sourceId !== sourceId),
              {
                sourceId,
                platform: 'psn',
                state: 'ok',
                gameCount: games.length,
                lifetimeGames: 0,
                periodGames: games.length,
                unlockEvents: 0,
                timeShares: 0
              }
            ]
          }
        }
        return structuredClone(preview)
      }

      if (payload.kind === 'psnWrapUp') {
        const sourceId = `psn-local-${payload.slot ?? 1}`
        const annual = payload.annual ?? []
        const versions = payload.versions ?? []
        const lifetime = payload.lifetime ?? []
        const rawTrophies = payload.trophies ?? []

        for (const card of annual) {
          if (!Number.isSafeInteger(card.year) || card.year < 2015 || card.year > 2100 || !Number.isSafeInteger(card.revision) || card.revision < 1) {
            throw { code: 'invalidInput', field: 'annual' }
          }
          if (!isValidIsoDay(card.viewedOn) || card.viewedOn > today || card.viewedOn < `${card.year}-01-01`) {
            throw { code: 'invalidInput', field: 'viewedOn' }
          }
          const prevCard = psnCards.find(c => c.sourceId === sourceId && c.year === card.year)
          if (prevCard && card.revision <= prevCard.revision) {
            throw { code: 'invalidInput', field: 'revision' }
          }
        }

        const versionMap = new Map(versions.map(v => [v.id, v]))
        const lifetimeByVersion = new Map<string, number>()
        const scopesByTitle = new Map<string, { combined: boolean, split: boolean }>()

        for (const lt of lifetime) {
          const ver = versionMap.get(lt.version)
          if (!ver) throw { code: 'invalidInput', field: 'psnVersionConflict' }
          if (!isValidIsoDay(lt.viewedOn) || lt.viewedOn > today) {
            throw { code: 'invalidInput', field: 'viewedOn' }
          }
          const secs = parseExactDurationSeconds(lt.duration.value, lt.duration.unit)
          if (lifetimeByVersion.has(lt.version) && lifetimeByVersion.get(lt.version) !== secs) {
            throw { code: 'invalidInput', field: 'psnLifetimeConflict' }
          }
          lifetimeByVersion.set(lt.version, secs)
          const normTitle = normalizeTitle(ver.title)
          const scope = scopesByTitle.get(normTitle) ?? { combined: false, split: false }
          if (ver.edition === 'combined' || ver.edition === 'unspecified') scope.combined = true
          else scope.split = true
          if (scope.combined && scope.split) {
            throw { code: 'invalidInput', field: 'psnLifetimeScopeConflict' }
          }
          scopesByTitle.set(normTitle, scope)
        }

        const dedupTrophies = new Map<string, typeof rawTrophies[number]>()
        for (const t of rawTrophies) {
          if (!versionMap.has(t.version)) throw { code: 'invalidInput', field: 'psnVersionConflict' }
          const hasAt = t.earnedAt != null && t.earnedAt !== ''
          const hasOn = t.earnedOn != null && t.earnedOn !== ''
          if (hasAt && hasOn) throw { code: 'invalidInput', field: 'trophies' }
          if (hasOn && (!isValidIsoDay(t.earnedOn!) || t.earnedOn! > today)) {
            throw { code: 'invalidInput', field: 'trophies' }
          }
          const key = JSON.stringify([t.version, t.group, t.id])
          const existing = dedupTrophies.get(key)
          if (existing && (existing.grade !== t.grade || existing.earnedAt !== t.earnedAt || existing.earnedOn !== t.earnedOn)) {
            throw { code: 'invalidInput', field: 'psnTrophyConflict' }
          }
          dedupTrophies.set(key, t)
        }

        let datedUnlocks = 0
        let undatedUnlocks = 0
        let dayOnlyUnlocks = 0
        const countsByVer = new Map(versions.map(v => [v.id, { dated: 0, undated: 0, dayOnly: 0 }]))
        for (const t of dedupTrophies.values()) {
          const row = countsByVer.get(t.version)!
          if (t.earnedAt) { row.dated++; datedUnlocks++ }
          else if (t.earnedOn) { row.dayOnly++; dayOnlyUnlocks++ }
          else { row.undated++; undatedUnlocks++ }
        }

        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'psn',
          sourceId,
          channelLabel: 'PSN 年度回顾与奖杯分版录入',
          commitMode: 'accept',
          summary: {
            newGames: versions.length,
            updatedGames: 0,
            totalSourceGames: versions.length,
            lifetimeGames: lifetimeByVersion.size,
            periodPlayRows: 0,
            timeShares: 0,
            datedUnlocks,
            undatedUnlocks: undatedUnlocks + dayOnlyUnlocks,
            dayOnlyUnlocks,
            manualOverlaps: 0,
            unchanged: false
          },
          games: versions.map(v => {
            const counts = countsByVer.get(v.id)!
            const secs = lifetimeByVersion.get(v.id)
            const device = v.edition === 'ps5' ? 'PS5' : v.edition === 'ps4' ? 'PS4' : 'PS4 / PS5'
            return {
              id: v.id,
              title: v.title.trim(),
              device,
              ...(secs !== undefined ? { lifetimeSeconds: secs } : {}),
              periodRows: 0,
              activeDays: 0,
              datedUnlocks: counts.dated,
              undatedUnlocks: counts.undated + counts.dayOnly,
              dayOnlyUnlocks: counts.dayOnly,
              isNew: true
            }
          }),
          notes: ['PSN 年度回顾与奖杯数据仅在本页内存处理。'],
          warnings: []
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            const nextCards = [...psnCards]
            for (const c of annual) {
              const idx = nextCards.findIndex(item => item.sourceId === sourceId && item.year === c.year)
              const cardEntry: LocalAnnualCard = {
                sourceId,
                year: c.year,
                revision: c.revision,
                viewedOn: c.viewedOn,
                duration: c.duration ?? null,
                frequentTitles: c.frequentTitles ?? null,
                trophyMilestones: c.trophyMilestones ?? null
              }
              if (idx >= 0) nextCards[idx] = cardEntry
              else if (nextCards.length < 16) nextCards.push(cardEntry)
              else throw { code: 'invalidInput', field: 'annualLimit' }
            }
            psnCards = nextCards.sort((a, b) => b.year - a.year)

            if (versions.length > 0) {
              const snap = ensureSnapshot()
              const careerWin = `${sourceId}-wrap-career`
              snap.windows[careerWin] = {
                origin: 'user-import',
                grain: 'range',
                coverage: 'partial',
                zone: REPORT_ZONE,
                from: '2013-11-15',
                until: nextCalendarDay(today)
              }
              const games: Snapshot['sources'][number]['games'] = versions.map(v => {
                const device = v.edition === 'ps5' ? 'PS5' : v.edition === 'ps4' ? 'PS4' : 'PS4 / PS5'
                const workId = linkPlatformWork(sourceId, v.id, 'psn', v.title)
                const secs = lifetimeByVersion.get(v.id)
                const verTrophies = [...dedupTrophies.values()].filter(t => t.version === v.id)
                const unlockBatches: NonNullable<Snapshot['sources'][number]['games'][number]['unlocks']> = []
                const careerEvents: Array<{ id: string, kind: string, at?: string, title?: string }> = []
                const byDay = new Map<string, Array<{ id: string, kind: string, title?: string }>>()
                for (const t of verTrophies) {
                  const kind = t.grade === 'platinum' ? 'platinum' : 'trophy'
                  const evId = `${t.group}:${t.id}`
                  if (t.earnedOn) {
                    const list = byDay.get(t.earnedOn) ?? []
                    list.push({ id: evId, kind, ...(t.title ? { title: t.title } : {}) })
                    byDay.set(t.earnedOn, list)
                  } else {
                    careerEvents.push({
                      id: evId,
                      kind,
                      ...(t.earnedAt ? { at: t.earnedAt } : {}),
                      ...(t.title ? { title: t.title } : {})
                    })
                  }
                }
                if (careerEvents.length) unlockBatches.push({ window: careerWin, events: careerEvents })
                for (const [day, dayEvents] of byDay) {
                  const wid = `${sourceId}-trophy-day-${day}`
                  snap.windows[wid] = {
                    origin: 'user-import',
                    grain: 'day',
                    coverage: 'partial',
                    zone: REPORT_ZONE,
                    from: day,
                    until: nextCalendarDay(day)
                  }
                  unlockBatches.push({ window: wid, events: dayEvents })
                }
                return {
                  id: v.id,
                  title: v.title.trim(),
                  device,
                  workId,
                  ...(secs !== undefined ? { lifetimeSeconds: secs } : {}),
                  ...(unlockBatches.length ? { unlocks: unlockBatches } : {})
                }
              })
              snap.sources = [
                ...snap.sources.filter(s => s.id !== sourceId),
                { id: sourceId, platform: 'psn', state: 'ok', games }
              ]
              snapshot = snap
            }

            sources = [
              ...sources.filter(s => s.sourceId !== sourceId),
              {
                sourceId,
                platform: 'psn',
                state: 'ok',
                gameCount: versions.length,
                lifetimeGames: lifetimeByVersion.size,
                periodGames: 0,
                unlockEvents: dedupTrophies.size,
                timeShares: 0
              }
            ]
          }
        }
        return structuredClone(preview)
      }

      if (payload.kind === 'xboxStructured') {
        const sourceId = `xbox-local-${payload.slot ?? 1}`
        if (!Array.isArray(payload.titles) || payload.titles.length === 0) {
          throw { code: 'invalidInput', field: 'titles' }
        }
        let totalDatedAt = 0
        let totalDatedOn = 0
        let totalUndated = 0
        let totalPeriodRows = 0

        const prepared = payload.titles.map((t, idx) => {
          const title = t.title?.trim()
          if (!title) throw { code: 'invalidInput', field: 'title' }
          const byDay = new Map<string, number | undefined>()
          for (const s of t.sessions ?? []) {
            if (!isValidIsoDay(s.date) || s.date > today || s.date < XBOX_360_LAUNCH_DATE) {
              throw { code: 'invalidInput', field: 'playedAt' }
            }
            if (s.minutes !== undefined) {
              if (!Number.isSafeInteger(s.minutes) || s.minutes < 0 || s.minutes > 1440) {
                throw { code: 'invalidInput', field: 'sessionMinutes' }
              }
              const prev = byDay.get(s.date) ?? 0
              if (prev + s.minutes > 1440) throw { code: 'invalidInput', field: 'sessionMinutes' }
              byDay.set(s.date, prev + s.minutes)
            } else if (!byDay.has(s.date)) {
              byDay.set(s.date, undefined)
            }
          }
          totalPeriodRows += byDay.size

          const datedAt: Array<{ id: string, at: string }> = []
          const datedOn: Array<{ id: string, day: string }> = []
          const undated: Array<{ id: string }> = []
          for (const a of t.achievements ?? []) {
            if (!a.id || a.id.trim().length > 96) throw { code: 'invalidInput', field: 'achievementId' }
            if (a.unlocked === false || a.isRevoked) continue
            const hasAt = a.timeUnlocked != null && a.timeUnlocked !== ''
            const hasOn = a.unlockedOn != null && a.unlockedOn !== ''
            if (hasAt && hasOn) throw { code: 'invalidInput', field: 'unlockedOn' }
            if (hasAt) {
              const dayPrefix = a.timeUnlocked!.slice(0, 10)
              if (dayPrefix.startsWith('0001-') || dayPrefix.startsWith('1970-') || dayPrefix < XBOX_360_LAUNCH_DATE) {
                throw { code: 'invalidInput', field: 'sentinelTimeUnlocked' }
              }
              const parsed = new Date(a.timeUnlocked!)
              if (Number.isNaN(parsed.getTime())) throw { code: 'invalidInput', field: 'timeUnlocked' }
              datedAt.push({ id: a.id.trim(), at: parsed.toISOString().replace(/\.\d{3}Z$/, 'Z') })
            } else if (hasOn) {
              if (!isValidIsoDay(a.unlockedOn!) || a.unlockedOn! > today || a.unlockedOn! < XBOX_360_LAUNCH_DATE) {
                throw { code: 'invalidInput', field: 'unlockedOn' }
              }
              datedOn.push({ id: a.id.trim(), day: a.unlockedOn! })
            } else {
              undated.push({ id: a.id.trim() })
            }
          }
          totalDatedAt += datedAt.length
          totalDatedOn += datedOn.length
          totalUndated += undated.length
          return {
            id: t.titleId?.trim() || t.scid?.trim() || `xbox-${idx + 1}`,
            title,
            device: t.device?.trim() || 'Xbox',
            lifetimeSeconds: t.minutesPlayed !== undefined ? Math.max(0, Math.trunc(t.minutesPlayed)) * 60 : undefined,
            byDay,
            datedAt,
            datedOn,
            undated
          }
        })

        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'xbox',
          sourceId,
          channelLabel: 'Xbox 结构化离线导入',
          commitMode: 'accept',
          summary: {
            newGames: prepared.length,
            updatedGames: 0,
            totalSourceGames: prepared.length,
            lifetimeGames: prepared.filter(g => g.lifetimeSeconds !== undefined).length,
            periodPlayRows: totalPeriodRows,
            timeShares: 0,
            datedUnlocks: totalDatedAt,
            undatedUnlocks: totalUndated + totalDatedOn,
            dayOnlyUnlocks: totalDatedOn,
            manualOverlaps: 0,
            unchanged: false
          },
          games: prepared.map(g => ({
            id: g.id,
            title: g.title,
            device: g.device,
            ...(g.lifetimeSeconds !== undefined ? { lifetimeSeconds: g.lifetimeSeconds } : {}),
            periodRows: g.byDay.size,
            activeDays: g.byDay.size,
            datedUnlocks: g.datedAt.length,
            undatedUnlocks: g.undated.length + g.datedOn.length,
            dayOnlyUnlocks: g.datedOn.length,
            isNew: true
          })),
          notes: ['Xbox 离线记录已在本页内存完成校验。'],
          warnings: []
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            const snap = ensureSnapshot()
            const careerWin = `${sourceId}-career`
            snap.windows[careerWin] = {
              origin: 'user-import',
              grain: 'range',
              coverage: 'partial',
              zone: REPORT_ZONE,
              from: XBOX_360_LAUNCH_DATE,
              until: nextCalendarDay(today)
            }
            const games: Snapshot['sources'][number]['games'] = prepared.map(g => {
              const workId = linkPlatformWork(sourceId, g.id, 'xbox', g.title)
              const play = [...g.byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, mins]) => {
                const wid = `${sourceId}-day-${day}`
                snap.windows[wid] = {
                  origin: 'user-import',
                  grain: 'day',
                  coverage: 'partial',
                  zone: REPORT_ZONE,
                  from: day,
                  until: nextCalendarDay(day)
                }
                return {
                  window: wid,
                  ...(mins !== undefined ? { seconds: mins * 60 } : {}),
                  ...(mins !== 0 ? { activeDates: [day] } : {})
                }
              })
              const unlockBatches: NonNullable<Snapshot['sources'][number]['games'][number]['unlocks']> = []
              const careerEvents = [
                ...g.datedAt.map(d => ({ id: d.id, kind: 'achievement', at: d.at })),
                ...g.undated.map(u => ({ id: u.id, kind: 'achievement' }))
              ]
              if (careerEvents.length) unlockBatches.push({ window: careerWin, events: careerEvents })
              const onByDay = new Map<string, Array<{ id: string, kind: string }>>()
              for (const d of g.datedOn) {
                const arr = onByDay.get(d.day) ?? []
                arr.push({ id: d.id, kind: 'achievement' })
                onByDay.set(d.day, arr)
              }
              for (const [day, evs] of onByDay) {
                const wid = `${sourceId}-ach-day-${day}`
                snap.windows[wid] = {
                  origin: 'user-import',
                  grain: 'day',
                  coverage: 'partial',
                  zone: REPORT_ZONE,
                  from: day,
                  until: nextCalendarDay(day)
                }
                unlockBatches.push({ window: wid, events: evs })
              }
              return {
                id: g.id,
                title: g.title,
                device: g.device,
                workId,
                ...(g.lifetimeSeconds !== undefined ? { lifetimeSeconds: g.lifetimeSeconds } : {}),
                ...(play.length ? { play } : {}),
                ...(unlockBatches.length ? { unlocks: unlockBatches } : {})
              }
            })
            snap.sources = [
              ...snap.sources.filter(s => s.id !== sourceId),
              { id: sourceId, platform: 'xbox', state: 'ok', games }
            ]
            snapshot = snap
            sources = [
              ...sources.filter(s => s.sourceId !== sourceId),
              {
                sourceId,
                platform: 'xbox',
                state: 'ok',
                gameCount: games.length,
                lifetimeGames: games.filter(g => g.lifetimeSeconds !== undefined).length,
                periodGames: games.filter(g => (g.play?.length ?? 0) > 0).length,
                unlockEvents: totalDatedAt + totalDatedOn + totalUndated,
                timeShares: 0
              }
            ]
          }
        }
        return structuredClone(preview)
      }

      if (payload.kind === 'nintendoActivity') {
        const rawPayload = payload as Record<string, unknown>
        if ('unlocks' in rawPayload || 'achievements' in rawPayload) {
          throw { code: 'forbiddenField', field: 'unlocks' }
        }
        if (!Array.isArray(payload.titles) || payload.titles.length === 0) {
          throw { code: 'invalidInput', field: 'titles' }
        }
        const sourceId = `nintendo-local-${payload.slot ?? 1}`
        const approxWarnings: string[] = []
        let totalPeriodRows = 0

        const prepared = payload.titles.map((t, idx) => {
          const rec = t as Record<string, unknown>
          if ('unlocks' in rec || 'achievements' in rec || 'trophies' in rec) {
            throw { code: 'forbiddenField', field: 'unlocks' }
          }
          const title = t.title?.trim()
          if (!title) throw { code: 'invalidInput', field: 'title' }
          if (t.firstPlayedOn && (!isValidIsoDay(t.firstPlayedOn) || t.firstPlayedOn > today)) {
            throw { code: 'invalidInput', field: 'playedAt' }
          }
          if (t.lastPlayedOn && (!isValidIsoDay(t.lastPlayedOn) || t.lastPlayedOn > today)) {
            throw { code: 'invalidInput', field: 'playedAt' }
          }
          if (t.firstPlayedOn && t.lastPlayedOn && t.firstPlayedOn > t.lastPlayedOn) {
            throw { code: 'invalidInput', field: 'playedAt' }
          }
          const byDay = new Map<string, number | undefined>()
          for (const d of t.activeDates ?? []) {
            if (!isValidIsoDay(d) || d > today) throw { code: 'invalidInput', field: 'playedAt' }
            if (!byDay.has(d)) byDay.set(d, undefined)
          }
          for (const d of t.daily ?? []) {
            if (!isValidIsoDay(d.date) || d.date > today) throw { code: 'invalidInput', field: 'playedAt' }
            if (d.minutes !== undefined) {
              if (!Number.isSafeInteger(d.minutes) || d.minutes < 0 || d.minutes > 1440) {
                throw { code: 'invalidInput', field: 'dailyMinutes' }
              }
              const prev = byDay.get(d.date) ?? 0
              if (prev + d.minutes > 1440) throw { code: 'invalidInput', field: 'dailyMinutes' }
              byDay.set(d.date, prev + d.minutes)
            } else if (!byDay.has(d.date)) {
              byDay.set(d.date, undefined)
            }
          }
          totalPeriodRows += byDay.size
          const approx = t.displayPlaytimeText?.trim()
          if (approx) {
            approxWarnings.push(`《${title}》显示为约数（${approx}），已单独保留约数卡，不折算为精确秒数。`)
          }
          return {
            id: t.titleId?.trim() || `nsw-${idx + 1}`,
            titleId: t.titleId?.trim(),
            title,
            device: t.device?.trim() || 'Switch',
            firstPlayedOn: t.firstPlayedOn,
            lastPlayedOn: t.lastPlayedOn,
            approxText: approx,
            lifetimeSeconds: !approx && t.cumulativeMinutes !== undefined
              ? Math.max(0, Math.trunc(t.cumulativeMinutes)) * 60
              : undefined,
            byDay
          }
        })

        const lifetimeGames = prepared.filter(g => g.lifetimeSeconds !== undefined).length
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'nintendo',
          sourceId,
          channelLabel: 'Nintendo Switch / Switch 2 游玩记录',
          commitMode: 'accept',
          summary: {
            newGames: prepared.length,
            updatedGames: 0,
            totalSourceGames: prepared.length,
            lifetimeGames,
            periodPlayRows: totalPeriodRows,
            timeShares: 0,
            datedUnlocks: 0,
            undatedUnlocks: 0,
            manualOverlaps: 0,
            unchanged: false
          },
          games: prepared.map(g => ({
            id: g.id,
            title: g.title,
            device: g.device,
            ...(g.lifetimeSeconds !== undefined ? { lifetimeSeconds: g.lifetimeSeconds } : {}),
            periodRows: g.byDay.size,
            activeDays: g.byDay.size,
            datedUnlocks: 0,
            undatedUnlocks: 0,
            isNew: true
          })),
          notes: ['Nintendo 游玩记录已在本页内存核验（零成就字段）。'],
          warnings: approxWarnings
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        staged = {
          epoch: capturedEpoch,
          preview,
          commit: () => {
            if (epoch !== capturedEpoch) throw { code: 'stalePreview' }
            const nextSwitch = switchCards.filter(c => c.sourceId !== sourceId)
            for (const g of prepared) {
              if (g.approxText) {
                if (nextSwitch.length >= 64) throw { code: 'invalidInput', field: 'switchNoteLimit' }
                nextSwitch.push({
                  sourceId,
                  title: g.title,
                  device: g.device,
                  displayPlaytimeText: g.approxText,
                  ...(g.titleId ? { titleId: g.titleId } : {})
                })
              }
            }
            switchCards = nextSwitch

            const graphItems = prepared.filter(g =>
              g.lifetimeSeconds !== undefined || g.byDay.size > 0 || g.firstPlayedOn || g.lastPlayedOn
            )
            if (graphItems.length > 0) {
              const snap = ensureSnapshot()
              const games: Snapshot['sources'][number]['games'] = graphItems.map(g => {
                const workId = linkPlatformWork(sourceId, g.id, 'nintendo', g.title)
                const play = [...g.byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, mins]) => {
                  const wid = `${sourceId}-day-${day}`
                  snap.windows[wid] = {
                    origin: 'user-import',
                    grain: 'day',
                    coverage: 'partial',
                    zone: REPORT_ZONE,
                    from: day,
                    until: nextCalendarDay(day)
                  }
                  return {
                    window: wid,
                    ...(mins !== undefined ? { seconds: mins * 60 } : {}),
                    ...(mins !== 0 ? { activeDates: [day] } : {})
                  }
                })
                return {
                  id: g.id,
                  title: g.title,
                  device: g.device,
                  workId,
                  ...(g.firstPlayedOn ? { firstPlayedOn: g.firstPlayedOn } : {}),
                  ...(g.lastPlayedOn ? { lastPlayedOn: g.lastPlayedOn } : {}),
                  ...(g.lifetimeSeconds !== undefined ? { lifetimeSeconds: g.lifetimeSeconds } : {}),
                  ...(play.length ? { play } : {})
                }
              })
              snap.sources = [
                ...snap.sources.filter(s => s.id !== sourceId),
                { id: sourceId, platform: 'nintendo', state: 'ok', games }
              ]
              snapshot = snap
            }

            sources = [
              ...sources.filter(s => s.sourceId !== sourceId),
              {
                sourceId,
                platform: 'nintendo',
                state: 'ok',
                gameCount: prepared.length,
                lifetimeGames,
                periodGames: prepared.filter(g => g.byDay.size > 0).length,
                unlockEvents: 0,
                timeShares: 0
              }
            ]
          }
        }
        return structuredClone(preview)
      }

      throw { code: 'invalidInput', field: 'kind' }
    },

    async apply({ previewToken, expectedManualVersion }) {
      const capturedEpoch = epoch
      if (
        capturedEpoch !== epoch ||
        !staged ||
        staged.epoch !== capturedEpoch ||
        staged.preview.previewToken !== previewToken
      ) {
        throw { code: 'stalePreview' }
      }
      if (expectedManualVersion !== 'studio-v' + versionNum) {
        throw { code: 'versionConflict' }
      }
      if (staged.preview.replay && staged.preview.summary.unchanged) {
        staged = undefined
        return { list: currentList(), sources: structuredClone(sources) }
      }
      const nextStaged = staged
      staged = undefined
      if (capturedEpoch !== epoch || nextStaged.epoch !== epoch) {
        throw { code: 'stalePreview' }
      }
      nextStaged.commit()
      refreshWorkTitles()
      versionNum++
      notify()
      return {
        list: currentList(),
        sources: structuredClone(sources)
      }
    }
  }

  const client: Client = {
    temporary: true,
    platform: platformClient,
    async list(): Promise<ManualList> {
      return currentList()
    },
    async library(): Promise<Library> {
      return {
        ...(psnCards.length ? { psnCards: structuredClone(psnCards) } : {}),
        ...(switchCards.length ? { switchCards: structuredClone(switchCards) } : {}),
        status: {
          state: snapshot ? 'ready' : 'empty',
          failures: []
        },
        snapshot: snapshot ? structuredClone(snapshot) : null
      }
    },
    async apply(req: Request): Promise<ManualList> {
      const capturedEpoch = epoch
      const serialized = JSON.stringify(req)
      if (receipts.has(req.requestId)) {
        if (receipts.get(req.requestId) !== serialized) throw { code: 'requestConflict' }
        return currentList()
      }
      if (capturedEpoch !== epoch || req.expectedVersion !== 'studio-v' + versionNum) {
        throw { code: 'versionConflict' }
      }

      if (req.action === 'create' || req.action === 'update') {
        const editingId = req.action === 'update' ? req.id : undefined
        if (editingId && !entries.some(e => e.id === editingId)) {
          throw { code: 'notFound' }
        }
        const detected = detectManualConflict(req.entry, editingId)
        if (detected && !req.confirm) {
          const token = 'ov-' + randomHex(12)
          pendingOverlap = { epoch: capturedEpoch, requestId: req.requestId, token }
          throw {
            code: 'overlap',
            token,
            choices: detected.choices,
            conflicts: [detected.conflict]
          }
        }
        if (req.confirm) {
          if (
            !pendingOverlap ||
            pendingOverlap.epoch !== capturedEpoch ||
            pendingOverlap.token !== req.confirm.token ||
            pendingOverlap.requestId !== req.requestId
          ) {
            throw { code: 'versionConflict' }
          }
          pendingOverlap = undefined
        }

        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        undoFrame = { entries: structuredClone(entries), works: structuredClone(works) }
        const trimmedTitle = req.entry.title.trim()
        const workId = ensureWorkForTitle(trimmedTitle, req.entry.workId)
        const id = editingId ?? ('m-' + (versionNum + 1) + '-' + randomHex(4))
        const decision = req.confirm?.decision
        const counting: Entry['counting'] = decision === 'reference' ? 'reference' : 'include'
        if (decision === 'covered') {
          entries = entries.map(e => e.workId === workId && e.precision !== 'lifetime'
            ? { ...e, includeLifetime: false }
            : e)
        }
        const record: Entry = {
          ...req.entry,
          title: trimmedTitle,
          id,
          workId,
          counting,
          includeLifetime: true,
          conflicts: detected && decision !== 'reference' ? [detected.conflict] : []
        }
        const nextEntries = editingId
          ? entries.map(e => e.id === editingId ? record : e)
          : [...entries, record]
        const boundWork = works.find(w => w.id === workId)
        const isPureManualWork = !boundWork || boundWork.platformGames.length === 0
        entries = isPureManualWork && counting !== 'reference'
          ? nextEntries.map(e => e.workId === workId && e.counting !== 'reference' ? { ...e, title: trimmedTitle } : e)
          : nextEntries
      } else if (req.action === 'delete') {
        if (!entries.some(e => e.id === req.id)) throw { code: 'notFound' }
        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        undoFrame = { entries: structuredClone(entries), works: structuredClone(works) }
        entries = entries.filter(e => e.id !== req.id)
      } else if (req.action === 'undo') {
        if (!undoFrame) throw { code: 'nothingToUndo' }
        if (capturedEpoch !== epoch) throw { code: 'versionConflict' }
        entries = undoFrame.entries
        const currentById = new Map(works.map(w => [w.id, w]))
        const restoredIds = new Set(undoFrame.works.map(w => w.id))
        works = [
          ...undoFrame.works.map(w => {
            const cur = currentById.get(w.id)
            return cur && cur.platformGames.length > 0 ? { ...w, platformGames: cur.platformGames } : w
          }),
          ...works.filter(w => w.platformGames.length > 0 && !restoredIds.has(w.id))
        ]
        undoFrame = undefined
      }

      refreshWorkTitles()
      versionNum++
      if (staged && (staged.epoch !== epoch || staged.preview.replay)) staged = undefined
      receipts.set(req.requestId, serialized)
      notify()
      return currentList()
    }
  }

  const getSummary = (): StudioSummary => {
    const titlesByYear = new Map<string, Set<string>>()
    const addYearTitle = (year: string, title: string) => {
      const trimmed = title.trim()
      if (!/^\d{4}$/.test(year) || !trimmed) return
      let set = titlesByYear.get(year)
      if (!set) {
        set = new Set()
        titlesByYear.set(year, set)
      }
      set.add(trimmed)
    }

    // 与 projectShareReport 使用完全一致的公开作品标题口径，确保隐藏作品芯片与实际裁剪键严格同源
    const workMap = new Map(works.map(w => [w.id, w]))
    const platformLinks = new Map<string, Work>()
    for (const w of works) {
      for (const pg of w.platformGames) {
        platformLinks.set(pair(pg.sourceId, pg.gameId), w)
      }
    }

    for (const e of entries) {
      if (e.counting !== 'include' || !e.date || e.precision === 'lifetime') continue
      const publicTitle = workMap.get(e.workId)?.title ?? e.title
      addYearTitle(e.date.slice(0, 4), publicTitle)
    }
    if (snapshot) {
      const zone = snapshot.reportZone || REPORT_ZONE
      const calendar = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      })
      for (const src of snapshot.sources) {
        for (const s of src.timeShares ?? []) {
          const w = snapshot.windows[s.window]
          if (w) {
            const y = w.from.slice(0, 4)
            if (!titlesByYear.has(y)) titlesByYear.set(y, new Set())
          }
        }
        for (const g of src.games) {
          const linked = platformLinks.get(pair(src.id, g.id))
          const publicTitle = linked?.title ?? g.title
          for (const d of [g.firstPlayedOn, g.lastPlayedOn]) {
            if (d) addYearTitle(d.slice(0, 4), publicTitle)
          }
          for (const p of g.play ?? []) {
            const w = snapshot.windows[p.window]
            if (w) addYearTitle(w.from.slice(0, 4), publicTitle)
            for (const ad of p.activeDates ?? []) addYearTitle(ad.slice(0, 4), publicTitle)
          }
          for (const u of g.unlocks ?? []) {
            const w = snapshot.windows[u.window]
            for (const ev of u.events) {
              if (ev.at) {
                const dt = new Date(ev.at)
                const y = !Number.isNaN(dt.getTime()) ? calendar.format(dt).slice(0, 4) : ev.at.slice(0, 4)
                addYearTitle(y, publicTitle)
              } else if (w && (singleMonth(w, zone) || w.from.slice(0, 4) === w.until.slice(0, 4))) {
                addYearTitle(w.from.slice(0, 4), publicTitle)
              }
            }
          }
        }
      }
    }

    const availableYears = [...titlesByYear.keys()].sort((a, b) => (b < a ? -1 : b > a ? 1 : 0))
    const mapped = new Map<string, string[]>()
    for (const [y, set] of titlesByYear) {
      mapped.set(y, [...set].sort())
    }
    return {
      epoch,
      manualCount: entries.length,
      sourceCount: sources.length,
      availableYears,
      titlesByYear: mapped
    }
  }

  const wipeAll = () => {
    epoch++
    versionNum = 0
    workSeq = 0
    entries = []
    works = []
    undoFrame = undefined
    pendingOverlap = undefined
    receipts.clear()
    steamOwner = undefined
    snapshot = null
    sources = []
    psnCards = []
    switchCards = []
    staged = undefined
    notify()
  }

  const loadSyntheticSample = () => {
    wipeAll()
    const w1 = ensureWorkForTitle('星港回声')
    const w2 = ensureWorkForTitle('风与纸帆')
    const w3 = ensureWorkForTitle('冬夜旧电台')
    entries = [
      {
        id: 'sample-1',
        workId: w1,
        title: '星港回声',
        device: 'Steam Deck',
        source: 'Steam',
        minutes: 840,
        precision: 'month',
        date: '2026-01',
        days: 9,
        note: '仅保存在本页内存的私人手记（导出脱敏分享时会自动剥离）',
        counting: 'include',
        includeLifetime: true,
        conflicts: []
      },
      {
        id: 'sample-2',
        workId: w2,
        title: '风与纸帆',
        device: 'PS5',
        source: 'PlayStation',
        minutes: 1260,
        precision: 'month',
        date: '2026-07',
        days: 12,
        counting: 'include',
        includeLifetime: true,
        conflicts: []
      },
      {
        id: 'sample-3',
        workId: w3,
        title: '冬夜旧电台',
        device: 'Switch 2',
        source: 'Nintendo',
        minutes: 510,
        precision: 'month',
        date: '2026-12',
        days: 6,
        counting: 'include',
        includeLifetime: true,
        conflicts: []
      }
    ]
    refreshWorkTitles()
    versionNum++
    notify()
  }

  const exportSanitizedShare = (options: ShareSelectionOptions): ShareReportV1 => {
    refreshWorkTitles()
    const projected = projectShareReport(
      {
        list: currentList(),
        snapshot: snapshot ?? undefined,
        mode: 'personal'
      },
      options
    )
    if (options.excludedTitles && options.excludedTitles.size > 0) {
      const excludedNorm = new Set([...options.excludedTitles].map(normalizeTitle))
      const noExcludedLeaked = projected.months
        .flatMap(m => m.games)
        .every(g => !excludedNorm.has(normalizeTitle(g.title)))
      if (!noExcludedLeaked) {
        throw new Error('Privacy redaction audit failed: excluded title leaked into share output')
      }
    }
    const privateNotes = entries.map(e => e.note?.trim() ?? '').filter(n => n.length >= 4)
    assertNoPrivacyCanaries(JSON.stringify(projected), privateNotes)
    return projected
  }

  return {
    client,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    getSummary,
    wipeAll,
    loadSyntheticSample,
    exportSanitizedShare
  }
}
