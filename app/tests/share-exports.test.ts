import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import annual from '../../docs/contracts/annual.synthetic.json' with { type: 'json' }
import type { Snapshot } from '../src/evidence.ts'
import { medallionPng, offlineHtml, posterPng } from '../src/share/exports.ts'
import { medallionSvg } from '../src/share/medallion.ts'
import { drawPoster } from '../src/share/poster.ts'
import { assertNoPrivacyCanaries, projectSyntheticDemoShare } from '../../web/projector/redact.ts'

const fixture = annual as Snapshot
const singleMonth = () => projectSyntheticDemoShare(fixture, {
  includedMonths: new Set(['2026-03']), includedTitles: new Set(['纸牌高塔'])
})

function elements(node: Tree.Node): Tree.Element[] {
  return [
    ...('tagName' in node ? [node] : []),
    ...('childNodes' in node ? node.childNodes.flatMap(elements) : [])
  ]
}
function content(node: Tree.Node): string {
  if ('value' in node) return node.value
  return 'childNodes' in node ? node.childNodes.map(content).join('') : ''
}
const bodyText = (html: string) => content(elements(parse(html)).find(n => n.tagName === 'body')!)

test('离线年鉴不载入外链或脚本，固定样式摘要有效，所有月份和作品都可直接阅读', () => {
  const report = projectSyntheticDemoShare(fixture, { studioPath: 'https://studio.example.invalid/' })
  const html = offlineHtml(report)
  assertNoPrivacyCanaries(html, ['studio.example.invalid', 'studioPath', 'coverId', 'heroKey', 'topicId'])
  const nodes = elements(parse(html))
  const tags = (tag: string) => nodes.filter(n => n.tagName === tag)
  assert.equal(tags('style').length, 1)
  const digest = createHash('sha256').update(content(tags('style')[0])).digest('base64')
  assert(html.includes(`style-src 'sha256-${digest}'`))
  assert.match(html, /default-src 'none'.*script-src 'none'.*connect-src 'none'.*base-uri 'none'.*form-action 'none'/)
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval|data:|blob:|https?:|file:|\bg-\d{2,4}\b/)
  for (const n of nodes) {
    assert(!['script', 'iframe', 'img', 'image', 'link', 'form', 'audio', 'video', 'object'].includes(n.tagName))
    for (const a of n.attrs) {
      assert(!/^(?:on|style|src|data-)/i.test(a.name))
      if (a.name === 'href') assert.match(a.value, /^#(?:top|m\d{2})$/)
    }
  }
  assert.deepEqual(tags('section').map(n => n.attrs.find(a => a.name === 'id')?.value),
    report.months.map(m => 'm' + m.key.slice(-2)))
  assert.equal(tags('a').length, 24)
  assert.deepEqual(tags('h3').map(content), report.months.flatMap(m => m.games.map(g => g.title)))
  const text = bodyText(html)
  assert.match(text, /594 小时/)
  assert.match(text, /记录作品29 款/)
  assert.match(text, /已知解锁177 项/)
  assert.match(text, /白金奖杯/)
  for (const m of report.months) assert(text.includes(m.story.title) && text.includes(m.story.text))
})

test('长标题、设备、标签、故事和刊名只按文本展示，无法插入元素或修改样式', () => {
  const report = singleMonth()
  const payload = '</style><img src=x onerror="run()"><script>run()</script>&\''
  const title = '海'.repeat(200 - payload.length) + payload
  const m = report.months[0], g = m.games[0]
  report.badgeLabel = '<svg onload="run()">'
  m.story = { title: payload, text: payload }
  g.title = title
  g.tags = ['<iframe>', 'A & B']
  g.device = payload
  const html = offlineHtml(report)
  const nodes = elements(parse(html))
  assert.equal(nodes.filter(n => n.tagName === 'svg').length, 2)
  assert(!nodes.some(n => ['script', 'img', 'iframe'].includes(n.tagName) || n.attrs.some(a => a.name.startsWith('on'))))
  assert.equal(content(nodes.find(n => n.tagName === 'h3')!), title)
  assert(bodyText(html).includes('<iframe> · A & B'))
})

