// 只读本目录 HTML 的固定算例，绝不打开文件选择框、个人档案、账号或第三方导出。
// 合成的个人模式只用于调用当前统计函数，不实现真实导入、身份映射、IPC 或数据库事务。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { personalReport } from '../../app/src/manual/report.ts'

const lab = readFileSync(new URL('./replay-lab.html', import.meta.url), 'utf8')
const examples = JSON.parse(lab.match(/<script type="application\/json" id="synthetic">([^<]+)<\/script>/)[1])
const blank = { entries: [], works: [], version: 'synthetic', canUndo: false }
const hour = 3600

test('回顾三处标签相同，甲的八月值和跨月次序都可能不同', () => {
  assert.deepEqual([examples.lifetime, examples.referenceHours], [120, 100])
  for (const scale of [0.5, 1, 2]) {
    const outcomes = examples.cases.map((table, i) => {
      const [[a, b], [c, d]] = table.map(row => row.map(n => scale * n))
      const total = a + b + c + d
      assert.equal(total, examples.referenceHours * scale)
      assert.equal((a + b) / total, 0.2)
      assert.equal(a / (i === 0 ? a + b : a + c), 0.3)
      assert.equal((a + c) / total, 0.1)
      assert.ok(examples.lifetime >= a + c)
      return [a, Math.sign(a - c)]
    })
    assert.deepEqual(outcomes, [[6 * scale, 1], [3 * scale, -1]])
  }
})

test('合计 100% 仍不能辨别横向或纵向分母', () => {
  // 四格分别为八月甲、八月乙、九月甲、九月乙。纵横百分比都为 50%。
  const grid = [[5, 5], [5, 5]]
  for (const row of grid) for (const [i, v] of row.entries()) {
    assert.equal(v / (row[0] + row[1]), 0.5)
    assert.equal(v / (grid[0][i] + grid[1][i]), 0.5)
  }
  // 这里人为规定四舍五入，只证明显示为零具有歧义，不假定平台的舍入规则。
  assert.equal(Math.round(0.004 * 100), Math.round(0 * 100))
})

const zone = 'Asia/Shanghai'
function span(from, until, grain = 'month', coverage = 'complete') {
  return { origin: 'user-import', from, until, zone, grain, coverage }
}
function report({ games = [], timeShares = [], windows = {}, platform = 'steam', list = blank,
  state = 'ready', sourceState = 'ok' } = {}) {
  const snapshot = {
    schemaVersion: 2, mode: 'personal', reportZone: zone, generatedAt: '2026-12-20T00:00:00Z',
    windows: {
      aug: span('2026-08-01', '2026-09-01'),
      // 这里假定已知道排他端点和日历，虚构的 12 月截点与真实报告无关。
      season: span('2026-01-01', '2026-12-10', 'range'),
      early: span('2026-12-01', '2026-12-10', 'range', 'partial'),
      ...windows
    },
    sources: [{ id: 'fake', platform, state: sourceState, games, timeShares }]
  }
  return personalReport(list, { status: { state, failures: [], backup: 'current' }, snapshot })
}
const a = { id: 'a', title: '云海观星', lifetimeSeconds: 120 * hour }
const b = { id: 'b', title: '山风小径' }
const share = (gameId, fraction, denominator = 'source', window = 'aug', ofWindow = 'aug') =>
  ({ gameId, fraction, denominator, window, ofWindow })
const oneMonth = stats => stats.years[0].months[0]

test('月度总图只记平台比例，常玩榜跨月占比不能转换成某作月数据', () => {
  const summary = { window: 'aug', ofWindow: 'season', denominator: 'source', fraction: 0.2 }
  const timeShares = [summary, share('a', 0.1, 'source', 'season', 'season')]
  const s = report({ games: [a], timeShares })
  const aug = oneMonth(s)
  assert.equal(aug.sourceShares[0].fraction, 0.2)
  assert.deepEqual([aug.hero, aug.played, aug.seconds, aug.footprintCount], [undefined, 0, undefined, 0])
  assert.equal(s.career.seconds, 120 * hour)
  assert.deepEqual(report({ games: [a], timeShares: timeShares.slice(1) }).years, [])
})

