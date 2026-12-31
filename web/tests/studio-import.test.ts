import assert from 'node:assert/strict'
import test from 'node:test'
import type { Input, Overlap, Request } from '../../app/src/manual/model.ts'
import { filePayload } from '../../app/src/manual/platform-input.ts'
import type { PlatformPreviewPayload } from '../../app/src/manual/platform.ts'
import { psnVersionId } from '../../app/src/manual/psn-identity.ts'
import { gameplayIssue } from '../../app/src/manual/psn-review.ts'
import { derivePersonal, personalReport } from '../../app/src/manual/report.ts'
import { createBrowserStudioClient } from '../src/studio-client.ts'

function session() {
  const studio = createBrowserStudioClient()
  const { client } = studio
  const platform = client.platform!
  const preview = platform.preview
  const apply = async (previewToken: string) => platform.apply({
    previewToken, expectedManualVersion: (await client.list()).version
  })
  const save = async (payload: PlatformPreviewPayload) => {
    const plan = await preview(payload)
    await apply(plan.previewToken)
    return plan
  }
  const state = async () => ({
    list: await client.list(), library: await client.library(), sources: (await platform.status()).sources
  })
  const report = async () => personalReport(await client.list(), await client.library())
  return { studio, client, platform, preview, apply, save, state, report }
}

const gp = (title: string, playedAt: string, durationSeconds: number | null) => ({ title, playedAt, durationSeconds })
const psn = (...rows: ReturnType<typeof gp>[]) => ({ kind: 'psnGameplay' as const, rows })
const xbox = (title: string, date: string, minutes?: number) => ({
  kind: 'xboxStructured' as const, titles: [{ title, sessions: [{ date, minutes }] }]
})
const annual = (revision: number, value = '10.20', viewedOn = '2024-12-15') => ({
  year: 2024, revision, viewedOn, duration: { value, unit: 'hours' as const },
  frequentTitles: ['年度私有名称'], trophyMilestones: [{ kind: 'platinum', count: 0 }]
})
const version = { id: 'version-blue', title: '合成蓝海', edition: 'ps5' as const }
const lifetime = (version: string, value: string) => ({
  version, viewedOn: '2024-12-15', duration: { value, unit: 'hours' as const }
})
const trophy = { version: version.id, group: 'base', id: 'boat', grade: 'silver' as const }
const note = (displayPlaytimeText: string, title = '合成山城', device = 'Switch 2') => ({ title, device, displayPlaytimeText })

test('PSN 以上海日历归日并去重同刻的多种表达，保留明确零、未知和已知小计', async () => {
  const { save, state, report } = session()
  const data = {
    ...psn(
      gp('合成 雨', '2023-12-31T16:15:00.123456Z', 600),
      gp('合成  雨', '2024-01-01T00:15:00.123456+08:00', 600),
      gp('合成 雨', '2024/01/01 00:15:00.123456', 600),
      gp('合成 雨', '2024/01/01 00:15:00.123457', 300),
      gp('合成 雨', '2024-01-01T00:15:00.123456+08:00', null),
      gp('合成 雨', '2024-01-02', null),
      gp('合成 雨', '2024-01-03', 0),
      gp('无时长', '2024/01/31', null),
      gp('零时长', '2024-01-01', 0),
      gp('零时长', '2024/01/01 00:00', 0)
    ),
    ignoredSheets: ['CANARY_PRIVATE_SHEET']
  }
  const plan = await save(data)
  assert.doesNotMatch(JSON.stringify(plan), /CANARY_PRIVATE_SHEET/)
  assert.deepEqual(plan.summary, {
    newGames: 3, updatedGames: 0, totalSourceGames: 3, lifetimeGames: 0, periodPlayRows: 5,
    timeShares: 0, datedUnlocks: 0, undatedUnlocks: 0, dayOnlyUnlocks: 0, manualOverlaps: 0, unchanged: false
  })
  const [rain, unknown, zero] = plan.games
  assert.match(rain.id, /^psn-xlsx-[0-9a-f]{16}$/)
  assert.deepEqual([rain.firstDay, rain.lastDay, rain.activeDays, rain.daySeconds], ['2024-01-01', '2024-01-02', 2, 900])
  assert.deepEqual([unknown.firstDay, unknown.activeDays, unknown.daySeconds], ['2024-01-31', 1, undefined])
  assert.deepEqual([zero.firstDay, zero.activeDays, zero.daySeconds], [undefined, 0, 0])
  const before = await state()
  const played = before.library.snapshot!.sources[0].games[0].play!
  assert.deepEqual(played.map(p => p.seconds), [900, undefined, 0])
  assert.deepEqual((await report()).years.map(y => [y.key, y.duration]), [['2024', { kind: 'subtotal', seconds: 900 }]])
  const again = await save(psn(...data.rows.reverse()))
  assert.equal(again.summary.unchanged, true)
  assert.deepEqual(await state(), before)
  const other = session()
  assert.equal((await other.save(psn(gp('合成   雨', '2022-10-10', null)))).games[0].id, rain.id)
})

