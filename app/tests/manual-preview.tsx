// 专供隔离浏览器交互测试。刷新清空，不使用浏览器缓存、文件或 Tauri。
import fixture from '../../docs/contracts/annual.synthetic.json'
import { start } from '../src/app.tsx'
import { Personal } from '../src/manual/personal.tsx'
import type { Snapshot } from '../src/report.ts'
import type { Client, Conflict, Entry, Library, Request } from '../src/manual/model.ts'
import type { ConnectedSource, PlatformClient, PlatformPreview, PlatformPreviewPayload } from '../src/manual/platform.ts'
import { example, linked, platform, sample } from './manual-data.ts'
import { monthlyLibrary } from './monthly-data.ts'
import { planMemoryArchive } from '../src/manual/replay-memory.ts'

const scenario = location.hash.slice(1)
const withPlatform = scenario === 'platform'
const hubScenario = scenario === 'platform-hub'
const initial: Record<string, Entry[]> = {
  'chronicle-fixture-only': [
    example({ id: 'f1', date: '2024-05', title: '月光邮局', workId: 'post', source: 'Steam', minutes: 720 }),
    example({ id: 'f2', date: '2025-01', title: '潮声列车', workId: 'train', source: 'PSN', device: 'PS4', minutes: 650 }),
    example({ id: 'f3', date: '2025-12', title: '月光邮局', workId: 'post', source: 'PSN', device: 'PS5', minutes: 300 }),
    example({ id: 'f4', date: '2026-01', title: '风过钟楼', workId: 'chime', source: 'Xbox', minutes: 85 }),
    example({ id: 'f5', date: '2026-03', title: '纸船航线', workId: 'boat', source: 'Switch', device: 'Switch 2', minutes: 720, days: 5 }),
    example({ id: 'f6', date: '2026-03', title: '潮声列车', workId: 'train', source: 'PSN', device: 'PS5', minutes: 90 }),
    example({ id: 'f7', date: '2026-07', title: '萤火剧场', workId: 'scene', source: 'PSN', device: 'PS5', minutes: null }),
    example({ id: 'f8', date: '2026-09', title: '不公开的港湾', workId: 'bay', source: 'Steam', minutes: 400 }),
    example({ id: 'f9', date: '2026-09', title: '月光邮局', workId: 'post', source: 'Steam', device: 'Steam Deck', minutes: 1500, days: 11, note: 'SYNTHETIC_NOTE_PRIVATE' }),
    example({ id: 'f10', date: '2026-11', title: '风过钟楼', workId: 'chime', source: 'Xbox', minutes: 0 })
  ],
  'topics-fixture-only': [
    example({ date: '2026-03', minutes: null, title: '三月信箱', workId: 'march' }),
    example({ id: 'n2', date: '2026-08', minutes: 90, title: '纸月航行', workId: 'aug' }),
    example({ id: 'n3', date: '2026-11', minutes: 0, title: '十一月夜航', workId: 'nov' }),
    example({ id: 'n4', date: '2025-03', minutes: 135, title: '旧年游记', workId: 'prev' })
  ],
  'pending-fixture-only': [example({ minutes: null })],
  'zero-fixture-only': [example({ minutes: 0 })],
  'mix-fixture-only': [example({ minutes: 300 }), example({ id: 'e2', workId: 'w2',
    title: '雨夜造船厂', minutes: null, precision: 'day', date: '2026-08-08' })],
  review: [example({ counting: 'review', conflicts: [{ kind: 'samePeriod' }] })],
  large: [example({ minutes: 10 ** 14 }), example({ id: 'e2', date: '2026-09', minutes: 10 ** 14 })],
  covered: [example()]
}
let rows: Entry[] = Object.hasOwn(initial, scenario) ? initial[scenario] : []
let before: Entry[] | undefined
let number = 0
let once = true
let submitted: Request | undefined
const receipts = new Map<string, string>()
function response() {
  return { ...sample(rows, withPlatform), version: 'v' + number, canUndo: !!before }
}

let hubSnapshot: Snapshot | null = null
let hubSources: ConnectedSource[] = []
let hubStaged: { preview: PlatformPreview, apply: () => void } | undefined
let hubTokenSeq = 0

