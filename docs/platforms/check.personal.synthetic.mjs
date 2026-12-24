// 全部是虚构事实。在内存中模拟 v2 个人模式，不加载第三方代码、文件、凭据或用户服务。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conflictOrigin, derivePersonal, personalReport } from '../../app/src/manual/report.ts'

const zone = 'Asia/Shanghai'
const blank = { entries: [], works: [], version: 'synthetic', canUndo: false }
const game = { id: 'paper', title: '纸灯归港' }
const spans = {
  history: { origin: 'user-import', from: '2025-01-01', until: '2026-12-23', zone, grain: 'range', coverage: 'partial' },
  aug: { origin: 'user-import', from: '2026-08-01', until: '2026-09-01', zone, grain: 'month', coverage: 'complete' }
}
function snapshot(platform, games) {
  return {
    schemaVersion: 2, mode: 'personal', reportZone: zone, generatedAt: '2026-12-23T00:00:00Z',
    windows: structuredClone(spans), sources: [{ id: 'sample', platform, state: 'partial', games }]
  }
}
const library = (snapshot, state = 'ready') => ({ status: { state, backup: 'current', failures: [] }, snapshot })
const report = (platform, games) => personalReport(blank, library(snapshot(platform, games)))
const months = s => s.years.flatMap(y => y.months)
const at = '2026-08-31T16:00:00Z'
const award = (id, when = at, kind = 'bronze') => ({ id, kind, at: when })
const batches = (...events) => [{ window: 'history', events }]

// 只用作既定合成题的保守判分。没有真实输入路径，也不声明允许所有 ISO 8601 形式。
function verifiedSeconds(value) {
  if (typeof value !== 'string') return
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value)
  if (!match || match[0] !== value || !match.slice(1).some(Boolean)) return
  const [, hours = '0', minutes = '0', seconds = '0'] = match
  const total = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
  if (Number.isSafeInteger(total)) return total
}

test('PSN 缺值、无效串、部分匹配与明确零在转换前就要分开', () => {
  const cases = [undefined, null, '', 'PT', 'PT1H5X', 'PT1.5S', 'PT25H', 'PT0S', 'PT1H2M3S', 'PT9007199254740992S']
  const expected = [undefined, undefined, undefined, undefined, undefined, undefined, 90000, 0, 3723, undefined]
  assert.deepEqual(cases.map(verifiedSeconds), expected)
  for (const [i, raw] of cases.entries()) {
    const value = verifiedSeconds(raw)
    const s = report('psn', [value === undefined ? game : { ...game, lifetimeSeconds: value }])
    assert.equal(s.career.seconds, expected[i])
    assert.deepEqual(s.years, [])
  }
})

test('PSN 已证首末只留下两个月，累计 25 小时不会均分到中间月份', () => {
  const dates = { firstPlayedOn: '2025-12-29', lastPlayedOn: '2026-02-04' }
  for (const extra of [{}, { lifetimeSeconds: 90000 }]) {
    const s = report('psn', [{ ...game, ...dates, ...extra }])
    assert.deepEqual(months(s).map(m => [m.key, m.played, m.rows[0].days, m.seconds]),
      [['2026-02', 1, 1, undefined], ['2025-12', 1, 1, undefined]])
    assert.equal(s.career.seconds, extra.lifetimeSeconds)
  }
})

// 虚构奖杯目录中，编号仅在给定集合内唯一，集合与获奖事实的归属已独立核实。
// 这里检验写入快照之前应满足的条件。没有身份或存在冲突的项交给本人复核。
function classify(rows) {
  const facts = new Map(), unresolved = []
  for (const row of rows) {
    if (row.earned !== true) continue
    if (!row.scope || !row.set || !Number.isSafeInteger(row.number) || row.number < 0) {
      unresolved.push(row)
      continue
    }
    const key = JSON.stringify([row.scope, row.set, row.number])
    if (!facts.has(key)) facts.set(key, { moments: new Set(), versions: new Set() })
    const fact = facts.get(key)
    fact.versions.add(row.version)
    if (row.at) fact.moments.add(row.at)
  }
  const groups = [...facts.values()]
  return { count: groups.length, dated: groups.filter(g => g.moments.size === 1),
    noDate: groups.filter(g => !g.moments.size), disputed: groups.filter(g => g.moments.size > 1), unresolved }
}
const ps = { scope: 'local-a', version: 'p4', set: 'set-s', number: 7, earned: true, at }

