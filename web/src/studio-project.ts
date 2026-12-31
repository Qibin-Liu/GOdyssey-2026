// 工程和公开分享走两条独立通道。只写出已确认的记录、复核依据和手记，派生的作品表及统计在恢复时重算。
import { platforms } from '../../app/src/evidence.ts'
import type { Decision, Entry, Input } from '../../app/src/manual/model.ts'
import { checkedNotebook, type NotebookContent } from '../../app/src/manual/notebook.ts'
import { personalReport } from '../../app/src/manual/report.ts'
import { normalized, titleIds, type Archive } from './studio-facts.ts'
import { checkedEntry, projectManual, type Manual } from './studio-manual.ts'
import { checkArchive, manualWorkId } from './studio-project-archive.ts'
import { array, check, fields, projectLimit, projectText, projectVersion, ProjectError, unique } from './studio-project-checks.ts'

export type ProjectData = { manual: Manual, archive: Archive, notebook: NotebookContent }
export type ProjectCounts = {
  manualCount: number, sourceCount: number, gameCount: number, reviewCount: number, cards: number, pages: number, links: number
}
export type ProjectPreview = ProjectCounts & { token: string, years: string[], titles: string[], platforms: string[] }

type StoredEntry = Input & { id: string, workId: string, reference?: true }
type ProjectFile = {
  schemaVersion: typeof projectVersion
  entries: StoredEntry[]
  approvals: [string, Decision][]
  archive: Archive
  notebook: NotebookContent
}

export function counts({ manual, archive, notebook }: ProjectData): ProjectCounts {
  return {
    manualCount: manual.entries.length,
    sourceCount: archive.snapshot?.sources.length ?? 0,
    gameCount: manual.works.length,
    reviewCount: manual.entries.filter(e => e.counting === 'review').length,
    cards: archive.psnCards.length + archive.switchCards.length,
    pages: notebook.pages.length,
    links: notebook.links.length
  }
}

function readEntry(entry: StoredEntry, ids: Set<string>, platformWorks: Set<string>) {
  fields(entry, ['id', 'workId', 'title', 'device', 'source', 'precision', 'minutes'], ['date', 'days', 'note', 'status', 'reference'])
  unique(ids, entry.id)
  check(/^m-[a-f0-9]{32}$/.test(entry.id) && typeof entry.workId === 'string' &&
    (manualWorkId.test(entry.workId) || platformWorks.has(entry.workId)))
  projectText(entry.title)
  projectText(entry.device, 80)
  projectText(entry.source, 80)
  if (entry.status !== undefined) projectText(entry.status, 80)
  if (entry.note !== undefined) {
    check(entry.note)
    projectText(entry.note, 2000, true)
  }
  if (entry.date !== undefined) check(typeof entry.date === 'string')
  check(entry.reference === undefined || entry.reference === true)
  const result = checkedEntry(entry, entry.id, entry.workId)
  if (entry.reference) result.counting = 'reference'
  return result
}

// 限制异常文件中大量同名行触发的交叉核对量。常规的多年份、多作品不受按总条数平方的限制。
function checkOverlapCost(entries: Entry[], archive: Archive) {
  const groups = new Map<string, number>()
  const keys = (item: { title: string, workId?: string }) => ['t:' + normalized(item.title), 'w:' + item.workId]
  function add(item: { title: string, workId?: string }, weight: number) {
    for (const key of keys(item)) groups.set(key, (groups.get(key) ?? 0) + weight)
  }
  for (const e of entries) if (e.counting !== 'reference') add(e, 1)
  for (const source of archive.snapshot?.sources ?? []) {
    const shares = new Map<string, number>()
    for (const s of source.timeShares ?? []) if (s.gameId) shares.set(s.gameId, (shares.get(s.gameId) ?? 0) + 1)
    for (const g of source.games) add(g, 1 + (g.play?.length ?? 0) + (shares.get(g.id) ?? 0))
  }
  let cost = 0
  for (const e of entries) if (e.counting !== 'reference') {
    for (const key of keys(e)) cost += groups.get(key) ?? 0
    check(cost <= 1_000_000)
  }
}

export function checkLinks(notebook: NotebookContent, manual: Manual) {
  const works = new Set(manual.works.map(w => w.id))
  for (const links of notebook.links) for (const work of links) check(works.has(work))
}

