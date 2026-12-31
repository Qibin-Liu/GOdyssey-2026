// Studio 只在当前标签页内存保留手填、平台快照和私有卡片。不持久化、不发起网络请求。
import { connectionId } from '../../app/src/manual/connection.ts'
import { stamp, type Client, type Decision, type ManualList, type Request } from '../../app/src/manual/model.ts'
import type { PlatformClient, PlatformPreview } from '../../app/src/manual/platform.ts'
import { planMemoryArchive } from '../../app/src/manual/replay-memory.ts'
import { shareScopes, verifiedPersonalShare, type ShareInput, type ShareSelectionOptions } from '../projector/redact.ts'
import type { ShareReportV1 } from '../contracts/share-report.v1.ts'
import { invalid, type Archive } from './studio-facts.ts'
import { connected, planImport } from './studio-import.ts'
import { checkedEntry, editManual, linkGames, projectManual, type Manual } from './studio-manual.ts'

export type StudioSummary = {
  epoch: number
  manualCount: number
  sourceCount: number
  availableYears: string[]
  titlesByYear: ReadonlyMap<string, string[]>
  scopesByYear: ReturnType<typeof shareScopes>
}

export type BrowserStudioController = {
  readonly client: Client
  subscribe: (fn: () => void) => () => void
  getSummary: () => StudioSummary
  wipeAll: () => void
  loadSyntheticSample: () => void
  exportSanitizedShare: (options: ShareSelectionOptions) => ShareReportV1
}

type Staged = {
  epoch: number
  version: number
  preview: PlatformPreview
  manual: Manual
  archive: Archive
  owner?: string
}

const emptyArchive = (): Archive => ({ snapshot: null, psnCards: [], switchCards: [] })
const emptyManual = (): Manual => ({ entries: [], works: [], approvals: new Map() })

