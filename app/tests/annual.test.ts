import test from 'node:test'
import assert from 'node:assert/strict'
import annual from '../../docs/contracts/annual.synthetic.json' with { type: 'json' }
import { derive, hasPlatinum, two, type Snapshot } from '../src/report.ts'
import { cover, emblems } from '../src/media.ts'
import { formatTime } from '../src/metric-text.ts'

const demo = () => structuredClone(annual) as Snapshot
const year = derive(demo())

test('四平台 77 份月足迹归到 29 款作品，时长、解锁与全年统计闭合', () => {
  assert.equal(year.annual, true)
  assert.equal(year.range, '全年')
  assert.equal(year.year, '2026')
  assert.equal(year.seconds, 594 * 3600)
  assert.equal(year.duration.kind, 'complete')
  assert.deepEqual(year.breakdown.map(b => [b.platform, b.seconds / 3600]),
    [['steam', 219], ['nintendo', 118], ['psn', 140], ['xbox', 117]])
  const appearances = year.months.flatMap(m => m.games)
  assert.equal(appearances.length, 77)
  assert.equal(new Set(appearances.map(g => g.key)).size, 29)
  assert.equal(year.played, 29)
  assert.equal(year.footprintCount, 29)
  assert.equal(year.unlocks, 177)
  assert.equal(appearances.reduce((n, g) => n + (g.unlocks ?? 0), 0), year.unlocks)
  for (const game of year.rows) {
    const months = appearances.filter(g => g.key === game.key)
    assert.equal(months.reduce((n, g) => n + g.seconds!, 0), game.seconds)
    assert.ok(months.every(g => cover(g.id) || emblems.has(g.id)))
    if (months[0].platform === 'nintendo') assert.equal(game.unlocks, undefined)
  }
  assert.equal(year.rows[0].title, '纸牌高塔')
  assert.equal(formatTime(year.rows[0].seconds), '73 小时 10 分钟')
})

test('十二个月各有手记，足迹和主角由数据推导，重返和白金只出现在有证据的月份', () => {
  const { months } = year
  assert.deepEqual(months.map(m => m.key), Array.from({ length: 12 }, (_, i) => '2026-' + two(i + 1)))
  assert.deepEqual(months.map(m => m.hero?.id),
    ['orbit', 'rain', 'deck', 'lens', 'ridge', 'pier', 'sail', 'tides', 'prairie', 'bridge', 'late', 'dinner'])
  assert.equal(new Set(months.map(m => m.story.title)).size, 12)
  assert.equal(new Set(months.map(m => m.story.text)).size, 12)
  assert.equal(formatTime(months[0].seconds), '47 小时 17 分钟')
  assert.equal(months[2].hero?.days, 21)
  assert.equal(months[7].hero?.returning?.days, 94)
  assert.equal(months[7].seconds, 86 * 3600)
  assert.equal(months[8].seconds, 41 * 3600)
  assert.equal(months[8].hero?.days, 12)
  assert.deepEqual(months.flatMap(m => m.games.filter(hasPlatinum).map(g => [m.number, g.id])), [[11, 'bridge']])
  assert.deepEqual(year.rows.filter(hasPlatinum).map(g => g.title), ['夜雨断桥'])
})

test('换了主角不用原来的故事，缺月也不会为凑足十二章补空白页', () => {
  const snapshot = demo()
  const games = snapshot.sources.flatMap(source => source.games)
  games.find(g => g.id === 'orbit')!.play![0].seconds = 3600
  const changed = derive(snapshot)
  assert.notEqual(changed.months[0].hero?.id, 'orbit')
  assert.notEqual(changed.months[0].story.title, year.months[0].story.title)
  for (const g of games) {
    g.play = g.play?.filter(p => p.window !== 'dec')
    g.unlocks = g.unlocks?.filter(p => p.window !== 'dec')
  }
  for (const s of snapshot.sources) s.completePlayWindows = s.completePlayWindows?.filter(id => id !== 'dec')
  delete snapshot.windows.dec
  const partial = derive(snapshot)
  assert.equal(partial.annual, false)
  assert.equal(partial.months.length, 11)
  assert.equal(partial.months.at(-1)?.key, '2026-11')
})