test('PSN 同日冲突提供整组原始序号，历史冲突只允许跳过，其余可退到日期再预览', async () => {
  const { save, preview, state } = session()
  await save(psn(gp('旧作', '2024-01-01', 600)))
  const before = await state()
  const data = psn(
    gp('旧作', '2024-01-01', 200),
    gp('新作', '2024-02-02', 300),
    gp('新作', '2024-02-02T01:02:03+08:00', 200),
    gp('旧作', '2024-01-01', 200),
    gp('合成岛', '2024-02-04 12:00', 600),
    gp('合成岛', '2024-02-04 12:00', 900),
    gp('超过一天', '2024-02-05 02:00', 86400),
    gp('超过一天', '2024-02-05 03:00', 1),
    gp('旁证', '2024-03-01', 200)
  )
  const error = await preview(data).catch(e => e)
  assert.deepEqual(error, { code: 'gameplayReview', dates: [2, 3, 5, 6, 7, 8], skip: [1, 4] })
  assert.deepEqual(await state(), before)
  const retry = gameplayIssue(error, data)!.retry!
  const plan = await save(retry)
  assert.equal(plan.summary.totalSourceGames, 5)
  assert.deepEqual(plan.games.map(g => g.daySeconds), [600, undefined, undefined, undefined, 200])
  assert.equal(data.rows[1].durationSeconds, 300)
  for (const bad of ['2024-02-30', '2024-02-02x', '1993-12-30T10:00:00Z', '2024-02-02 25:20']) {
    await assert.rejects(preview(psn(gp('合成', '2024-01-02', null), gp('合成', bad, 12))), { code: 'gameplayDate', row: 2 })
  }
})

test('PSN 年度卡可独立首导、补旧修订和重放，冲突与晚到错误整批回滚', async () => {
  const { save, preview, state, client } = session()
  const first = await save({ kind: 'psnWrapUp', annual: [annual(2)] })
  assert.equal(first.summary.unchanged, false)
  assert.equal(first.summary.totalSourceGames, 0)
  assert.equal((await derivePersonal(client, await client.list())).psnCards?.[0].revision, 2)
  await save({ kind: 'psnWrapUp', annual: [annual(1, '9.50', '2024-12-01')] })
  await save(psn(gp('合成作品', '2024-04-02', 300)))
  const before = await state()
  assert.deepEqual(before.library.psnCards!.map(c => c.duration!.value), ['10.20', '9.50'])
  assert.equal(before.library.psnCards![0].trophyMilestones![0].count, 0)
  assert.equal((await save({ kind: 'psnWrapUp', annual: [annual(2)] })).summary.unchanged, true)
  await assert.rejects(preview({ kind: 'psnWrapUp', annual: [annual(2, '10.2')] }), { code: 'conflictingHistory' })
  await assert.rejects(preview({ kind: 'psnWrapUp', annual: [annual(3, '13', '2024-12-01')] }), { code: 'conflictingHistory' })
  await assert.rejects(preview({ kind: 'psnWrapUp', annual: [annual(3)], versions: [version],
    trophies: [trophy] }), { code: 'invalidInput', field: 'trophyDateOrInstant' })
  assert.deepEqual(await state(), before)
})

