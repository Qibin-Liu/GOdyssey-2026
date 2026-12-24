// Node 24 + PowerShell 7.5。仅使用固定合成样本，在内存中检查 v2 和现有报告函数。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { derive } from '../../app/src/report.ts'
import { personalReport, conflictOrigin } from '../../app/src/manual/report.ts'
// 保持项目静默回归入口不变，同时复核旧年回顾、单款预览、个人版证据与四平台统一导入契约。
import './check.history.synthetic.mjs'
import { personalExamples } from './check.personal.synthetic.mjs'
import './check.import-contracts.synthetic.mjs'

const demo = JSON.parse(readFileSync(new URL('../contracts/example.synthetic.json', import.meta.url), 'utf8'))
const { cases } = JSON.parse(readFileSync(new URL('../backend/desktop-fixtures.json', import.meta.url), 'utf8'))
const hour = 3600
const gameId = 'g1', sourceId = 'lab', title = '月下寻灯'
const empty = { version: 'v0', canUndo: false, works: [], entries: [] }

function example() {
  const aug = { ...demo.windows.aug }
  return {
    schemaVersion: 2, mode: 'synthetic', reportZone: demo.reportZone, generatedAt: '2026-12-19T00:00:00Z',
    windows: {
      aug, period: { ...aug, grain: 'range', from: '2026-01-01', until: '2026-12-10' },
      day: { ...aug, grain: 'day', from: '2026-08-03', until: '2026-08-04' },
    },
    sources: [{
      id: sourceId, platform: 'steam', state: 'ok', lastSuccessAt: '2026-12-18T00:00:00Z',
      timeShares: [{ window: 'aug', gameId, ofWindow: 'period', denominator: 'game', fraction: 0.23 }],
      games: [{
        id: gameId, title, lifetimeSeconds: 120 * hour,
        unlocks: [{ window: 'aug', events: [{ id: 'e1', kind: 'achievement', at: '2026-07-31T16:00:00Z' }] }]
      }]
    }]
  }
}

// 与桌面联调样本相同，只用虚构内容模拟个人档案分支，绝不读取个人目录。
function asLibrary(model) {
  const snapshot = structuredClone(model)
  assert.equal(snapshot.mode, 'synthetic')
  snapshot.mode = 'personal'
  for (const w of Object.values(snapshot.windows)) w.origin = 'user-import'
  return { status: { state: 'ready', backup: 'current', failures: [] }, snapshot }
}

function timed() {
  const model = example()
  model.sources[0].games[0].play = [{ window: 'aug', seconds: 5 * hour }, { window: 'day', seconds: hour }]
  return model
}

test('共享基线只覆盖八、九月', () => {
  const report = derive(demo)
  assert.deepEqual(report.months.map(m => [m.key, m.played, m.seconds / hour]),
    [['2026-08', 9, 86], ['2026-09', 6, 41]])
  assert.equal(report.seconds, 127 * hour)
  assert.equal(report.months[0].hero.unlocks, 16)
  assert.equal(report.months[1].hero.days, 12)
  assert.equal(report.months[1].hero.unlocks, undefined)
})

test('生涯、占比、解锁都不补月秒数', () => {
  const model = example(), source = model.sources[0]
  const when = source.games[0].unlocks[0].events[0].at
  assert.equal(new Intl.DateTimeFormat('sv-SE', { timeZone: model.reportZone }).format(new Date(when)), '2026-08-01')
  assert.equal(source.timeShares[0].fraction, 0.23)
  const aug = derive(model).months[0]
  assert.equal(aug.hero.unlocks, 1)
  assert.equal(aug.hero.seconds, undefined)
  assert.equal(aug.seconds, undefined)
  assert.equal(aug.heroBasis, 'share')
  // 移除占比后，孤立事件也不证明游玩。
  delete source.timeShares
  assert.equal(derive(model).months[0].played, 0)
  const personal = personalReport(empty, asLibrary(example()))
  assert.equal(personal.career.seconds, 120 * hour)
  assert.equal(personal.years[0].months[0].rows[0].shares[0].fraction, 0.23)
  assert.deepEqual(personal.years[0].months[0].duration, { kind: 'unknown' })
})

