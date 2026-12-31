import { commandError } from './archive.ts'
import { formatTime } from '../metric-text.ts'
import type { PlatformKind } from './platform.ts'

type ReceiptChange = {
  title: string, added: boolean, month: string | null,
  beforeSeconds: number | null, afterSeconds: number | null
}
export type ImportReceipt = {
  platform: PlatformKind, channelLabel: string, newGames: number, updatedGames: number,
  addedPeriods: number, updatedPeriods: number, addedUnlocks: number, updatedUnlocks: number,
  addedShares: number, addedEntries: number, changedCards: number | null, overlapHints: number,
  changes: ReceiptChange[]
}
export type LastImport = { token: string, receipt: ImportReceipt }
export type TransferPreview = {
  version: string, createdAt: string, bytes: number, entries: number,
  sources: number, games: number, points: number, pages: number, links: number
}
export type ProfileClient = {
  last: () => Promise<LastImport | null>
  undo: (token: string) => Promise<void>
  export: (expectedVersion: string) => Promise<TransferPreview>
  inspect: () => Promise<TransferPreview>
  receive: (expectedVersion: string) => Promise<TransferPreview>
}

const count = (n: number) => Number.isSafeInteger(n) && n >= 0
export function checkedTransfer(item: TransferPreview) {
  if (!item || typeof item.version !== 'string' || !/^[0-9a-f]{64}$/.test(item.version) ||
      typeof item.createdAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(item.createdAt) ||
      !Number.isFinite(Date.parse(item.createdAt)) || new Date(item.createdAt).toISOString().replace('.000', '') !== item.createdAt ||
      ![item.bytes, item.entries, item.sources, item.games, item.points, item.pages, item.links].every(count) ||
      !item.bytes || item.bytes > 128 * 1024 * 1024 || item.points > 5 || item.pages > 2048 || item.links > 4096) {
    throw new Error('invalid transfer summary')
  }
  return item
}

export function changeDescription(row: ReceiptChange) {
  if (row.month) return row.month + ' · 新增月卡'
  const action = row.added ? '新增' : '更新'
  if (row.afterSeconds === null || row.afterSeconds === row.beforeSeconds) return action
  const prev = row.beforeSeconds === null ? '' : formatTime(row.beforeSeconds) + ' → '
  return action + ' · 生涯 ' + prev + formatTime(row.afterSeconds)
}

export function receiptFacts(r: ImportReceipt) {
  const fields: [string, number | null][] = [
    ['新增作品', r.newGames], ['更新作品', r.updatedGames], ['新增月卡', r.addedEntries],
    ['新增游玩记录', r.addedPeriods], ['更新游玩记录', r.updatedPeriods],
    ['新增解锁', r.addedUnlocks], ['更新解锁', r.updatedUnlocks],
    ['新增占比', r.addedShares], ['有变动的补充卡', r.changedCards]
  ]
  return fields.filter((item): item is [string, number] => item[1] !== null && item[1] > 0)
}

export function profileMessage(error: unknown, undo = false) {
  switch (commandError(error)) {
    case 'transferExists': return '已有 GOdyssey.transfer。请先把旧文件移到自己的安全目录，再导出新副本。'
    case 'transferTooLarge': return '迁移文件超过 128 MiB。请保留原档案和备份，暂时无法在这里接收或导出。'
    case 'transferDamaged': return '文件不完整或格式不匹配。请重新从原设备导出，完整复制后再核对。'
    case 'profileExists': return '这里已经建立过档案。请使用新解压的空白程序目录，防止覆盖原记录。'
    case 'versionConflict': return '档案或迁移文件已变化，或还有待确认的导入。请先重新核对。'
    case 'nothingToUndo': return '该批次已撤回或回执已失效。请重新读取。'
    default: return undo ? '未能确认撤回结果，请先重读档案核对记录。'
      : '无法核对完整档案。请保留原件，确认本机目录可写、空间充足，检查备份与恢复状态。'
  }
}
