// 与 docs/backend/manual-ipc.md 对齐。只在显式进入个人视图后持有这些内容。
import type { Snapshot } from '../report.ts'
import type { ProfileClient } from './profile.ts'
import type { NotebookClient } from './notebook.ts'
import type { ArchiveClient } from './archive.ts'
import type { LocalAnnualCard, LocalSwitchCard, PlatformClient } from './platform.ts'

export type Precision = 'day' | 'month' | 'lifetime'
export type Input = {
  title: string, device: string, source: string, minutes: number | null, precision: Precision,
  date?: string, days?: number, status?: string, note?: string, workId?: string
}
export type Conflict = {
  kind: 'possibleDuplicate' | 'samePeriod' | 'dayMonth' | 'lifetime' | 'platform',
  entryId?: string, sourceId?: string, gameId?: string
}
export type Decision = 'independent' | 'covered' | 'reference'
export type Overlap = { code: 'overlap', token: string, choices: Decision[], conflicts: Conflict[] }
type Confirmation = { token: string, decision: Decision }
export type Action =
  | { action: 'create', entry: Input, confirm?: Confirmation }
  | { action: 'update', id: string, entry: Input, confirm?: Confirmation }
  | { action: 'delete', id: string }
  | { action: 'undo' }
export type Request = Action & { requestId: string, expectedVersion: string }
export type Entry = Input & {
  id: string, workId: string, counting: 'include' | 'reference' | 'review',
  includeLifetime: boolean, conflicts: Conflict[]
}
export type Work = {
  id: string, title: string,
  platformGames: Array<{ sourceId: string, gameId: string, platform: string }>
}
export type ManualList = { version: string, canUndo: boolean, entries: Entry[], works: Work[] }
export type Library = {
  psnCards?: LocalAnnualCard[],
  psnCardsUnavailable?: boolean,
  switchCards?: LocalSwitchCard[],
  switchCardsUnavailable?: boolean,
  status: {
    state: 'unbound' | 'empty' | 'ready' | 'stale' | 'recovery' | 'unavailable',
    failures: Array<{ sourceId?: string, reason: string }>
  },
  snapshot: Snapshot | null
}
export type Client = {
  temporary?: boolean,
  notebook?: NotebookClient,
  profile?: ProfileClient,
  archive?: ArchiveClient,
  platform?: PlatformClient,
  list: () => Promise<ManualList>,
  library: () => Promise<Library>,
  apply: (request: Request) => Promise<ManualList>
}

export const choiceNames = {
  independent: '确认时长互不重叠', covered: '累计已包含明细', reference: '仅留作备查'
}
export const conflictNames = {
  possibleDuplicate: '作品或记录可能重复', samePeriod: '同一期间已有记录',
  dayMonth: '按日与按月记录交叉', lifetime: '累计与其他记录可能重叠', platform: '与平台记录可能重叠'
}
export const precisionNames = { month: '按月', day: '按日', lifetime: '仅累计' }
export const countNames = { include: '已计入', reference: '仅备查', review: '待核对' }

export function stamp() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

export { formatTime } from '../metric-text.ts'

export function period(input: Input) {
  return input.precision === 'lifetime' ? '仅累计' : input.date!
}

export type Draft = {
  title: string, device: string, source: string, hours: string, minutes: string, unknownTime: boolean,
  precision: Precision, month: string, day: string, days: string, status: string, note: string, workId: string
}
export function localMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function makeDraft(month = localMonth(), entry?: Entry): Draft {
  return {
    title: entry?.title ?? '', device: entry?.device ?? '', source: entry?.source ?? '',
    hours: entry?.minutes != null ? String(Math.floor(entry.minutes / 60)) : '',
    minutes: entry?.minutes != null ? String(entry.minutes % 60) : '',
    unknownTime: entry?.minutes === null,
    precision: entry?.precision ?? 'month', month: entry?.date?.slice(0, 7) ?? month,
    day: entry?.precision === 'day' ? entry.date! : '', days: entry?.days?.toString() ?? '',
    status: entry?.status ?? '', note: entry?.note ?? '', workId: entry?.workId ?? ''
  }
}

export function monthDays(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return 0
  const [y, m] = month.split('-').map(Number)
  if (!y) return 0
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
}

type Problem = { field: keyof Draft, message: string }
const integer = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value))

export function validate(d: Draft): Input | Problem {
  const title = d.title.trim(), device = d.device.trim(), source = d.source.trim()
  const note = d.note.trim(), status = d.status.trim()
  for (const [field, value, label, max, required] of [
    ['title', title, '游戏名', 200, true], ['device', device, '设备', 80, true],
    ['source', source, '来源', 80, true], ['status', status, '游戏状态', 80, false],
    ['note', note, '备注', 2000, false]
  ] as const) {
    if (required && !value) return { field, message: '请填写' + label }
    if (Array.from(value).length > max) return { field, message: `${label}最多 ${max} 个字符` }
    const checked = field === 'note' ? value.replace(/[\n\r\t]/g, '') : value
    if (/\p{Cc}/u.test(checked)) return { field, message: `请移除${label}中的控制字符` }
  }
  const { precision } = d
  const date = precision === 'day' ? d.day : precision === 'month' ? d.month : undefined
  const max = monthDays(d.month)
  if (precision === 'month' && !max) return { field: 'month', message: '请选择有效月份' }
  if (precision === 'day' && (!/^\d{4}-\d{2}-\d{2}$/.test(d.day) ||
      +d.day.slice(-2) < 1 || +d.day.slice(-2) > monthDays(d.day.slice(0, 7)))) {
    return { field: 'day', message: '请选择有效日期' }
  }
  let minutes: number | null = null
  if (d.unknownTime) {
    if (precision === 'lifetime') return { field: 'hours', message: '仅累计须填写已知时长' }
  } else {
    if (!d.hours && !d.minutes) return { field: 'hours', message: precision === 'lifetime'
      ? '仅累计须填写已知时长，已知为零可填 0' : '请填写时长或选择「时长未知」，已知为零可填 0' }
    if (d.hours && !integer(d.hours)) return { field: 'hours', message: '小时须为非负整数' }
    if (d.minutes && (!integer(d.minutes) || +d.minutes > 59)) {
      return { field: 'minutes', message: '分钟须为 0 到 59 的整数' }
    }
    minutes = +d.hours * 60 + +d.minutes
    if (!Number.isSafeInteger(minutes * 60)) return { field: 'hours', message: '时长过大，请核对' }
  }
  const given = precision === 'month' && d.days !== ''
  const min = minutes === 0 ? 0 : 1
  if (given && (!integer(d.days) || +d.days > max || +d.days < min)) {
    return { field: 'days', message: `本月游玩天数须为 ${min} 到 ${max} 的整数` }
  }
  return {
    title, device, source, minutes, precision, ...(date && { date }), ...(given && { days: +d.days }),
    ...(note && { note }), ...(status && { status }), ...(d.workId && { workId: d.workId })
  }
}