// 下列标签只为本地验收而设，不模拟 Valve 返回值，也不解析链接或网页。
test('Steam 旧年入口只有在目标年与回顾正文年份一致时才算可看', () => {
  const observations = [
    { requested: 2022, view: 'unavailable' },
    { requested: 2023, view: 'comparison', shown: 2023 },
    { requested: 2024, view: 'report', shown: 2024 },
    { requested: 2025, view: 'report', shown: 2026 },
    { requested: 2025, view: 'sign-in' },
    { requested: 2026, view: 'report', shown: 2026 }
  ]
  const seen = new Set()
  for (const o of observations) {
    if (o.view === 'report' && o.shown === o.requested) seen.add(o.requested)
  }
  assert.deepEqual([...seen], [2024, 2026])
  // 未确认的年份留空，不能生成空年、推断原因、删除旧记录或标为已导入。
  assert.equal(seen.has(2025), false)
})

function twoSteamYears() {
  const model = timed()
  model.windows.aug25 = { ...model.windows.aug, from: '2025-08-01', until: '2025-09-01' }
  model.windows.period25 = { ...model.windows.period, from: '2025-01-03', until: '2025-12-08' }
  model.sources[0].timeShares.push({
    window: 'aug25', ofWindow: 'period25', gameId, denominator: 'game', fraction: 0.31
  })
  return model
}

test('Steam 同作跨年占比各用各的分母，精确秒数只补到旧年已有的八月', () => {
  const model = twoSteamYears()
  const report = () => personalReport(empty, asLibrary(model))
  const byYear = () => report().years.map(y => [y.key, y.months.map(m => [m.key, m.seconds])])
  const shares = model.sources[0].timeShares
  const windows = model.windows
  for (const { window, ofWindow } of shares) {
    assert.equal(windows[window].zone, windows[ofWindow].zone)
    assert.ok(windows[ofWindow].from <= windows[window].from && windows[window].until <= windows[ofWindow].until)
  }
  assert.deepEqual(byYear(), [['2026', [['2026-08', 5 * hour]]], ['2025', [['2025-08', undefined]]]])
  assert.equal(report().years[1].months[0].hero.shares[0].fraction, 0.31)
  model.sources[0].games[0].play.push({ window: 'aug25', seconds: 2 * hour })
  assert.deepEqual(byYear(), [['2026', [['2026-08', 5 * hour]]], ['2025', [['2025-08', 2 * hour]]]])
  assert.equal(report().career.seconds, 120 * hour)
  assert.equal(report().career.played, 1)
  assert.deepEqual(shares.map(s => [s.ofWindow, s.fraction]), [['period', 0.23], ['period25', 0.31]])
})

test('重放与包含的日明细不累加，单作完整不声明来源完整', () => {
  const model = timed(), source = model.sources[0], game = source.games[0]
  // 仅为相同内容重放的期望值。矛盾内容不能用最后一次覆盖，真实合并由 Rust 校验。
  const seen = new Map()
  for (const row of [...game.play, ...structuredClone(game.play)]) {
    const key = JSON.stringify([source.id, game.id, row.window])
    if (seen.has(key)) assert.deepEqual(row, seen.get(key))
    seen.set(key, row)
  }
  assert.equal(seen.size, 2)
  game.play = [...seen.values()]
  const aug = derive(model).months[0]
  assert.equal(aug.hero.seconds, 5 * hour)
  assert.deepEqual(aug.duration, { kind: 'subtotal', seconds: 5 * hour })
  const personal = personalReport(empty, asLibrary(model))
  assert.equal(personal.years[0].months[0].seconds, 5 * hour)
  assert.equal(personal.career.seconds, 120 * hour)
  const partial = timed()
  partial.windows.aug.coverage = 'partial'
  assert.equal(personalReport(empty, asLibrary(partial)).years[0].months[0].seconds, 5 * hour)
})