test('PSN 分版与 Gameplay 并存，生涯只计分版，日历仍计表格，奖杯按组别和时刻细化', async () => {
  const { save, preview, state, report } = session()
  await save(psn(gp(version.title, '2024-02-04', 300)))
  const base = { kind: 'psnWrapUp' as const, versions: [version] }
  const first = await save({ ...base, lifetime: [lifetime(version.id, '2.5')], trophies: [
    { ...trophy, earnedOn: '2024-03-01' }, { ...trophy, earnedOn: '2024-03-01' }
  ] })
  assert.deepEqual([first.summary.totalSourceGames, first.summary.undatedUnlocks, first.summary.dayOnlyUnlocks], [2, 1, 1])
  const precise = { ...trophy, title: '隐私奖杯', earnedAt: '2024-02-29T16:00:00Z' }
  const updated = await save({ ...base, trophies: [precise, { ...trophy, group: 'extra', earnedOn: '2024-03-01' }] })
  assert.deepEqual([updated.summary.updatedGames, updated.summary.datedUnlocks, updated.summary.dayOnlyUnlocks], [1, 1, 1])
  const automatic = psnVersionId(version.title, 'ps5')
  const again = await save({ ...base, versions: [{ ...version, id: automatic }], lifetime: [lifetime(automatic, '3')] })
  assert.deepEqual([again.summary.totalSourceGames, again.games[1].lifetimeSeconds, again.games[1].id], [2, 10800, 'psn-ver-' + version.id])
  const repeated = await save({ ...base, trophies: [{ ...trophy, earnedOn: '2024-03-01' }] })
  assert.equal(repeated.summary.unchanged, true)
  const totals = await report()
  assert.equal(totals.coveredPsnTitles, 1)
  assert.equal(totals.career.seconds, 10800)
  assert.equal(totals.years[0].seconds, 300)
  assert.equal(totals.years[0].months.find(m => m.key === '2024-03')!.unlocks, 2)
  const before = await state()
  assert.equal(before.list.works.length, 2)
  assert.equal(before.sources[0].unlockEvents, 2)
  await assert.rejects(preview({ ...base, trophies: [{ ...precise, grade: 'bronze' }] }), { field: 'psnTrophyConflict' })
  await assert.rejects(preview({ ...base, trophies: [{ ...trophy, earnedOn: '2024-02-29' }] }), { field: 'psnTrophyConflict' })
  await assert.rejects(preview({ ...base, lifetime: [lifetime(version.id, '2.5')] }), { field: 'psnLifetimeConflict' })
  await assert.rejects(preview({ ...base, versions: [{ ...version, title: '别的作品' }], lifetime: [lifetime(version.id, '4')] }),
    { field: 'psnVersionConflict' })
  for (const edition of ['combined', 'unspecified'] as const) {
    await assert.rejects(preview({ ...base, versions: [version, { ...version, id: 'other', edition }],
      lifetime: [lifetime(version.id, '3'), lifetime('other', '4')] }), { field: 'psnLifetimeScopeConflict' })
  }
  assert.deepEqual(await state(), before)
})

test('Steam Replay 分母与月份按截止日归档，跨年保留份额、秒数、日期和官方累计', async () => {
  const { save, state, preview, studio } = session()
  const first = { kind: 'steamReplay' as const, year: 2023, cutoffDate: '2023-12-15',
    monthlyShares: [{ month: '2023-02', fraction: .25 }], games: [
      { appId: 123, title: '合成岛', months: [{ month: '2023-02', seconds: 900, activeDates: ['2023-02-02'] }] }
    ] }
  await save(first)
  const second = { kind: 'steamReplay' as const, year: 2024, cutoffDate: '2024-08-21',
    monthlyShares: [{ month: '2024-08', fraction: .4 }], games: [
      { appId: 123, title: '合成岛', months: [{ month: '2024-08', shareFraction: .3 }] },
      { appId: 456, title: '合成帆船', months: [{ month: '2024-07', seconds: 0 }] }
    ] }
  const plan = await save(second)
  assert.deepEqual([plan.summary.newGames, plan.summary.updatedGames, plan.summary.totalSourceGames, plan.summary.timeShares], [1, 1, 2, 3])
  const { snapshot } = (await state()).library
  assert.equal(snapshot!.windows[snapshot!.sources[0].timeShares![1].window].until, '2024-08-22')
  const summary = studio.getSummary()
  assert.deepEqual(summary.availableYears, ['2024', '2023'])
  assert.deepEqual(summary.titlesByYear.get('2024'), ['合成岛', '合成帆船'])
  assert.deepEqual([...summary.scopesByYear.get('2024')!.platforms], ['steam'])
  const share = studio.exportSanitizedShare({ year: '2024' })
  assert.equal(share.months[1].games[0].shares[0].fraction, .3)
  assert.equal(share.months[1].games[0].duration.kind, 'unknown')
  const masked = studio.exportSanitizedShare({ year: '2024', excludedTitles: new Set(['合成岛']), includedMonths: new Set(['2024-07']),
    includedPlatforms: new Set(['steam']), includePlatformBreakdown: false })
  assert.doesNotMatch(JSON.stringify(masked), /合成岛|2024-08/)
  assert.equal(masked.breakdown.length, 0)
  const before = await state()
  assert.equal((await save(first)).summary.unchanged, true)
  await assert.rejects(preview({ ...second, monthlyShares: [{ month: '2024-08', fraction: .1 }] }), { code: 'conflictingHistory' })
  await assert.rejects(preview({ ...first, games: [{ ...first.games[0], months: [{ month: '2023-02', seconds: 0 }] }] }),
    { code: 'conflictingHistory' })
  await assert.rejects(preview({ ...second, games: [{ appId: 99, title: '越界', months: [{ month: '2024-08', activeDates: ['2024-08-22'] }] }] }),
    { field: 'activeDates' })
  assert.deepEqual(await state(), before)
  const api = { kind: 'steamOfficial' as const, subject: '76561199000000001',
    scope: { mode: 'fullLibrary' as const, includeAchievements: true },
    ownedJson: JSON.stringify({ response: { games: [{ appid: 123, name: '合成岛正式版', playtime_forever: 60 }] } }),
    achievementsJson: { '123': JSON.stringify({ playerstats: { achievements: [{ apiname: 'sky', achieved: 1, unlocktime: 0 }] } }) } }
  const library = await save(api)
  assert.deepEqual([library.summary.periodPlayRows, library.summary.lifetimeGames, library.summary.undatedUnlocks], [2, 1, 1])
  assert.equal((await save(second)).summary.unchanged, true)
  assert.deepEqual(studio.getSummary().titlesByYear.get('2023'), ['合成岛正式版'])
  assert.equal((await state()).library.snapshot!.sources[0].games[0].play![0].seconds, 900)
})

