import type { PlatformPreviewPayload } from './platform.ts'
import { gameplaySheetRow } from './xlsx-gameplay.ts'

export type PsnData = Extract<PlatformPreviewPayload, { kind: 'psnGameplay' }>

type Source = '原表行号' | '数据序号'
export type GameplayIssue = {
  message: string
  source: Source
  dates: number[]
  skip: number[]
} & ({ retry: PsnData, note: string } | { retry?: undefined, note?: undefined })

// 再次核对时，后端会从 1 开始重新编号。跳过的行不能让原表或数据序号发生偏移。
const originalPositions = new WeakMap<PsnData['rows'], { source: Source, numbers: number[] }>()

function validIndex(n: unknown, length: number): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= length
}

export function gameplayIssue(error: unknown, data: PsnData): GameplayIssue | undefined {
  if (!error || typeof error !== 'object' || Array.isArray(error) || !Object.hasOwn(error, 'code') ||
      data?.kind !== 'psnGameplay' || !Array.isArray(data.rows) || !data.rows.length) return
  const response = error as Record<string, unknown>
  const { rows } = data
  const previous = originalPositions.get(rows)
  const source = previous?.source ?? (gameplaySheetRow(rows[0]) === undefined ? '数据序号' : '原表行号')
  const position = (index: number) =>
    previous?.numbers[index] ?? gameplaySheetRow(rows[index]) ?? index + 1
  if (response.code === 'gameplayDate') {
    if (!validIndex(response.row, rows.length)) return
    const n = position(response.row - 1)
    const where = source === '原表行号' ? '原表第 ' + n + ' 行' : '第 ' + n + ' 条数据'
    return {
      source, dates: [], skip: [],
      message: 'Gameplay Online ' + where + '的游玩日期无效。请在本机副本中核对日期，范围为 1994 年至今天。' +
        '可用 YYYY-MM-DD 或 YYYY/MM/DD，带时刻可用 YYYY-MM-DD HH:mm:ss 或含时区的 ISO 8601 格式。修正后重新选择文件。'
    }
  }
  if (response.code !== 'gameplayReview') return
  const { dates, skip } = response
  if (!Array.isArray(dates) || !Array.isArray(skip)) return
  const count = dates.length + skip.length
  if (!count || count > rows.length) return

  // 先验证完整的两个列表，再准备候选数据。无效、重复或同时出现在两组的序号一律拒绝。
  const action = new Uint8Array(rows.length)
  for (const [list, code] of [[dates, 1], [skip, 2]] as const) {
    for (const n of list) {
      if (!validIndex(n, rows.length) || action[n - 1]) return
      action[n - 1] = code
    }
  }

  const keep: PsnData['rows'] = []
  const numbers: number[] = []
  const dateRows: number[] = []
  const skipRows: number[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!row || typeof row !== 'object' || Array.isArray(row)) return
    const n = position(i)
    if (action[i] === 2) {
      skipRows.push(n)
      continue
    }
    numbers.push(n)
    if (action[i] === 1) {
      dateRows.push(n)
      keep.push({ ...row, durationSeconds: null })
    } else {
      keep.push(row)
    }
  }

  const detail = { source, dates: dateRows, skip: skipRows }
  if (!keep.length) {
    return {
      ...detail,
      message: '全部 ' + skipRows.length + ' 条记录都与档案中的同日记录冲突。跳过后没有可预览的数据，请核对副本后重选。'
    }
  }
  originalPositions.set(keep, { source, numbers })
  const changes = [
    dateRows.length && dateRows.length + ' 条只记日期',
    skipRows.length && '跳过 ' + skipRows.length + ' 条与已存记录冲突的数据'
  ].filter(Boolean).join('，')
  return {
    ...detail,
    message: '共 ' + rows.length + ' 条记录，其中 ' + count + ' 条需要核对。重新预览不会改动原文件或个人档案。',
    retry: { ...data, rows: keep },
    note: '已按你的选择重新预览。' + changes + '，其余 ' + (rows.length - count) + ' 条保持原样。'
  }
}

// 只压缩真正连续的位置。原表中的空行或已跳过的记录不会被包括在范围中。
export function gameplayRanges(numbers: readonly number[]) {
  const ranges: string[] = []
  for (let i = 0; i < numbers.length; i++) {
    const start = numbers[i]
    while (i + 1 < numbers.length && numbers[i + 1] === numbers[i] + 1) i++
    ranges.push(numbers[i] === start ? String(start) : start + '–' + numbers[i])
  }
  return ranges
}
