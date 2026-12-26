import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import {
  buildSyntheticXlsx,
  formatExcelDateSerial,
  parseDurationText,
  parseGameplayOnlineCsv,
  parseGameplayOnlineXlsx,
  parseSimpleCsv,
  XlsxDurationChoice,
  XlsxError
} from '../src/manual/xlsx-gameplay.ts'

const header = ['Name', 'Date Of Play', 'Session Duration', 'Total Session']
const date = '2026-08-31'
const workbook = (rows: string[][]) => buildSyntheticXlsx([
  { name: 'Gameplay Online', rows: [header, ...rows] },
  { name: 'Transaction Detail', rows: [['Ignored synthetic order']] }
])

describe('PSN 官方游玩表中的时长单位与日期证据', () => {
  it('合并提示两类歧义，保留所有游戏行和显式零，重复选单位不依赖工作簿', async () => {
    const bytes = await workbook([
      ['Synthetic Alpha', date, '90', '2.0'],
      ['Synthetic Beta', date, '01:30'],
      ['Synthetic Gamma', date, '02:15:00'],
      ['Synthetic Delta', date, '1.5E1'],
      ['Synthetic Zero', date, '0.0', '0'],
      ['Synthetic Zero Clock', date, '00:00'],
      ['Synthetic Zero HMS', date, '00:00:00']
    ])
    const choice: unknown = await parseGameplayOnlineXlsx(bytes).catch(err => err)
    assert.ok(choice instanceof XlsxDurationChoice)
    assert.equal(choice.code, 'DURATION_UNIT_REQUIRED')
    assert.equal(choice.numericCount, 2)
    assert.equal(choice.clockCount, 1)
    assert.equal(choice.numericExample, '90')
    assert.equal(choice.clockExample, '01:30')
    assert.doesNotMatch(choice.message + JSON.stringify(choice), /Synthetic|2026|Ignored|Transaction/)
    bytes.fill(0)
    const datesOnly = choice.resolve({ numericUnit: 'unknown', clockUnit: 'unknown' })
    assert.deepEqual(datesOnly.ignoredSheets, ['Transaction Detail'])
    assert.deepEqual(datesOnly.rows.map(r => r.durationSeconds), [null, null, 8100, null, 0, 0, 0])
    assert.deepEqual(datesOnly.rows[0], { title: 'Synthetic Alpha', playedAt: date, durationSeconds: null, totalSessions: 2 })
    assert.equal(datesOnly.rows[4]!.totalSessions, 0)
    datesOnly.rows[0]!.title = 'discarded'
    datesOnly.ignoredSheets.length = 0
    const result = choice.resolve({ numericUnit: 'minutes', clockUnit: 'hoursMinutes' })
    assert.deepEqual(result.ignoredSheets, ['Transaction Detail'])
    assert.equal(result.rows[0]!.title, 'Synthetic Alpha')
    assert.deepEqual(result.rows.map(r => r.durationSeconds), [5400, 5400, 8100, 900, 0, 0, 0])
    assert.throws(() => choice.resolve({ numericUnit: 'seconds' }), (remaining: unknown) => {
      assert.ok(remaining instanceof XlsxDurationChoice)
      assert.equal(remaining.numericCount, 0)
      assert.equal(remaining.numericExample, undefined)
      assert.equal(remaining.clockCount, 1)
      const rows = remaining.resolve({ clockUnit: 'minutesSeconds' }).rows
      assert.deepEqual(rows.map(r => r.durationSeconds), [90, 90, 8100, 15, 0, 0, 0])
      return true
    })
  })

  it('无时区日期保持表内日历，明确时区交给宿主归区', async () => {
    const times = ['2026-08-31 20:30:00', '2026-08-31T20:30:00', '2026-08-31T20:30:00+08:00', '2026-08-31T20:30:00Z']
    const bytes = await workbook(times.map(time => ['Synthetic', time, '00:30:00']))
    const result = await parseGameplayOnlineXlsx(bytes)
    assert.deepEqual(result.rows.map(r => r.playedAt), times)
    assert.equal(formatExcelDateSerial(46265 + 20.5 / 24), times[1])
    assert.equal(formatExcelDateSerial(46265 + 86399.99 / 86400), date + 'T23:59:59')
    assert.equal(formatExcelDateSerial(46266), '2026-09-01')
  })

  it('无样式数字、天数小数、科学计数法、双段时间均不自动猜单位', () => {
    for (const duration of ['90', '3600.0', '0.0625', '6.9444444444444448E-4', '01:30', '45:30']) {
      assert.throws(() => parseDurationText(duration), { code: 'DURATION_UNIT_REQUIRED' })
    }
    assert.equal(parseDurationText('01:30:00'), 5400)
    assert.equal(parseDurationText('0.0625', true), 5400)
    assert.equal(parseDurationText('1.5', false, { numericUnit: 'hours' }), 5400)
    assert.equal(parseDurationText('0.0625', false, { numericUnit: 'excelDays' }), 5400)
    assert.equal(parseDurationText('3600.0', false, { numericUnit: 'seconds' }), 3600)
    assert.equal(parseDurationText('5', false, { numericUnit: 'unknown' }), null)
    assert.equal(parseDurationText('0e3'), 0)
    assert.equal(parseDurationText('00:00'), 0)
    assert.equal(parseDurationText('24:00:00'), 86400)
    assert.throws(() => parseDurationText('24:00:01'), { code: 'INVALID_DURATION' })
    assert.throws(() => parseDurationText('1e-999'), { code: 'INVALID_DURATION' })
    assert.throws(() => parseDurationText('0.0625', false, { numericUnit: 'seconds' }), { code: 'INVALID_DURATION' })
  })

  it('CSV 中 seconds 与 durationSeconds 指定秒，普通 Session Duration 同样需确认', () => {
    for (const col of ['seconds', 'durationSeconds']) {
      const result = parseGameplayOnlineCsv(parseSimpleCsv('Title,PlayedAt,' + col + '\nSynthetic,2026-08-31,120'), { numericUnit: 'hours' })
      assert.deepEqual(result, { rows: [{ title: 'Synthetic', playedAt: date, durationSeconds: 120 }], ignoredSheets: [] })
    }
    const records = parseSimpleCsv('Name,Date Of Play,Session Duration,Total Session\nA,2026-08-31,90,3\nB,2026-08-31,01:30,4')
    assert.throws(() => parseGameplayOnlineCsv(records), (choice: unknown) => {
      assert.ok(choice instanceof XlsxDurationChoice)
      assert.equal(choice.numericCount, 1)
      assert.equal(choice.clockCount, 1)
      assert.throws(() => choice.resolve({ numericUnit: 'hours', clockUnit: 'unknown' }), /第 2 行.*24 小时.*单位/)
      assert.deepEqual(choice.resolve({ numericUnit: 'minutes', clockUnit: 'unknown' }).rows, [
        { title: 'A', playedAt: date, durationSeconds: 5400, totalSessions: 3 },
        { title: 'B', playedAt: date, durationSeconds: null, totalSessions: 4 }
      ])
      return true
    })
  })

  it('歧义不能吞掉后续无效行，错误不回显游戏名或原始内容', async () => {
    for (const [duration, total, code] of [
      ['', '1', 'INCOMPLETE_ROW'], ['PRIVATE_TEST', '1', 'INVALID_DURATION'],
      ['02:00:00', '1.5', 'INVALID_TOTAL_SESSION'], ['90', '4294967296', 'INVALID_TOTAL_SESSION']
    ] as const) {
      const bytes = await workbook([['Synthetic', date, '90'], ['Synthetic', date, duration, total]])
      await assert.rejects(() => parseGameplayOnlineXlsx(bytes), (err: unknown) => {
        assert.ok(err instanceof XlsxError)
        assert.equal(err.code, code)
        assert.match(err.message, /第 3 行/)
        assert.doesNotMatch(err.message, /PRIVATE_TEST|Synthetic|2026/)
        return true
      })
    }
    await assert.rejects(parseGameplayOnlineXlsx(await workbook([])), { code: 'EMPTY_GAMEPLAY' })
  })

  it('只用长度受限的合法时长样例，过长时不截断成另一个值', async () => {
    const bytes = await workbook([['Synthetic', date, '0'.repeat(36) + '90'], ['Synthetic', date, '0'.repeat(36) + '1:30']])
    const choice: unknown = await parseGameplayOnlineXlsx(bytes).catch(err => err)
    assert.ok(choice instanceof XlsxDurationChoice)
    assert.equal(choice.numericExample, undefined)
    assert.equal(choice.clockExample, undefined)
    assert.deepEqual(choice.resolve({ numericUnit: 'seconds', clockUnit: 'minutesSeconds' }).rows.map(r => r.durationSeconds), [90, 90])
  })

  it('重复表名、相互冲突的时长列及错位数据行均不静默丢弃', async () => {
    const oneSheet = { name: 'Gameplay Online', rows: [header, ['Synthetic', date, '00:01:00']] }
    const duplicate = await buildSyntheticXlsx([oneSheet, { ...oneSheet, name: 'Gameplay  Online ' }])
    await assert.rejects(parseGameplayOnlineXlsx(duplicate), { code: 'DUPLICATE_GAMEPLAY_SHEET' })
    const duplicateColumns = await buildSyntheticXlsx([{
      name: 'Gameplay Online',
      rows: [[...header, ' Session Duration '], ['Synthetic', date, '90', '1', '60']]
    }])
    await assert.rejects(parseGameplayOnlineXlsx(duplicateColumns), { code: 'DUPLICATE_COLUMN' })
    const shifted = await workbook([['Synthetic', date, '90'], [], ['', '', '', '', 'Synthetic', date, '90']])
    await assert.rejects(parseGameplayOnlineXlsx(shifted), /第 4 行.*缺少/)
    const csv = parseSimpleCsv('Name,Date,Session Duration,Seconds\nSynthetic,2026-08-31,90,60')
    assert.throws(() => parseGameplayOnlineCsv(csv), { code: 'DUPLICATE_DURATION' })
  })

  it('单次超过 20 万条时说明上限和分批方法，不返回部分记录', () => {
    const records = Array(200_001).fill({ name: 'Synthetic', date, seconds: '0' })
    assert.throws(() => parseGameplayOnlineCsv(records), (error: unknown) =>
      error instanceof XlsxError && error.code === 'GAMEPLAY_MAX_ROWS_EXCEEDED' && /20 万.*保留原件.*分批/.test(error.message))
  })
})