test('Xbox 按 SCID 优先归并，跨批累计取大，同日分钟和成就逐项去重', async () => {
  const { save, state, preview, report } = session()
  const row = { title: '合成桥', scid: 'Bridge', device: 'PC', titleId: 'pc', minutesPlayed: 120,
    sessions: [{ date: '2024-03-20', minutes: 10 }, { date: '2024-03-21', minutes: 0 }],
    achievements: [{ id: 'open' }, { id: 'visit', unlockedOn: '2024-03-21' }] }
  const data = { kind: 'xboxStructured' as const, titles: [
    row, { ...row, scid: 'BRIDGE', titleId: 'xbox', device: 'Xbox', minutesPlayed: 100 },
    { title: '独立合成作', minutesPlayed: 0, achievements: [{ id: 'closed', unlocked: false }] }
  ] }
  const first = await save(data)
  assert.equal(first.summary.totalSourceGames, 2)
  const game = first.games[0]
  assert.deepEqual([game.id, game.device, game.daySeconds, game.lifetimeSeconds, game.activeDays, game.undatedUnlocks, game.dayOnlyUnlocks],
    ['xbox-scid-bridge', 'PC / Xbox', 600, 7200, 1, 2, 1])
  const next = await save({ kind: 'xboxStructured', titles: [
    { ...row, minutesPlayed: 90, sessions: [{ date: '2024-03-21' }, { date: '2024-03-20', minutes: 10 }],
      achievements: [{ id: 'visit', timeUnlocked: '2024-03-20T16:00:01Z' }] }
  ] })
  assert.deepEqual([next.summary.newGames, next.summary.updatedGames, next.summary.datedUnlocks,
    next.summary.undatedUnlocks, next.summary.dayOnlyUnlocks, next.games[0].activeDays], [0, 1, 1, 1, 0, 2])
  assert.equal(next.games[0].lifetimeSeconds, 7200)
  assert.equal((await report()).years[0].seconds, 600)
  const before = await state()
  assert.equal((await save({ ...data, titles: [...data.titles].reverse() })).summary.unchanged, true)
  await assert.rejects(preview({ ...data, titles: [{ ...row, sessions: [{ date: '2024-03-20', minutes: 11 }] }] }),
    { code: 'conflictingHistory' })
  await assert.rejects(preview({ kind: 'xboxStructured', titles: [{ ...row, achievements: [{ id: 'visit', isRevoked: true }] }] }),
    { code: 'conflictingHistory' })
  await assert.rejects(preview({ kind: 'xboxStructured', titles: [{ ...row, achievements: [{ id: 'visit', unlockedOn: '2024-03-20' }] }] }),
    { code: 'conflictingHistory' })
  await assert.rejects(preview(xbox('合成桥', '2024-03-21', 1)), { field: 'xboxIdentityConflict' })
  assert.deepEqual(await state(), before)
})

test('多来源和不同槽位按稳定 ID 保留独立作品，同名显式编号不串档', async () => {
  const { save, state, preview } = session()
  const first = await save(xbox('合成录 A', '2024-01-01', 30))
  const next = await save(xbox('合成录 B', '2024-01-02', 20))
  assert.equal(next.summary.totalSourceGames, 2)
  assert.equal(next.games[0].id, first.games[0].id)
  assert.notEqual(next.games[1].id, first.games[0].id)
  await save({ ...xbox('合成录 A', '2024-01-01', 25), slot: 2 })
  await save({ kind: 'nintendoActivity', titles: ['ns1', 'ns2'].map(titleId => ({
    titleId, title: '合成录 A', cumulativeMinutes: 30, device: 'Switch'
  })) })
  const current = await state()
  assert.equal(current.list.works.length, 5)
  assert.equal(new Set(current.list.works.map(w => w.id)).size, 5)
  assert.ok(current.list.works.every(w => w.platformGames.length === 1))
  assert.deepEqual(current.sources.map(s => s.gameCount), [2, 1, 2])
  await assert.rejects(preview({ ...xbox('合成录 A', '2024-01-01', 21), slot: 0 }), { field: 'slot' })
  await assert.rejects(preview({ ...xbox('合成录 A', '2024-01-01', 21), slot: 65 }), { field: 'slot' })
})

