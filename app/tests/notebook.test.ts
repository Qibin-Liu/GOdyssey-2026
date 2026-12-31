import test from 'node:test'
import assert from 'node:assert/strict'
import { blankPage, checkedNotebook, replacePage } from '../src/manual/notebook.ts'
import { canCombine, filterEntries, findNotebook, groupedList, notebookIndex, suggestLinks, workOptions } from '../src/manual/organize.ts'
import { personalReport } from '../src/manual/report.ts'
import { careerHistory } from '../src/chronicle/career.ts'
import { example, platform, sample } from './manual-data.ts'

test('私人心选与按月文字可分别保存、修改和移除，不产生空白页', () => {
  const annual = { ...blankPage('2026'), game: '长夜', completion: '群星', character: '鲨鱼', regret: '还没结局' }
  const monthly = { ...blankPage('2026-01'), text: '合成手记\n下一行' }
  const book = replacePage(replacePage({ pages: [], links: [['a', 'b']] }, monthly), annual)
  assert.deepEqual(book.pages, [annual, monthly])
  const next = replacePage(book, blankPage('2026-01'))
  assert.deepEqual(next, { pages: [annual], links: [['a', 'b']] })
  next.pages[0].game = '改名'
  assert.equal(book.pages[0].game, '长夜')
  assert.equal(book.pages.length, 2)
})

test('目录按年倒序并优先全年心选，按年月、正文和四项心选组合查找，不改原页', () => {
  const pages = [
    { ...blankPage('2025-01'), text: '海边' },
    { ...blankPage('2026-03'), text: '海边\n山谷' },
    { ...blankPage('2026-11'), text: '🌙'.repeat(60) },
    { ...blankPage('2026'), game: 'Ｐａｐｅｒ Isles', completion: '密室', character: '白鲸', regret: '通关太晚' }
  ]
  const original = structuredClone(pages)
  const index = notebookIndex(pages)
  assert.deepEqual(index.map(row => row.period), ['2026', '2026-11', '2026-03', '2025-01'])
  assert.equal(index[1].excerpt, '🌙'.repeat(48) + '…')
  assert.equal(index[2].excerpt, '海边 山谷')
  assert.equal(index[0].excerpt, 'Ｐａｐｅｒ Isles')
  for (const term of ['密室', 'paper  ＩＳＬＥＳ', '白鲸 太晚', '2026年全年心选']) {
    assert.deepEqual(findNotebook(index, term).map(row => row.period), ['2026'])
  }
  assert.deepEqual(findNotebook(index, '海边 ２０２６年3月').map(row => row.period), ['2026-03'])
  assert.deepEqual(findNotebook(index, '2026-03').map(row => row.period), ['2026-03'])
  assert.deepEqual(findNotebook(index, '2025 山谷'), [])
  assert.deepEqual(findNotebook(index, '.*'), [])
  assert.deepEqual(findNotebook([], ''), [])
  assert.equal(findNotebook(index, '   ').length, pages.length)
  assert.deepEqual(pages, original)
})

test('拒绝来历不明字段、无效月份、未配对字符和不明确的编号', () => {
  const page = { ...blankPage('2026-03'), text: '记录' }
  for (const val of [
    { pages: [], links: [], path: 'x' }, { pages: [page, page], links: [] },
    ...['0000', '2026-13', '2026-00', '2026-2', '2026-03\n'].map(period => ({ pages: [{ ...page, period }], links: [] })),
    ...[{ game: 'test' }, { extra: true }, { text: 'A'.repeat(2001) }, { text: '\u0000' }, { text: '\ud800' }]
      .map(fields => ({ pages: [{ ...page, ...fields }], links: [] })),
    ...[[['a', 'b'], ['b', 'c']], [['a']], [['a', '../u']], [['a', 'a']]].map(links => ({ pages: [], links }))
  ]) assert.throws(() => checkedNotebook(val))
})

test('同名只提示，不自动关联。确认后生涯可合看跨平台版，明细与时长不变', () => {
  const list = sample([example({ id: 'n', source: '任天堂', date: '2025-05', workId: 'n', minutes: 23 })], true)
  const before = structuredClone(list)
  const options = workOptions(list)
  const links = suggestLinks(options, []).map(group => group.map(x => x.work.id))
  assert.deepEqual(links, [['catalog-1', 'n']])
  const prior = personalReport(list, platform)
  const after = personalReport(groupedList(list, links), platform)
  assert.equal(prior.career.rows.length, 2)
  assert.equal(after.career.rows.length, 1)
  assert.equal(after.career.seconds, prior.career.seconds)
  assert.equal(careerHistory(after, platform).trails[0].years.length, 2)
  assert.equal(suggestLinks(options, links).length, 0)
  assert.deepEqual(list, before)
  assert.equal(groupedList(list, [['n', 'expired']]), list)
  list.entries[0].source = 'Steam Deck'
  assert.equal(canCombine([...workOptions(list).values()]), false)
  assert.equal(groupedList(list, links), list)
})

test('待办按月、状态、作品、设备和来源筛选。已知 0 与未确定分开', () => {
  const all = [
    example({ id: 'a', date: '2025-01', counting: 'review', minutes: null }),
    example({ id: 'b', date: '2026-01', counting: 'review' }),
    example({ id: 'c', minutes: 0, source: 'Steam', title: 'AppID 123' }),
    example({ id: 'd', date: '2026-01', minutes: null }),
    example({ id: 'e', date: '2026-02', minutes: null, counting: 'reference' })
  ]
  assert.deepEqual(filterEntries(all, { kind: 'review', month: '2026-01' }), [all[1]])
  assert.deepEqual(filterEntries(all, { kind: 'title' }), [all[2]])
  assert.deepEqual(filterEntries(all, { kind: 'time' }), [all[3]])
  assert.deepEqual(filterEntries(all, { kind: 'all', query: 'Ｓｔｅａｍ' }), [all[2]])
  assert.deepEqual(filterEntries(all, { kind: 'reference', query: 'PC' }), [all[4]])
})
