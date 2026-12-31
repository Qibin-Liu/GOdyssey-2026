// Studio 的编辑、预览、撤回和账号核对均在本标签页内存中。仅主动下载时生成文件。
import { connectionId } from '../../app/src/manual/connection.ts'
import { stamp, type Client, type Decision, type ManualList, type Request } from '../../app/src/manual/model.ts'
import { checkedNotebook, type NotebookContent } from '../../app/src/manual/notebook.ts'
import type { PlatformClient, PlatformPreview } from '../../app/src/manual/platform.ts'
import { planMemoryArchive } from '../../app/src/manual/replay-memory.ts'
import { shareScopes, verifiedPersonalShare, type ShareInput, type ShareSelectionOptions } from '../projector/redact.ts'
import type { ShareReportV1 } from '../contracts/share-report.v1.ts'
import { invalid, same, type Archive } from './studio-facts.ts'
import { connected, planImport } from './studio-import.ts'
import { checkedEntry, editManual, linkGames, projectManual, type Manual } from './studio-manual.ts'
import { checkLinks, counts, readProject, serializeProject, type ProjectCounts, type ProjectData, type ProjectPreview } from './studio-project.ts'
import { check } from './studio-project-checks.ts'
import { importReceipt, type ImportReceipt } from './studio-receipt.ts'

