import test from 'node:test'
import assert from 'node:assert/strict'
import { makeDraft, validate, formatTime, type Draft } from '../src/manual/model.ts'
import { personalReport } from '../src/manual/report.ts'
import { topicRegistry } from '../src/topics.ts'
import { linked, example, platform, sample } from './manual-data.ts'

const draft = (input: Partial<Draft>) => validate({ ...makeDraft('2026-08', example()), ...input })
const invalid = (changes: Partial<Draft>) => assert.ok('message' in draft(changes))

test('时长按整数分钟往返，空值与明确零分开', () => {
  assert.deepEqual(draft({ hours: '2', minutes: '15', workId: '', days: '3' }), {
    title: '纸月航行', device: 'PC', source: '自定义甲', precision: 'month', date: '2026-08', minutes: 135, days: 3
  })
  const zero = draft({ hours: '0', minutes: '', days: '0' })
  assert.ok('minutes' in zero && zero.minutes === 0 && zero.days === 0)
  assert.equal(formatTime(0), '0 分钟')
  assert.equal(formatTime(16200), '4 小时 30 分钟')
  invalid({ minutes: '', hours: '' })
  for (const hours of ['-1', 'NaN', '0.5', '2e1', '9007199254740991']) invalid({ hours })
  for (const minutes of ['60', '-1', '1.5', 'a']) invalid({ minutes })
  for (const key of ['device', 'title', 'source']) invalid({ [key]: '   ' })
  invalid({ device: '字'.repeat(81) })
  invalid({ note: '字'.repeat(2001) })
  invalid({ title: '测试\u0001文字' })
  assert.ok('note' in draft({ note: '换行\n含有文本符号 < > & " \t 完毕' }))
})

test('仅日和月允许明确未知，隐藏数值不参与提交，月天数不推测', () => {
  const unknown = { unknownTime: true, hours: '8', minutes: '17' }
  const result = draft(unknown)
  assert.ok('minutes' in result && result.minutes === null && !('days' in result))
  assert.ok(Object.hasOwn(JSON.parse(JSON.stringify(result)), 'minutes'))
  invalid({ ...unknown, precision: 'lifetime' })
  invalid({ ...unknown, days: '0' })
  invalid({ ...unknown, month: '2026-02', days: '29' })
  const month = draft({ ...unknown, month: '2024-02', days: '29' })
  assert.ok('minutes' in month && month.minutes === null && month.days === 29)
  const day = draft({ ...unknown, precision: 'day', day: '2024-02-29', days: '12' })
  assert.ok('minutes' in day && day.minutes === null && day.date === '2024-02-29' && !('days' in day))
})

test('编辑仅足迹可补入 90 分钟或显式 0，撤销后仍为空输入框', () => {
  const old = example({ minutes: null })
  const saved = makeDraft(undefined, old)
  assert.deepEqual([saved.unknownTime, saved.hours, saved.minutes], [true, '', ''])
  assert.ok('message' in validate({ ...saved, unknownTime: false }))
  const changed = validate({ ...saved, unknownTime: false, hours: '1', minutes: '30' })
  assert.ok('minutes' in changed && changed.minutes === 90)
  const zero = makeDraft(undefined, example({ minutes: 0 }))
  assert.deepEqual([zero.unknownTime, zero.hours, zero.minutes], [false, '0', '0'])
  assert.deepEqual(makeDraft(undefined, old), saved)
})

test('闰日、年界与月天数使用本地日历，各精度不夹带其他字段', () => {
  for (const day of ['1900-02-29', '2024-02-30', '2025-02-29', '0000-12-31', '2025-13-01', '']) {
    invalid({ precision: 'day', day })
  }
  const leap = draft({ precision: 'day', day: '2024-02-29', days: '27' })
  assert.ok('date' in leap && leap.date === '2024-02-29' && !('days' in leap))
  invalid({ month: '2025-02', days: '29' })
  invalid({ month: '2024-02', days: '30' })
  invalid({ days: '0' })
  assert.ok('minutes' in draft({ month: '2024-02', days: '29' }))
  const lifetime = draft({ precision: 'lifetime', days: '31', day: '2025-04-01' })
  assert.ok('minutes' in lifetime && !('date' in lifetime) && !('days' in lifetime))
})