test('零秒和明确零项保留，缺失不补零', () => {
  const model = example(), source = model.sources[0]
  delete source.timeShares
  source.games[0].play = [{ window: 'aug', seconds: 0 }]
  source.games[0].unlocks[0].events = []
  const row = derive(model).months[0].games[0]
  assert.equal(row.seconds, 0)
  assert.equal(row.unlocks, 0)
  delete source.games[0].unlocks
  assert.equal(derive(model).months[0].games[0].unlocks, undefined)
})

test('手填待核对或仅备查时不叠加，独立来源确认后按作品合并', () => {
  const library = asLibrary(timed())
  const work = { id: 'w1', title, platformGames: [{ sourceId, gameId, platform: 'steam' }] }
  const conflict = { kind: 'platform', sourceId, gameId }
  const entry = { id: 'm1', workId: work.id, title, source: '自填甲', device: 'PC', precision: 'month',
    date: '2026-08', minutes: 90, counting: 'review', includeLifetime: false, conflicts: [conflict] }
  const list = { version: 'v1', canUndo: false, entries: [entry], works: [work] }
  for (const state of ['review', 'reference']) {
    entry.counting = state
    const report = personalReport(list, library)
    assert.equal(report.years[0].months[0].seconds, 5 * hour)
    assert.equal(conflictOrigin(report, work, entry, conflict).seconds, 5 * hour)
  }
  // 模拟经用户确认独立的另一设备和来源。这里不执行写命令或生产冲突判定。
  Object.assign(entry, { source: '自填乙', device: '掌机', counting: 'include', includeLifetime: true, conflicts: [] })
  const month = personalReport(list, library).years[0].months[0]
  assert.deepEqual([month.played, month.sources, month.seconds], [1, 2, 23400])
  assert.equal(personalReport(list, cases.unavailable.read_library).years[0].months[0].seconds, 5400)
})

test('桌面合成回包中单来源失败保旧值，可重读旧版和副本', () => {
  const before = cases.ready.read_library, failed = cases.sourceFailure.read_library
  const lookup = (lib, id) => lib.snapshot.sources.find(s => s.id === id)
  const old = lookup(before, 'demo-a'), cached = lookup(failed, 'demo-a')
  assert.equal(cached.state, 'failed')
  assert.equal(cached.lastSuccessAt, old.lastSuccessAt)
  assert.deepEqual(cached.games, old.games)
  assert.ok(lookup(failed, 'demo-b').lastSuccessAt > lookup(before, 'demo-b').lastSuccessAt)
  for (const key of ['ready', 'sourceFailure', 'stale', 'recovery']) {
    const lib = structuredClone(cases[key].read_library)
    assert.equal(personalReport(empty, lib).years[0].seconds, 127 * hour)
  }
  for (const key of ['unbound', 'empty', 'unavailable']) {
    assert.equal(personalReport(empty, cases[key].read_library).years.length, 0)
  }
})

test('同名异源不自动合并，明确关联只合并作品数，时长限已核对的独立范围', () => {
  const model = timed()
  const left = model.sources[0].games[0]
  left.device = 'PC'
  const right = { id: 'other', title, device: '掌机', play: [{ window: 'aug', seconds: hour }] }
  model.sources.push({ id: 'lab-b', platform: 'nintendo', state: 'ok',
    lastSuccessAt: '2026-12-18T00:00:00Z', games: [right] })
  assert.equal(derive(model).months[0].played, 2)
  left.workId = right.workId = 'confirmed'
  assert.equal(derive(model).months[0].played, 1)
  const month = personalReport(empty, asLibrary(model)).years[0].months[0]
  assert.deepEqual([month.played, month.sources, month.seconds], [1, 2, 21600])
  assert.deepEqual(derive(model).months[0].duration, { kind: 'subtotal', seconds: 21600 })
})

