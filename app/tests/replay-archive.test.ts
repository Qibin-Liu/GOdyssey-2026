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
    (a: ReplayArchive) => { a.useCatalog = true },
    (a: ReplayArchive) => { a.reports[0].foldedMonths = ['2024-12'] },
    (a: ReplayArchive) => { a.reports[1].foldedMonths = ['2024-03'] },
    (a: ReplayArchive) => { a.reports[1].foldedMonths = ['2025-03', '2025-03'] },
    (a: ReplayArchive) => { a.reports[1].cutoffDate = '2025-03-31'; a.reports[1].foldedMonths = ['2025-04'] }
  ]) {
    const data = archive()
    mutate(data)
    assert.throws(() => planMemoryArchive(data, empty, null, 't'))
  }
})

test('按月折叠提取、跨文件按月补存消警与残缺版反例（现象 A）', async () => {
  // 提取层：仅 3 月折叠、4 月未折叠时只记录 2025-03；无折叠年份不带 foldedMonths。
  const mixed = replayPage(replayHtml(2025,
    monthGroup(4, [[980001, '合成甲', '10%']], false) + monthGroup(3, [[980001, '合成甲', '5%']], true)), 2025)
  assert.equal(mixed.report.folded, true)
  assert.deepEqual(mixed.report.foldedMonths, ['2025-03'])
  const clean = replayPage(replayHtml(2025, monthGroup(4, [[980001, '合成甲', '10%']], false)), 2025)
  assert.equal(clean.report.folded, false)
  assert.equal(clean.report.foldedMonths, undefined)

  // 文件 1 仅 3 月甲（折叠，played=4）+ 文件 2 仅 4 月甲乙丙丁（无折叠，played=4）→ 3 月仍保持折叠告警。
  const f1 = mhtml(2025, replayHtml(2025, monthGroup(3, [[980001, '合成甲', '5%']], true)))
  const f2 = mhtml(2025, replayHtml(2025, monthGroup(4, [
    [980001, '合成甲', '40%'], [980002, '合成乙', '30%'], [980003, '合成丙', '20%'], [980004, '合成丁', '10%']
  ], false)))
  const parsedPartial = await readArchives([new File([f1], 'f1.mhtml'), new File([f2], 'f2.mhtml')])
  const planPartial = planMemoryArchive(parsedPartial, empty, null, 'p1')
  assert.equal(planPartial.preview.replay!.years[0].folded, true)
  assert.deepEqual(planPartial.preview.replay!.years[0].foldedMonths, ['2025-03'])

  // 追加文件 3 含 3 月甲乙（无折叠，played=4）→ 3 月被同月未折叠且卡数不低于折叠版的报告消警。
  const f3 = mhtml(2025, replayHtml(2025, monthGroup(3, [
    [980001, '合成甲', '5%'], [980002, '合成乙', '4%']
  ], false)))
  const parsedComplete = await readArchives([new File([f1], 'f1.mhtml'), new File([f2], 'f2.mhtml'), new File([f3], 'f3.mhtml')])
  const planComplete = planMemoryArchive(parsedComplete, empty, null, 'p2')
  assert.equal(planComplete.preview.replay!.years[0].folded, false)
  assert.equal(planComplete.preview.replay!.years[0].foldedMonths, undefined)

  // 反例：折叠版 3 月 2 张卡，无折叠残缺版 3 月仅 1 张卡 → 不能消警，仍保留 folded=true 与 ['2025-03']。
  const fFolded2 = mhtml(2025, replayHtml(2025, monthGroup(3, [
    [980001, '合成甲', '5%'], [980002, '合成乙', '4%']
  ], true)))
  const fUnfolded1 = mhtml(2025, replayHtml(2025, monthGroup(3, [[980001, '合成甲', '5%']], false)))
  const parsedIncomplete = await readArchives([new File([fFolded2], 'folded2.mhtml'), new File([fUnfolded1], 'unfolded1.mhtml')])
  const planIncomplete = planMemoryArchive(parsedIncomplete, empty, null, 'p3')
  assert.equal(planIncomplete.preview.replay!.years[0].folded, true)
  assert.deepEqual(planIncomplete.preview.replay!.years[0].foldedMonths, ['2025-03'])
})

