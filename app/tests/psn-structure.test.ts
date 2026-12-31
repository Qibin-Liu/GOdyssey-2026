import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSyntheticXlsx, inspectGameplayOnlineXlsx, parseGameplayOnlineXlsx } from '../src/manual/xlsx-gameplay.ts'
import { describeGameplayStructure, type GameplayStructure } from '../src/manual/psn-structure.ts'

const base = ['Name', 'Date Of Play', 'Session Duration']
const sheet = (extra: string[], rows: string[][]) => buildSyntheticXlsx([
  { name: 'Stars / Private', rows: [['Title ID', 'System', 'Annual Hours'], ['ALPHA12345', 'PS5', '444']] },
  { name: 'Gameplay Online', rows: [[...base, ...extra], ...rows] }
])

test('PSN 核对只暴露枚举。分版、累计与年度的列值不能混入会话或生成引用标识', async () => {
  const bytes = await sheet(['Title ID', 'ConceptID', 'NPWR', 'Period Start', 'Period End', 'Time Zone', 'Platform',
    'Lifetime Playtime', 'Annual Hours'], [
    ['PRIVATE TITLE', '2025-01-31T15:59:59Z', '00:30:00', 'CUSA11223', 'XYZ456', 'NPWR01234_00',
      '2025-01-01', '2025-12-31', 'UTC', 'PS4', '444', '0'],
    ['PRIVATE TITLE', '2025-01-31T16:00:00Z', '00:00:00', 'CUSA11223', 'XYZ456', 'NPWR01234_00',
      '', '', '', 'PlayStation 5']
  ])
  const summary = await inspectGameplayOnlineXlsx(bytes)
  assert.deepEqual(summary, {
    columns: {
      titleId: 'filled', conceptId: 'filled', npwr: 'filled', start: 'partial', end: 'partial',
      zone: 'partial', edition: 'filled', annual: 'partial', lifetime: 'partial'
    },
    reuse: { titleId: 'acrossMonths', conceptId: 'acrossMonths', npwr: 'acrossMonths' },
    offsets: 'all', ps4: true, ps5: true, bothTotalsOnOneRow: true
  })
  assert.doesNotMatch(JSON.stringify([summary, describeGameplayStructure(summary)]),
    /PRIVATE|Stars|ALPHA|CUSA|XYZ|01234|2025|444|00:30|UTC/i)
  let observed: GameplayStructure | undefined
  const parsed = await parseGameplayOnlineXlsx(bytes, {}, result => { observed = result })
  assert.deepEqual(observed, summary)
  assert.deepEqual(parsed, await parseGameplayOnlineXlsx(bytes))
  assert.deepEqual(parsed.rows.map(r => r.durationSeconds), [1800, 0])
  assert.doesNotMatch(JSON.stringify(parsed.rows), /CUSA|NPWR|XYZ|444|titleId|lifetime|reuse|offsets/)
})

test('按报告月比较。等价时刻不算跨月，原表未写时区不能推断，未确认单位也能先看结构', async () => {
  const bytes = await sheet(['TitleId', 'NPWR', 'Session Start', 'Session End'], [
    ['盏', '2025-01-31T23:00:00Z', '300', 'CUSA12345', '', '2025-01-01', '2025-01-02'],
    ['盏', '2025-02-01 07:00', '1:20', 'CUSA12345', '', '', '']
  ])
  const summary = await inspectGameplayOnlineXlsx(bytes)
  assert.equal(summary.offsets, 'some')
  assert.equal(summary.columns.zone, 'missing')
  assert.equal(summary.columns.start, 'missing')
  assert.equal(summary.columns.end, 'missing')
  assert.equal(summary.columns.npwr, 'empty')
  assert.equal(summary.columns.annual, 'missing')
  assert.equal(summary.ps5, false)
  assert.equal(summary.reuse.titleId, 'unconfirmed')
  await assert.rejects(parseGameplayOnlineXlsx(bytes), { code: 'DURATION_UNIT_REQUIRED' })
})

test('同名异号或同号异名均提示核对，重复列、无效日期和占位符不会成为跨月依据', async () => {
  const bytes = await sheet(['Title ID', 'Concept ID', 'NPWR', 'NPWR ID'], [
    ['甲', '2026-02-01', '0', 'TEST01', 'TEST03', 'NPWR99999_00', 'NPWR11111_00'],
    ['甲', '2026-03-01', '0', 'TEST02', 'TEST03', 'NPWR99999_00', 'NPWR11111_00'],
    ['乙', '2026-04-01', '0', 'TEST04', 'TEST03', 'NPWR99999_00', 'NPWR11111_00']
  ])
  const summary = await inspectGameplayOnlineXlsx(bytes)
  assert.deepEqual(summary.reuse, { titleId: 'conflicting', conceptId: 'conflicting', npwr: 'unconfirmed' })
  assert.equal(summary.columns.npwr, 'ambiguous')
  assert.equal(summary.offsets, 'none')
  const invalid = await inspectGameplayOnlineXlsx(await sheet(['Title ID', 'Concept ID', 'NPWR'], [
    ['甲', '2026-02-29', '0', 'TEST01', '0', 'N/A'],
    ['甲', '2026-03-28', '0', 'TEST01', '0', 'N/A'],
    ['甲', '2026-04-28', '0', 'unknown', '0', 'N/A']
  ]))
  assert.equal(invalid.offsets, 'invalid')
  assert.deepEqual(invalid.reuse, { titleId: 'unconfirmed', conceptId: 'unconfirmed', npwr: 'unconfirmed' })
})

test('体检与解析共用唯一游玩表、交易列与重复必填列的校验', async () => {
  for (const [extra, code] of [['Order ID', 'FORBIDDEN_SECTION'], ['Name', 'DUPLICATE_COLUMN']]) {
    const bytes = await sheet([extra], [['测试', '2026-04-28', '00:30:00', 'X']])
    for (const action of [inspectGameplayOnlineXlsx, parseGameplayOnlineXlsx]) {
      await assert.rejects(action(bytes), { code })
    }
  }
})