test('Nintendo 约数卡独立保存，按同作设备更新，重放或冲突不破坏任何已存事实', async () => {
  const { save, preview, client, state, studio } = session()
  const card = note('至少 20 小时')
  const first = await save({ kind: 'nintendoActivity', titles: [card, card] })
  assert.equal(first.summary.totalSourceGames, 0)
  assert.equal(first.summary.unchanged, false)
  assert.equal((await derivePersonal(client, await client.list())).switchCards?.length, 1)
  assert.deepEqual(studio.getSummary().availableYears, [])
  const daily = { title: card.title, device: 'Switch', daily: [{ date: '2024-02-01', minutes: 12 }] }
  await save({ kind: 'nintendoActivity', titles: [daily] })
  await save({ kind: 'nintendoActivity', titles: [note('约 30 小时', '合成群岛'), note('至少 90 分钟', card.title, 'Switch')] })
  const update = await save({ kind: 'nintendoActivity', titles: [note('至少 25 小时')] })
  assert.deepEqual([update.summary.newGames, update.summary.updatedGames, update.summary.totalSourceGames, update.summary.unchanged],
    [0, 0, 1, false])
  assert.match(update.notes.join(' '), /至少 20 小时.*至少 25 小时/)
  const before = await state()
  assert.equal(before.library.switchCards!.length, 3)
  assert.deepEqual([before.sources[0].periodGames, before.sources[0].lifetimeGames], [1, 0])
  assert.equal((await save({ kind: 'nintendoActivity', titles: [note('至少 25 小时')] })).summary.unchanged, true)
  await assert.rejects(preview({ kind: 'nintendoActivity', titles: [note('至少 25 小时'), card] }), { code: 'conflictingHistory' })
  await assert.rejects(preview({ kind: 'nintendoActivity', titles: [card, { ...daily, daily: [{ date: '2024-02-01', minutes: 200 }] }] }),
    { code: 'conflictingHistory' })
  await assert.rejects(preview({ kind: 'nintendoActivity', titles: [{ ...daily, titleId: 'other' }] }), { field: 'nintendoIdentityConflict' })
  assert.deepEqual(await state(), before)
  const share = JSON.stringify(studio.exportSanitizedShare({ year: '2024' }))
  assert.doesNotMatch(share, /小时以上|至少|合成群岛/)
})

test('Nintendo 分机日志去重，精确日总数优先，零与未知分开，约数不推算累计', async () => {
  const { save, state, preview } = session()
  const logs = [
    { hardware: 'Switch', reportedCumulativeMinutes: 80, daily: [
      { date: '2024-01-10', minutes: 15 }, { date: '2024-01-11', minutes: 10 }, { date: '2024-01-12', minutes: 10 }
    ] },
    { hardware: 'Switch 2', reportedCumulativeMinutes: 90, daily: [
      { date: '2024-01-10', minutes: 15 }, { date: '2024-01-11', minutes: 15 }, { date: '2024-01-12', minutes: 20 }
    ] }
  ]
  const row = { title: '合成日历', daily: [{ date: '2024-01-12', minutes: 25 }, { date: '2024-01-13', minutes: 0 },
    { date: '2024-01-14' }], deviceLogs: logs }
  const payload = filePayload('nintendo', '', 'activity.json', JSON.stringify({ titles: [row] }))
  const plan = await save(payload)
  assert.equal(plan.warnings.length, 1)
  const game = plan.games[0]
  assert.deepEqual([game.daySeconds, game.lifetimeSeconds, game.activeDays, game.periodRows], [65 * 60, 90 * 60, 4, 5])
  assert.equal(game.device, 'Switch / Switch 2')
  assert.equal((await save(payload)).summary.unchanged, true)
  const before = await state()
  const bad = { ...row, daily: [{ date: '2024-01-12', minutes: 18 }] }
  await assert.rejects(preview({ kind: 'nintendoActivity', titles: [bad] }), { code: 'conflictingHistory' })
  assert.deepEqual(await state(), before)
  const mixed = await save({ kind: 'nintendoActivity', titles: [{ ...note('约 9 小时', '合成峡谷'), cumulativeMinutes: 10,
    activeDates: ['2024-08-08'] }] })
  assert.equal(mixed.games[1].lifetimeSeconds, undefined)
  assert.equal((await state()).library.switchCards, undefined)
})