export type StudioSummary = ProjectCounts & {
  epoch: number
  sample: boolean
  dirty: boolean
  lastImport?: ImportReceipt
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
  exportProject: () => string
  previewProject: (file: Blob) => Promise<ProjectPreview>
  discardProject: () => void
  restoreProject: (token: string) => void
  undoImport: (token: string) => void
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
type ManualUndo = { manual: Manual, links?: string[][] }

const emptyArchive = (): Archive => ({ snapshot: null, psnCards: [], switchCards: [] })
const emptyManual = (): Manual => ({ entries: [], works: [], approvals: new Map() })

export function createBrowserStudioClient(): BrowserStudioController {
  let epoch = 1
  let versionNum = 0
  let previewSequence = 0
  let manual = emptyManual()
  let archive = emptyArchive()
  let notebook: NotebookContent = { pages: [], links: [] }
  let notebookVersion = 0
  let sample = false
  let dirty = false
  let opening = 0
  let pendingProject: { token: string, data: ProjectData } | undefined
  let lastImport: ImportReceipt | undefined
  let beforeImport: (ProjectData & { undoFrame?: ManualUndo, owners: Map<string, string>, dirty: boolean }) | undefined
  let undoFrame: ManualUndo | undefined
  let pendingOverlap: { epoch: number, body: string, token: string, choices: Decision[] } | undefined
  let staged: Staged | undefined
  const receipts = new Map<string, string>()
  const owners = new Map<string, string>()
  const listeners = new Set<() => void>()

  const project = (): ProjectData => ({ manual, archive, notebook })
  const hasData = () => !!(manual.entries.length || archive.snapshot || notebook.pages.length)
  const notebookRevision = () => 'studio-e' + epoch + '-n' + notebookVersion
  const readNotebook = () => ({ ...structuredClone(notebook), revision: notebookRevision() })
  const discardProject = () => { opening++; pendingProject = undefined }
  const forgetImport = () => { lastImport = beforeImport = undefined }
  const editable = () => { if (sample) throw { code: 'forbidden' } }
  const notify = () => {
    for (const fn of listeners) fn()
  }
  // 清空或切换示例后，本轮的 v0 不能再接受上一轮尚未提交的手填、删除或撤销。
  const version = () => 'studio-e' + epoch + '-v' + versionNum
  const currentList = (): ManualList => ({
    version: version(), canUndo: !!undoFrame,
    entries: structuredClone(manual.entries), works: structuredClone(manual.works)
  })
  const changed = (kind: 'manual' | 'notebook' | 'import') => {
    if (kind !== 'notebook') versionNum++
    else previewSequence++
    if (kind !== 'import') forgetImport()
    discardProject()
    dirty = hasData()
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
      editable()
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
      editable()
      const plan = staged
      if (!plan || plan.epoch !== epoch || plan.preview.previewToken !== previewToken) throw { code: 'stalePreview' }
      if (plan.version !== versionNum || expectedManualVersion !== version()) throw { code: 'versionConflict' }
      staged = undefined
      lastImport = importReceipt(project(), plan, plan.preview)
      beforeImport = undefined
      if (!plan.preview.summary.unchanged) {
        // 不再解析原始载荷。快照、卡片、作品关联和手填复核状态一起生效，只发一次更新通知。
        beforeImport = { ...project(), owners: new Map(owners), undoFrame, dirty }
        archive = plan.archive
        manual = plan.manual
        if (plan.owner) owners.set(plan.preview.sourceId, plan.owner)
        if (plan.preview.replay) undoFrame = undefined
        changed('import')
      } else notify()
      return { list: currentList(), sources: connected(archive.snapshot) }
    }
  }

  const client: Client = {
    temporary: true,
    platform: platformClient,
    notebook: {
      async read() { return readNotebook() },
      async save(revision, content) {
        editable()
        if (notebookRevision() !== revision) throw { code: 'versionConflict' }
        const next = checkedNotebook(content)
        checkLinks(next, manual)
        if (undoFrame?.links && !same(next.links, notebook.links)) undoFrame = { manual: undoFrame.manual }
        notebook = next
        notebookVersion++
        changed('notebook')
        return readNotebook()
      }
    },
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
      editable()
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
        undoFrame = { manual }
        manual = next
      } else if (req.action === 'delete') {
        const remaining = manual.entries.filter(e => e.id !== req.id)
        if (remaining.length === manual.entries.length) throw { code: 'notFound' }
        const next = projectManual(remaining, manual.approvals, snapshot)
        undoFrame = { manual }
        manual = next
      } else if (req.action === 'undo') {
        if (!undoFrame) throw { code: 'nothingToUndo' }
        // 撤销只回退手填，必须与最新平台证据重新比对。
        manual = projectManual(undoFrame.manual.entries, undoFrame.manual.approvals, snapshot)
        if (undoFrame.links) {
          notebook = { ...notebook, links: undoFrame.links }
          notebookVersion++
        }
        undoFrame = undefined
      } else invalid('action')
      // 删掉某作品的最后一条记录后，归组中不能留下无法解析的作品引用。
      if (notebook.links.length) {
        const works = new Set(manual.works.map(w => w.id))
        const links = notebook.links.map(group => group.filter(id => works.has(id))).filter(group => group.length > 1)
        if (links.length !== notebook.links.length || links.some((g, i) => g.length !== notebook.links[i].length)) {
          if (undoFrame) undoFrame.links = notebook.links
          notebook = { ...notebook, links }
          notebookVersion++
        }
      }
      receipts.set(req.requestId, serialized)
      changed('manual')
      return currentList()
    }
  }

  const shareInput = (): ShareInput => ({ list: currentList(), snapshot: archive.snapshot ?? undefined, mode: 'personal' })
  const getSummary = (): StudioSummary => {
    const scopesByYear = shareScopes(shareInput())
    return {
      epoch, sample, dirty, lastImport: structuredClone(lastImport), ...counts(project()),
      availableYears: [...scopesByYear.keys()].sort().reverse(),
      titlesByYear: new Map([...scopesByYear].map(([year, scope]) => [year, scope.titles])),
      scopesByYear
    }
  }

  const clear = () => {
    epoch++
    versionNum = 0
    sample = dirty = false
    notebook = { pages: [], links: [] }
    notebookVersion = 0
    discardProject()
    forgetImport()
    manual = emptyManual()
    archive = emptyArchive()
    undoFrame = pendingOverlap = staged = undefined
    receipts.clear()
    owners.clear()
  }
  const wipeAll = () => { clear(); notify() }

  const loadSyntheticSample = () => {
    check(!hasData(), 'stale')
    clear()
    sample = true
    const entries = [
      checkedEntry({ title: '星港回声', device: 'Steam Deck', source: 'Steam', minutes: 840, precision: 'month',
        date: '2026-01', days: 9, note: '仅保存在本页内存的私人手记（导出脱敏分享时会自动剥离）' }, 'sample-1', 'work-' + stamp()),
      checkedEntry({ title: '风与纸帆', device: 'PS5', source: 'PlayStation', minutes: 1260, precision: 'month',
        date: '2026-07', days: 12 }, 'sample-2', 'work-' + stamp()),
      checkedEntry({ title: '冬夜旧电台', device: 'Switch 2', source: 'Nintendo', minutes: 510, precision: 'month',
        date: '2026-12', days: 6 }, 'sample-3', 'work-' + stamp())
    ]
    manual = projectManual(entries, manual.approvals, null)
    notify()
  }

  return {
    client,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    getSummary, wipeAll, loadSyntheticSample,
    exportProject() {
      check(!sample, 'sample')
      return serializeProject(project())
    },
    async previewProject(file) {
      check(!sample, 'sample')
      discardProject()
      const attempt = opening
      const { data, years, titles, platforms } = await readProject(file)
      check(attempt === opening, 'stale')
      const token = stamp()
      pendingProject = { token, data }
      return { token, years, titles, platforms, ...counts(data) }
    },
    discardProject,
    restoreProject(token) {
      check(pendingProject && pendingProject.token === token, 'stale')
      const data = pendingProject.data
      clear()
      manual = data.manual
      archive = data.archive
      notebook = data.notebook
      notify()
    },
    undoImport(token) {
      check(beforeImport && lastImport?.token === token, 'stale')
      const previous = beforeImport
      clear()
      manual = previous.manual
      archive = previous.archive
      notebook = previous.notebook
      undoFrame = previous.undoFrame
      dirty = previous.dirty
      for (const [id, owner] of previous.owners) owners.set(id, owner)
      notify()
    },
    exportSanitizedShare: options => verifiedPersonalShare(shareInput(), options)
  }
}
