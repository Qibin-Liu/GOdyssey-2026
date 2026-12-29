import assert from 'node:assert/strict'
import test from 'node:test'
import { coverAppId, isReplayArchive, readArchives, replayPage, validLabels, validTitle } from '../src/manual/replay-archive.ts'
import { readReplayRoot } from '../src/manual/replay-mime.ts'
import { planMemoryArchive } from '../src/manual/replay-memory.ts'
import type { ReplayArchive } from '../src/manual/replay-model.ts'
import type { ManualList } from '../src/manual/model.ts'
import { boundary, coverBase, mhtml, monthGroup, replayHtml, subject } from './replay-fixture.ts'

test('MHTML 解码 UTF-8 的 QP 软换行、base64、原文，文件名与附件不参与识别', async () => {
  for (const enc of ['quoted-printable', 'base64', '8bit', 'binary']) {
    const html = replayHtml()
    const raw = mhtml(2025, html, subject, enc)
    assert.deepEqual(await readReplayRoot(new Blob([raw])), { subject, year: 2025, html })
  }
  const html = '文'.repeat(90_000)
  const raw = mhtml(2024, html, subject, '8bit').replaceAll('\r\n', '\n')
  assert.equal((await readReplayRoot(new Blob([raw]))).html, html)
  for (const name of ['xyz.mht', '2027.MHTML']) assert.ok(isReplayArchive(name))
  for (const name of ['.mht.exe', 'test.mhtm', 'replay.html']) assert.ok(!isReplayArchive(name))
  await assert.rejects(readArchives([]))
  const f = new File([mhtml()], 'one.mhtml')
  await assert.rejects(readArchives([f, new File([''], 'foo.json')]), /单独/)
  await assert.rejects(readArchives(Array(11).fill(f)), /10/)
  await assert.rejects(readArchives([f], '76561199000000002'), /账号/)
})

test('无 DOM 静态提取两年、折叠提示、明确零与详情名，跳过隐藏文字及页面代码', async () => {
  const details = '<aside><a href="https://store.steampowered.com/app/980002/">前往商店页面</a>' +
    '<div>合成晚风</div><div>首次游玩</div></aside>'
  const data = await readArchives([new File([mhtml()], 'first.mht'),
    new File([mhtml(2024, replayHtml(2024, monthGroup(9, [[980002, '', '游戏测试|0%']]) + details))], 'other.mhtml')])
  assert.deepEqual(data.reports.map(r => [r.year,r.cutoffDate,r.folded,r.played]),
    [[2025,'2025-12-14',true,4],[2024,'2024-12-14',false,4]])
  assert.deepEqual(data.reports[0].cards, [
    { appId: 980001, month: '2025-03', labels: ['首次运行时间：2024','<1%'] },
    { appId: 980002, month: '2025-03', labels: ['游戏测试','0%'] }
  ])
  assert.deepEqual(data.titles.map(t => t.title), ['合成流星','合成晚风'])
  assert.doesNotMatch(JSON.stringify(data), /https?:|archiveExecuted|\.mht|style|script|first\.mht/)
  const html = replayHtml()
  assert.throws(() => replayPage(html.replace('href="#"', 'href="https://store.steampowered.com/app/43/"'), 2025), /不一致/)
  assert.throws(() => replayPage(html.replace('首次运行时间：2024', '首次运行时间：2026'), 2025), /文字/)
  assert.throws(() => replayPage(html, 2023), /截止日/)
  assert.throws(() => replayPage('<div>'.repeat(1000) + html, 2025), /结构过大/)
  assert.throws(() => replayPage(html + monthGroup(3, [[82,'重叠','1%']]), 2025), /月份重复/)
  await assert.rejects(readArchives([new File([mhtml()], 'a.mht'),
    new File([mhtml(2025, html.replace('合成流星', '同一编号不同名'))], 'b.mht')]), /名称不同/)
})

test('大附件只读取小块首尾，跨块边界和文件上限有效', async () => {
  const data = mhtml()
  const size = 1024 ** 3
  const slices: [number, number][] = []
  const blob = { size, slice(a: number, b: number) {
    slices.push([a,b])
    assert.ok(b - a <= 256 * 1024)
    if (a === 0) return new Blob([data.split('AA==')[0].padEnd(b,'a')])
    assert.ok(a >= size - 512)
    return new Blob([data.slice(-512)])
  }} as Blob
  assert.equal((await readReplayRoot(blob)).html, replayHtml())
  assert.equal(slices.length, 2)
  await assert.rejects(readReplayRoot({ size: size + 1 } as Blob), /GiB/)
  for (const delta of [-3, 0, 6]) {
    const header = mhtml(2025, 'BODY', subject, '8bit').indexOf('BODY')
    const html = 'x'.repeat(256 * 1024 - header + delta)
    assert.equal((await readReplayRoot(new Blob([mhtml(2025, html, subject, '8bit')]))).html.length, html.length)
  }
})