test('跨月时段或其他日历不拆秒数，明确的 UTC 月界按报告时区解释', () => {
  const model = example()
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: model.reportZone })
  assert.equal(day.format(new Date('2026-08-31T15:59:59Z')), '2026-08-31')
  assert.equal(day.format(new Date('2026-08-31T16:00:00Z')), '2026-09-01')
  model.windows.overlap = { ...model.windows.aug, grain: 'range', from: '2026-08-31', until: '2026-09-02' }
  model.windows.otherZone = { ...model.windows.aug, zone: 'UTC' }
  model.sources[0].games[0].play = [{ window: 'overlap', seconds: 500 }, { window: 'otherZone', seconds: 20000 }]
  assert.equal(derive(model).months[0].hero.seconds, undefined)
  const aug = personalReport(empty, asLibrary(model)).years[0].months[0]
  assert.equal(aug.key, '2026-08')
  assert.equal(aug.seconds, undefined)
  assert.equal(aug.hero.unlocks, 1)
})

// 旧实验的纯合成反例。这里手工写出获准进入快照的结果，用来核对消费层。
// 不解析文件、图片或旧库，也不实现任何账号接入。
function historyCases() {
  const ps = example(), xbox = example()
  ps.sources = [{ id: 'shop', platform: 'psn', state: 'ok', games: [] }]
  // 商店交易和微软活动日志都没有足够的游玩证据，保留在测试快照以外。
  const outside = {
    shop: { orderDate: '2026-08-04' },
    activity: { activityDatesUtc: ['2026-08-31', '2026-09-01'] }
  }
  xbox.windows.day.coverage = 'partial'
  xbox.sources = [{ id: 'console', platform: 'xbox', state: 'ok', games: [{
    id: 'g2', title: '纸翼归航', lifetimeSeconds: 15300,
    unlocks: [{ window: 'day', events: [{ id: 'a1', kind: 'achievement' }] }]
  }] }]
  return { ps, xbox, outside }
}

test('PSN 商店交易不进入游玩统计，手填保持独立', () => {
  const { ps, outside } = historyCases()
  assert.ok(outside.shop.orderDate)
  const library = asLibrary(ps), report = personalReport(empty, library)
  assert.equal(report.career.rows.length, 0)
  assert.deepEqual(report.years, [])
  const list = { ...empty, entries: [{ id: 'm2', title: '云上书店', workId: 'w2', device: '主机',
    source: '手填甲', minutes: 45, date: '2026-09', precision: 'month',
    counting: 'include', includeLifetime: true, conflicts: [] }] }
  const months = personalReport(list, library).years[0].months
  assert.deepEqual(months.map(m => [m.key, m.seconds]), [['2026-09', 2700]])
})

test('Xbox 累计、仅知日期的解锁和跨月接收日期不能组成月时长', () => {
  const { xbox, outside } = historyCases()
  const game = xbox.sources[0].games[0]
  assert.equal(outside.activity.activityDatesUtc.length, 2)
  assert.equal(game.unlocks[0].events[0].at, undefined)
  assert.equal(xbox.windows[game.unlocks[0].window].from, '2026-08-03')
  assert.equal(game.play, undefined)
  const report = personalReport(empty, asLibrary(xbox))
  assert.equal(report.career.seconds, 15300)
  const aug = report.years[0].months[0]
  assert.equal(aug.heroBasis, 'unlocks')
  assert.deepEqual([aug.footprintCount, aug.played, aug.seconds], [1, 0, undefined])
})

// 模拟两次提交相同的、已经核实的逐日合计。两次窗口 ID 不同，日历和时间范围相同。
// 用来检查个人报告的选数规则，不读取第三方文件，也不模拟站点的原始列名。
function repeatedDailySummary() {
  const m = example()
  const day = m.windows.day
  m.windows = {
    first: { ...day, from: '2026-02-03', until: '2026-02-04' },
    second: { ...day, from: '2026-02-05', until: '2026-02-06' },
    feb: { ...m.windows.aug, from: '2026-02-01', until: '2026-03-01' },
    period: m.windows.period
  }
  const source = m.sources[0]
  source.platform = 'xbox'
  source.games = [{
    id: 'console-pc', title: '花园气象站', device: 'PC', lifetimeSeconds: 100 * hour,
    play: [{ window: 'first', seconds: 45 * 60 }, { window: 'second', seconds: 15 * 60 }],
    unlocks: [{ window: 'feb', events: ['u1', 'u2', 'u3'].map(id => ({ id, kind: 'achievement' })) }]
  }]
  source.timeShares = [{ window: 'feb', ofWindow: 'period', gameId: 'console-pc', denominator: 'game', fraction: 0.2 }]
  for (const row of [...source.games[0].play]) {
    const otherId = row.window + '-repeat'
    m.windows[otherId] = { ...m.windows[row.window] }
    source.games[0].play.push({ ...row, window: otherId })
  }
  return m
}

