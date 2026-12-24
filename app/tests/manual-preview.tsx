// 专供隔离浏览器交互测试。刷新清空，不使用浏览器缓存、文件或 Tauri。
import fixture from '../../docs/contracts/example.synthetic.json'
import { start } from '../src/app.tsx'
import { Personal } from '../src/manual/personal.tsx'
import type { Snapshot } from '../src/report.ts'
import type { Client, Conflict, Entry, Request } from '../src/manual/model.ts'
import { example, linked, platform, sample } from './manual-data.ts'
import { monthlyLibrary } from './monthly-data.ts'

const scenario = location.hash.slice(1)
const withPlatform = scenario === 'platform'
const initial: Record<string, Entry[]> = {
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

const client: Client = {
  temporary: true,
  async list() {
    if (scenario === 'delayed') await new Promise(resolve => setTimeout(resolve, 700))
    return response()
  },
  async library() { return withPlatform ? platform : monthlyLibrary(scenario) ??
    { status: { state: 'unbound', failures: [] }, snapshot: null } },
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
