import test from 'node:test'
import assert from 'node:assert/strict'
import { seasonFor, yearMarks } from '../src/experience/imprint.ts'
import { reportLedger } from '../src/manual/ledger.ts'
import { monthEvidence } from '../src/monthly.ts'
import { example, sample } from './manual-data.ts'
import { monthlyLibrary } from './monthly-data.ts'

test('日晷按已证实作品数分档。缺月、明确零、仅有奖杯和已玩但时长未知各自保留', () => {
  const list = sample([
    example({ date: '2026-02', minutes: 0, source: 'PSN' }),
    example({ date: '2026-03', minutes: null, source: 'Xbox' }),
    example({ date: '2026-05', minutes: 10, source: 'PSN' }),
    example({ date: '2026-05', minutes: 1, source: 'PSN', workId: 'other' }),
    example({ date: '2026-06', minutes: 600, counting: 'review', source: 'Steam' })
  ])
  const marks = yearMarks(monthEvidence(reportLedger({ list }).ledger))
  assert.deepEqual([...marks.keys()], [2, 3, 5])
  assert.deepEqual(marks.get(2), { level: 0, platform: undefined })
  assert.deepEqual(marks.get(3), { level: 2, platform: 'xbox' })
  assert.deepEqual(marks.get(5), { level: 4, platform: 'psn' })
  const snapshot = monthlyLibrary('trophy-fixture-only')!.snapshot!
  const trophy = yearMarks(monthEvidence(reportLedger({ snapshot }).ledger))
  assert.deepEqual(trophy.get(8), { level: 0, platform: undefined })
  assert.equal(yearMarks([]).size, 0)
})

test('主平台按作品去重。同作日期不重复计票，并列、未知来源和未确认游玩保持中性', () => {
  const entry = (workId: string, source: string, date: string) =>
    example({ source, date: '2026-' + date, workId, precision: 'day', minutes: 15 })
  const list = sample([
    entry('a', 'PSN', '01-02'), entry('a', 'PSN', '01-05'), entry('a', 'Xbox', '01-09'),
    entry('b', 'Steam', '02-03'), entry('b', 'Xbox', '02-02'), entry('a', 'Steam', '02-05'),
    entry('b', '未注明', '03-01'), entry('a', '未注明', '03-02'), entry('a', 'PSN', '03-03')
  ])
  const marks = yearMarks(monthEvidence(reportLedger({ list }).ledger))
  assert.deepEqual(marks.get(1), { level: 2, platform: undefined })
  assert.deepEqual(marks.get(2), { level: 4, platform: 'steam' })
  assert.deepEqual(marks.get(3), { level: 4, platform: undefined })
})

test('连续四年各有一种季节，同一年重复进入保持一致', () => {
  const seasons = ['2024', '2025', '2026', '2027'].map(seasonFor)
  assert.deepEqual(seasons, ['spring', 'summer', 'autumn', 'winter'])
  assert.equal(seasonFor('2026'), seasons[2])
})