test('票据与输入副本、世代、手填版本绑定，放弃、过期和异步晚到均不写入', async () => {
  const { platform, client, studio, apply, preview, state } = session()
  assert.equal(platform.offlineOnly, true)
  const data = xbox('合成票据', '2024-01-01', 12)
  const pending = preview(data)
  data.titles[0].sessions[0].minutes = 99
  const plan = await pending
  assert.equal(plan.games[0].daySeconds, 720)
  plan.games[0].title = '篡改'
  plan.summary.unchanged = true
  assert.equal((await state()).library.snapshot, null)
  await assert.rejects(platform.apply({ previewToken: plan.previewToken, expectedManualVersion: 'wrong' }), { code: 'versionConflict' })
  const committed = await apply(plan.previewToken)
  assert.equal(committed.list.works[0].title, '合成票据')
  await assert.rejects(apply(plan.previewToken), { code: 'stalePreview' })
  const later = await preview(xbox('旁证', '2024-01-02', 22))
  await client.apply({ action: 'create', requestId: 'edit', expectedVersion: committed.list.version, entry: manualInput })
  await assert.rejects(apply(later.previewToken), { code: 'stalePreview' })
  const before = await state()
  const old = preview(xbox('旧票', '2024-04-03', 5))
  const replacement = preview(xbox('新票', '2024-06-03', 5))
  await assert.rejects(old, { code: 'stalePreview' })
  const current = await replacement
  assert.ok(await platform.discard!(current.previewToken))
  assert.deepEqual(await state(), before)
  const stale = preview(psn(gp('待清空', '2024-01-01', 700)))
  studio.wipeAll()
  await assert.rejects(stale, { code: 'stalePreview' })
  assert.equal((await platform.status()).hasStagedPreview, false)
  assert.equal((await client.library()).snapshot, null)
})

const manualInput: Input = { title: '合成河岸', source: 'Xbox', device: 'PC', precision: 'month', date: '2024-08', minutes: 60 }

async function overlap(promise: Promise<unknown>): Promise<Overlap> {
  const error = await promise.catch((error: Overlap) => error) as Overlap
  assert.equal(error.code, 'overlap')
  return error
}

test('平台导入按相交证据重算手填，核对前不双计，无关批次不触发二次核对', async () => {
  const { client, preview, apply, save, report, state } = session()
  const entry = manualInput
  const initial = await client.apply({ action: 'create', entry, requestId: 'manual', expectedVersion: (await client.list()).version })
  const other = await save(xbox(entry.title, '2024-05-01', 6))
  assert.equal(other.summary.manualOverlaps, 0)
  const first = await preview(xbox(entry.title, '2024-08-01', 10))
  assert.equal(first.summary.manualOverlaps, 1)
  assert.equal((await client.list()).entries[0].counting, 'include')
  const committed = await apply(first.previewToken)
  assert.equal(committed.list.entries[0].counting, 'review')
  assert.equal(committed.list.entries[0].includeLifetime, false)
  assert.equal(committed.list.entries[0].conflicts[0].kind, 'platform')
  assert.equal((await report()).years[0].seconds, 16 * 60)
  const req: Request = { action: 'update', entry, id: initial.entries[0].id, expectedVersion: committed.list.version, requestId: 'approve' }
  const { choices, token } = await overlap(client.apply(req))
  assert.deepEqual(choices, ['independent', 'reference'])
  await assert.rejects(client.apply({ ...req, entry: { ...entry, minutes: 5 }, confirm: { token, decision: 'independent' } }),
    { code: 'versionConflict' })
  await assert.rejects(client.apply({ ...req, confirm: { token, decision: 'covered' } }), { code: 'invalidInput' })
  const accepted = await client.apply({ ...req, confirm: { token, decision: 'independent' } })
  assert.equal(accepted.entries[0].counting, 'include')
  assert.equal((await report()).years[0].seconds, 76 * 60)
  const unlocked = await save({ kind: 'xboxStructured', titles: [{ title: entry.title, achievements: [{ id: 'a', unlockedOn: '2024-08-14' }] }] })
  assert.equal(unlocked.summary.manualOverlaps, 0)
  assert.equal((await save(xbox(entry.title, '2024-08-02', 6))).summary.manualOverlaps, 1)
  assert.equal((await save(psn(gp('其他作品', '2024-08-02', null)))).summary.manualOverlaps, 1)
  const current = await state()
  assert.equal(current.list.entries[0].counting, 'review')
  const undone = await client.apply({ action: 'undo', requestId: 'undo', expectedVersion: current.list.version })
  assert.equal(undone.entries[0].counting, 'review')
  assert.equal(undone.works.filter(w => w.platformGames.length).length, 2)
})

test('手填晚于平台时按实际时段复核，可仅备查，单独成就或明确零不制造重叠', async () => {
  const { client, save, report } = session()
  const entry = manualInput
  await save({ kind: 'xboxStructured', titles: [{ title: entry.title, sessions: [{ date: '2024-08-01', minutes: 0 }],
    achievements: [{ id: 'a', unlockedOn: '2024-08-02' }] }] })
  const initial = await client.apply({ action: 'create', entry, requestId: 'zero', expectedVersion: (await client.list()).version })
  assert.equal(initial.entries[0].counting, 'include')
  await save(xbox(entry.title, '2024-08-02', 12))
  const req: Request = { action: 'create', entry: { ...entry, title: '作品别名', workId: initial.works.find(w => w.platformGames.length)!.id },
    requestId: 'later', expectedVersion: (await client.list()).version }
  const challenge = await overlap(client.apply(req))
  const accepted = await client.apply({ ...req, confirm: { token: challenge.token, decision: 'reference' } })
  assert.equal(accepted.entries[1].counting, 'reference')
  assert.equal((await report()).years[0].seconds, 720)
})