test('PSN 同一奖杯集合跨版本重复，同号异集合独立，缺时刻另存，未获不计', () => {
  const rows = [ps, { ...ps }, { ...ps, version: 'p5' }, { ...ps, set: 'set-t' },
    { ...ps, number: 0, at: undefined }, { ...ps, number: 2, earned: false }, { ...ps, set: undefined }]
  for (const order of [rows, [...rows].reverse()]) {
    const r = classify(order)
    assert.deepEqual([r.count, r.dated.length, r.noDate.length, r.unresolved.length], [3, 2, 1, 1])
    assert.deepEqual(r.dated.map(g => g.versions.size).sort(), [1, 2])
  }
  assert.equal(classify([ps, { ...ps, scope: 'local-b' }]).count, 2)
  assert.equal(classify([ps, { ...ps, at: '2026-08-01T00:00:00Z' }]).disputed.length, 1)
})

test('PSN v2 事件去重只覆盖单一来源的一条游戏记录，跨版本需要先确定归属', () => {
  const item = award('s-7')
  const one = { ...game, workId: 'one', unlocks: batches(item, { ...item }) }
  const other = { ...one, id: 'other', unlocks: batches(item) }
  const only = months(report('psn', [one]))[0]
  assert.deepEqual([only.played, only.unlocks, only.seconds], [0, 1, undefined])
  // 这是误投两条版本时的实际输出，明确暴露约束，不能当成正确的业务期望。
  const doubled = months(report('psn', [one, other]))[0]
  assert.deepEqual([doubled.rows.length, doubled.unlocks], [1, 2])
  assert.equal(months(report('psn', [one, { ...other, unlocks: [] }]))[0].unlocks, 1)
})

test('PSN 订正同一事件时整份替换，未裁决的跨月矛盾不取第一条', () => {
  const old = award('s-7', '2026-08-31T15:59:59Z')
  const correction = award('s-7')
  const keys = (...events) => months(report('psn', [{ ...game, unlocks: batches(...events) }]))
    .map(m => [m.key, m.unlocks])
  assert.deepEqual(keys(old), [['2026-08', 1]])
  assert.deepEqual(keys(old, correction), [])
  assert.deepEqual(keys(correction, old), [])
  assert.deepEqual(keys(correction), [['2026-09', 1]])
})

test('Xbox 同一组累计读数可由两段不同跨月经历产生，回修不能记成负游玩', () => {
  const histories = [[30, 0], [0, 30]]
  const samples = histories.map(([aug, sep]) => {
    const corrected = 600 + aug + sep
    return [600, corrected + 30, corrected]
  })
  assert.deepEqual(samples, [[600, 660, 630], [600, 660, 630]])
  for (const minutes of samples[0]) {
    const s = report('xbox', [{ ...game, lifetimeSeconds: minutes * 60 }])
    assert.equal(s.career.seconds, minutes * 60)
    assert.deepEqual(s.years, [])
  }
})

const xb = { ...game, lifetimeSeconds: 630 * 60, lastPlayedOn: '2026-09-02', unlocks: batches(
  award('config-a-7', '2026-08-31T15:59:59.9999999Z', 'achievement'),
  award('config-b-7', at, 'achievement'), award('config-b-7', at, 'achievement')) }
