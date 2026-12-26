import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { gameplayIssue, gameplayRanges, type PsnData } from '../src/manual/psn-review.ts'
import {
  buildSyntheticXlsx, gameplaySheetRow, parseGameplayOnlineCsv, parseGameplayOnlineXlsx,
  parseSimpleCsv, XlsxDurationChoice
} from '../src/manual/xlsx-gameplay.ts'

const review = (dates: number[], skip: number[]) => ({ code: 'gameplayReview', dates, skip })
const invalidDate = (row: number) => ({ code: 'gameplayDate', row })

function sample(): PsnData {
  return {
    kind: 'psnGameplay', slot: 5, ignoredSheets: ['SYNTHETIC_PRIVATE_TAB'],
    rows: [
      { title: 'SYNTHETIC_PRIVATE_A', playedAt: '2024-02-02', durationSeconds: 80, totalSessions: 2 },
      { title: 'SYNTHETIC_PRIVATE_B', playedAt: '2024-02-03', durationSeconds: 920 },
      { title: 'SYNTHETIC_PRIVATE_C', playedAt: '2024-02-04', durationSeconds: null },
      { title: 'SYNTHETIC_PRIVATE_D', playedAt: '2024-02-05', durationSeconds: 0 },
      { title: 'SYNTHETIC_PRIVATE_E', playedAt: '2024-02-06', durationSeconds: 160 }
    ]
  }
}

async function sheet(numeric: boolean) {
  return buildSyntheticXlsx([
    { name: 'SYNTHETIC_PRIVATE_TAB', rows: [['unused']] },
    { name: 'Gameplay Online', rows: [
      ['Synthetic header'], [], ['Name', 'Date Of Play', 'Session Duration', 'Total Session'],
      ['SYNTHETIC_PRIVATE_A', '2024-02-02', numeric ? '2' : '00:02:00', '3'],
      [], [], ['SYNTHETIC_PRIVATE_B', '2024-02-03', '00:03:00', '1'],
      [], ['SYNTHETIC_PRIVATE_C', '2024-02-04', '00:04:00', '1']
    ] }
  ])
}