test('可比的月卡可以选主角，各占自身回顾期的月卡不能互排', () => {
  const games = [a, b]
  const direct = [share('a', 0.3), share('b', 0.7)]
  const common = oneMonth(report({ games, timeShares: [...direct, { ...direct[1] }] }))
  assert.deepEqual([common.hero.title, common.heroBasis, common.played, common.seconds], [b.title, 'share', 2, undefined])
  assert.equal(common.hero.shares.length, 1)
  const separate = direct.map(row => ({ ...row, denominator: 'game', ofWindow: 'season' }))
  const own = oneMonth(report({ games, timeShares: separate }))
  assert.deepEqual([own.hero, own.played, own.seconds], [undefined, 2, undefined])
  assert.equal(own.rows.flatMap(row => row.shares).length, 2)
  const active = { ...a, play: [{ window: 'aug', activeDates: ['2026-08-07'] }] }
  const traced = oneMonth(report({ games: [active, b], timeShares: separate }))
  assert.deepEqual([traced.hero.title, traced.heroBasis, traced.seconds], [a.title, 'days', undefined])
})

test('十二月只覆盖一段时间，部分占比不抢整月主角，缺少日历匹配则不强归月', () => {
  const args = { games: [a], timeShares: [share('a', 0.6, 'source', 'early', 'early')] }
  const month = oneMonth(report(args))
  assert.deepEqual([month.key, month.played, month.hero, month.duration.kind], ['2026-12', 1, undefined, 'unknown'])
  assert.equal(month.rows[0].shares[0].part.coverage, 'partial')
  const windows = { early: { ...span('2026-12-01', '2026-12-10', 'range', 'partial'), zone: 'UTC' } }
  assert.deepEqual(report({ ...args, windows }).years, [])
})

function manual(month, minutes, id = month) {
  return { id, workId: 'work', title: a.title, source: '本人核对', device: 'PC', precision: 'month',
    date: month, minutes, counting: 'include', includeLifetime: true, conflicts: [] }
}
test('五个八月只记足迹，补上一笔再撤回不会编出别年的时长', () => {
  const entries = Array.from({ length: 5 }, (_, i) => manual((2022 + i) + '-08', null))
  const list = { ...blank, entries, works: [{ id: 'work', title: a.title, platformGames: [] }] }
  const first = personalReport(list)
  assert.deepEqual(first.years.map(y => y.key), ['2026', '2025', '2024', '2023', '2022'])
  for (const m of first.years.flatMap(y => y.months)) {
    assert.deepEqual([m.played, m.footprintCount, m.hero, m.seconds, m.rows[0].days], [1, 1, undefined, undefined, undefined])
  }
  assert.equal(first.career.played, 1)
  assert.equal(first.career.seconds, undefined)
  entries[2].minutes = 90
  const next = personalReport(list)
  assert.deepEqual(next.years.map(y => y.seconds), [undefined, undefined, 5400, undefined, undefined])
  assert.deepEqual(next.career.duration, { kind: 'subtotal', seconds: 5400 })
  entries[2].minutes = null // 模拟撤回后的读回内容
  assert.deepEqual(personalReport(list), first)
  entries[2].minutes = 0
  assert.equal(personalReport(list).years[2].seconds, 0)
})

test('第三方作品汇总无法定位月份、来源和会话，404 不代表空库', () => {
  // 两段虚构经历，对外展示的作品归属、加入日期与记录的总小时相同。
  const projection = sessions => ({
    platforms: ['主机甲', '电脑乙'], added: '2026-06-01',
    hours: Math.round(sessions.reduce((sum, s) => sum + s.minutes, 0) / 6) / 10
  })
  const one = [{ date: '2026-08-01', device: '主机甲', minutes: 60 }]
  const two = [{ date: '2026-09-03', device: '电脑乙', minutes: 60 }]
  assert.deepEqual(projection(one), projection(two))
  assert.equal(projection([{ minutes: 2 }]).hours, 0)
  // 模拟外部读取失败后沿用旧快照。真正的 404 处置、授权和删除由独立流程判定。
  const games = [{ ...b, play: [{ window: 'aug', seconds: hour }] }]
  assert.deepEqual(report({ games, state: 'stale', platform: 'xbox' }), report({ games, platform: 'xbox' }))
})