function makeHubClient(): PlatformClient {
  const ensureSnap = (): Snapshot => hubSnapshot ?? {
    schemaVersion: 2,
    mode: 'personal',
    generatedAt: '2026-12-25T04:00:00Z',
    reportZone: 'Asia/Shanghai',
    windows: {},
    sources: []
  }
  return {
    async status() {
      return {
        libraryState: hubSources.length ? 'ready' : 'empty',
        sources: hubSources,
        hasStagedPreview: !!hubStaged,
        steamKeySaved: false
      }
    },
    async preview(payload: PlatformPreviewPayload) {
      const token = String(++hubTokenSeq).padStart(64, '0')
      if (payload.kind === 'steamReplayArchive') {
        hubStaged = undefined
        const plan = planMemoryArchive(payload, response(), hubSnapshot, token)
        hubStaged = {
          preview: plan.preview,
          apply: () => { rows = [...rows, ...plan.entries]; before = undefined }
        }
        return structuredClone(plan.preview)
      }
      if (payload.kind === 'steamReplay') {
        const shares = payload.monthlyShares ?? []
        const replayGames = payload.games ?? []
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'steam',
          sourceId: 'steam-local-1',
          channelLabel: 'Steam Replay 年度回顾（免 Key）',
          commitMode: 'supplementPlay',
          summary: {
            newGames: replayGames.length, updatedGames: 0, totalSourceGames: replayGames.length, lifetimeGames: 0,
            periodPlayRows: replayGames.reduce((n, g) => n + g.months.length, 0),
            timeShares: shares.length, datedUnlocks: 0, undatedUnlocks: 0,
            manualOverlaps: 0, unchanged: false
          },
          games: replayGames.map(g => ({
            id: 'steam-' + g.appId,
            title: g.title,
            device: 'Steam',
            periodRows: g.months.length,
            activeDays: g.months.reduce((n, m) => n + (m.activeDates?.length ?? 0), 0),
            datedUnlocks: 0,
            undatedUnlocks: 0,
            isNew: true
          })),
          notes: [`Steam Replay ${payload.year} 年度回顾离线导入。`],
          warnings: []
        }
        hubStaged = {
          preview,
          apply: () => {
            const snap = structuredClone(ensureSnap())
            snap.windows['steam-replay-year'] = {
              origin: 'user-import', grain: 'range', coverage: 'partial',
              zone: 'Asia/Shanghai', from: '2026-01-01', until: '2026-12-15'
            }
            const ts = shares.map(s => {
              const wid = 'steam-replay-' + s.month
              snap.windows[wid] = {
                origin: 'user-import',
                grain: s.month.endsWith('-12') ? 'range' : 'month',
                coverage: 'partial',
                zone: 'Asia/Shanghai',
                from: s.month + '-01',
                until: s.month.endsWith('-12') ? '2026-12-15' : '2026-09-01'
              }
              return { window: wid, ofWindow: 'steam-replay-year', denominator: 'source' as const, fraction: s.fraction }
            })
            snap.sources = [...snap.sources.filter(s => s.id !== 'steam-local-1'), {
              id: 'steam-local-1', platform: 'steam', state: 'ok', games: [], timeShares: ts
            }]
            hubSnapshot = snap
            hubSources = [...hubSources.filter(s => s.sourceId !== 'steam-local-1'), {
              sourceId: 'steam-local-1', platform: 'steam', state: 'ok',
              gameCount: 0, lifetimeGames: 0, periodGames: 0, unlockEvents: 0, timeShares: ts.length
            }]
          }
        }
        return preview
      }
      if (payload.kind === 'psnGameplay') {
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'psn',
          sourceId: 'psn-local-1',
          channelLabel: 'PSN 官方导出 Excel（Gameplay Online）',
          commitMode: 'supplementPlay',
          summary: {
            newGames: 1, updatedGames: 0, totalSourceGames: 1, lifetimeGames: 0,
            periodPlayRows: payload.rows.length, timeShares: 0, datedUnlocks: 0, undatedUnlocks: 0,
            manualOverlaps: 0, unchanged: false
          },
          games: [{
            id: 'psn-harbor', title: payload.rows[0]!.title, device: 'PlayStation',
            periodRows: payload.rows.length, activeDays: 1, datedUnlocks: 0, undatedUnlocks: 0, isNew: true
          }],
          notes: payload.ignoredSheets?.length ? [`已按隐私边界忽略工作表：${payload.ignoredSheets.join('、')}`] : [],
          warnings: []
        }
        hubStaged = {
          preview,
          apply: () => {
            const snap = structuredClone(ensureSnap())
            const day = payload.rows[0]!.playedAt.slice(0, 10)
            const wid = 'psn-day-' + day
            snap.windows[wid] = {
              origin: 'user-import', grain: 'day', coverage: 'partial',
              zone: 'Asia/Shanghai', from: day, until: '2026-08-16'
            }
            snap.sources = [...snap.sources.filter(s => s.id !== 'psn-local-1'), {
              id: 'psn-local-1', platform: 'psn', state: 'ok',
              games: [{
                id: 'psn-harbor', title: payload.rows[0]!.title, device: 'PlayStation',
                play: [{ window: wid,
                  ...(payload.rows[0]!.durationSeconds !== null && { seconds: payload.rows[0]!.durationSeconds }),
                  ...(payload.rows[0]!.durationSeconds !== 0 && { activeDates: [day] }) }]
              }]
            }]
            hubSnapshot = snap
            hubSources = [...hubSources.filter(s => s.sourceId !== 'psn-local-1'), {
              sourceId: 'psn-local-1', platform: 'psn', state: 'ok',
              gameCount: 1, lifetimeGames: 0, periodGames: 1, unlockEvents: 0, timeShares: 0
            }]
          }
        }
        return preview
      }
      if (payload.kind === 'xboxStructured') {
        const t = payload.titles[0]!
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'xbox',
          sourceId: 'xbox-local-1',
          channelLabel: 'Xbox 本机结构化导入',
          commitMode: 'accept',
          summary: {
            newGames: 1, updatedGames: 0, totalSourceGames: 1, lifetimeGames: 1,
            periodPlayRows: 0, timeShares: 0, datedUnlocks: 0, undatedUnlocks: t.achievements?.length ?? 0,
            manualOverlaps: 0, unchanged: false
          },
          games: [{
            id: 'xbox-1', title: t.title, device: t.device ?? 'Xbox',
            lifetimeSeconds: (t.minutesPlayed ?? 0) * 60, periodRows: 0, activeDays: 0,
            datedUnlocks: 0, undatedUnlocks: t.achievements?.length ?? 0, isNew: true
          }],
          notes: ['已按 Xbox 本机合规结构核验。'],
          warnings: []
        }
        hubStaged = {
          preview,
          apply: () => {
            const snap = structuredClone(ensureSnap())
            snap.windows['xbox-undated-career'] = {
              origin: 'user-import', grain: 'range', coverage: 'partial',
              zone: 'Asia/Shanghai', from: '2005-11-22', until: '2026-12-26'
            }
            snap.sources = [...snap.sources.filter(s => s.id !== 'xbox-local-1'), {
              id: 'xbox-local-1', platform: 'xbox', state: 'ok',
              games: [{
                id: 'xbox-1', title: t.title, device: t.device ?? 'Xbox',
                lifetimeSeconds: (t.minutesPlayed ?? 0) * 60,
                ...(t.achievements?.length ? {
                  unlocks: [{ window: 'xbox-undated-career', events: [{ id: t.achievements[0]!.id, kind: 'achievement' }] }]
                } : {})
              }]
            }]
            hubSnapshot = snap
            hubSources = [...hubSources.filter(s => s.sourceId !== 'xbox-local-1'), {
              sourceId: 'xbox-local-1', platform: 'xbox', state: 'ok',
              gameCount: 1, lifetimeGames: 1, periodGames: 0, unlockEvents: t.achievements?.length ?? 0, timeShares: 0
            }]
          }
        }
        return preview
      }
      if (payload.kind === 'psnWrapUp') {
        const versions = payload.versions ?? []
        const lifetimeMap = new Map((payload.lifetime ?? []).map(l => [l.version, l]))
        // 与宿主相同，按版本、奖杯组和代号去重。earnedOn 在日窗口内，事件自身没有 at。
        const trophies = new Map((payload.trophies ?? []).map(t => [JSON.stringify([t.version, t.group, t.id]), t]))
        const byVersion = new Map(versions.map(v => [v.id, { datedUnlocks: 0, undatedUnlocks: 0 }]))
        const totals = { datedUnlocks: 0, undatedUnlocks: 0 }
        for (const trophy of trophies.values()) {
          const row = byVersion.get(trophy.version)
          if (!row || (trophy.earnedAt != null) === (trophy.earnedOn != null)) {
            throw { code: 'invalidInput', field: 'trophies' }
          }
          const field = trophy.earnedAt != null ? 'datedUnlocks' : 'undatedUnlocks'
          row[field]++
          totals[field]++
        }
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'psn',
          sourceId: 'psn-local-1',
          channelLabel: 'PSN 年度回顾与分版录入',
          commitMode: 'accept',
          summary: {
            newGames: versions.length, updatedGames: 0, totalSourceGames: versions.length,
            lifetimeGames: payload.lifetime?.length ?? 0, periodPlayRows: 0, timeShares: 0,
            ...totals, manualOverlaps: 0, unchanged: false
          },
          games: versions.map(v => {
            const lt = lifetimeMap.get(v.id)
            const secs = lt ? Number(lt.duration.value) * (lt.duration.unit === 'hours' ? 3600 : 60) : undefined
            return {
              id: v.id, title: v.title, device: v.edition.toUpperCase(),
              ...(secs !== undefined && Number.isFinite(secs) ? { lifetimeSeconds: secs } : {}),
              periodRows: 0, activeDays: 0, ...byVersion.get(v.id)!, isNew: true
            }
          }),
          notes: ['已按 PSN 分版记录核验。'],
          warnings: []
        }
        hubStaged = {
          preview,
          apply: () => {
            hubSources = [...hubSources.filter(s => s.sourceId !== 'psn-local-1'), {
              sourceId: 'psn-local-1', platform: 'psn', state: 'ok',
              gameCount: versions.length, lifetimeGames: payload.lifetime?.length ?? 0,
              periodGames: 0, unlockEvents: trophies.size, timeShares: 0
            }]
          }
        }
        return preview
      }
      if (payload.kind === 'nintendoActivity') {
        const titles = payload.titles
        const approxWarnings = titles
          .filter(t => !!t.displayPlaytimeText)
          .map(t => `《${t.title}》显示为约数/门槛（${t.displayPlaytimeText}），未折算为精确秒数。`)
        const lifetimeGames = titles.filter(t => !t.displayPlaytimeText && t.cumulativeMinutes !== undefined).length
        const periodRows = titles.reduce((n, t) => n + (t.activeDates?.length ?? 0) + (t.daily?.length ?? 0), 0)
        const preview: PlatformPreview = {
          previewToken: token,
          platform: 'nintendo',
          sourceId: 'nintendo-local-1',
          channelLabel: 'Nintendo Switch / Switch 2 游玩记录',
          commitMode: 'accept',
          summary: {
            newGames: titles.length, updatedGames: 0, totalSourceGames: titles.length, lifetimeGames,
            periodPlayRows: periodRows, timeShares: 0, datedUnlocks: 0, undatedUnlocks: 0,
            manualOverlaps: 0, unchanged: false
          },
          games: titles.map((t, idx) => ({
            id: 'nsw-' + (idx + 1), title: t.title, device: t.device ?? 'Switch 2',
            ...(!t.displayPlaytimeText && t.cumulativeMinutes !== undefined ? { lifetimeSeconds: t.cumulativeMinutes * 60 } : {}),
            periodRows: (t.activeDates?.length ?? 0) + (t.daily?.length ?? 0),
            activeDays: t.activeDates?.length ?? t.daily?.length ?? 0,
            datedUnlocks: 0, undatedUnlocks: 0, isNew: true
          })),
          notes: ['Nintendo 活动记录已核验（零系统成就字段）。'],
          warnings: approxWarnings
        }
        hubStaged = {
          preview,
          apply: () => {
            const snap = structuredClone(ensureSnap())
            const games = titles.map((t, idx) => {
              const day = t.activeDates?.[0] ?? t.daily?.[0]?.date ?? '2026-09-03'
              const wid = `nsw-day-${idx}-${day}`
              snap.windows[wid] = {
                origin: 'user-import', grain: 'day', coverage: 'partial',
                zone: 'Asia/Shanghai', from: day, until: '2026-09-30'
              }
              return {
                id: 'nsw-' + (idx + 1), title: t.title, device: t.device ?? 'Switch 2',
                play: [{ window: wid, activeDates: t.activeDates ?? [day] }]
              }
            })
            snap.sources = [...snap.sources.filter(s => s.id !== 'nintendo-local-1'), {
              id: 'nintendo-local-1', platform: 'nintendo', state: 'ok',
              games
            }]
            hubSnapshot = snap
            hubSources = [...hubSources.filter(s => s.sourceId !== 'nintendo-local-1'), {
              sourceId: 'nintendo-local-1', platform: 'nintendo', state: 'ok',
              gameCount: titles.length, lifetimeGames, periodGames: titles.length, unlockEvents: 0, timeShares: 0
            }]
          }
        }
        return preview
      }
      throw { code: 'invalidInput', field: 'kind' }
    },
    async discard(previewToken) {
      if (hubStaged?.preview.previewToken !== previewToken) return false
      hubStaged = undefined
      return true
    },
    async apply({ previewToken }) {
      if (!hubStaged || hubStaged.preview.previewToken !== previewToken) throw { code: 'stalePreview' }
      hubStaged.apply()
      hubStaged = undefined
      number++
      return { list: response(), sources: hubSources }
    }
  }
}