test('嵌套隐私、交易和不支持的成就字段在签发票据前拦截', async () => {
  const { preview, platform } = session()
  const reject = (payload: unknown, field: string) => assert.rejects(preview(payload as PlatformPreviewPayload),
    { code: 'forbiddenField', field })
  await reject({ kind: 'nintendoActivity', titles: [{ title: '合成记录', deviceLogs: [{ hardware: 'Switch', unlocks: [] }] }] }, 'unlocks')
  await reject({ kind: 'psnWrapUp', annual: [{ ...annual(1), Stars: [] }] }, 'psnDisallowedSection')
  await reject({ kind: 'xboxStructured', titles: [{ title: '合成记录', data: { path: 'CANARY' } }] }, 'pathOrSecret')
  assert.equal((await platform.status()).hasStagedPreview, false)
})

test('同一手填作品多月关联后，改较早一条也同步标题，隐藏时不会漏出后录的旧名', async () => {
  const { client, studio } = session()
  const entry = { ...manualInput, title: 'CANARY_旧名' }
  const first = await client.apply({ action: 'create', entry, requestId: 'one', expectedVersion: (await client.list()).version })
  const { workId, id } = first.entries[0]
  const second = await client.apply({ action: 'create', entry: { ...entry, date: '2024-09', workId },
    requestId: 'two', expectedVersion: first.version })
  const updated = await client.apply({ action: 'update', id, entry: { ...entry, title: '合成新名' },
    requestId: 'rename', expectedVersion: second.version })
  assert.deepEqual(studio.getSummary().titlesByYear.get('2024'), ['合成新名'])
  assert.ok(updated.entries.every(e => e.title === '合成新名' && e.workId === workId))
  assert.doesNotMatch(JSON.stringify(studio.exportSanitizedShare({ year: '2024' })), /CANARY/)
  assert.throws(() => studio.exportSanitizedShare({ year: '2024', excludedTitles: new Set(['合成新名']) }))
})

test('手填与平台独立、累计已含明细须分别确认，撤销或删除累计时恢复独立明细', async () => {
  const { client, save, report } = session()
  const detail = await client.apply({ action: 'create', requestId: 'detail', expectedVersion: (await client.list()).version, entry: manualInput })
  const workId = detail.entries[0].workId
  await save(xbox(manualInput.title, '2024-09-01', 10))
  const total: Input = { source: manualInput.source, device: manualInput.device, title: manualInput.title,
    workId, precision: 'lifetime', minutes: 90 }
  const request: Request = { action: 'create', entry: total, requestId: 'total', expectedVersion: (await client.list()).version }
  const first = await overlap(client.apply(request))
  assert.deepEqual(first.choices, ['independent', 'reference'])
  const next = await overlap(client.apply({ ...request, confirm: { token: first.token, decision: 'independent' } }))
  assert.deepEqual(next.choices, ['covered', 'reference'])
  assert.equal((await client.list()).entries.length, 1)
  const list = await client.apply({ ...request, confirm: { token: next.token, decision: 'covered' } })
  assert.equal(list.entries[0].includeLifetime, false)
  assert.equal((await report()).career.seconds, 100 * 60)
  const after = await client.apply({ action: 'delete', requestId: 'remove', expectedVersion: list.version, id: list.entries[1].id })
  assert.equal(after.entries[0].includeLifetime, true)
  assert.equal((await report()).career.seconds, 70 * 60)
  const small = await overlap(client.apply({ ...request, expectedVersion: after.version, requestId: 'small', entry: { ...total, minutes: 59 } }))
  assert.deepEqual(small.choices, ['reference'])
})