describe('PSN 二次核对只按宿主明确返回的记录序号准备候选数据', () => {
  it('Excel 单位确认后仍定位真实原表行号，不把任何行号字段发往 IPC', async () => {
    const original = await sheet(true)
    const choice = await parseGameplayOnlineXlsx(original).catch(error => error as unknown)
    assert.ok(choice instanceof XlsxDurationChoice)
    for (const numericUnit of ['minutes', 'unknown'] as const) {
      const data: PsnData = { kind: 'psnGameplay', ...choice.resolve({ numericUnit }) }
      assert.deepEqual(data.rows.map(gameplaySheetRow), [4, 7, 9])
      assert.deepEqual(Object.keys(data.rows[0]).sort(), ['durationSeconds', 'playedAt', 'title', 'totalSessions'])
      const result = gameplayIssue(review([3, 1], [2]), data)
      assert.ok(result?.retry)
      assert.equal(result.source, '原表行号')
      assert.deepEqual(result.dates, [4, 9])
      assert.deepEqual(result.skip, [7])
      assert.equal(result.retry.rows.length, 2)
      assert.equal(result.retry.rows[0].totalSessions, 3)
      assert.deepEqual(result.retry.rows.map(r => r.durationSeconds), [null, null])
      assert.deepEqual(JSON.parse(JSON.stringify(result.retry)), {
        ...data, rows: [{ ...data.rows[0], durationSeconds: null }, { ...data.rows[2], durationSeconds: null }]
      })
      assert.match(gameplayIssue(invalidDate(2), result.retry)!.message, /原表第 9 行/)
    }
  })

  it('Excel 直接解析后日期错误定位原表，展示兼容的日期和时刻格式，不回显原文', async () => {
    const data: PsnData = { kind: 'psnGameplay', ...await parseGameplayOnlineXlsx(await sheet(false)) }
    const issue = gameplayIssue({ ...invalidDate(2), message: 'SYNTHETIC_PRIVATE_ERROR' }, data)
    assert.ok(issue)
    assert.match(issue.message, /Gameplay Online 原表第 7 行/)
    assert.match(issue.message, /YYYY-MM-DD/)
    assert.match(issue.message, /YYYY\/MM\/DD/)
    assert.match(issue.message, /HH:mm/)
    assert.doesNotMatch(issue.message, /PRIVATE|2024-02/)
    assert.equal(issue.retry, undefined)
    assert.equal(issue.note, undefined)
  })

  it('CSV 和 JSON 不冒充工作表，跳过记录后仍按原始数据序号核对', () => {
    const csv: PsnData = {
      kind: 'psnGameplay',
      ...parseGameplayOnlineCsv(parseSimpleCsv(
        'Name,Date,Seconds\nA,2024-02-01,0\n\nB,2024-02-02,120\nC,2024-02-03,180'
      ))
    }
    for (const data of [csv, sample()]) {
      const first = gameplayIssue(review([3], [1]), data)
      assert.ok(first?.retry)
      assert.equal(first.source, '数据序号')
      assert.deepEqual(first.dates, [3])
      assert.deepEqual(first.skip, [1])
      const second = gameplayIssue(review([2], [1]), first.retry)
      assert.ok(second?.retry)
      assert.deepEqual(second.dates, [3])
      assert.deepEqual(second.skip, [2])
      assert.match(gameplayIssue(invalidDate(1), second.retry)!.message, /第 3 条数据/)
    }
  })

  it('仅调整指定行，保留 slot、日期、独立零值、未知、总会话数与其余输入，原始数据冻结后仍可处理', () => {
    const data = sample()
    const before = structuredClone(data)
    data.rows.forEach(row => Object.freeze(row))
    Object.freeze(data.rows)
    Object.freeze(data)
    const result = gameplayIssue(review([1, 3], [2]), data)
    assert.ok(result?.retry)
    assert.deepEqual(data, before)
    assert.deepEqual(result.retry, {
      ...before, rows: [{ ...before.rows[0], durationSeconds: null }, ...before.rows.slice(2)]
    })
    assert.equal(result.retry.rows[2].durationSeconds, 0)
    assert.match(result.note, /2 条只记日期/)
    assert.match(result.note, /跳过 1 条/)
    assert.match(result.note, /其余 2 条/)
    assert.doesNotMatch(result.message + result.note, /SYNTHETIC|2024-02/)
  })

  it('整批冲突不给空重试，只有部分跳过时其余原样保留', () => {
    const data = sample()
    const all = gameplayIssue(review([], [5, 2, 1, 3, 4]), data)
    assert.ok(all)
    assert.match(all.message, /全部 5 条/)
    assert.deepEqual(all.skip, [1, 2, 3, 4, 5])
    assert.equal(all.retry, undefined)
    assert.equal(all.note, undefined)
    const part = gameplayIssue(review([], [2]), data)
    assert.ok(part?.retry)
    assert.deepEqual(part.retry.rows, data.rows.filter((_, i) => i !== 1))
    assert.doesNotMatch(part.note, /只记日期/)
    const datesOnly = gameplayIssue(review([2], []), data)
    assert.ok(datesOnly?.retry)
    assert.equal(datesOnly.retry.rows[1].durationSeconds, null)
    assert.doesNotMatch(datesOnly.note, /跳过/)
  })

  it('不接受越界、重复、交叉、空、非数字、稀疏或结构不完整的索引', () => {
    const data = sample()
    for (const bad of [
      null, undefined, false, [], 'gameplayReview', { code: 'anotherError' },
      { code: 'gameplayReview', dates: [1] }, { code: 'gameplayReview', skip: [1] },
      { code: 'gameplayReview', dates: '1', skip: [] }, review([], []),
      review([1, 1], []), review([], [2, 2]), review([3, 1], [2, 3]),
      review([1, 2, 3], [1, 2, 3]), review(Array<number>(1), []),
      { code: 'gameplayDate' }, { code: 'gameplayReview', dates: [], skip: null }
    ]) assert.equal(gameplayIssue(bad, data), undefined)
    for (const n of [-1, 0, 1.5, 6, Number.MAX_SAFE_INTEGER, NaN, Infinity, '1', null, undefined, false]) {
      for (const error of [
        { code: 'gameplayDate', row: n },
        { code: 'gameplayReview', dates: [n], skip: [] },
        { code: 'gameplayReview', dates: [], skip: [n] }
      ]) assert.equal(gameplayIssue(error, data), undefined)
    }
    assert.equal(gameplayIssue(review([1], []), { ...data, rows: [] }), undefined)
  })

  it('连续位置可压缩，空行或其他组的位置不纳入范围，20 万条也可逐条核对', () => {
    assert.deepEqual(gameplayRanges([]), [])
    assert.deepEqual(gameplayRanges([4, 5, 6, 9, 13, 14]), ['4–6', '9', '13–14'])
    const data = sample()
    data.rows = Array(200_000).fill(data.rows[0])
    const first = Array.from({ length: 100_000 }, (_, i) => i + 1)
    const issue = gameplayIssue(review(first, [100_001, 200_000]), data)
    assert.ok(issue?.retry)
    assert.equal(issue.retry.rows.length, 199_998)
    assert.deepEqual(gameplayRanges(issue.dates), ['1–100000'])
    assert.deepEqual(gameplayRanges(issue.skip), ['100001', '200000'])
    assert.match(gameplayIssue(invalidDate(199_998), issue.retry)!.message, /第 199999 条数据/)
  })
})
