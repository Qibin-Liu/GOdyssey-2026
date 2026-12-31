import assert from 'node:assert/strict'
import test from 'node:test'
import type { Input, Overlap } from '../../app/src/manual/model.ts'
import { blankPage } from '../../app/src/manual/notebook.ts'
import type { PlatformPreviewPayload } from '../../app/src/manual/platform.ts'
import { derivePersonal } from '../../app/src/manual/report.ts'
import { validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { createBrowserStudioClient } from '../src/studio-client.ts'
import { projectLimit, projectVersion } from '../src/studio-project-checks.ts'

const manual: Input = {
  title: '午后纸船', source: 'Steam', device: 'Steam Deck', precision: 'month', date: '2024-03', minutes: 0, days: 0,
  note: '私有合成备注\n下一行', status: '通关'
}
const page = { ...blankPage('2024'), text: '合成手记不应进入公开分享', character: '河岸旅人', completion: '一周目' }
const steam: PlatformPreviewPayload = {
  kind: 'steamReplay', year: 2024, cutoffDate: '2024-12-15',
  monthlyShares: [{ month: '2024-11', fraction: .4 }],
  games: [{ appId: 900001, title: '月下茶社', months: [
    { month: '2024-11', seconds: 300, activeDates: ['2024-11-01'] },
    { month: '2024-12', shareFraction: .125 }
  ] }]
}
const mhtml: PlatformPreviewPayload = {
  kind: 'steamReplayArchive', subject: '76561199000000001',
  reports: [{ year: 2024, cutoffDate: '2024-12-15', folded: false,
    cards: [{ month: '2024-10', appId: 900001, labels: ['14%'] }] }],
  titles: [{ appId: 900001, title: '月下茶社', source: 'manual' }]
}
const psn: PlatformPreviewPayload = {
  kind: 'psnGameplay', ignoredSheets: ['CANARY_RAW_SHEET'],
  rows: [{ title: '露台', playedAt: '2024-01-10', durationSeconds: null }, { title: '露台', playedAt: '2024-01-12', durationSeconds: 0 }]
}
const nintendo: PlatformPreviewPayload = {
  kind: 'nintendoActivity', titles: [
    { title: '风巷', device: 'Switch', displayPlaytimeText: '约 30 小时', activeDates: ['2023-01-10'] },
    { title: '水镇', device: 'Switch 2', firstPlayedOn: '2024-03-01', daily: [{ date: '2024-03-14', minutes: 5 }], cumulativeMinutes: 90 }
  ]
}
const xbox: PlatformPreviewPayload = {
  kind: 'xboxStructured', titles: [{ title: '旧林', scid: 'forest', sessions: [{ date: '2024-04-03', minutes: 0 }],
    achievements: [{ id: 'one', unlockedOn: '2024-04-04' }, { id: 'two' }, { id: 'three', timeUnlocked: '2024-04-05T03:02:01Z' }]
  }]
}
const wrap: PlatformPreviewPayload = {
  kind: 'psnWrapUp', annual: [{ year: 2024, revision: 1, viewedOn: '2024-12-01', duration: { value: '3', unit: 'hours' },
    frequentTitles: ['仅年度卡私有'], trophyMilestones: [{ kind: 'platinum', count: 0 }] }],
  versions: [{ id: 'terrace', title: '露台', edition: 'ps5' }],
  lifetime: [{ version: 'terrace', viewedOn: '2024-12-02', duration: { value: '90', unit: 'minutes' } }],
  trophies: [{ version: 'terrace', group: 'base', id: 'animal', grade: 'gold', earnedAt: '2024-05-16T23:59:59.100Z' }]
}

function session() {
  const studio = createBrowserStudioClient()
  const { client } = studio
  const platform = client.platform!
  const notebook = client.notebook!
  let serial = 0
  const add = async (entry: Input) => client.apply({ action: 'create', expectedVersion: (await client.list()).version,
    entry, requestId: 'm-' + ++serial })
  const save = async (payload: PlatformPreviewPayload) => {
    const plan = await platform.preview(payload)
    await platform.apply({ previewToken: plan.previewToken, expectedManualVersion: (await client.list()).version })
    return plan
  }
  const restore = async (text: string) => studio.restoreProject((await studio.previewProject(new Blob([text]))).token)
  const report = async () => (await derivePersonal(client, await client.list())).report
  return { studio, client, platform, notebook, add, save, restore, report }
}

test('私人工程完整恢复四平台、回顾与手填、作品关联及私人手记，公开投影和继续编辑均与原页一致', async () => {
  const source = session(), target = session()
  await source.add(manual)
  for (const input of [mhtml, steam, psn, wrap, nintendo, xbox]) await source.save(input)
  const { works, entries } = await source.client.list()
  const book = { pages: [page], links: [[works[0].id, works[1].id]] }
  await source.notebook.save((await source.notebook.read()).revision, book)
  const saved = source.studio.exportProject()
  assert.equal(JSON.parse(saved).schemaVersion, projectVersion)
  assert.throws(() => validateShareReportV1(JSON.parse(saved)))
  assert.doesNotMatch(saved, /7656119|CANARY_RAW|subject|previewToken|requestId|revision":\"studio-|undoFrame|owner|session|ownedJson/i)
  assert.match(saved, /合成手记不应进入公开分享/)
  const plan = await target.studio.previewProject(new Blob([saved]))
  assert.deepEqual([plan.manualCount, plan.sourceCount, plan.pages, plan.links, plan.cards, plan.years], [2, 4, 1, 1, 2, ['2024', '2023']])
  assert.deepEqual(plan.platforms, ['Steam', 'PSN', 'Switch', 'Xbox'])
  assert.equal((await target.client.list()).entries.length, 0)
  plan.titles[0] = '篡改预览'
  target.studio.restoreProject(plan.token)
  assert.equal(target.studio.getSummary().dirty, false)
  assert.equal(target.studio.getSummary().lastImport, undefined)
  assert.deepEqual((await target.client.list()).entries, entries)
  assert.deepEqual((await target.client.list()).works, works)
  assert.deepEqual(await target.client.library(), await source.client.library())
  assert.deepEqual(await target.report(), await source.report())
  assert.deepEqual((await target.notebook.read()).pages, book.pages)
  assert.deepEqual((await target.notebook.read()).links, book.links)
  assert.equal(target.studio.exportProject(), saved)
  const share = target.studio.exportSanitizedShare({ year: '2024' })
  assert.deepEqual(share, source.studio.exportSanitizedShare({ year: '2024' }))
  assert.doesNotMatch(JSON.stringify(share), /合成手记|私有合成备注|河岸旅人|一周目|仅年度卡私有|14%|900001|约 30 小时/)
  await assert.rejects(target.restore(JSON.stringify(share)), { code: 'share' })
  for (const input of [mhtml, steam, psn, wrap, nintendo, xbox]) assert.equal((await target.save(input)).summary.unchanged, true)
  const next = await target.add({ ...manual, workId: entries[0].workId, date: '2025-01', minutes: null, days: 3 })
  assert.equal(next.entries.at(-1)!.minutes, null)
  assert.deepEqual(target.studio.getSummary().availableYears, ['2025', '2024', '2023'])
  assert.equal(target.studio.getSummary().dirty, true)
})

test('重叠确认和备查状态在恢复时重新推导，过期复核依据和关联被拒绝', async () => {
  const { studio, client, add, restore } = session()
  const entry = { ...manual, minutes: 15, days: 1 }
  const first = await add(entry)
  const request = { action: 'create' as const, requestId: 'duplicate', expectedVersion: first.version, entry }
  const prompt = await client.apply(request).catch((e: Overlap) => e) as Overlap
  const second = await client.apply({ ...request, confirm: { token: prompt.token, decision: 'independent' } })
  const ref = { ...request, requestId: 'ref', expectedVersion: second.version }
  const match = await client.apply(ref).catch((e: Overlap) => e) as Overlap
  const result = await client.apply({ ...ref, confirm: { token: match.token, decision: 'reference' } })
  const saved = studio.exportProject()
  await restore(saved)
  assert.deepEqual((await client.list()).entries, result.entries)
  assert.deepEqual(result.entries.map(e => e.counting), ['include', 'include', 'reference'])
  const data = JSON.parse(saved)
  data.entries[0].minutes++
  await assert.rejects(restore(JSON.stringify(data)), { code: 'format' })
  assert.equal(studio.exportProject(), saved)
})

test('工程仅保留合成官方资料的确认事实，兼容 Xbox 紧凑 SCID，PSN 年度卡始终按最新修订排序', async () => {
  const { studio, save, restore, client } = session()
  await save({ kind: 'steamOfficial', subject: '76561199000000001', scope: { mode: 'fullLibrary', includeAchievements: true },
    ownedJson: JSON.stringify({ response: { games: [{ appid: 321, name: '纸船港', playtime_forever: 0, raw: 'CANARY_RAW' }] } }),
    achievementsJson: { '321': JSON.stringify({ playerstats: { raw: 'CANARY_STATS', achievements: [
      { apiname: 'first', achieved: 1, unlocktime: 0 }, { apiname: 'second', achieved: 1, unlocktime: 1704164640 }
    ] } }) }
  })
  await save({ kind: 'xboxStructured', titles: [{ title: '空城', scid: '00000000000000000000000000000001', minutesPlayed: 0 }] })
  await save(wrap)
  await save({ kind: 'psnWrapUp', annual: [{ year: 2024, revision: 2, viewedOn: '2024-12-02', frequentTitles: ['新版'] }] })
  const before = await client.library()
  const saved = studio.exportProject()
  assert.doesNotMatch(saved, /7656119|subject|ownedJson|achievementsJson|CANARY|playerstats|unlocktime/)
  const raw = JSON.parse(saved)
  raw.archive.psnCards.reverse()
  await restore(JSON.stringify(raw))
  assert.deepEqual(await client.library(), before)
  assert.equal(studio.exportProject(), saved)
  raw.archive.psnCards[1].viewedOn = '2024-01-01'
  await assert.rejects(restore(JSON.stringify(raw)), { code: 'format' })
})

test('工程严格拒绝非本格式、越界文件、错误字段、无效事实、私有凭据与路径，不影响当前页', async () => {
  const { studio, add, save, restore, notebook } = session()
  await add(manual)
  for (const input of [steam, xbox, wrap, nintendo]) await save(input)
  await notebook.save((await notebook.read()).revision, { pages: [page], links: [] })
  const saved = studio.exportProject()
  for (const bad of ['', '{}', '[]', 'null', '{', JSON.stringify(steam), JSON.stringify({ ...JSON.parse(saved), schemaVersion: 'studio-project.v2' })]) {
    await assert.rejects(restore(bad))
  }
  await assert.rejects(studio.previewProject(new Blob([new Uint8Array([255, 255])])), { code: 'format' })
  let touched = false
  const oversized = { size: projectLimit + 1, arrayBuffer: async () => { touched = true; return new ArrayBuffer(0) } }
  await assert.rejects(studio.previewProject(oversized as Blob), { code: 'size' })
  assert.equal(touched, false)
  const changes = [
    ['cookie', 'synthetic'], ['entries.0.__proto__', {}], ['entries.0.precision', 'year'], ['entries.0.days', 32],
    ['entries.0.date', '2024-13'], ['entries.0.minutes', -1], ['entries.0.status', 32], ['entries.0.workId', 'p-not-found'],
    ['entries.0.note', 'C:\\Users\\test\\raw.html'], ['entries.0.title', 'file:///tmp/raw.html'], ['entries.0.note', 'token=CANARY'],
    ['entries.0.note', '{"token":"CANARY"}'], ['entries.0.note', '00000000000000000000000000000001'],
    ['entries.0.note', '~/raw.json'], ['entries.0.note', '位置：..\\raw.mhtml'], ['entries.0.note', 'steam_76561199000000001_local'],
    ['archive.snapshot.reportZone', 'UTC'], ['archive.snapshot.schemaVersion', 3], ['archive.snapshot.mode', 'synthetic'],
    ['archive.snapshot.windows.__proto__', {}], ['archive.snapshot.sources.0.games.0.play.0.window', 'missing'],
    ['archive.snapshot.sources.0.games.0.play.0.activeDates', ['2024-12-02']], ['archive.snapshot.sources.0.games.0.play.0.seconds', 1.5],
    ['archive.snapshot.sources.0.games.0.id', 'steam-0'], ['archive.snapshot.sources.0.id', 'steam-local-65'],
    ['archive.snapshot.sources.0.timeShares.0.fraction', 4], ['archive.snapshot.sources.0.timeShares.1.gameId', 'steam-1'],
    ['archive.snapshot.sources.1.games.0.unlocks.0.events.0.secret', 'CANARY'], ['archive.snapshot.sources.1.games.0.unlocks.0.events.0.kind', 'platinum'],
    ['archive.snapshot.sources.2.games.0.lifetimeSeconds', -3], ['archive.snapshot.sources.3.games.0.unlocks', []],
    ['archive.psnCards.0.duration.value', '-1'], ['archive.psnCards.0.sourceId', 'steam-local-1'], ['archive.switchCards.0.displayPlaytimeText', '-2'],
    ['archive.switchCards.0.titleId', 'mistakenly-linked'],
    ['archive.switchCards.0.device', 'PC'], ['notebook.pages.0.period', '2023-13'], ['notebook.pages.0.text', 'steamLoginSecure=abc'],
    ['notebook.links', [['missing', 'other']]], ['notebook.revision', 'session']
  ] as const
  for (const [path, value] of changes) {
    const raw = JSON.parse(saved), keys = path.split('.'), key = keys.pop()!
    const parent = keys.reduce((current, next) => current[next], raw)
    Object.defineProperty(parent, key, { value, enumerable: true })
    await assert.rejects(restore(JSON.stringify(raw)), path)
  }
  assert.equal(studio.exportProject(), saved)
  const secret = session()
  await secret.add({ ...manual, note: '私有草稿 /home/example/raw.json' })
  assert.throws(() => secret.studio.exportProject(), { code: 'private' })
})

test('预览取消、重选、异步晚到、在途票据和过期手记都不能替换现有记录', async () => {
  const { studio, client, add, notebook, platform } = session()
  const first = await add(manual)
  const draft = await notebook.read()
  const blob = new Blob([studio.exportProject()])
  const cancelled = await studio.previewProject(blob)
  studio.discardProject()
  assert.throws(() => studio.restoreProject(cancelled.token), { code: 'stale' })
  const old = await studio.previewProject(blob)
  await assert.rejects(studio.previewProject(new Blob(['bad file'])))
  assert.throws(() => studio.restoreProject(old.token), { code: 'stale' })
  const plan = await studio.previewProject(blob)
  await notebook.save(draft.revision, { pages: [page], links: [] })
  assert.throws(() => studio.restoreProject(plan.token), { code: 'stale' })
  const staged = await platform.preview(steam)
  const apply = await studio.previewProject(blob)
  studio.restoreProject(apply.token)
  assert.throws(() => studio.restoreProject(apply.token), { code: 'stale' })
  await assert.rejects(platform.apply({ previewToken: staged.previewToken, expectedManualVersion: first.version }), { code: 'stalePreview' })
  await assert.rejects(notebook.save(draft.revision, { pages: [page], links: [] }), { code: 'versionConflict' })
  await assert.rejects(client.apply({ action: 'undo', expectedVersion: first.version, requestId: 'old' }), { code: 'versionConflict' })
  const late = studio.previewProject(blob)
  studio.wipeAll()
  await assert.rejects(late, { code: 'stale' })
  assert.throws(() => studio.exportProject(), { code: 'empty' })
})

test('只读示例禁止个人录入、导入、手记及工程存取，切回后彻底隔离', async () => {
  const { studio, client, notebook, platform, add } = session()
  studio.loadSyntheticSample()
  assert.equal(studio.getSummary().sample, true)
  assert.equal(studio.getSummary().dirty, false)
  assert.equal((await client.list()).entries.length, 3)
  assert.equal(studio.exportSanitizedShare({ year: '2026' }).months.length, 3)
  await assert.rejects(add(manual), { code: 'forbidden' })
  await assert.rejects(platform.preview(steam), { code: 'forbidden' })
  await assert.rejects(notebook.save((await notebook.read()).revision, { pages: [page], links: [] }), { code: 'forbidden' })
  assert.throws(() => studio.exportProject(), { code: 'sample' })
  await assert.rejects(studio.previewProject(new Blob([])), { code: 'sample' })
  studio.wipeAll()
  assert.equal((await client.list()).entries.length, 0)
  await add(manual)
  assert.throws(() => studio.loadSyntheticSample(), { code: 'stale' })
  assert.doesNotMatch(studio.exportProject(), /星港回声|风与纸帆|冬夜旧电台|sample-/)
})

test('仅含手记的工程也可恢复。最近导入可整批撤回，后续操作或无变更确认让旧回执失效', async () => {
  const { studio, notebook, save, add, restore, client } = session()
  await notebook.save((await notebook.read()).revision, { pages: [page], links: [] })
  const single = studio.exportProject()
  studio.wipeAll()
  await restore(single)
  assert.deepEqual((await notebook.read()).pages, [page])
  assert.equal(studio.getSummary().pages, 1)
  await save(nintendo)
  const first = studio.getSummary().lastImport!
  assert.equal(first.addedCards, 1)
  const baseline = studio.exportProject()
  await save(wrap)
  const second = studio.getSummary().lastImport!
  assert.deepEqual([second.addedCards, second.addedUnlocks, second.newGames], [1, 1, 1])
  assert.throws(() => studio.undoImport(first.token), { code: 'stale' })
  studio.undoImport(second.token)
  assert.throws(() => studio.undoImport(second.token), { code: 'stale' })
  assert.equal(studio.exportProject(), baseline)
  await save(steam)
  const changed = studio.getSummary().lastImport!
  assert.equal(changed.addedShares, 2)
  await save(steam)
  assert.equal(studio.getSummary().lastImport!.unchanged, true)
  assert.throws(() => studio.undoImport(changed.token), { code: 'stale' })
  await save(psn)
  const later = studio.getSummary().lastImport!
  await add(manual)
  assert.equal(studio.getSummary().lastImport, undefined)
  assert.throws(() => studio.undoImport(later.token), { code: 'stale' })
  const before = studio.exportProject()
  await save(mhtml)
  const receipt = studio.getSummary().lastImport!
  assert.equal(receipt.addedEntries, 1)
  assert.equal((await client.list()).canUndo, false)
  studio.undoImport(receipt.token)
  assert.equal(studio.exportProject(), before)
  assert.equal((await client.list()).canUndo, true)
  await save(xbox)
  const last = studio.getSummary().lastImport!
  await notebook.save((await notebook.read()).revision, { pages: [], links: [] })
  assert.throws(() => studio.undoImport(last.token), { code: 'stale' })
})

test('删除最后一条时移除失效关联，撤销只恢复被移除的关联，不覆盖后来编辑的手记或新归组', async () => {
  const { studio, client, notebook, add } = session()
  await add(manual)
  await add({ ...manual, title: '西窗别院' })
  const all = await add({ ...manual, title: '春风亭' })
  const [one, two, three] = all.entries
  const links = [[one.workId, two.workId]]
  const prior = await notebook.save((await notebook.read()).revision, { pages: [], links })
  const remove = async (requestId: string) => client.apply({
    action: 'delete', requestId, expectedVersion: (await client.list()).version, id: one.id
  })
  const deleted = await remove('delete-1')
  const pruned = await notebook.read()
  assert.notEqual(pruned.revision, prior.revision)
  assert.deepEqual(pruned.links, [])
  assert.deepEqual(JSON.parse(studio.exportProject()).notebook.links, [])
  await notebook.save(pruned.revision, { pages: [page], links: [] })
  await client.apply({ action: 'undo', requestId: 'undo-1', expectedVersion: deleted.version })
  assert.deepEqual((await notebook.read()).pages, [page])
  assert.deepEqual((await notebook.read()).links, links)
  const next = await remove('delete-2')
  const newLinks = [[two.workId, three.workId]]
  await notebook.save((await notebook.read()).revision, { pages: [page], links: newLinks })
  await client.apply({ action: 'undo', requestId: 'undo-2', expectedVersion: next.version })
  assert.deepEqual((await notebook.read()).links, newLinks)
})

test('导入回执区分新增与更新，补充日期和精确时刻不重复计入解锁，撤回恢复原有精度', async () => {
  const { studio, save } = session()
  await save(xbox)
  const before = studio.exportProject()
  await save({ kind: 'xboxStructured', titles: [{ title: '旧林', scid: 'forest', minutesPlayed: 0,
    sessions: [{ date: '2024-04-03' }], achievements: [
      { id: 'one', timeUnlocked: '2024-04-04T01:30:00Z' }, { id: 'two', unlockedOn: '2024-04-05' }, { id: 'new' }
    ] }] })
  const receipt = studio.getSummary().lastImport!
  assert.deepEqual([receipt.newGames, receipt.updatedGames, receipt.lifetimeReadings, receipt.addedPeriods,
    receipt.updatedPeriods, receipt.addedUnlocks, receipt.updatedUnlocks], [0, 1, 1, 0, 1, 1, 2])
  studio.undoImport(receipt.token)
  assert.equal(studio.exportProject(), before)
  studio.wipeAll()
  const approximate = (value: string): PlatformPreviewPayload => ({ kind: 'nintendoActivity',
    titles: [{ title: '飞鸟', device: 'Switch', displayPlaytimeText: value }] })
  await save(approximate('约 1 小时'))
  const initial = studio.exportProject()
  const preview = await studio.previewProject(new Blob([initial]))
  assert.deepEqual(preview.titles, ['飞鸟'])
  studio.restoreProject(preview.token)
  await save(approximate('约 2 小时'))
  const card = studio.getSummary().lastImport!
  assert.deepEqual([card.updatedCards, card.addedCards, card.newGames, card.updatedGames], [1, 0, 0, 0])
  studio.undoImport(card.token)
  assert.equal(studio.exportProject(), initial)
})

test('撤回只改变最近一个平台批次，恢复原有手填核对状态和本页账号归属，工程不会携带账号', async () => {
  const { studio, save, add, platform, client, restore } = session()
  await add({ ...manual, title: '露台', date: '2024-01', minutes: 120, days: 3 })
  await save(mhtml)
  const later = { ...mhtml, subject: '76561199000000002',
    reports: [{ year: 2024, cutoffDate: '2024-12-15', folded: false,
      cards: [{ month: '2024-09', appId: 900001, labels: ['10%'] }] }] }
  const before = studio.exportProject()
  await save(psn)
  const receipt = studio.getSummary().lastImport!
  assert.deepEqual([receipt.addedPeriods, receipt.reviews], [2, 1])
  assert.equal((await client.list()).entries[0].counting, 'review')
  studio.undoImport(receipt.token)
  assert.equal((await client.list()).entries[0].counting, 'include')
  assert.equal(studio.exportProject(), before)
  await assert.rejects(platform.preview(later), { code: 'accountMismatch' })
  await restore(before)
  const pending = await platform.preview(later)
  assert.match(pending.warnings.join(' '), /尚未核对 Steam 账号归属/)
  assert.equal(studio.exportProject(), before)
})

test('手记修改、清空和替换工程使在途平台预览作废，取消候选不会消除上一次可撤回的导入', async () => {
  const { studio, save, platform, notebook } = session()
  await save(steam)
  const first = studio.getSummary().lastImport!
  const cancelled = await platform.preview(psn)
  await platform.discard!(cancelled.previewToken)
  assert.deepEqual(studio.getSummary().lastImport, first)
  const revision = (await notebook.read()).revision
  const pending = platform.preview(psn)
  await notebook.save(revision, { pages: [page], links: [] })
  await assert.rejects(pending, { code: 'stalePreview' })
  assert.equal((await platform.status()).hasStagedPreview, false)
  assert.throws(() => studio.undoImport(first.token), { code: 'stale' })
  const plan = await studio.previewProject(new Blob([studio.exportProject()]))
  const old = platform.preview(psn)
  studio.restoreProject(plan.token)
  await assert.rejects(old, { code: 'stalePreview' })
  const wait = platform.preview(psn)
  studio.wipeAll()
  await assert.rejects(wait, { code: 'stalePreview' })
})
