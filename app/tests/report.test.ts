import test from 'node:test'
import assert from 'node:assert/strict'
import fixture from '../../docs/contracts/example.synthetic.json' with { type: 'json' }
import { derive, duration, type Snapshot } from '../src/report.ts'
import { chooseTopic, topicRegistry } from '../src/topics.ts'
import { cover, inkRainSlots, stills, topicMedia } from '../src/media.ts'

const sample = () => structuredClone(fixture) as Snapshot

test('仅两个整月，按作品去重，不重复计算日期窗口', () => {
  const view = derive(sample())
  assert.equal(view.range, '8 月、9 月')
  assert.equal(view.year, '2026')
  assert.deepEqual(view.months.map(m => [m.number, m.played, m.seconds]), [[8, 9, 86*3600], [9, 6, 41*3600]])
  assert.equal(view.played, 10)
  assert.equal(view.seconds, 127*3600)
  assert.deepEqual(view.breakdown.map(p => [p.platform, p.seconds / 3600]),
    [['steam', 56], ['nintendo', 31], ['psn', 22], ['xbox', 18]])
})

test('连续日期证据和首玩决定故事，成就和天数限于该作', () => {
  const [aug, sep] = derive(sample()).months
  assert.equal(aug.hero?.title, '潮汐之外')
  assert.equal(aug.hero?.seconds, 38*3600)
  assert.equal(aug.hero?.unlocks, 16)
  assert.equal(aug.hero?.days, undefined)
  assert.deepEqual(aug.hero?.returning, { days: 94, from: '2026-05-06', to: '2026-08-08', window: 'returnDates' })
  assert.equal(sep.hero?.title, '长风原野')
  assert.equal(sep.hero?.first, '2026-09-03')
  assert.equal(sep.hero?.seconds, 19*3600)
  assert.equal(sep.hero?.days, 12)
  assert.equal(sep.hero?.unlocks, undefined)
  const changed = sample()
  changed.windows.returnDates.coverage = 'partial'
  delete changed.sources[1].games[0].firstPlayedOn
  assert.equal(derive(changed).months[0].hero?.returning, undefined)
  assert.doesNotMatch(derive(changed).months[1].story.text, /第一次/)
})

test('生涯和跨月窗口不加到当月，缺覆盖保留已知小计并隐藏分布', () => {
  const s = sample()
  const tides = s.sources[0].games[0]
  tides.lifetimeSeconds = 1000000
  tides.play![0].seconds = 10000
  delete s.sources[1].completePlayWindows
  const view = derive(s)
  assert.equal(view.months[0].hero?.seconds, 38*3600)
  assert.deepEqual(view.months[0].duration, { kind: 'subtotal', seconds: 86 * 3600 })
  assert.deepEqual(view.duration, { kind: 'subtotal', seconds: 127 * 3600 })
  assert.deepEqual(view.breakdown, [])
  s.windows.aug.zone = 'UTC'
  assert.deepEqual(derive(s).months.map(m => m.number), [9])
})

test('空成就列表、零时长和缺字段彼此独立，纯解锁不计游玩', () => {
  const s = sample()
  const [tides, clouds, sunken] = s.sources[0].games
  tides.unlocks![0].events = []
  clouds.play![0].seconds = 0
  delete sunken.play
  sunken.unlocks = [{window: 'aug', events: [{id: 'only'}]}]
  const aug = derive(s).months[0]
  assert.equal(aug.hero?.unlocks, 0)
  assert.equal(aug.games.find(g => g.id === 'clouds')?.seconds, 0)
  assert.equal(aug.games.find(g => g.id === 'sunken')?.seconds, undefined)
  assert.equal(aug.played, 7)
  assert.deepEqual(duration(0), { value: 0, unit: '小时' })
  assert.deepEqual(duration(61), { value: 61, unit: '秒' })
})

test('排名随事实变化，时间并列按稳定键选取，跨平台作品只计一次', () => {
  const s = sample()
  const steam = s.sources[0].games
  steam[1].play![0].seconds = 38*3600
  steam[1].workId = 'same'
  s.sources[1].games[1].workId = 'same'
  steam.reverse()
  const view = derive(s)
  assert.equal(view.months[0].hero?.id, 'clouds')
  assert.equal(view.played, 9)
  assert.equal(view.months[0].played, 8)
})

test('拒绝非演示、非 v2、混入其他来源的快照', () => {
  assert.throws(() => derive({ ...sample(), mode: 'personal' }))
  assert.throws(() => derive({ ...sample(), schemaVersion: 3 }))
  const s = sample()
  s.windows.aug.origin = 'user-import'
  assert.throws(() => derive(s))
})

test('按年月手选、恢复本月默认，墨雨通过月景 ID 取媒体且不改变年度底图', () => {
  const [aug, sep] = derive(sample()).months
  const prefs = chooseTopic(new Map(), sep.key, 'ink-rain')
  assert.equal(topicRegistry.resolve(sep.key, prefs).stage.id, 'ink-rain')
  assert.equal(topicRegistry.resolve(sep.key, prefs).monthly.id, 'autumn-rise')
  assert.equal(topicRegistry.resolve(aug.key, prefs).stage.id, 'five-towers')
  assert.equal(prefs.has(aug.key), false)
  assert.equal(topicRegistry.resolve(sep.key, chooseTopic(prefs, sep.key, 'auto')).stage.id, 'autumn-rise')
  assert.deepEqual(Object.values(inkRainSlots), ['background', 'thumbnail', 'loop', 'bgm'].map(k => 'theme.ink-rain.' + k))
  assert.ok(Object.values(inkRainSlots).every(id => topicMedia.has(id)))
  assert.ok(!Object.values(stills).some(p => p.includes('ink-rain')))
  assert.equal(cover('https://example.invalid/image'), undefined)
})