test('Xbox 异配置同号成就按报告时区分月，重复页只计一次，末玩与解锁各归其位', () => {
  const s = report('xbox', [xb])
  assert.equal(s.career.seconds, 37800)
  assert.deepEqual(months(s).map(m => [m.key, m.unlocks, m.played, m.seconds, m.rows[0].partialUnlocks]),
    [['2026-08', 1, 0, undefined, true], ['2026-09', 1, 1, undefined, true]])
})

test('个人报表的生涯时长与生涯解锁范围不同，不能拿生涯行核对历史事件总数', () => {
  const { lifetimeSeconds, ...eventsOnly } = xb
  const before = report('xbox', [eventsOnly])
  const after = report('xbox', [xb])
  assert.deepEqual(months(before).map(m => m.unlocks), [1, 1])
  assert.deepEqual(months(after).map(m => m.unlocks), [1, 1])
  assert.equal(after.years[0].unlocks, 2)
  // 记录当前实现的限制。若生涯聚合将来独立累计事件，可把第二项改为 2。
  assert.deepEqual([before.career.unlocks, after.career.unlocks], [2, undefined])
  assert.equal(after.career.seconds, lifetimeSeconds)
})

test('Xbox 真正的月时长与累计并列，日历不明的解锁不能借末玩月', () => {
  const evidence = { ...xb, play: [{ window: 'aug', seconds: 1200 }],
    unlocks: batches({ id: 'undated', kind: 'achievement' }) }
  const s = report('xbox', [evidence])
  assert.equal(s.career.seconds, 37800)
  assert.deepEqual(months(s).map(m => [m.key, m.seconds, m.unlocks]),
    [['2026-08', 1200, undefined], ['2026-09', undefined, undefined]])
})

test('Xbox 更新失败使用上次确认快照，待核手填不叠加，完全离线保留独立手填', async () => {
  const work = { id: 'w', title: game.title, platformGames: [{ sourceId: 'sample', gameId: game.id }] }
  const conflict = { kind: 'platform', sourceId: 'sample', gameId: game.id }
  const pending = { id: 'manual', workId: 'w', title: work.title, source: '核对', device: '主机',
    precision: 'month', date: '2026-09', minutes: 60, counting: 'review', includeLifetime: false, conflicts: [conflict] }
  const separate = { ...pending, id: 'record', workId: 'm', title: '浮云岛', date: '2026-11', minutes: 20,
    counting: 'include', includeLifetime: true, conflicts: [] }
  const list = { ...blank, works: [work, { id: 'm', title: separate.title, platformGames: [] }], entries: [pending, separate] }
  const cached = snapshot('xbox', [xb])
  cached.sources[0].state = 'failed'
  cached.sources[0].lastSuccessAt = '2026-12-20T00:00:00Z'
  const old = await derivePersonal({ library: async () => library(cached, 'stale') }, list)
  assert.ok(old.alert)
  assert.deepEqual(months(old.report).map(m => [m.key, m.seconds]),
    [['2026-08', undefined], ['2026-09', undefined], ['2026-11', 1200]])
  assert.equal(conflictOrigin(old.report, work, pending, conflict).seconds, undefined)
  const offline = await derivePersonal({ library: async () => { throw new Error('synthetic') } }, list)
  assert.ok(offline.alert)
  assert.deepEqual(months(offline.report).map(m => [m.key, m.seconds]), [['2026-11', 1200]])
  assert.equal(offline.list.entries.length, 2)
})

// 交给公共 Schema 检查，验证两种最小形状和未受支持的外来字段。
export function personalExamples() {
  const p = snapshot('psn', [{ ...game, lifetimeSeconds: 0, unlocks: batches(award('s-7')) }])
  const x = snapshot('xbox', [xb])
  const raw = snapshot('psn', [{ ...game, playDuration: 'PT0S', playCount: 1 }])
  const unknown = snapshot('xbox', [{ ...game, MinutesPlayed: '630' }])
  return { valid: [p, x], invalid: [raw, unknown] }
}