test('折叠月必须有一份展开文件覆盖所有已见 AppID，重复、等量替换和分散片段都不足以消警', async () => {
  const file = (ids: number[], folded = false) => new File([
    mhtml(2025, replayHtml(2025, monthGroup(3, ids.map(id => [id, `合成${id}`, '5%']), folded)))
  ], 'month.mhtml')
  const closed = file([601, 602], true)
  for (const [fragments, expected] of [
    [[[601, 601]], true], [[[603, 604]], true], [[[601], [602]], true],
    [[[601, 602], [603]], true], [[[602, 601, 603]], false]
  ] as [number[][], boolean][]) {
    const files = [closed, ...fragments.map(ids => file(ids))]
    for (const ordered of [files, [...files].reverse()]) {
      const batch = await readArchives(ordered)
      const year = planMemoryArchive(batch, empty, null, 'coverage').preview.replay!.years[0]
      assert.equal(year.folded, expected)
      assert.deepEqual(year.foldedMonths, expected ? ['2025-03'] : undefined)
    }
  }
})

test('批内冲突不计入重复月卡，完全一致的重复月卡才计入（现象 B 与对照组 C）', () => {
  const base = (labelsSecond: string[]): ReplayArchive => ({
    kind: 'steamReplayArchive',
    subject,
    titles: [{ appId: 73, title: '合成流星', source: 'page' }],
    reports: [
      { year: 2025, cutoffDate: '2025-12-14', folded: false, cards: [{ appId: 73, month: '2025-03', labels: ['1%'] }] },
      { year: 2025, cutoffDate: '2025-12-14', folded: false, cards: [{ appId: 73, month: '2025-03', labels: labelsSecond }] }
    ]
  })
  // B 组：同月同 AppID 分别为 1% 和 2% → repeated === 0，行状态 conflict，新增 0。
  const planB = planMemoryArchive(base(['2%']), empty, null, 'b')
  assert.equal(planB.preview.replay!.repeated, 0)
  assert.deepEqual(planB.preview.replay!.rows.map(r => r.status), ['conflict'])
  assert.equal(planB.entries.length, 0)

  // C 组：同月同 AppID 均为 1% → repeated === 1，行状态 new，新增 1。
  const planC = planMemoryArchive(base(['1%']), empty, null, 'c')
  assert.equal(planC.preview.replay!.repeated, 1)
  assert.deepEqual(planC.preview.replay!.rows.map(r => r.status), ['new'])
  assert.equal(planC.entries.length, 1)
})

test('AbortSignal 取消解析立即拒绝并停止读取后续分块', async () => {
  const aborted = new AbortController()
  aborted.abort()
  let preAbortedSlices = 0
  const untouched = {
    name: 'aborted.mhtml',
    size: 1024,
    slice() { preAbortedSlices++; return new Blob([]) }
  } as unknown as File
  await assert.rejects(readArchives([untouched], undefined, aborted.signal), (err: unknown) =>
    typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError')
  assert.equal(preAbortedSlices, 0)

  // 分块读取过程中中止：首个分块后中止，不再触发后续尾部/正文分块读取。
  const mid = new AbortController()
  const raw = mhtml()
  let midSlices = 0
  const largeBlob = {
    size: 1024 * 1024,
    slice(a: number, b: number) {
      midSlices++
      mid.abort()
      return new Blob([raw.slice(a, b)])
    }
  } as unknown as Blob
  await assert.rejects(readReplayRoot(largeBlob, mid.signal), (err: unknown) =>
    typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError')
  assert.equal(midSlices, 1)
})