test('裁剪后的选月手记不补全年、不恢复隐藏指标、月份、作品和被排除的原平台数据', () => {
  const report = projectSyntheticDemoShare(fixture, {
    includedMonths: new Set(['2026-01', '2026-11']), includedTitles: new Set(['环星假日', '海湾夜班']),
    includeDays: false, includeDuration: false, includeShares: false, includeUnlocks: false, badgeLabel: '合成选录'
  })
  const html = offlineHtml(report), text = bodyText(html)
  assert.match(text, /游戏手记/)
  assert.match(text, /选录 2 个月/)
  assert.match(text, /环星假日/)
  assert.match(text, /海湾夜班/)
  assert.doesNotMatch(text, /游戏年鉴|全年|解锁|白金|天|时长|小时|分钟|夜雨断桥|PSN|Xbox|Switch/)
  assert.doesNotMatch(html, /href="#m(?:02|03|12)"/)
})

test('保留零值和部分统计，分别交代月度占比的分母与区间，不将占比换算为时长', () => {
  const report = singleMonth(), m = report.months[0], game = m.games[0]
  report.breakdown = []
  report.duration = m.duration = game.duration = { kind: 'subtotal', seconds: 0 }
  report.unlocks = m.unlocks = game.unlocks = game.days = 0
  report.played = m.played = 0
  game.confirmed = false
  game.daysPartial = game.partialUnlocks = true
  m.sourceShares = [{ platform: 'steam', period: m.key, denominator: 'source',
    fraction: 0, monthComplete: false, yearComplete: true }]
  game.shares = [{ ...m.sourceShares[0], denominator: 'game', fraction: .275,
    monthComplete: true, yearComplete: false }]
  const text = bodyText(offlineHtml(report))
  assert.match(text, /已知时长小计 0 分钟/)
  assert.match(text, /已知游玩 0 天/)
  assert.match(text, /已知解锁 0 项/)
  assert.match(text, /本月部分记录占平台全年时长 0%/)
  assert.match(text, /本月占本作所给区间时长 27.5%/)
  report.duration = m.duration = game.duration = { kind: 'unknown' }
  assert.doesNotMatch(bodyText(offlineHtml(report)), /分钟|小时|已知时长小计/)
  report.footprintCount = m.footprintCount = 0
  m.games = []
  delete m.heroKey
  delete m.heroBasis
  m.story = { title: '本月足迹', text: '本月留下了平台时间占比。' }
  const sharesOnly = offlineHtml(report)
  assert.match(sharesOnly, /本月部分记录占平台全年时长 0%/)
  assert.doesNotMatch(sharesOnly, /<ol>|<h3>|纸牌高塔/)
})

test('相同读数、不同公开作品的星群有差异，不写入名称、设备、分享链接或个人标识', () => {
  const report = singleMonth(), m = report.months[0], game = m.games[0]
  const seal = medallionSvg(report)
  assert.doesNotMatch(seal, /纸牌高塔|Steam|cover|g-01/)
  game.device = '合成设备'
  report.studioPath = './studio/'
  assert.equal(medallionSvg(report), seal)
  game.title = '合成名称'
  assert.notEqual(medallionSvg(report), seal)
  assert.doesNotMatch(medallionSvg(report), /合成名称|合成设备|studio/)
  game.title = '纸牌高塔'
  assert.equal(medallionSvg(report), seal)
  const platform = game.platform
  game.platform = platform === 'psn' ? 'steam' : 'psn'
  assert.notEqual(medallionSvg(report), seal)
  game.platform = platform
  game.days = 1
  assert.notEqual(medallionSvg(report), seal)
  assert.notEqual(medallionSvg({ ...report, year: '2027' }), medallionSvg(report))
})

test('三个出口都拒绝超出白名单的字段，过长海报在分配像素前明确报错', async () => {
  const report = singleMonth()
  const unsafe = { ...report, privateMemo: 'never-share' }
  assert.throws(() => offlineHtml(unsafe), /Unexpected field/)
  await assert.rejects(posterPng(unsafe), /Unexpected field/)
  await assert.rejects(medallionPng(unsafe), /Unexpected field/)

  const m = report.months[0]
  m.games = Array.from({ length: 500 }, (_, i) => ({ ...m.games[0], key: 'g-' + (1000 + i) }))
  const ctx = { measureText: (s: string) => ({ width: s.length * 12 }) } as CanvasRenderingContext2D
  assert.throws(() => drawPoster(ctx, report), /超出单张长图容量/)
})
