import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { parse } from 'parse5'
import annual from '../../docs/contracts/annual.synthetic.json' with { type: 'json' }
import type { Snapshot } from '../src/evidence.ts'
import { describeBook, momentTheme, selectMoments, suggestMoments } from '../src/share/moments.ts'
import { offlineReplay, replayFrame, replayShots } from '../src/share/moment-replay.ts'
import { topicMedia } from '../src/media.ts'
import { projectSyntheticDemoShare, verifiedPersonalShare } from '../../web/projector/redact.ts'
import { example, sample } from './manual-data.ts'

const fixture = annual as Snapshot
const list = sample([
  example({ date: '2026-01', workId: 'clocks', title: '风过钟楼', source: 'Xbox', minutes: 85 }),
  example({ date: '2026-03', workId: 'paper', title: '纸船航线', source: 'Switch', minutes: 720, days: 5 }),
  example({ date: '2026-03', workId: 'tide', title: '潮声列车', source: 'PSN', minutes: 90, days: 5 }),
  example({ date: '2026-07', workId: 'firefly', title: '萤火剧场', source: 'PSN', minutes: null }),
  example({ date: '2026-09', workId: 'post', title: '月光邮局', source: 'Steam', minutes: 1500, days: 11, note: 'PRIVATE_NEVER_EXPORT' }),
  example({ date: '2026-11', workId: 'clocks', title: '风过钟楼', source: 'Xbox', minutes: 0 }),
  example({ precision: 'lifetime', date: undefined, workId: 'career', title: '生涯数字', source: 'Steam', minutes: 87600 })
])

test('默认精选只投影公开数字与正式画境，名称、故事、徽标、关联凭据全不进入画幅', () => {
  const report = verifiedPersonalShare({ list }, {
    year: '2026', badgeLabel: '风过钟楼', studioPath: 'https://studio.example.invalid/',
    topicOverrides: { '2026-01': 'ink-rain' }
  })
  assert.deepEqual(suggestMoments(report), [1, 3, 9])
  const book = selectMoments(report, [9, 3, 1])
  assert.deepEqual(book.rows.map(m => m.number), [1, 3, 9])
  assert.equal(book.rows[0].topicId, 'ink-rain')
  assert.equal(topicMedia.get(momentTheme(book.rows[0].topicId).assets.background), './media/topic-ink-rain.webp')
  assert.match(describeBook(book), /01 月，1 款游戏.*03 月，2 款游戏.*09 月，1 款游戏.*25 小时.*11 天/)
  assert.doesNotMatch(JSON.stringify(book), /风过钟楼|纸船航线|潮声列车|月光邮局|生涯数字|PRIVATE|studio|g-0|cover|device|badge|hero|story|10 天/)
  assert.doesNotMatch(JSON.stringify(replayShots(book)), /月光邮局|萤火剧场|纸船航线|11 月|07 月|PRIVATE/)
  const named = selectMoments(report, [3], true)
  assert.match(named.rows[0].caption, /纸船航线/)
  assert.match(named.rows[0].caption, /潮声列车/)
  assert.doesNotMatch(describeBook(named), /天|月光邮局|风过钟楼/)
})

test('精选不能扩大脱敏报告的月份、作品、平台和指标范围，不能以原故事恢复数据', () => {
  const report = verifiedPersonalShare({ list }, {
    year: '2026', excludedTitles: new Set(['风过钟楼']), includedMonths: new Set(['2026-03', '2026-09', '2026-11']),
    includedPlatforms: new Set(['steam', 'nintendo', 'xbox']), includeDuration: false, includeDays: false,
    includeShares: false, includeUnlocks: false, includePlatformBreakdown: false
  })
  assert.deepEqual(suggestMoments(report), [3, 9])
  const book = selectMoments(report, [9, 3], true)
  assert.match(describeBook(book), /纸船航线.*月光邮局/)
  assert.doesNotMatch(JSON.stringify(book), /Xbox|风过钟楼|PSN|潮声列车|天|小时|分钟|秒|解锁|占比|PRIVATE/)
  for (const invalid of [[], [0], [13], [3, 3], [7, 9], [11]]) {
    assert.throws(() => selectMoments(report, invalid), /一至三个月/)
  }
  const annual = projectSyntheticDemoShare(fixture)
  assert.throws(() => selectMoments(annual, [1, 2, 3, 4]), /一至三个月/)
  assert.throws(() => selectMoments({ ...report, ...{ account: 'no' } }, [3]), /Unexpected field/)
  assert.throws(() => selectMoments({ ...report, badgeLabel: '2026-11-30' }, [3]), /audit failed/)
})