test('性能明细与会话汇总裁列后可完全一样，不能按行相加或按标题去重', () => {
  const session = { title: b.title, date: '2026-08-14 17:30:00', elapsed: 900, formatted: '00:15:00' }
  const samples = [0, 1, 2].map(sample => ({ ...session, sample }))
  const keep = ({ title, date, elapsed, formatted }) => [title, date, elapsed, formatted]
  assert.deepEqual(keep(session), keep(samples[0]))
  assert.equal(samples.reduce((sum, s) => sum + s.elapsed, 0), 2700)
  assert.equal(session.elapsed, 900)
  // 同名作品有两次会话、同一行重报，均可能出现。题设另给已核对的不同会话和归属。
  const known = [session, { ...session, date: '2026-08-14 18:30:00' }]
  const total = known.reduce((sum, s) => sum + s.elapsed, 0)
  const day = span('2026-08-14', '2026-08-15', 'day', 'partial')
  const games = [{ ...b, play: [{ window: 'day', seconds: total }, { window: 'copy', seconds: total }] }]
  const m = oneMonth(report({ games, windows: { day, copy: { ...day } }, platform: 'xbox' }))
  assert.deepEqual([m.duration.kind, m.seconds, m.rows[0].days], ['subtotal', 1800, 1])
})

test('无偏移时刻会在回拨时重名，开始时刻加净时长也不能确定结束日', () => {
  const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short', timeStyle: 'medium' })
  const t1 = new Date('2026-11-01T05:30:00Z'), t2 = new Date('2026-11-01T06:30:00Z')
  assert.equal(t2 - t1, 3600000)
  assert.equal(clock.format(t1), clock.format(t2))
  // 虚构会话从八月末 23:40 开始，有效用时 15 分钟，中间可能暂停 20 分钟。
  const start = Date.parse('2026-08-31T23:40:00Z')
  const end = pauseMinutes => new Date(start + (15 + pauseMinutes) * 60000).toISOString().slice(0, 7)
  assert.deepEqual([end(0), end(20)], ['2026-08', '2026-09'])
  const windows = { cross: span('2026-08-31', '2026-09-02', 'range', 'partial') }
  const games = [{ ...b, play: [{ window: 'cross', seconds: 900 }] }]
  assert.deepEqual(report({ games, windows, platform: 'xbox' }).years, [])
})

test('同一台主机的月总数不能给单一用户，逐人逐作核实后只用本人范围', () => {
  const split = [[1800, 5400], [3600, 3600]]
  assert.equal(split[0].reduce((x, y) => x + y), split[1].reduce((x, y) => x + y))
  assert.notEqual(split[0][0], split[1][0])
  // 只给已核实的第一套情形中第一人的作品。无姓名、家庭成员或额外资料传入快照。
  const games = [{ ...b, device: '掌机', play: [{ window: 'aug', seconds: split[0][0] }] }]
  const m = oneMonth(report({ games, platform: 'nintendo' }))
  assert.deepEqual([m.seconds, m.duration.kind, m.hero.unlocks, m.hero.days], [1800, 'subtotal', undefined, undefined])
})

test('单作授权和整库预览分开，额外作品、重复或缺块均不能通过合成的范围核对', () => {
  const lab = JSON.parse(readFileSync(new URL('../backend/steam-preview.synthetic.json', import.meta.url), 'utf8'))
  const library = lab.owned.response
  assert.equal(library.games.length, 5)
  const [target, other] = library.games
  // 仅为申请范围的验收判据，不能用来放行真实账号请求，亦不声明现有后端已经做了此检查。
  const scope = ({ game_count, games }) => {
    if (!Array.isArray(games) || games.length !== game_count) return 'incomplete'
    if (games.length === 0) return 'not-visible'
    if (games.length !== 1 || games[0].appid !== target.appid) return 'outside'
    return 'one'
  }
  assert.equal(scope(library), 'outside')
  assert.equal(scope({ game_count: 1, games: [target] }), 'one')
  assert.equal(scope({ game_count: 1, games: [other] }), 'outside')
  assert.equal(scope({ game_count: 2, games: [target, target] }), 'outside')
  assert.equal(scope({ game_count: 0, games: [] }), 'not-visible')
  assert.equal(scope({ game_count: 0 }), 'incomplete')
  assert.equal(scope({ game_count: 2, games: [target] }), 'incomplete')
})