test('同名不自动合并，显式关联后两来源汇总，月景仍按自然月选择', () => {
  const unlinked = personalReport(sample([example()], true), platform)
  assert.equal(unlinked.career.played, 2)
  const list = sample([example({ workId: linked.id, note: '仅编辑器可见', status: '全成就' })], true)
  const report = personalReport(list, platform)
  const { hero, played, seconds } = report.years[0].months[0]
  assert.equal(played, 1)
  assert.equal(seconds, 16200)
  assert.equal(hero?.sources.length, 2)
  assert.equal(hero?.sources.find(s => s.manual)?.seconds, 5400)
  assert.equal(topicRegistry.resolve(report.years[0].months[0].key).stage.id, 'five-towers')
  assert.doesNotMatch(JSON.stringify(report), /仅编辑器可见|全成就|unlocks|note/)
})

test('同来源跨设备保留设备标签，来源名按空白和大小写归一', () => {
  const list = sample([
    example({ source: 'Source A' }), example({ source: 'source  a', device: '掌机', id: 'e2', date: '2026-07' }),
    example({ source: 'Source B', device: '掌机', id: 'e3', date: '2026-06' })
  ])
  const { career } = personalReport(list)
  assert.equal(career.sources, 2)
  assert.equal(career.hero?.sources[0].device, 'PC、掌机')
  assert.equal(career.hero?.sources[0].seconds, 10800)
})

test('日期跨年独立展示，完整月值先于日小计，跨来源天数按实际日期去重', () => {
  const day = example({ precision: 'day', date: '2024-02-29', minutes: 35 })
  const report = personalReport(sample([
    day, { ...day, id: 'day2', source: '乙', minutes: 30 },
    { ...day, id: 'day3', date: '2024-02-25', minutes: 10 },
    example({ id: 'prior', date: '2023-12' }), example({ id: 'next', date: '2024-01' }),
    example({ id: 'runner', workId: 'runner', date: '2024-02', minutes: 70 })
  ]))
  assert.deepEqual(report.years.map(y => y.key), ['2024', '2023'])
  assert.deepEqual(report.years[0].months.map(m => m.key), ['2024-01', '2024-02'])
  const feb = report.years[0].months[1]
  assert.equal(feb.hero?.seconds, 4200)
  assert.equal(feb.rows[1].days, 2)
  assert.deepEqual(feb.rows[1].duration, { kind: 'subtotal', seconds: 4500 })
})

test('累计仅计生涯，已包含明细仍入月榜；核对前、备查和遗漏不累计', () => {
  const lifetime = example({ precision: 'lifetime', date: undefined, minutes: 500 })
  const only = personalReport(sample([lifetime]))
  assert.equal(only.years.length, 0)
  assert.equal(only.career.seconds, 30000)
  const result = personalReport(sample([lifetime, example({ id: 'detail', includeLifetime: false }),
    example({ id: 'hold', counting: 'review' }), example({ id: 'ignore', counting: 'reference' })]))
  assert.equal(result.years[0].seconds, 5400)
  assert.equal(result.career.seconds, 30000)
  assert.equal(result.years[0].months[0].hero?.days, undefined)
  const zero = personalReport(sample([example({ minutes: 0, days: 0 })])).years[0].months[0]
  assert.equal(zero.played, 0)
  assert.equal(zero.seconds, 0)
  assert.equal(zero.rows[0].days, 0)
  assert.equal(zero.hero, undefined)
})

test('同窗平台日月证据择一，平台累计只计一次，拒绝演示或已撤下的快照', () => {
  const lib = structuredClone(platform)
  const source = lib.snapshot!.sources[0]
  source.games[0].lifetimeSeconds = 48000
  lib.snapshot!.windows.day = { ...lib.snapshot!.windows.full, grain: 'day', until: '2026-08-02' }
  source.games[0].play!.push({ window: 'day', seconds: 4000 })
  const list = sample([], true)
  assert.equal(personalReport(list, lib).career.seconds, 48000)
  assert.equal(personalReport(list, lib).years[0].seconds, 10800)
  lib.snapshot!.mode = 'synthetic'
  assert.throws(() => personalReport(list, lib))
  lib.status.state = 'unbound'
  assert.equal(personalReport(list, lib).years.length, 0)
})