const client: Client = {
  temporary: true,
  ...(hubScenario ? { platform: makeHubClient() } : {}),
  async list() {
    if (scenario === 'delayed') await new Promise(resolve => setTimeout(resolve, 700))
    return response()
  },
  async library(): Promise<Library> {
    if (hubScenario) {
      return {
        status: { state: hubSnapshot ? 'ready' : 'empty', failures: [] },
        snapshot: hubSnapshot
      }
    }
    return withPlatform ? platform : monthlyLibrary(scenario) ??
      { status: { state: 'unbound', failures: [] }, snapshot: null }
  },
  async apply(req) {
    if (scenario === 'stale' && once) {
      once = false
      number++
      throw { code: 'versionConflict' }
    }
    if (receipts.has(req.requestId)) {
      if (receipts.get(req.requestId) !== JSON.stringify(req)) throw { code: 'requestConflict' }
      return response()
    }
    if (req.expectedVersion !== response().version) throw { code: 'versionConflict' }
    if ('entry' in req) {
      const { entry } = req
      const other = rows.find(e => e.id !== ('id' in req && req.id) && e.title === entry.title && e.date === entry.date)
      const covered = scenario === 'covered' && entry.precision === 'lifetime' && entry.workId === 'manual-1'
      const conflict: Conflict | undefined = covered ? { kind: 'lifetime', entryId: 'e1' } : entry.workId === linked.id
        ? { kind: 'platform', sourceId: 'stub', gameId: 'lunar' }
        : other ? { kind: 'possibleDuplicate', entryId: other.id } : undefined
      if (conflict && !req.confirm) {
        submitted = req
        throw { code: 'overlap', token: 'test-token', choices: [covered ? 'covered' : 'independent', 'reference'], conflicts: [conflict] }
      }
      if (req.confirm && (req.confirm.token !== 'test-token' || submitted?.requestId !== req.requestId)) {
        throw { code: 'versionConflict' }
      }
      const id = req.action === 'update' ? req.id : 'new' + (number + 1)
      const record: Entry = { ...entry, id, workId: entry.workId ?? 'w' + (number + 1),
        counting: req.confirm?.decision === 'reference' ? 'reference' : 'include',
        includeLifetime: true, conflicts: [] }
      before = rows
      if (covered && req.confirm?.decision === 'covered') rows = rows.map(e => ({ ...e, includeLifetime: false }))
      rows = [...rows.filter(e => e.id !== id), record]
    } else if (req.action === 'delete') {
      before = rows
      rows = rows.filter(e => e.id !== req.id)
    } else {
      rows = before ?? []
      before = undefined
    }
    number++
    receipts.set(req.requestId, JSON.stringify(req))
    if (scenario === 'lost' && once) {
      once = false
      // 模拟传输中断，没有拿到宿主响应。明确的 unavailable 会撤下旧列表。
      throw new Error('隔离预览应答丢失')
    }
    return response()
  }
}
// 仅隔离测试页接受由本机测试器在内存中传入的合成响应。11 组原始样本不进入任何构建。
const harness = (window as Window & { __archiveHarness?: Client }).__archiveHarness
void start('隔离预览', async () => fixture as Snapshot, {
  Page: Personal,
  client: scenario === 'backup-fixture-only' && harness ? { ...harness, temporary: true } : client
})