test('与 Rust 首款虚构游戏对照，累计和解锁单位分开核实，回顾确认游玩后仍无月秒数', () => {
  const fixture = JSON.parse(readFileSync(new URL('../backend/steam-preview.synthetic.json', import.meta.url), 'utf8'))
  const first = fixture.owned.response.games[0], gameId = String(first.appid)
  const events = fixture.achievements[gameId].playerstats.achievements
  assert.deepEqual(events.filter(e => e.achieved === 1).map(e => e.unlocktime), [1785513600, 0, undefined])
  assert.equal(first.playtime_forever, 135)
  // 手工建立预览消费结果，既不从网络读取也不复刻 Rust 解码器。
  const game = { id: gameId, title: first.name }
  const options = { games: [game], sourceState: 'partial' }
  assert.equal(report(options).career.seconds, undefined)
  assert.deepEqual(report(options).years, [])
  game.lifetimeSeconds = 135 * 60 // 只在本例先假定分钟语义获证
  assert.equal(report(options).career.seconds, 8100)
  assert.deepEqual(report(options).years, [])
  const at = new Date(1785513600 * 1000).toISOString() // 再假定唯一有效时刻的秒语义获证
  assert.equal(at, '2026-07-31T16:00:00.000Z')
  options.windows = { utc: { ...span('2026-07-31', '2026-08-01', 'day', 'partial'), zone: 'UTC' } }
  game.unlocks = [{ window: 'utc', events: [{ id: events[0].apiname, kind: 'achievement', at }] }]
  const unlocked = oneMonth(report(options))
  assert.deepEqual([unlocked.key, unlocked.unlocks, unlocked.played, unlocked.seconds], ['2026-08', 1, 0, undefined])
  options.list = { ...blank, entries: [{ ...manual('2026-08', null), title: first.name }],
    works: [{ id: 'work', title: first.name, platformGames: [{ sourceId: 'fake', gameId, platform: 'steam' }] }] }
  const withFootprint = report(options)
  const aug = oneMonth(withFootprint)
  assert.deepEqual([aug.footprintCount, aug.played, aug.unlocks, aug.seconds], [1, 1, 1, undefined])
  assert.equal(withFootprint.career.seconds, 8100)
})

test('PSN 年报复看只选同年新版本，精确到日的奖杯独立成章', () => {
  // 研究判据，不调用存储。这里只有个人已确认属于同一来源、同一年份的两个修订。
  const revisions = [{ year: 2026, checked: '2026-12-22', hours: 40, trophies: 10 },
    { year: 2026, checked: '2027-01-03', hours: 42, trophies: 11 }]
  const newest = new Map()
  for (const r of [revisions[1], revisions[0], revisions[1]]) {
    if (!newest.has(r.year) || newest.get(r.year).checked < r.checked) newest.set(r.year, r)
  }
  assert.deepEqual([...newest.values()], [revisions[1]])
  assert.deepEqual(report({ platform: 'psn' }).years, [])
  const event = { id: 'badge-1', kind: 'bronze' }
  const games = [{ ...b, unlocks: [{ window: 'day', events: [event] }, { window: 'aug', events: [event] }] }]
  const windows = { day: span('2026-08-12', '2026-08-13', 'day', 'partial'),
    aug: span('2026-08-01', '2026-09-01', 'month', 'partial') }
  const aug = oneMonth(report({ platform: 'psn', games, windows }))
  assert.deepEqual([aug.key, aug.footprintCount, aug.played, aug.unlocks, aug.seconds], ['2026-08', 1, 0, 1, undefined])
  assert.equal(aug.hero.sources[0].evidence[0].events[0].at, undefined)
})