export function createBrowserStudioClient(): BrowserStudioController {
  let epoch = 1
  let versionNum = 0
  let previewSequence = 0
  let manual = emptyManual()
  let archive = emptyArchive()
  let undoFrame: Manual | undefined
  let pendingOverlap: { epoch: number, body: string, token: string, choices: Decision[] } | undefined
  let staged: Staged | undefined
  const receipts = new Map<string, string>()
  const owners = new Map<string, string>()
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const fn of listeners) fn()
  }
  // 清空或切换示例后，本轮的 v0 不能再接受上一轮尚未提交的手填、删除或撤销。
  const version = () => 'studio-e' + epoch + '-v' + versionNum
  const currentList = (): ManualList => ({
    version: version(), canUndo: !!undoFrame,
    entries: structuredClone(manual.entries), works: structuredClone(manual.works)
  })
  const changed = () => {
    versionNum++
    staged = pendingOverlap = undefined
    notify()
  }

  const platformClient: PlatformClient = {
    offlineOnly: true,
    async status() {
      return {
        libraryState: archive.snapshot ? 'ready' : 'empty',
        sources: connected(archive.snapshot),
        hasStagedPreview: !!staged,
        steamKeySaved: null
      }
    },

    async discard(previewToken) {
      if (staged?.preview.previewToken !== previewToken) return false
      staged = undefined
      return true
    },

    async preview(payload) {
      const generation = epoch
      const baseline = versionNum
      const sequence = ++previewSequence
      staged = undefined
      if (payload.kind === 'steamOfficialLive') throw { code: 'forbidden' }
      const token = connectionId()
      if (payload.kind === 'steamReplayArchive') {
        const owner = payload.subject
        const bound = owners.get('steam-local-1')
        if (bound && owner !== bound) throw { code: 'accountMismatch' }
        const plan = planMemoryArchive(payload, currentList(), archive.snapshot, token)
        if (!bound && (manual.entries.length || archive.snapshot) && plan.entries.length) {
          plan.preview.warnings.push('已有本页记录尚未核对 Steam 账号归属。确认合并后将在本页绑定账号尾号 ' + owner.slice(-4) + '。')
        }
        const next = projectManual([...manual.entries, ...plan.entries], manual.approvals, archive.snapshot)
        staged = { epoch: generation, version: baseline, preview: plan.preview, archive, manual: next, owner }
      } else {
        const plan = await planImport(payload, archive, token, owners)
        if (epoch !== generation || sequence !== previewSequence) throw { code: 'stalePreview' }
        if (baseline !== versionNum) throw { code: 'versionConflict' }
        linkGames(plan.archive.snapshot, plan.preview.sourceId, manual.entries)
        const next = projectManual(manual.entries, manual.approvals, plan.archive.snapshot)
        plan.preview.summary.manualOverlaps = next.entries.filter(e => e.counting === 'review').length
        staged = { epoch: generation, version: baseline, ...plan, manual: next }
      }
      return structuredClone(staged.preview)
    },

    async apply({ previewToken, expectedManualVersion }) {
      const plan = staged
      if (!plan || plan.epoch !== epoch || plan.preview.previewToken !== previewToken) throw { code: 'stalePreview' }
      if (plan.version !== versionNum || expectedManualVersion !== version()) throw { code: 'versionConflict' }
      staged = undefined
      if (!plan.preview.summary.unchanged) {
        // 不再解析原始载荷。快照、卡片、作品关联和手填复核状态一起生效，只发一次更新通知。
        archive = plan.archive
        manual = plan.manual
        if (plan.owner) owners.set(plan.preview.sourceId, plan.owner)
        if (plan.preview.replay) undoFrame = undefined
        changed()
      }
      return { list: currentList(), sources: connected(archive.snapshot) }
    }
  }

  const client: Client = {
    temporary: true,
    platform: platformClient,
    async list() { return currentList() },
    async library() {
      const { snapshot, psnCards, switchCards } = archive
      return {
        ...(psnCards.length && { psnCards: structuredClone(psnCards) }),
        ...(switchCards.length && { switchCards: structuredClone(switchCards) }),
        status: { state: snapshot ? 'ready' : 'empty', failures: [] },
        snapshot: structuredClone(snapshot)
      }
    },
    async apply(req: Request) {
      const serialized = JSON.stringify(req)
      if (receipts.has(req.requestId)) {
        if (receipts.get(req.requestId) !== serialized) throw { code: 'requestConflict' }
        return currentList()
      }
      if (req.expectedVersion !== version()) throw { code: 'versionConflict' }
      const { snapshot } = archive
      if (req.action === 'create' || req.action === 'update') {
        const editing = req.action === 'update' ? manual.entries.find(e => e.id === req.id) : undefined
        if (req.action === 'update' && !editing) throw { code: 'notFound' }
        const body = JSON.stringify([req.requestId, req.expectedVersion, req.action, editing?.id, req.entry])
        if (req.confirm) {
          if (!pendingOverlap || pendingOverlap.epoch !== epoch || pendingOverlap.body !== body ||
              pendingOverlap.token !== req.confirm.token) throw { code: 'versionConflict' }
          if (!pendingOverlap.choices.includes(req.confirm.decision)) invalid('confirm')
        }
        const selected = req.entry.workId ?? editing?.workId
        if (selected !== undefined && !manual.works.some(w => w.id === selected)) invalid('workId')
        const candidate = checkedEntry(req.entry, editing?.id ?? 'm-' + stamp(), selected ?? 'work-' + stamp())
        const next = editManual(manual, snapshot, candidate, req.confirm?.decision)
        if ('choices' in next) {
          const token = 'ov-' + stamp()
          pendingOverlap = { epoch, body, token, choices: [...next.choices] }
          throw { code: 'overlap', token, ...next }
        }
        undoFrame = manual
        manual = next
      } else if (req.action === 'delete') {
        const remaining = manual.entries.filter(e => e.id !== req.id)
        if (remaining.length === manual.entries.length) throw { code: 'notFound' }
        const next = projectManual(remaining, manual.approvals, snapshot)
        undoFrame = manual
        manual = next
      } else if (req.action === 'undo') {
        if (!undoFrame) throw { code: 'nothingToUndo' }
        // 撤销只回退手填，必须与最新平台证据重新比对。
        manual = projectManual(undoFrame.entries, undoFrame.approvals, snapshot)
        undoFrame = undefined
      } else invalid('action')
      receipts.set(req.requestId, serialized)
      changed()
      return currentList()
    }
  }

  const shareInput = (): ShareInput => ({ list: currentList(), snapshot: archive.snapshot ?? undefined, mode: 'personal' })
  const getSummary = (): StudioSummary => {
    const scopesByYear = shareScopes(shareInput())
    return {
      epoch, manualCount: manual.entries.length, sourceCount: archive.snapshot?.sources.length ?? 0,
      availableYears: [...scopesByYear.keys()].sort().reverse(),
      titlesByYear: new Map([...scopesByYear].map(([year, scope]) => [year, scope.titles])),
      scopesByYear
    }
  }

  const clear = () => {
    epoch++
    versionNum = 0
    manual = emptyManual()
    archive = emptyArchive()
    undoFrame = pendingOverlap = staged = undefined
    receipts.clear()
    owners.clear()
  }
  const wipeAll = () => { clear(); notify() }

  const loadSyntheticSample = () => {
    clear()
    const entries = [
      checkedEntry({ title: '星港回声', device: 'Steam Deck', source: 'Steam', minutes: 840, precision: 'month',
        date: '2026-01', days: 9, note: '仅保存在本页内存的私人手记（导出脱敏分享时会自动剥离）' }, 'sample-1', 'work-' + stamp()),
      checkedEntry({ title: '风与纸帆', device: 'PS5', source: 'PlayStation', minutes: 1260, precision: 'month',
        date: '2026-07', days: 12 }, 'sample-2', 'work-' + stamp()),
      checkedEntry({ title: '冬夜旧电台', device: 'Switch 2', source: 'Nintendo', minutes: 510, precision: 'month',
        date: '2026-12', days: 6 }, 'sample-3', 'work-' + stamp())
    ]
    manual = projectManual(entries, manual.approvals, null)
    changed()
  }

  return {
    client,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    getSummary, wipeAll, loadSyntheticSample,
    exportSanitizedShare: options => verifiedPersonalShare(shareInput(), options)
  }
}