test('明确零值、部分时长、未知、仅平台占比各自保真，不从天数、占比或解锁推算时间', () => {
  const report = verifiedPersonalShare({ list }, { year: '2026' })
  const book = selectMoments(report, [7, 11])
  assert.deepEqual(book.rows[0].facts, [])
  assert.deepEqual(book.rows[1].facts, ['已知时长小计 0 分钟'])
  const single = verifiedPersonalShare({ list }, { year: '2026', includedMonths: new Set(['2026-09']) })
  const month = single.months[0], game = month.games[0]
  month.duration = { kind: 'subtotal', seconds: 1 }
  game.days = month.unlocks = 0
  game.daysPartial = true
  assert.deepEqual(selectMoments(single, [9]).rows[0].facts, ['已知时长小计 1 秒', '已知游玩 0 天', '已知解锁 0 项'])
  month.duration = { kind: 'unknown' }
  month.games = []
  month.played = month.footprintCount = 0
  delete month.heroKey
  delete month.unlocks
  month.sourceShares.push({ platform: 'steam', period: month.key, fraction: 0, denominator: 'source',
    yearComplete: false, monthComplete: true })
  const summary = describeBook(selectMoments(single, [9]))
  assert.match(summary, /平台记录.*Steam.*本月占平台所给区间时长 0%/)
  assert.doesNotMatch(summary, /0 款|分钟|小时|秒|月光邮局/)
  report.months[0].sourceShares.push({ ...month.sourceShares[0], period: report.months[0].key, fraction: .875 })
  assert.doesNotMatch(describeBook(selectMoments(report, [1])), /87.5%|占平台/)
})

test('一至三幕保持月序，镜头时间单调，静态片头和片尾均使用同一张竖图', () => {
  const report = projectSyntheticDemoShare(fixture)
  for (const months of [[8], [7, 2], [11, 2, 4]]) {
    const book = selectMoments(report, months)
    const shots = replayShots(book)
    assert.equal(shots.length, 1 + 2 * months.length)
    assert.equal(shots[0].label, describeBook(book))
    assert.equal(shots[0].start, 0)
    assert.equal(shots[1].start, 3)
    assert(shots.every((shot, i) => shot.start < 27 && (!i || shot.start > shots[i - 1].start)))
    assert.deepEqual(shots.filter(s => s.wide).map(s => s.row?.number), [...months].sort((a, b) => a - b))
  }
})

test('回放和视频的淡入、画面推进、末尾回封及精简动效使用一致时间轴', () => {
  const report = projectSyntheticDemoShare(fixture)
  for (const months of [[4], [1, 9], [6, 7, 12]]) {
    const starts = replayShots(selectMoments(report, months)).map(shot => shot.start)
    for (const [i, at] of [...starts, 27].entries()) {
      const first = replayFrame(starts, at, false)
      assert.equal(first.index, i % starts.length)
      assert.equal(first.previous, i - 1)
      assert.equal(first.opacity, i ? 0 : 1)
      assert.equal(first.scale, 1)
      const blend = replayFrame(starts, at + .275, false)
      assert(Math.abs(blend.opacity - (i ? .5 : 1)) < 1e-8)
      const visible = replayFrame(starts, at + .8, false)
      assert.equal(visible.opacity, 1)
      assert(visible.index ? visible.scale > 1 && visible.scale < 1.028 : visible.scale === 1)
      const still = replayFrame(starts, at + .2, true)
      assert.equal(still.index, first.index)
      assert.equal(still.scale, 1)
      assert.equal(still.behindScale, 1)
      assert.equal(still.opacity, 1)
    }
    assert.equal(replayFrame(starts, 30, false).index, 0)
  }
})

test('离线回放只嵌入入选画幅和转义文字，样式和播放器受 CSP 摘要约束', async () => {
  const report = projectSyntheticDemoShare(fixture)
  const title = '秘境"><img src=x onerror="run()"><script>run()</script>'
  report.months[0].games[0].title = title
  const share = async (names: boolean, stale = false) => {
    const book = selectMoments(report, [1], names)
    const player = {
      querySelectorAll: () => replayShots(book).map(shot => ({
        width: shot.row ? 810 : 1080, height: shot.row ? 1440 : 1920,
        dataset: { shot: String(shot.start) },
        getAttribute: () => stale ? '上一次绘制的画幅' : shot.label,
        toDataURL: () => 'data:image/jpeg;base64,/9j/2Q=='
      })),
      querySelector: () => ({ checked: false })
    } as unknown as HTMLElement
    return offlineReplay(book, player)
  }
  const html = await share(true)
  assert.match(html, /秘境&quot;&gt;&lt;img/)
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval|file:|https?:|<audio|<video|<iframe|coverId|heroKey|studioPath/)
  const nodes = parse(html)
  const body = nodes.childNodes.find(n => n.nodeName === 'html')!
  assert('childNodes' in body)
  const assets = body.childNodes.flatMap(n => 'childNodes' in n ? n.childNodes : [])
    .filter(n => n.nodeName === 'style' || n.nodeName === 'script')
  assert.equal(assets.length, 2)
  for (const element of assets) {
    assert('childNodes' in element)
    const text = element.childNodes[0]
    assert('value' in text)
    const hash = createHash('sha256').update(text.value).digest('base64')
    assert(html.includes(element.nodeName + "-src 'sha256-" + hash + "'"))
    assert.doesNotMatch(text.value, /秘境|run\(\)/)
  }
  assert.doesNotMatch(await share(false), /秘境|run\(\)/)
  await assert.rejects(share(false, true), /回放已更改/)
})