function validateProject(raw: unknown): ProjectData {
  check(raw && typeof raw === 'object' && !Array.isArray(raw) && 'schemaVersion' in raw)
  check(typeof raw.schemaVersion === 'string')
  check(!raw.schemaVersion.startsWith('share.'), 'share')
  check(raw.schemaVersion.startsWith('studio-project.'))
  check(raw.schemaVersion === projectVersion, 'version')
  fields(raw, ['schemaVersion', 'entries', 'approvals', 'archive', 'notebook'])
  const file = raw as ProjectFile
  const platformWorks = checkArchive(file.archive)
  const ids = new Set<string>()
  array(file.entries, 0, 50_000)
  const entries = file.entries.map(e => readEntry(e, ids, platformWorks))
  array(file.approvals, 0, 100_000)
  const approvals = new Map<string, Decision>()
  for (const approval of file.approvals) {
    array(approval, 2, 2)
    const [key, rule] = approval
    check(typeof key === 'string' && !approvals.has(key) && (rule === 'independent' || rule === 'covered'))
    approvals.set(key, rule)
  }
  checkOverlapCost(entries, file.archive)
  const manual = projectManual(entries, approvals, file.archive.snapshot)
  // 旧的、伪造的、引用其他行的复核依据均不能通过。备查标记以外的计入范围只能由当前证据推导。
  check(manual.approvals.size === approvals.size)
  const notebook = checkedNotebook(file.notebook)
  checkLinks(notebook, manual)
  for (const page of notebook.pages) {
    for (const text of Object.values(page)) projectText(text, 2000, true)
  }
  check(entries.length || file.archive.snapshot || notebook.pages.length, 'empty')
  return { manual, archive: file.archive, notebook }
}

function readData(text: string) {
  check(text.length <= projectLimit && new TextEncoder().encode(text).length <= projectLimit, 'size')
  try {
    const data = validateProject(JSON.parse(text))
    const { manual, archive } = data
    const report = personalReport({ entries: manual.entries, works: manual.works, canUndo: false, version: '' }, {
      ...archive, status: { state: archive.snapshot ? 'ready' : 'empty', failures: [] }
    })
    const years = new Set(report.years.map(y => y.key))
    for (const page of data.notebook.pages) years.add(page.period.slice(0, 4))
    for (const card of archive.psnCards) years.add(String(card.year))
    return { data, years: [...years].sort().reverse() }
  } catch (error) {
    if (error instanceof ProjectError) throw error
    throw new ProjectError('format')
  }
}

export function serializeProject({ manual, archive, notebook }: ProjectData) {
  const file: ProjectFile = {
    schemaVersion: projectVersion,
    entries: manual.entries.map(({ id, workId, title, device, source, precision, minutes, date, days, status, note, counting }) => ({
      id, workId, title, device, source, precision, minutes, date, days, status, note,
      ...(counting === 'reference' && { reference: true })
    })),
    approvals: [...manual.approvals],
    archive: { snapshot: archive.snapshot, psnCards: archive.psnCards, switchCards: archive.switchCards },
    notebook: { pages: notebook.pages, links: notebook.links }
  }
  const text = JSON.stringify(file) + '\n'
  // 下载前也走一次读取检查，避免导出无法继续编辑的工程。
  readData(text)
  return text
}

export async function readProject(file: Blob) {
  check(file.size <= projectLimit, 'size')
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  } catch { throw new ProjectError('format') }
  const plan = readData(text)
  // 未指定平台代号的作品沿用导入时的稳定命名规则，不能把别名强行绑定给另一款游戏。
  for (const source of plan.data.archive.snapshot?.sources ?? []) {
    if (source.platform === 'steam') continue
    const tag = source.platform === 'psn' ? 'psn-xlsx' : source.platform === 'xbox' ? 'xbox-title' : 'nsw-title'
    const games = source.games.filter(g => /^(?:psn-xlsx|xbox-title|nsw-title)-[a-f0-9]{16}$/.test(g.id))
    const hashes = await titleIds(tag, games.map(g => g.title))
    for (const game of games) check(hashes.get(normalized(game.title)) === game.id)
  }
  const { manual, archive } = plan.data
  // 只有回顾卡片的工程也要让人能分辨文件。预览不展开手记正文。
  const names = manual.works.length ? manual.works.map(w => w.title) :
    [...archive.switchCards.map(c => c.title), ...archive.psnCards.flatMap(c => c.frequentTitles ?? [])]
  return {
    ...plan, titles: [...new Set(names)].slice(0, 3),
    platforms: [...new Set(archive.snapshot?.sources.map(s => platforms[s.platform]))]
  }
}
