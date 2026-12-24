// 独立于 ManualList.version。还原点只能来自本次已核对的元数据。
export const slotNames = {
  autoA: '自动副本 A',
  autoB: '自动副本 B',
  saved: '固定还原点',
  beforeRestore: '恢复前副本',
  beforeReturn: '回退前副本'
} as const
export type Slot = keyof typeof slotNames
export const primaryNames = {
  ready: '主库正常', empty: '主库尚未建立', missing: '主库丢失', damaged: '主库损坏', behind: '主库版本待核对'
} as const
export const automaticNames = {
  current: '自动副本已同步', empty: '暂无自动副本', outdated: '自动副本落后',
  recoverable: '有可用自动副本', unavailable: '自动副本不可用'
} as const
export type ArchivePoint = {
  slot: Slot, revision: string, entries: number, canUndo: boolean, modifiedAt: string
}
export type ArchiveStatus = {
  version: string, primary: keyof typeof primaryNames, automatic: keyof typeof automaticNames,
  revision: string | null, entries: number | null, points: ArchivePoint[], unusable: Slot[]
}
type Pin = { expectedVersion: string }
type Restore = Pin & { slot: Slot, confirm: true }
export type ArchiveClient = {
  status: () => Promise<unknown>,
  backup: (input: Pin) => Promise<unknown>,
  restore: (input: Restore) => Promise<unknown>
}
export type Selection = { version: string } & ({ kind: 'save' } | { kind: 'restore', slot: Slot })

function hasFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k))
}
const revision = (n: unknown) => typeof n === 'string' && /^(0|[1-9]\d*)$/.test(n)
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const slot = (value: unknown): value is Slot => typeof value === 'string' && Object.hasOwn(slotNames, value)
function point(value: unknown): value is ArchivePoint {
  if (!hasFields(value, ['slot', 'revision', 'entries', 'canUndo', 'modifiedAt'])) return false
  const at = value.modifiedAt
  return slot(value.slot) && revision(value.revision) && count(value.entries) && typeof value.canUndo === 'boolean' &&
    typeof at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(at) &&
    Number.isFinite(Date.parse(at)) && new Date(at).toISOString().slice(0, 19) === at.slice(0, 19)
}

export function checkedArchive(value: unknown): ArchiveStatus {
  if (!hasFields(value, ['version', 'primary', 'automatic', 'revision', 'entries', 'points', 'unusable']) ||
      typeof value.version !== 'string' || !/^[0-9a-f]{64}$/i.test(value.version) ||
      typeof value.primary !== 'string' || !Object.hasOwn(primaryNames, value.primary) ||
      typeof value.automatic !== 'string' || !Object.hasOwn(automaticNames, value.automatic) ||
      !Array.isArray(value.points) || !Array.isArray(value.unusable) ||
      value.points.length + value.unusable.length > 5 || !value.points.every(point) || !value.unusable.every(slot)) {
    throw new Error('无法核验还原点状态')
  }
  const seen = [...value.points.map(p => p.slot), ...value.unusable]
  const readable = value.primary === 'ready' || value.primary === 'behind'
  if (new Set(seen).size !== seen.length ||
      (readable ? !count(value.entries) || !revision(value.revision) : value.entries !== null || value.revision !== null) ||
      (value.primary === 'empty' && seen.length)) throw new Error('还原点状态不一致')
  return value as ArchiveStatus
}

export function blocked(status?: ArchiveStatus) {
  return status?.primary === 'behind' || status?.primary === 'missing' || status?.primary === 'damaged'
}
export function canPin(status: ArchiveStatus) {
  return status.primary === 'ready' && !status.unusable.includes('saved')
}
export function pointFor(status: ArchiveStatus, key: Slot) {
  if (!slot(key) || status.unusable.includes(key)) return undefined
  return status.points.find(p => p.slot === key)
}
export function orderedPoints(status: ArchiveStatus) {
  // 自动副本交替发布。按十进制字符串比较，不将大修订号截断成 JS 浮点数。
  const order = { saved: 0, beforeRestore: 1, beforeReturn: 2, autoA: 3, autoB: 3 }
  return status.points.filter(p => !status.unusable.includes(p.slot)).sort((a, b) =>
    order[a.slot] - order[b.slot] || b.revision.length - a.revision.length ||
    (a.revision === b.revision ? 0 : a.revision < b.revision ? 1 : -1))
}
export function primarySummary(status: ArchiveStatus) {
  return [primaryNames[status.primary], status.revision === null ? undefined : '修订 ' + status.revision,
    status.entries === null ? '条数未知' : status.entries + ' 条'].filter(Boolean).join(' · ')
}
export function primaryHint(status: ArchiveStatus) {
  switch (status.primary) {
    case 'behind': return '主库可能落后，或与同修订副本内容不同。已暂停补录和固定还原点，请比较各还原点的版本。'
    case 'missing': return '找不到当前手填主库。请先核对可用副本，不必新建记录。'
    case 'damaged': return '当前手填主库无法读取。恢复时会保留损坏原件。'
    case 'empty': return '还没有建立手填档案。'
    default: return ''
  }
}
export function automaticHint(status: ArchiveStatus) {
  switch (status.automatic) {
    case 'current': return '至少一份自动副本与主库一致。'
    case 'empty': return '首次保存手填记录后开始自动备份。'
    case 'outdated': return '自动副本只保留了较早的内容。请核对修订号，也可另存固定还原点。'
    case 'recoverable': return '已核验可用副本，请核对内容范围后再恢复。'
    case 'unavailable': return status.primary === 'ready' ?
      '主库仍可补录。当前没有可用的自动副本，请检查下方还原点。' : '没有可用的自动副本。'
  }
}
export function commandError(error: unknown) {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : ''
}
export function archiveMessage(error: unknown, kind: Selection['kind']) {
  switch (commandError(error)) {
    case 'versionConflict': return '版本已变化，本次确认已失效。请核对最新状态，重新选择并确认。'
    case 'notFound': return '所选还原点已不可用。请重新选择并确认。'
    case 'forbidden':
    case 'unbound': return '当前档案不可用，请关闭后重新打开。'
    case 'invalidInput': return '请求未通过校验。请重新选择并确认。'
    default: return kind === 'restore'
      ? '无法确认恢复结果。请保留原件，核对最新状态和记录后再决定是否恢复。'
      : '无法确认固定还原点的保存结果。此前成功的手填操作仍然有效，请先核对最新状态。'
  }
}

// 只在用户二次确认后调用。构造严格的顶层载荷，不转发任意对象或表单字段。
export async function commitArchive(client: ArchiveClient, status: ArchiveStatus, choice: Selection) {
  const expectedVersion = status.version
  if (choice.version !== expectedVersion) throw { code: 'versionConflict' }
  if (choice.kind === 'save') {
    if (!canPin(status)) throw { code: 'unavailable' }
    const result = checkedArchive(await client.backup({ expectedVersion }))
    const saved = pointFor(result, 'saved')
    // 旧固定副本仍在，不代表这次已保存。先核对确认页看到的内容范围。
    if (result.primary !== 'ready' || !saved || saved.revision !== status.revision ||
        saved.entries !== status.entries) throw { code: 'unavailable' }
    return result
  }
  const selected = choice.kind === 'restore' && pointFor(status, choice.slot)
  if (!selected) throw { code: 'notFound' }
  const result = checkedArchive(await client.restore({ expectedVersion, slot: choice.slot, confirm: true }))
  if (result.primary !== 'ready' || result.version === expectedVersion ||
      result.entries !== selected.entries) throw { code: 'unavailable' }
  return result
}