test('截断、错误账号和来源、任意编码、伪造主部件均拒绝', async () => {
  const raw = mhtml()
  for (const bad of [
    '普通 HTML', raw.slice(0,-6), raw.replace('multipart/related', 'multipart/mixed'),
    raw.replace('boundary=', 'boundary=t; boundary='), raw.replace('=3c', '=XX'),
    raw.replaceAll('store.steampowered.com', 'store.steampowered.com.invalid'),
    raw.replaceAll('https://', 'http://'), raw.replaceAll(subject, '76561197960265728'),
    raw.replace(subject, '76561199000000002'), raw.replace('/2025/', '/2024/'),
    raw.replace('Content-Location: https:', 'Content-Location: file:'),
    raw.replace('Content-Transfer-Encoding: quoted-printable', 'Content-Transfer-Encoding: unknown'),
    raw.replace('charset=UTF-8', 'charset=gbk'), raw.replace('text/html;', 'text/plain;'),
    raw.replace('=3c', '=ff'), raw.replace('Content-Transfer-Encoding:', 'Content-Type: text/html\r\nContent-Transfer-Encoding:'),
    raw.replace('--' + boundary, '--' + boundary + 'forged')
  ]) await assert.rejects(readReplayRoot(new Blob([bad])))
})

test('仅接受逐月卡片的原始封面编号、展示标签和纯文本名称', () => {
  const ok = coverBase + '98501/library_600x900.jpg?t=123'
  assert.equal(coverAppId(ok), 98501)
  assert.equal(coverAppId(coverBase + '12/' + 'b'.repeat(40) + '/library_capsule_schinese.jpg'), 12)
  for (const url of [ok + '#x', ok.replace('98501','0'), ok.replace('98501','4294967296'),
    ok.replace('98501','01'), ok.replace('shared.fastly', 'other'), ok.replace('library_600x900', 'header'),
    ok.replace('98501','../123'), 'https://invalid.invalid/?url=' + ok]) assert.equal(coverAppId(url), undefined)
  for (const label of [['0%'], ['首次运行时间：2025','< 1 %'], ['游戏测试','100.0000％']]) assert.ok(validLabels(label, 2025))
  for (const label of [[], ['1%','2%'], ['测试版','游戏测试','0%'], ['101%'], ['-1%'], ['9小时'],
    ['首次运行时间：2026','9%'], ['首次运行时间：2024','首次运行时间：2024','1%']]) assert.ok(!validLabels(label, 2025))
  for (const title of ['\n', ' ', 'https://invalid.invalid/', subject, '\u202e秘密', '甲'.repeat(201)]) assert.ok(!validTitle(title))
})

const empty: ManualList = { entries: [], works: [], canUndo: false, version: 'v1' }
function archive(): ReplayArchive {
  return {
    kind: 'steamReplayArchive', subject,
    titles: [{ appId: 73, title: '合成流星', source: 'page' }],
    reports: [
      { year: 2024, cutoffDate: '2024-12-14', folded: false, cards: [{ appId: 73, month: '2024-12', labels: ['0%'] }] },
      { year: 2025, cutoffDate: '2025-12-14', folded: true, cards: [
        { appId: 73, month: '2025-03', labels: ['<1%'] },
        { appId: 74, month: '2025-03', labels: ['23%'] }
      ] }
    ]
  }
}

test('内存合并跨年月卡，重复、冲突、缺名与新增分开，保留明确零和缺失', () => {
  const data = archive()
  data.reports.push({ ...structuredClone(data.reports[1]), folded: false })
  const plan = planMemoryArchive(data, empty, null, 'a')
  assert.deepEqual(plan.preview.replay!.rows.map(r => r.status), ['new','new','unresolved'])
  assert.equal(plan.preview.replay!.repeated, 2)
  assert.equal(plan.preview.replay!.years[1].folded, false)
  assert.equal(plan.works.length, 1)
  assert.deepEqual(plan.entries.map(e => e.minutes), [null, null])
  assert.match(plan.entries[0].note!, /\n0%\n/)
  assert.ok(!JSON.stringify(plan).includes(subject))
  const list = { ...empty, entries: plan.entries, works: plan.works }
  const next = archive()
  next.titles = [{ appId: 74, title: '合成雪山', source: 'manual' }]
  const extra = planMemoryArchive(next, list, null, 'b')
  assert.deepEqual(extra.preview.replay!.rows.map(r => r.status), ['duplicate', 'duplicate', 'new'])
  assert.equal(extra.entries.length, 1)
  next.reports[0].cards[0].labels = ['5%']
  next.titles[0].title = '合成流星'
  assert.deepEqual(planMemoryArchive(next, list, null, 'c').preview.replay!.rows.map(r => r.status),
    ['conflict', 'conflict', 'conflict'])
  const handwritten = { ...plan.entries[0], source: '合成记录', note: '我的备注', minutes: 0 }
  const overlap = planMemoryArchive(archive(), { ...empty, entries: [handwritten] }, null, 'd')
  assert.equal(overlap.preview.replay!.rows[0].status, 'overlap')
  assert.equal(handwritten.minutes, 0)
  assert.equal(handwritten.note, '我的备注')
})

test('同批同年口径冲突、跨年月卡、冒用目录、名称夹带网址都不能进入预览', () => {
  for (const mutate of [
    (a: ReplayArchive) => { a.reports.push({ ...a.reports[0], cutoffDate: '2024-12-15' }) },
    (a: ReplayArchive) => { a.reports[0].cards[0].month = '2025-01' },
    (a: ReplayArchive) => { a.titles[0].title = 'https://invalid.invalid/' },
    (a: ReplayArchive) => { a.useCatalog = true }
  ]) {
    const data = archive()
    mutate(data)
    assert.throws(() => planMemoryArchive(data, empty, null, 't'))
  }
})