test('先导 MHTML 再导结构化 Replay 按 AppID 复用作品，后到重叠月份待复核，跨月补入不受影响', async () => {
  const { client, save, report, studio } = session()
  const appId = 899001
  const archive = { kind: 'steamReplayArchive' as const, subject: '76561199000000012',
    reports: [{ year: 2024, cutoffDate: '2024-12-14', folded: false,
      cards: [{ month: '2024-08', appId, labels: ['12%'] }] }],
    titles: [{ appId, title: '合成别名', source: 'manual' as const }]
  }
  await save(archive)
  const initial = await client.list()
  const monthly = (month: string) => ({ kind: 'steamReplay' as const, year: 2024, cutoffDate: '2024-12-14',
    games: [{ appId, title: '合成正式名', months: [{ month, shareFraction: .2 }] }] })
  assert.equal((await save(monthly('2024-09'))).summary.manualOverlaps, 0)
  const linked = await client.list()
  assert.equal(linked.works.length, 1)
  assert.equal(linked.works[0].id, initial.works[0].id)
  assert.deepEqual(studio.getSummary().titlesByYear.get('2024'), ['合成正式名'])
  assert.equal((await save(monthly('2024-08'))).summary.manualOverlaps, 1)
  assert.equal((await client.list()).entries[0].counting, 'review')
  assert.equal((await report()).years[0].months.length, 2)
  assert.equal((await save(archive)).replay!.rows[0].status, 'conflict')
  assert.doesNotMatch(JSON.stringify(studio.exportSanitizedShare({ year: '2024' })), /合成别名|899001|12%/)
})

test('私有卡片限额按槽位计算，超限不签发票据且不留新的游戏、日期或卡片', async () => {
  const { save, preview, state, platform } = session()
  const revisions = Array.from({ length: 128 }, (_, i) => annual(i + 1))
  const notes = Array.from({ length: 256 }, (_, i) => note('至少 10 小时', '合成作品' + (i + 1)))
  await save({ kind: 'psnWrapUp', annual: revisions })
  await save({ kind: 'nintendoActivity', titles: notes })
  const before = await state()
  await assert.rejects(preview({ kind: 'psnWrapUp', annual: [annual(129)], versions: [version],
    lifetime: [lifetime(version.id, '1')] }), { field: 'annualLimit' })
  await assert.rejects(preview({ kind: 'nintendoActivity', titles: [{ ...note('约 12 小时'), activeDates: ['2024-11-10'] }] }),
    { field: 'switchNoteLimit' })
  assert.equal((await platform.status()).hasStagedPreview, false)
  assert.deepEqual(await state(), before)
  await save({ kind: 'psnWrapUp', slot: 2, annual: [annual(1)] })
  await save({ kind: 'nintendoActivity', slot: 2, titles: [note('至少 4 小时')] })
  const current = await state()
  assert.equal(current.library.psnCards!.length, 129)
  assert.equal(current.library.switchCards!.length, 257)
  assert.ok(current.sources.every(s => s.gameCount === 0))
})

test('活动 CSV 与离线 JSON 走同一归并规则，拼错字段或单位错误不能伪装成日期证据', async () => {
  const { preview, save, state } = session()
  const csv = 'Title,Device,Date,Minutes,MinutesPlayed\n合成纸船,PC,2024-01-02,30,100\n合成纸船,Xbox,2024-01-02,30,100'
  const first = await save(filePayload('xbox', '', 'synthetic.csv', csv))
  assert.equal(first.games[0].daySeconds, 1800)
  assert.equal(first.games[0].lifetimeSeconds, 6000)
  const before = await state()
  const malformed = filePayload('xbox', '', 'synthetic.json', JSON.stringify({
    titles: [{ title: '合成纸船', sessions: [{ date: '2024-02-02', minute: 30 }] }]
  }))
  await assert.rejects(preview(malformed), { code: 'invalidInput' })
  await assert.rejects(preview(psn(gp('合成纸船', '2024-01-01', -1))), { field: 'durationSeconds' })
  await assert.rejects(preview(xbox('合成纸船', '2024-01-01', 1441)), { field: 'sessionMinutes' })
  await assert.rejects(preview({ kind: 'xboxStructured', titles: [{ title: '合成纸船', minutesPlayed: 1.1 }] }), { field: 'minutesPlayed' })
  await assert.rejects(preview({ kind: 'psnWrapUp', versions: [version], trophies: [{ ...trophy, earnedAt: '2024-03-20T09:00:00' }] }),
    { field: 'earnedAt' })
  assert.deepEqual(await state(), before)
})

test('有歧义的旧 AppID 只阻止该编号建立关联，其他平台与 Steam 其他作品仍能导入', async () => {
  const { client, save, preview, state } = session()
  for (const [i, title] of ['旧称一', '旧称二'].entries()) {
    await client.apply({ action: 'create', requestId: 'prior' + i, expectedVersion: (await client.list()).version,
      entry: { ...manualInput, title, source: 'Steam Replay', note: 'Steam AppID 900', minutes: null } })
  }
  await save(xbox('合成不相关作品', '2024-04-01', 5))
  const steam = (appId: number) => ({ kind: 'steamReplay' as const, year: 2024, cutoffDate: '2024-12-15',
    games: [{ title: '合成游戏' + appId, appId, months: [{ month: '2024-04', seconds: 60 }] }] })
  await save(steam(901))
  const before = await state()
  await assert.rejects(preview(steam(900)), { code: 'conflictingHistory' })
  assert.deepEqual(await state(), before)
})