test('同作两份相同日合计只选一次，生涯、占比、成就均不叠加到月时长', () => {
  const m = repeatedDailySummary()
  const game = m.sources[0].games[0]
  const collect = () => personalReport(empty, asLibrary(m))
  assert.equal(game.play.length, 4)
  const repeat = collect()
  assert.equal(repeat.career.seconds, 100 * hour)
  assert.deepEqual(repeat.years.flatMap(y => y.months.map(r => [r.key, r.seconds, r.played])),
    [['2026-02', hour, 1]])
  game.play = game.play.slice(0, 2)
  assert.deepEqual(collect(), repeat)
  delete game.play
  const feb = collect().years[0].months[0]
  assert.deepEqual([feb.hero.shares[0].fraction, feb.hero.unlocks, feb.seconds], [0.2, 3, undefined])
  assert.equal(collect().career.seconds, 100 * hour)
})

test('Schema 接受带小数秒的 UTC，拒绝无时区时刻、分母缺游戏、Nintendo 解锁和旧字段', () => {
  const missing = example(), nintendo = example(), xbox = example(), whole = example()
  whole.sources[0].timeShares = [
    { window: 'aug', ofWindow: 'period', denominator: 'source', fraction: 0.23 },
    { window: 'aug', gameId, ofWindow: 'aug', denominator: 'source', fraction: 0.40 },
    { window: 'period', gameId, ofWindow: 'period', denominator: 'source', fraction: 0.10 }
  ]
  delete missing.sources[0].timeShares[0].gameId
  nintendo.sources[0].platform = 'nintendo'
  xbox.sources[0].platform = 'xbox'
  xbox.sources[0].games[0].unlocks[0].events[0].at = '2026-08-31T15:59:59.9999999Z'
  const local = structuredClone(xbox)
  local.sources[0].games[0].unlocks[0].events[0].at = '2026-08-31T15:59:59.9999999'
  const history = historyCases()
  const invalidShop = structuredClone(history.ps), invalidActivity = structuredClone(history.xbox)
  invalidShop.sources[0].games.push({ id: 'shop-only', title: '云上书店', ...history.outside.shop })
  Object.assign(invalidActivity.sources[0].games[0], history.outside.activity)
  const valid = [demo, example(), timed(), twoSteamYears(), asLibrary(timed()).snapshot, whole, xbox, history.ps, history.xbox, repeatedDailySummary()]
  const extra = personalExamples()
  valid.push(...extra.valid)
  const invalid = [missing, nintendo, local, invalidShop, invalidActivity, ...extra.invalid]
  const script = `
    $ErrorActionPreference = 'Stop'
    # Windows 终端的默认代码页可能不同。管道中的合成 JSON 始终是 UTF-8。
    $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false, $true))
    try { $items = ConvertFrom-Json -InputObject ($reader.ReadToEnd()) -DateKind String }
    finally { $reader.Dispose() }
    foreach ($item in $items) {
      $json = ConvertTo-Json -InputObject $item -Depth 30 -Compress
      $matchesSchema = Test-Json -Json $json -SchemaFile ./library_snapshot.v2.schema.json -ErrorAction SilentlyContinue
      Write-Output $matchesSchema
    }`
  const result = execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: fileURLToPath(new URL('../contracts/', import.meta.url)), encoding: 'utf8', input: JSON.stringify([...valid, ...invalid])
  })
  assert.deepEqual(result.trim().split(/\s+/), [...valid.map(() => 'True'), ...invalid.map(() => 'False')])
})
