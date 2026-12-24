import test from 'node:test'
import assert from 'node:assert/strict'
import { inkRainSlots } from '../src/media.ts'
import {
  chooseTopic, createTopicRegistry, monthCodes, stageLayers, topicRegistry, topics,
  type TopicChoices, type TopicId
} from '../src/topics.ts'

test('12 个自然月按月号寻址，缺月、逆序和跨年不改变基准', () => {
  const expected = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))
  assert.deepEqual(monthCodes, expected)
  assert.equal(new Set(topics.map(t => t.id)).size, 12)
  assert.equal(new Set(topics.flatMap(t => Object.values(t.assets))).size, 48)
  for (const [i, m] of expected.entries()) {
    assert.equal(topicRegistry.resolve('2025-' + m).stage, topics[i])
    assert.equal(topicRegistry.resolve('2026-' + m).monthly, topics[i])
  }
  assert.deepEqual(['2026-11', '2024-10', '2023-03'].map(p => topicRegistry.resolve(p).stage.title),
    ['日落调频', '比雨快一刀', '再贪一层'])
  assert.deepEqual(topicRegistry.resolve('2026-10').stage.assets, inkRainSlots)
})

test('手选只改当前档案的该年月，胶片跟随年月默认，恢复后保留其他选择', () => {
  const overrides = new Map<string, TopicId>([['2026-03', 'ink-rain']])
  const registry = createTopicRegistry(overrides)
  overrides.clear()
  const demo: TopicChoices = new Map()
  const initial = chooseTopic(demo, '2025-03', 'snow-line')
  const choices = chooseTopic(initial, '2026-03', 'sunset-radio')
  assert.equal(registry.resolve('2026-03', choices).monthly.id, 'ink-rain')
  assert.equal(registry.resolve('2026-03', choices).stage.id, 'sunset-radio')
  assert.equal(registry.resolve('2025-03', choices).stage.id, 'arcadia-open')
  assert.equal(registry.resolve('2025-03', new Map([['2025-03', 'snow-line']])).stage.id, 'arcadia-open')
  assert.equal(createTopicRegistry(new Map([['2024-01', 'snow-line']])).resolve('2024-01').monthly.id, 'arcadia-open')
  assert.equal(registry.resolve('2025-03', demo).stage.id, 'one-more-floor')
  assert.equal(registry.resolve('2026-03', demo).stage.id, 'ink-rain')
  assert.equal(topicRegistry.resolve('2026-03').stage.id, 'one-more-floor')
  const reset = chooseTopic(choices, '2026-03', 'auto')
  assert.deepEqual(reset, initial)
  assert.equal(registry.resolve('2026-03', reset).stage.id, 'ink-rain')
  assert.equal(registry.resolve('2026-03', reset).choice, undefined)
  assert.equal(demo.size, 0)
})

test('已下架的主题逐层回退，非法年月不会落入一月或污染偏好', () => {
  const stale = new Map<string, TopicId>([['2026-01', 'removed' as TopicId]])
  const registry = createTopicRegistry(stale)
  assert.equal(registry.resolve('2026-01', stale).stage, topics[0])
  assert.equal(registry.resolve('2026-01', stale).choice, undefined)
  assert.throws(() => chooseTopic(stale, '2026-01', 'bad' as TopicId), RangeError)
  for (const key of ['2026-00', '2026-13', '0000-01', '2026-1', '2026-01-01', '2026-04 ', 'x026-03']) {
    assert.throws(() => topicRegistry.resolve(key), RangeError)
    assert.throws(() => chooseTopic(stale, key, 'auto'), RangeError)
    assert.throws(() => createTopicRegistry(new Map([[key, 'full-sail']])), RangeError)
  }
})

test('月度舞台与年度母版、游戏统计无关，切遍所有候选不改胶片', () => {
  for (const m of monthCodes) {
    const key = '2026-' + m
    const original = topicRegistry.resolve(key)
    for (const topic of topics) {
      const result = topicRegistry.resolve(key, chooseTopic(new Map(), key, topic.id))
      assert.equal(result.stage, topic)
      assert.equal(result.monthly, original.monthly)
      assert.deepEqual(Object.keys(result.stage).sort(), ['assets', 'id', 'layout', 'palette', 'title', 'touch'])
    }
  }
})

test('只有可用 ID 才能播放，缺缩略图回静帧，缺静帧保留该主题配色，动效与声音独立', () => {
  for (const t of topics) {
    const { background, thumbnail, loop, bgm } = t.assets
    const available = new Set([background, thumbnail, loop, bgm])
    const full = { motion: true, sound: true }
    assert.deepEqual(stageLayers(t, available, full), { palette: t.palette, thumbnail, still: background, loop, bgm })
    assert.equal(stageLayers(t, available, { ...full, sound: false }).bgm, undefined)
    assert.equal(stageLayers(t, available, { ...full, motion: false }).loop, undefined)
    assert.equal(stageLayers(t, available, { ...full, motion: false }).bgm, bgm)
    available.delete(thumbnail)
    assert.equal(stageLayers(t, available, full).thumbnail, background)
    available.delete(loop)
    assert.equal(stageLayers(t, available, full).still, background)
    assert.equal(stageLayers(t, available, full).loop, undefined)
    assert.deepEqual(stageLayers(t, new Set(['assets_review/x.webp']), full), {
      palette: t.palette, thumbnail: undefined, still: undefined, loop: undefined, bgm: undefined
    })
  }
})

test('全年 12 个月三母版、浅色画卷、安全区与三梯队触点契约一致', () => {
  assert.equal(topics[0].id, 'arcadia-open')
  assert.equal(topics[0].title, '乐园照常营业')
  assert.ok(topics[0].layout.safeArea.x + topics[0].layout.safeArea.width <= .375 + 1e-9)
  assert.ok(topics[1].layout.safeArea.x + topics[1].layout.safeArea.width <= .375 + 1e-9)
  assert.deepEqual(topics.filter(t => t.layout.mode === 'split').map(t => t.id), ['lunar-studio', 'sunset-radio'])
  assert.deepEqual(topics.filter(t => t.layout.tone === 'light').map(t => t.id),
    ['one-more-floor', 'lunar-studio', 'full-sail', 'five-towers'])
  assert.deepEqual(topics.filter(t => t.layout.align === 'top').map(t => t.id), ['one-more-floor', 'full-sail'])
  assert.equal(topics[8].layout.bleedCrop, .025)
  assert.ok(Math.abs(topics[10].layout.safeArea.x + topics[10].layout.safeArea.width - .35) < 1e-9)
  assert.equal(topics[2].touch?.cards?.length, 5)
  assert.equal(topics[11].touch?.dishes?.length, 12)
  assert.equal(topics[11].touch?.dishes?.[0].targetTopicId, 'arcadia-open')
  assert.deepEqual(topics[11].touch?.dishes?.map(d => d.targetTopicId), topics.map(t => t.id))
  for (const t of topics) {
    const { x, y, width, height } = t.layout.safeArea
    assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1 && y + height <= 1)
    assert.equal(t.palette.length, 3)
    for (const color of t.palette) assert.match(color, /^#[\da-f]{6}$/i)
    assert.ok(t.touch, t.id + ' 应配置三梯队轻触点')
    const [u, v] = t.touch.anchor
    const clearOfCopy = u > x + width || (t.layout.align === 'top' && v > y + height + .12)
    assert.ok(clearOfCopy && u >= 0 && u <= 1 && v >= 0 && v <= 1, t.id)
  }
})
