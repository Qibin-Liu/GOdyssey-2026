import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { computeYearInsights } from '../../app/src/insights/compute.ts'
import type { Snapshot } from '../../app/src/report.ts'
import type { ManualList } from '../../app/src/manual/model.ts'
import type { ReplayArchive } from '../../app/src/manual/replay-model.ts'
import {
  SHARE_SCHEMA_VERSION,
  shareReportToView,
  validateShareReportV1
} from '../contracts/share-report.v1.ts'
import {
  assertNoPrivacyCanaries,
  assertShareSelection,
  shareScopes,
  shareCatalog,
  projectShareReport,
  projectSyntheticDemoShare
} from '../projector/redact.ts'
import { shouldPreferAacAudio } from '../src/safari-audio.ts'
import { createBrowserStudioClient } from '../src/studio-client.ts'
import worker, { parseSingleByteRange, STRICT_WEB_CSP } from '../worker/media-range-worker.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..')
const syntheticFixture = JSON.parse(
  readFileSync(join(repoRoot, 'docs', 'contracts', 'annual.synthetic.json'), 'utf8')
) as Snapshot

test('projectSyntheticDemoShare validates against share.v1 whitelist and preserves 12-month covers', () => {
  const share = projectSyntheticDemoShare(syntheticFixture, {
    studioPath: '../studio/'
  })
  assert.equal(share.schemaVersion, SHARE_SCHEMA_VERSION)
  assert.equal(share.annual, true)
  assert.equal(share.months.length, 12)
  assert.equal(share.studioPath, '../studio/')
  assertNoPrivacyCanaries(JSON.stringify(share))

  const view = shareReportToView(share)
  assert.equal(view.report.months.length, 12)
  assert.equal(view.report.rows.length, share.footprintCount)
  assert(view.report.months.every(m => m.games.every(g => g.id !== 'emblem-1')))
})

test('validateShareReportV1 rejects extra fields, query params in studioPath, paths, SteamID64, and timestamps', () => {
  const base = projectSyntheticDemoShare(syntheticFixture, { studioPath: '../studio/' })

  assert.throws(() => validateShareReportV1({ ...base, extraSecret: 'nope' }), /Unexpected field/)
  assert.throws(() => validateShareReportV1({ ...base, studioPath: '../studio/?from=76561198000000000' }), /zero query or hash/)
  assert.throws(() => validateShareReportV1({ ...base, studioPath: 'https://studio.example.com/#secret' }), /zero query or hash/)
  assert.throws(() => validateShareReportV1({ ...base, studioPath: 'http://insecure.example/studio/' }), /clean relative path or HTTPS URL/)
  assert.throws(() => validateShareReportV1({ ...base, studioPath: 'javascript:alert(1)' }), /clean relative path or HTTPS URL/)
  assert.equal(validateShareReportV1({ ...base, studioPath: 'https://studio.example.com/' }).studioPath, 'https://studio.example.com/')
  assert.throws(() => validateShareReportV1({ ...base, badgeLabel: 'D:\\GOdyssey\\manual.sqlite3' }), /Forbidden path/)
  assert.throws(() => validateShareReportV1({ ...base, badgeLabel: '76561198012345678' }), /Forbidden path, URL, ID/)
})

test('projectShareReport enforces Prune-First Re-Aggregate-Second anti-subtraction invariants', () => {
  const personalSnap: Snapshot = {
    schemaVersion: 2,
    mode: 'personal',
    reportZone: 'Asia/Shanghai',
    generatedAt: '2026-12-26T18:00:00Z',
    windows: {
      'w-year': {
        origin: 'user-import',
        grain: 'year',
        coverage: 'complete',
        zone: 'Asia/Shanghai',
        from: '2026-01-01',
        until: '2027-01-01'
      },
      'w-03': {
        origin: 'user-import',
        grain: 'month',
        coverage: 'complete',
        zone: 'Asia/Shanghai',
        from: '2026-03-01',
        until: '2026-04-01'
      },
      'w-07': {
        origin: 'user-import',
        grain: 'month',
        coverage: 'complete',
        zone: 'Asia/Shanghai',
        from: '2026-07-01',
        until: '2026-08-01'
      }
    },
    sources: [
      {
        id: 'steam-local-1',
        platform: 'steam',
        state: 'ok',
        timeShares: [
          { window: 'w-03', ofWindow: 'w-year', denominator: 'source', fraction: 0.6 },
          { window: 'w-07', ofWindow: 'w-year', denominator: 'source', fraction: 0.4 }
        ],
        games: [
          {
            id: 'steam-101',
            title: '公开星际航线',
            device: 'Steam',
            firstPlayedOn: '2026-03-04',
            lastPlayedOn: '2026-03-19',
            play: [{ window: 'w-03', seconds: 7200, activeDates: ['2026-03-04', '2026-03-19'] }],
            unlocks: [{ window: 'w-03', events: [{ id: 'ach-1', kind: 'achievement', at: '2026-03-05T14:22:10Z' }] }]
          },
          {
            id: 'steam-999',
            title: '私密隐藏作品X',
            device: 'Steam',
            play: [{ window: 'w-03', seconds: 3600, activeDates: ['2026-03-12'] }],
            unlocks: [{ window: 'w-03', events: [{ id: 'ach-secret', kind: 'achievement', at: '2026-03-12T23:50:00Z' }] }]
          },
          {
            id: 'steam-202',
            title: '盛夏群岛',
            device: 'Steam',
            play: [{ window: 'w-07', seconds: 5400, activeDates: ['2026-07-09'] }]
          }
        ]
      }
    ]
  }

  const manualList: ManualList = {
    version: 'v1',
    canUndo: false,
    works: [{ id: 'wk-psn', title: '深秋灯塔', platformGames: [] }],
    entries: [
      {
        id: 'e-1',
        workId: 'wk-psn',
        title: '深秋灯塔',
        device: 'PS5',
        source: 'PSN',
        minutes: 120,
        precision: 'day',
        date: '2026-10-18',
        note: 'PRIVATE_NOTE_WITH_FRIEND_7788 D:\\GOdyssey\\profiles\\p-1\\manual.sqlite3',
        counting: 'include',
        includeLifetime: true,
        conflicts: []
      }
    ]
  }

  // 1) Vector 1: Exclude "私密隐藏作品X" -> March & year totals drop 3600s, downgrade to subtotal, shares masked, zero PII
  const prunedTitle = projectShareReport(
    { list: manualList, snapshot: personalSnap, mode: 'personal' },
    {
      year: '2026',
      excludedTitles: new Set(['私密隐藏作品X'])
    }
  )

  const serialized1 = JSON.stringify(prunedTitle)
  assertNoPrivacyCanaries(serialized1, [
    '私密隐藏作品X',
    'PRIVATE_NOTE_WITH_FRIEND_7788',
    'steam-local-1',
    'steam-101',
    'steam-999',
    'wk-psn'
  ])

  const march = prunedTitle.months.find(m => m.key === '2026-03')!
  assert.equal(march.games.length, 1)
  assert.equal(march.games[0]!.title, '公开星际航线')
  assert.equal(march.duration.kind, 'subtotal', '隐藏同月作品后，月度总时长必须降级为 subtotal，禁止伪装成 complete')
  assert.equal(march.duration.seconds, 7200)
  assert.equal(march.unlocks, 1, '隐藏作品的成就不得残留于月度总数')
  assert.equal(march.sourceShares.length, 0, '被裁剪来源的月度总占比必须剔除，防止差额反推')

  if (prunedTitle.duration.kind !== 'unknown') {
    assert.equal(prunedTitle.duration.seconds, 7200 + 5400 + 7200)
    assert.equal(prunedTitle.duration.kind, 'subtotal')
  }
  const steamBreakdown = prunedTitle.breakdown.find(b => b.platform === 'steam')!
  assert.equal(steamBreakdown.seconds, 7200 + 5400, '平台时长分布必须仅由可见作品重聚合，严禁保留被隐藏的 3600 秒')

  // 2) Vector 2: Month subset selection -> excludes July & October
  const marchOnly = projectShareReport(
    { list: manualList, snapshot: personalSnap, mode: 'personal' },
    {
      year: '2026',
      includedMonths: new Set(['2026-03'])
    }
  )
  assert.equal(marchOnly.annual, false)
  assert.equal(marchOnly.months.length, 1)
  assert.equal(marchOnly.months[0]!.sourceShares.length, 0, '排除其他月份后不得保留全年分母占比，防止 100%-占比 反推隐藏月份')
  assert.equal(marchOnly.breakdown.some(b => b.platform === 'psn'), false)

  // 3) Vector 3: Strip duration, days, unlocks, and shares
  const minimal = projectShareReport(
    { list: manualList, snapshot: personalSnap, mode: 'personal' },
    {
      year: '2026',
      includeDuration: false,
      includeDays: false,
      includeUnlocks: false,
      includeShares: false
    }
  )
  assert.equal(minimal.duration.kind, 'unknown')
  assert.equal(minimal.breakdown.length, 0)
  assert.equal(minimal.unlocks, undefined)
  for (const m of minimal.months) {
    assert.equal(m.duration.kind, 'unknown')
    assert.equal(m.unlocks, undefined)
    assert.equal(m.sourceShares.length, 0)
    for (const g of m.games) {
      assert.equal(g.duration.kind, 'unknown')
      assert.equal(g.days, undefined)
      assert.equal(g.unlocks, undefined)
      assert.equal(g.hasPlatinum, false)
      assert.equal(g.shares.length, 0)
    }
  }
})

test('assertNoPrivacyCanaries detects paths, SteamID64, SQLite filenames, dates, timestamps, and custom secrets', () => {
  assert.throws(() => assertNoPrivacyCanaries('path C:\\Users\\demo\\test.txt'), /WINDOWS_PATH/)
  assert.throws(() => assertNoPrivacyCanaries('path /Users/demo/Library/test'), /POSIX_HOME_PATH/)
  assert.throws(() => assertNoPrivacyCanaries('id 76561198012345678'), /STEAM_ID64/)
  assert.throws(() => assertNoPrivacyCanaries('db manual.sqlite3'), /SQLITE_DB/)
  assert.throws(() => assertNoPrivacyCanaries('at 2026-08-15T12:30:00Z'), /RFC3339_TIMESTAMP/)
  assert.throws(() => assertNoPrivacyCanaries('day 2026-08-15'), /CALENDAR_DATE/)
  assert.throws(() => assertNoPrivacyCanaries('src steam-local-1'), /INTERNAL_SOURCE_ID/)
  assert.throws(() => assertNoPrivacyCanaries('hello MY_CUSTOM_SECRET', ['MY_CUSTOM_SECRET']), /custom private canary/)
})

test('media-range-worker handles 200, 206 Partial Content, 416, HEAD, 405, and strict CSP headers', async () => {
  assert.deepEqual(parseSingleByteRange('bytes=0-99', 1000), [0, 99])
  assert.deepEqual(parseSingleByteRange('bytes=900-', 1000), [900, 999])
  assert.deepEqual(parseSingleByteRange('bytes=-200', 1000), [800, 999])
  assert.equal(parseSingleByteRange('bytes=1000-1050', 1000), null)
  assert.equal(parseSingleByteRange('bytes=500-200', 1000), null)
  assert.equal(parseSingleByteRange('bytes=0-10,20-30', 1000), null)

  const sampleBytes = new Uint8Array(256)
  for (let i = 0; i < 256; i++) sampleBytes[i] = i

  const env = {
    ASSETS: {
      async fetch(req: Request) {
        const url = new URL(req.url)
        if (url.pathname === '/media/topic-annual-bgm.m4a') {
          return new Response(sampleBytes, {
            status: 200,
            headers: {
              'Content-Type': 'audio/mp4',
              'Content-Length': String(sampleBytes.byteLength)
            }
          })
        }
        return new Response('Not Found', { status: 404 })
      }
    }
  }

  const postResp = await worker.fetch(new Request('https://share.example.invalid/media/topic-annual-bgm.m4a', { method: 'POST' }), env)
  assert.equal(postResp.status, 405)
  assert.equal(postResp.headers.get('Content-Security-Policy'), STRICT_WEB_CSP)

  const fullResp = await worker.fetch(new Request('https://share.example.invalid/media/topic-annual-bgm.m4a'), env)
  assert.equal(fullResp.status, 200)
  assert.equal(fullResp.headers.get('Accept-Ranges'), 'bytes')
  assert.equal(fullResp.headers.get('Content-Length'), '256')
  assert.equal(fullResp.headers.get('Cache-Control'), 'private, no-store')

  const sliceResp = await worker.fetch(
    new Request('https://share.example.invalid/media/topic-annual-bgm.m4a', {
      headers: { Range: 'bytes=10-29' }
    }),
    env
  )
  assert.equal(sliceResp.status, 206)
  assert.equal(sliceResp.headers.get('Content-Range'), 'bytes 10-29/256')
  assert.equal(sliceResp.headers.get('Content-Length'), '20')
  const sliceBuf = new Uint8Array(await sliceResp.arrayBuffer())
  assert.equal(sliceBuf.length, 20)
  assert.equal(sliceBuf[0], 10)
  assert.equal(sliceBuf[19], 29)

  const headSlice = await worker.fetch(
    new Request('https://share.example.invalid/media/topic-annual-bgm.m4a', {
      method: 'HEAD',
      headers: { Range: 'bytes=0-15' }
    }),
    env
  )
  assert.equal(headSlice.status, 206)
  assert.equal((await headSlice.arrayBuffer()).byteLength, 0)

  const badRange = await worker.fetch(
    new Request('https://share.example.invalid/media/topic-annual-bgm.m4a', {
      headers: { Range: 'bytes=300-400' }
    }),
    env
  )
  assert.equal(badRange.status, 416)
  assert.equal(badRange.headers.get('Content-Range'), 'bytes */256')
})

test('shouldPreferAacAudio selects .m4a only when Opus is unsupported and MP4 AAC is supported', () => {
  const safariProbe = {
    canPlayType: (mime: string) => (mime.includes('mp4') ? 'probably' : '') as CanPlayTypeResult
  }
  const chromeProbe = {
    canPlayType: (mime: string) => (mime.includes('ogg') || mime.includes('mp4') ? 'probably' : '') as CanPlayTypeResult
  }
  assert.equal(shouldPreferAacAudio(safariProbe), true)
  assert.equal(shouldPreferAacAudio(chromeProbe), false)
})

test('createBrowserStudioClient isolates in-memory state, enforces 4-platform contracts, and wipes cleanly', async () => {
  const studio = createBrowserStudioClient()
  const platform = studio.client.platform!

  // Live Steam API must be blocked in browser studio
  await assert.rejects(
    () => platform.preview({
      kind: 'steamOfficialLive',
      steamId: '76561198000000000',
      scope: { mode: 'fullLibrary', includeAchievements: false }
    }),
    (err: { code?: string }) => err.code === 'forbidden'
  )

  // PSN combined + split lifetime double-count must be blocked
  await assert.rejects(
    () => platform.preview({
      kind: 'psnWrapUp',
      versions: [
        { id: 'v-all', title: '双版测试作', edition: 'combined' },
        { id: 'v-ps5', title: '双版测试作', edition: 'ps5' }
      ],
      lifetime: [
        { version: 'v-all', viewedOn: '2026-12-20', duration: { value: '20', unit: 'hours' } },
        { version: 'v-ps5', viewedOn: '2026-12-20', duration: { value: '12', unit: 'hours' } }
      ]
    }),
    (err: { code?: string, field?: string }) => err.code === 'invalidInput' && err.field === 'psnLifetimeScopeConflict'
  )

  // Xbox sentinel timestamp must be blocked
  await assert.rejects(
    () => platform.preview({
      kind: 'xboxStructured',
      titles: [{
        title: 'Xbox 哨兵测试',
        achievements: [{ id: 'a1', unlocked: true, timeUnlocked: '1970-01-01T00:00:00Z' }]
      }]
    }),
    (err: { code?: string, field?: string }) => err.code === 'invalidInput' && err.field === 'sentinelTimeUnlocked'
  )

  // Nintendo achievements field must be blocked
  await assert.rejects(
    () => platform.preview({
      kind: 'nintendoActivity',
      titles: [{ title: 'Switch 违规成就', unlocks: [] } as unknown as { title: string }]
    }),
    (err: { code?: string, field?: string }) => err.code === 'forbiddenField' && err.field === 'unlocks'
  )

  // User A creates manual record + Nintendo Switch approx card + exports sanitized share
  const initList = await studio.client.list()
  const afterCreate = await studio.client.apply({
    requestId: 'req-1',
    expectedVersion: initList.version,
    action: 'create',
    entry: {
      title: '海风信使',
      device: 'Steam Deck',
      source: 'Steam',
      minutes: 420,
      precision: 'month',
      date: '2026-06',
      days: 7,
      note: 'USER_A_SECRET_NOTE_8899'
    }
  })
  assert.equal(afterCreate.entries.length, 1)

  const nswPreview = await platform.preview({
    kind: 'nintendoActivity',
    titles: [{
      title: '云端牧场',
      device: 'Switch 2',
      displayPlaytimeText: '游玩 50 小时以上',
      activeDates: ['2026-09-05', '2026-09-12']
    }]
  })
  assert.equal(nswPreview.warnings.length, 1)
  await platform.apply({ previewToken: nswPreview.previewToken, expectedManualVersion: afterCreate.version })

  const libA = await studio.client.library()
  assert.equal(libA.switchCards?.length, 1)
  assert.equal(libA.switchCards?.[0]?.displayPlaytimeText, '游玩 50 小时以上')

  const shareA = studio.exportSanitizedShare({ year: '2026' })
  assert.equal(shareA.months.length, 2)
  assert(!JSON.stringify(shareA).includes('USER_A_SECRET_NOTE_8899'))

  // Wipe memory -> User B sees zero records, zero cards, zero snapshot
  studio.wipeAll()
  const listB = await studio.client.list()
  const libB = await studio.client.library()
  assert.equal(listB.entries.length, 0)
  assert.equal(listB.works.length, 0)
  assert.equal(listB.canUndo, false)
  assert.equal(libB.snapshot, null)
  assert.equal(libB.switchCards, undefined)
  assert.equal(libB.psnCards, undefined)
})

test('Steam MHTML 在 Studio 只暂存选中的月卡，放弃与过期票据无效，脱敏不带备注、AppID 或账号', async () => {
  const studio = createBrowserStudioClient()
  const { client } = studio
  const platform = client.platform!
  const subject = '76561199000000001'
  const input: ReplayArchive = { kind: 'steamReplayArchive', subject,
    reports: [{ year: 2025, cutoffDate: '2025-12-14', folded: true, played: 2, cards: [
      { appId: 984201, month: '2025-08', labels: ['首次运行时间：2025', '<1%'] },
      { appId: 984202, month: '2025-08', labels: ['21%'] }
    ] }],
    titles: [{ appId: 984201, title: '合成涟漪', source: 'page' }]
  }
  const apply = async (previewToken: string) =>
    platform.apply({ previewToken, expectedManualVersion: (await client.list()).version })
  const preview = await platform.preview(input)
  assert.equal(preview.replay!.rows[0].status, 'new')
  assert.equal(preview.replay!.rows[1].status, 'unresolved')
  assert.equal((await client.list()).entries.length, 0)
  assert.equal(await platform.discard!(preview.previewToken), true)
  await assert.rejects(apply(preview.previewToken), { code: 'stalePreview' })
  const stale = await platform.preview(input)
  await client.apply({ action: 'create', expectedVersion: (await client.list()).version, requestId: 'add-synthetic',
    entry: { device: '合成设备', title: '合成手记', source: '个人', minutes: 0, precision: 'month', date: '2024-01' } })
  await assert.rejects(apply(stale.previewToken), { code: 'stalePreview' })
  const plan = await platform.preview(input)
  plan.replay!.rows[0].title = '外部修改不得生效'
  plan.summary.unchanged = true
  const saved = await apply(plan.previewToken)
  assert.equal(saved.list.canUndo, false)
  assert.equal(saved.list.entries[1].title, '合成涟漪')
  assert.equal(saved.list.entries[1].minutes, null)
  assert.equal((await client.library()).snapshot, null)
  assert.deepEqual(studio.getSummary().availableYears, ['2025','2024'])
  const share = JSON.stringify(studio.exportSanitizedShare({ year: '2025' }))
  assert.match(share, /合成涟漪/)
  assert.doesNotMatch(share, /7656119|984201|984202|首次运行|Steam AppID|卡片百分比|统计期至/)
  const repeat = await platform.preview(input)
  assert.equal(repeat.summary.unchanged, true)
  assert.equal((await apply(repeat.previewToken)).list.version, saved.list.version)
  const other = { ...input, subject: '76561199000000002' }
  await assert.rejects(platform.preview(other), { code: 'accountMismatch' })
  const api = { kind: 'steamOfficial' as const, subject: other.subject,
    scope: { mode: 'fullLibrary' as const, includeAchievements: false },
    ownedJson: JSON.stringify({ response: { games: [{ appid: 984201, name: '合成涟漪新名', playtime_forever: 99 }] } }) }
  await assert.rejects(platform.preview(api), { code: 'accountMismatch' })
  const library = await platform.preview({ ...api, subject })
  const linked = await apply(library.previewToken)
  assert.equal(linked.list.works.filter(w => w.platformGames.length).length, 1)
  assert.equal(linked.list.works.find(w => w.platformGames.length)!.id, saved.list.entries[1].workId)
  studio.wipeAll()
  assert.equal((await platform.preview(other)).replay!.rows[0].status, 'new')
  assert.equal((await client.list()).entries.length, 0)
})

function projectionFixture(): Snapshot {
  const base = { zone: 'UTC', origin: 'user-import', coverage: 'complete', grain: 'month' }
  return {
    schemaVersion: 2, mode: 'personal', reportZone: 'UTC',
    windows: {
      aug: { ...base, from: '2026-08-01', until: '2026-09-01' },
      sep: { ...base, from: '2026-09-01', until: '2026-10-01' },
      full: { ...base, grain: 'year', from: '2026-01-01', until: '2027-01-01' },
      cut: { ...base, grain: 'range', from: '2026-01-01', until: '2026-12-10' }
    },
    sources: [{
      id: 'steam-local-8', platform: 'steam', completePlayWindows: ['aug', 'sep'],
      games: [
        { id: '01', title: 'C', play: [{ window: 'aug', seconds: 10800, activeDates: ['2026-08-13'] }] },
        { id: '02', title: 'A', play: [{ window: 'aug', seconds: 120, activeDates: ['2026-08-03', '2026-08-08'] }] },
        { id: '03', title: 'B', play: [{ window: 'aug', seconds: 2400 }], unlocks: [{ window: 'aug', events: [{ id: 'secret-event' }] }] }
      ]
    }]
  }
}

test('分享清单与导出共用月度证据，纯占比、仅解锁、已知零可裁剪，生涯及未核对项不进入', () => {
  const snapshot = projectionFixture()
  const steam = snapshot.sources[0]
  steam.games = [
    { id: '01', title: '占比专属' }, { id: '02', title: '无时长成就', unlocks: [{ window: 'aug', events: [{ id: 'ev' }] }] },
    { id: '03', title: '仅生涯', lifetimeSeconds: 88000 }
  ]
  steam.timeShares = [
    { gameId: '01', window: 'aug', ofWindow: 'full', denominator: 'game', fraction: 0 },
    { window: 'sep', ofWindow: 'full', denominator: 'source', fraction: 0.125 }
  ]
  snapshot.sources.push({ id: 'box', platform: 'xbox', games: [
    { id: '04', title: '确认零', play: [{ window: 'sep', seconds: 0 }] }
  ] })
  const list: ManualList = { version: '0', works: [], canUndo: false, entries: [
    { id: '4', workId: '55', title: '待复核', date: '2026-09', device: 'Steam Deck', precision: 'month', source: 'Steam',
      minutes: 120, counting: 'review', includeLifetime: false, conflicts: [] },
    { id: '5', workId: '56', title: '未知来源', date: '2026-09', device: 'Steam Deck', precision: 'month', source: '其他',
      minutes: 240, counting: 'include', includeLifetime: true, conflicts: [] }
  ] }
  const input = { snapshot, list }
  const scope = shareScopes(input).get('2026')!
  assert.deepEqual(new Set(scope.titles), new Set(['占比专属', '无时长成就', '确认零']))
  assert.deepEqual(scope.months, new Set(['2026-08', '2026-09']))
  assert.deepEqual(scope.platforms, new Set(['steam', 'xbox']))
  assert.equal(scope.skipped, 1)
  const catalog = shareCatalog(input)
  const all = projectShareReport(input, { year: '2026' })
  assert.equal(all.months[0].games.find(g => g.title === '占比专属')!.shares[0].fraction, 0)
  assertShareSelection(all, { year: '2026' }, catalog)
  for (const change of [
    { includedPlatforms: new Set(['xbox' as const]) }, { includedMonths: new Set(['2026-09']) },
    { excludedTitles: new Set(['占比专属']) }, { includeShares: false }, { includeUnlocks: false },
    { includeDuration: false }, { includePlatformBreakdown: false }
  ]) {
    const options = { ...change, year: '2026' }
    assert.throws(() => assertShareSelection(all, options, catalog), /公开范围/)
    assertShareSelection(projectShareReport(input, options), options, catalog)
  }
  assert.throws(() => assertShareSelection(all, { year: '2026' }, new Map([['2026', ['确认零']]])), /公开范围/)
  const only = projectShareReport(input, { year: '2026', includedPlatforms: new Set(['xbox']) })
  assert.deepEqual(only.duration, { kind: 'subtotal', seconds: 0 })
  assert.equal(only.months.length, 1)
  assert.equal(only.months[0].key, '2026-09')
  assertNoPrivacyCanaries(JSON.stringify(only), ['待复核', '未知来源', '仅生涯', '占比专属', '无时长成就', 'steam', '0.125'])
  assert.throws(() => projectShareReport(input, { year: '2026', includedPlatforms: new Set() }), /No exportable/)
})

test('关闭时长先重选主角，关闭全部数值后按公开标题中性排列，编号不依赖隐藏时长', () => {
  const snapshot = projectionFixture()
  const run = (flags = {}) => projectShareReport({ snapshot }, { year: '2026', ...flags })
  const original = run().months[0]
  assert.equal(original.games[0].title, 'C')
  assert.equal(original.heroBasis, 'seconds')
  const byDays = run({ includeDuration: false })
  const m = byDays.months[0]
  assert.equal(m.heroBasis, 'days')
  assert.equal(m.games.find(g => g.key === m.heroKey)?.title, 'A')
  assert.match(m.story.text, /《A》/)
  const byUnlocks = run({ includeDuration: false, includeDays: false }).months[0]
  assert.equal(byUnlocks.heroBasis, 'unlocks')
  assert.equal(byUnlocks.games[0].title, 'B')
  const flags = { includeDuration: false, includeDays: false, includeShares: false, includeUnlocks: false }
  const neutral = run(flags)
  assert.deepEqual(neutral.months[0].games.map(g => [g.title, g.key]), [['A', 'g-01'], ['B', 'g-02'], ['C', 'g-03']])
  assert.equal(neutral.months[0].heroKey, undefined)
  assert.equal(neutral.months[0].heroBasis, undefined)
  assert.deepEqual(neutral.months[0].story, { title: '本月足迹', text: '' })
  assertNoPrivacyCanaries(JSON.stringify(neutral), ['secret-event', '10800', '2400'])
  for (const [i, g] of snapshot.sources[0].games.entries()) g.play![0].seconds = [1, 72000, 900][i]
  snapshot.sources[0].games.reverse()
  assert.deepEqual(run(flags), neutral)
  assert.deepEqual(run({ includeDuration: false }), byDays)
})

test('完整遍历遮罩后才保留占比，置换作品、来源与占比输入顺序得到一致的公开对象', () => {
  const snapshot = projectionFixture()
  const source = snapshot.sources[0]
  const share = { window: 'aug', ofWindow: 'full', denominator: 'source' as const, fraction: .31 }
  source.timeShares = [share, { ...share, gameId: '01', fraction: .21 },
    { ...share, gameId: '03', denominator: 'game', fraction: .64 }]
  const hidden = source.games[1]
  hidden.title = '裁剪标签哨兵'
  hidden.tags = ['内部标签']
  hidden.play = [{ window: 'sep', seconds: 22222 }]
  snapshot.sources.push({
    id: 'xbox-local-3', platform: 'xbox', completePlayWindows: ['aug', 'sep'],
    games: [{ id: 'alpha', title: 'D', play: [{ window: 'aug', seconds: 120 }] }],
    timeShares: [{ ...share, fraction: .27 }]
  })
  const run = () => projectShareReport({ snapshot }, { year: '2026', excludedTitles: new Set([hidden.title]) })
  const before = run()
  assert.equal(before.months.length, 1)
  assert.deepEqual(before.months[0].sourceShares.map(s => s.fraction), [.27])
  assert.deepEqual(before.months[0].games.flatMap(g => g.shares), [])
  assertNoPrivacyCanaries(JSON.stringify(before), [hidden.title, '内部标签', '22222'])
  source.games.reverse()
  source.timeShares.reverse()
  snapshot.sources.reverse()
  assert.deepEqual(run(), before)
  const subset = projectShareReport({ snapshot }, { year: '2026', includedMonths: new Set(['2026-08']) })
  assert.deepEqual(subset.months[0].sourceShares, [])
  assert.deepEqual(subset.months[0].games.flatMap(g => g.shares), [])
})

test('跨平台同作只归并作品，平台时长按各自事实分摊，分享适配器不会由展示平台反推矩阵', () => {
  const snapshot = projectionFixture()
  const source = snapshot.sources[0]
  source.games = [{ ...source.games[0], workId: 'same', tags: ['合作'] }]
  snapshot.sources.push({
    id: 'psn-local-2', platform: 'psn', completePlayWindows: ['aug'],
    games: [{ id: 'other', title: 'C', workId: 'same', tags: ['叙事', '合作'], device: 'CUSTOM_PRIVATE_DEVICE',
      play: [{ window: 'aug', seconds: 10800 }], unlocks: [{ window: 'aug', events: [{ id: 'p', kind: 'platinum' }] }] }]
  })
  const project = (includePlatformBreakdown = true) =>
    projectShareReport({ snapshot }, { year: '2026', includePlatformBreakdown })
  const share = project()
  assert.equal(share.footprintCount, 1)
  assert.deepEqual(share.months[0].games[0].duration, { kind: 'complete', seconds: 21600 })
  assert.deepEqual(share.breakdown, [{ platform: 'steam', seconds: 10800 }, { platform: 'psn', seconds: 10800 }])
  assert.deepEqual(share.months[0].games[0].tags, ['叙事', '合作'])
  assertNoPrivacyCanaries(JSON.stringify(share), ['CUSTOM_PRIVATE_DEVICE'])
  snapshot.sources.reverse()
  assert.deepEqual(project(), share)
  for (const enabled of [true, false]) {
    const { report } = shareReportToView(project(enabled))
    const y = computeYearInsights(report.year, report.months, report, report.breakdown)
    assert.equal(y.sanitizedShare, true)
    assert.equal(y.metrics.platinum?.value, 1)
    assert.equal(y.achievements.grades, undefined)
    assert.deepEqual(y.platforms.map(p => [p.platform, p.duration?.value, p.share?.value]), enabled ?
      [['steam', 10800, .5], ['psn', 10800, .5]] : [])
    assert.ok(y.platforms.every(p => p.played === undefined && p.unlocks === undefined))
  }
})

test('跨来源同作的隐藏月份和生涯标签不进入公开作品，自定义手填不伪装成 Steam', () => {
  const snapshot = projectionFixture()
  const source = snapshot.sources[0]
  source.games = [{ ...source.games[0], workId: 'same', tags: ['合作'] },
    { id: 'private', title: 'C', workId: 'same', tags: ['仅生涯'], lifetimeSeconds: 1078 }]
  snapshot.sources.push({ id: 'psn-local-2', platform: 'psn', games: [
    { id: 'other', title: 'C', workId: 'same', tags: ['仅隐藏月份'], play: [{ window: 'sep', seconds: 500 }] }
  ] })
  const list: ManualList = {
    version: 'v1', canUndo: false, works: [{ id: 'manual', title: '手填哨兵', platformGames: [] }],
    entries: [{ id: 'e', workId: 'manual', title: '手填哨兵', minutes: 550, date: '2026-08',
      device: 'PRIVATE_DEVICE', source: '自定义', counting: 'include', includeLifetime: true, precision: 'month', conflicts: [] }]
  }
  const selection = { year: '2026', includedMonths: new Set(['2026-08']) }
  const share = projectShareReport({ snapshot, list }, selection)
  assert.deepEqual(share.breakdown, [{ platform: 'steam', seconds: 10800 }])
  assert.deepEqual(share.months[0].games[0].tags, ['合作'])
  assertNoPrivacyCanaries(JSON.stringify(share), ['仅隐藏月份', '仅生涯', 'PRIVATE_DEVICE', '手填哨兵'])
  assert.throws(() => projectShareReport({ list }, selection), /No exportable records/)
  list.entries[0].device = 'Steam Deck'
  assert.deepEqual(projectShareReport({ snapshot, list }, selection), share)
})

test('截断的回顾窗口不能标成完整自然年，分享占比不根据适配 UTC 窗口重新排名', () => {
  const snapshot = projectionFixture()
  const source = snapshot.sources[0]
  source.games = []
  source.timeShares = [
    { window: 'aug', ofWindow: 'cut', denominator: 'source', fraction: .23 },
    { window: 'sep', ofWindow: 'full', denominator: 'source', fraction: .38 }
  ]
  const share = projectShareReport({ snapshot }, { year: '2026' })
  assert.deepEqual(share.months.map(m => m.sourceShares[0].yearComplete), [false, true])
  const { report } = shareReportToView(share)
  const data = computeYearInsights(report.year, report.months, report)
  assert.equal(data.sanitizedShare, true)
  assert.equal(data.capabilities.comparableShares, false)
  assert.deepEqual(data.months.map(m => m.replay[0].value), [.23, .38])
  assertNoPrivacyCanaries(JSON.stringify(data))
})

test('隐藏潮汐之外后年度、八月、平台、主角与洞察只引用保留的作品，无差额残留', () => {
  const options = { year: '2026', excludedTitles: new Set(['潮汐之外']) }
  const snapshot = structuredClone(syntheticFixture)
  const run = () => projectSyntheticDemoShare(snapshot, options)
  const share = run()
  assert.equal(share.annual, true)
  assert.deepEqual(share.duration, { kind: 'subtotal', seconds: (554 * 60 + 35) * 60 })
  assert.equal(share.footprintCount, 28)
  assert.equal(share.unlocks, 161)
  assert.equal(share.breakdown.reduce((n, p) => n + p.seconds, 0), share.duration.seconds)
  assert.equal(share.breakdown.find(p => p.platform === 'steam')?.seconds, (179 * 60 + 35) * 60)
  const aug = share.months[7]
  assert.deepEqual(aug.duration, { kind: 'subtotal', seconds: 48 * 3600 })
  assert.equal(aug.footprintCount, 8)
  assert.equal(aug.unlocks, undefined)
  assert.equal(aug.games.find(g => g.key === aug.heroKey)?.title, '赤砂纪事')
  const { report } = shareReportToView(share)
  const data = computeYearInsights(report.year, report.months, report, report.breakdown)
  assert.equal(data.metrics.duration?.coverage, 'subtotal')
  assert.equal(data.metrics.unlocks?.value, 161)
  assert.equal(data.months[7].position.share?.denominatorLabel, '已知小计')
  assert.equal(data.months[7].contributions[0].share?.value, 14 / 48)
  assert.equal(data.months[7].metrics.unlocks, undefined)
  assert.equal(data.activity, undefined)
  assert.equal(data.longestReturn, undefined)
  assert.equal(data.achievements.grades, undefined)
  assert.notEqual(data.concentration.top3?.value, (163 * 60 + 36) / (594 * 60))
  assertNoPrivacyCanaries(JSON.stringify([share, data]), ['潮汐之外', 'tides', '94 天', '2138400', '309600'])
  const hidden = snapshot.sources.flatMap(s => s.games).find(g => g.id === 'tides')!
  for (const p of hidden.play!) if (p.seconds !== undefined) p.seconds += 781
  hidden.tags = ['差额金丝雀']
  hidden.unlocks = []
  for (const s of snapshot.sources) s.games.reverse()
  assert.deepEqual(run(), share)
})

test('五个公开开关与三种裁剪范围的 96 种组合保持总量闭合和分享边界', () => {
  const selections = [{}, { excludedTitles: new Set(['潮汐之外']) }, { includedMonths: new Set(['2026-08', '2026-09']) }]
  for (const selection of selections) for (let flags = 0; flags < 32; flags++) {
    const includeDuration = !!(flags & 1), includeUnlocks = !!(flags & 2)
    const includeDays = !!(flags & 4), includeShares = !!(flags & 8), includePlatformBreakdown = !!(flags & 16)
    const share = projectShareReport({ snapshot: syntheticFixture, mode: 'synthetic' }, {
      year: '2026', ...selection, includeDuration, includeDays, includeUnlocks, includeShares, includePlatformBreakdown
    })
    const games = share.months.flatMap(m => m.games)
    const publicSeconds = games.reduce((n, g) => n + (g.duration.kind === 'unknown' ? 0 : g.duration.seconds), 0)
    const publicUnlocks = games.flatMap(g => g.unlocks === undefined ? [] : [g.unlocks])
    assert.equal(share.footprintCount, new Set(games.map(g => g.key)).size)
    assert.equal(share.played, new Set(games.filter(g => g.confirmed).map(g => g.key)).size)
    assert.equal(share.duration.kind === 'unknown' ? undefined : share.duration.seconds, includeDuration ? publicSeconds : undefined)
    assert.equal(share.unlocks, publicUnlocks.length ? publicUnlocks.reduce((a, b) => a + b, 0) : undefined)
    if (includeDuration && includePlatformBreakdown) {
      assert.equal(share.breakdown.reduce((n, b) => n + b.seconds, 0), publicSeconds)
    } else assert.deepEqual(share.breakdown, [])
    if (!includeDuration) assert.ok(games.every(g => g.duration.kind === 'unknown'))
    if (!includeDays) assert.ok(games.every(g => g.days === undefined))
    if (!includeUnlocks) assert.ok(games.every(g => g.unlocks === undefined && !g.hasPlatinum))
    if (!includeShares) assert.ok(games.every(g => !g.shares.length))
    for (const m of share.months) {
      if (!m.heroBasis) assert.equal(m.heroKey, undefined)
      else assert.ok({ seconds: includeDuration, days: includeDays, share: includeShares, unlocks: includeUnlocks }[m.heroBasis])
    }
    const { report } = shareReportToView(share)
    const y = computeYearInsights(report.year, report.months, report, report.breakdown)
    assert.equal(y.sanitizedShare, true)
    assert.equal(y.metrics.duration?.value, includeDuration ? publicSeconds : undefined)
    assert.equal(y.metrics.unlocks?.value, share.unlocks)
    assert.equal(y.platforms.length, share.breakdown.length)
    assert.equal(y.metrics.activeDays, undefined)
    assert.equal(y.achievements.grades, undefined)
    assertNoPrivacyCanaries(JSON.stringify([share, y]), ['demo-a', 'demo-b', 'demo-c', 'demo-d', '94 天',
      ...('excludedTitles' in selection ? ['潮汐之外', 'tides'] : [])])
  }
})

test('被排除的月份即使没有逐作数据，仍可能在 Replay 分母中', () => {
  const snapshot = projectionFixture()
  snapshot.sources[0].timeShares = [
    { window: 'aug', ofWindow: 'full', denominator: 'source', fraction: .23 },
    { window: 'aug', ofWindow: 'full', denominator: 'source', gameId: '01', fraction: .17 }
  ]
  const onlyAugust = projectShareReport({ snapshot }, { year: '2026', includedMonths: new Set(['2026-08']) })
  assert.deepEqual(onlyAugust.months[0].sourceShares, [])
  assert.deepEqual(onlyAugust.months[0].games.flatMap(g => g.shares), [])
})

test('手填改名后 Work.title 与隐藏芯片同步，隐藏或直接导出均不泄漏旧私密标题与时长', async () => {
  const studio = createBrowserStudioClient()
  const list0 = await studio.client.list()

  const list1 = await studio.client.apply({
    requestId: 'rename-create-1',
    expectedVersion: list0.version,
    action: 'create',
    entry: {
      title: 'CANARY_OLD_PRIVATE_TITLE',
      device: 'Steam Deck',
      source: 'Steam',
      minutes: 120,
      precision: 'month',
      date: '2026-06'
    }
  })
  const firstEntry = list1.entries[0]!

  const list2 = await studio.client.apply({
    requestId: 'rename-create-2',
    expectedVersion: list1.version,
    action: 'create',
    entry: {
      title: '公开留存作',
      device: 'PS5',
      source: 'PSN',
      minutes: 60,
      precision: 'month',
      date: '2026-06'
    }
  })

  // 模拟 Editor 编辑改名：保留原 workId，将标题更新为「改后显示名」
  const list3 = await studio.client.apply({
    requestId: 'rename-update-1',
    expectedVersion: list2.version,
    action: 'update',
    id: firstEntry.id,
    entry: {
      title: '改后显示名',
      device: 'Steam Deck',
      source: 'Steam',
      minutes: 120,
      precision: 'month',
      date: '2026-06',
      workId: firstEntry.workId
    }
  })
  assert.equal(list3.works.find(w => w.id === firstEntry.workId)?.title, '改后显示名')

  const titles2026 = studio.getSummary().titlesByYear.get('2026') ?? []
  assert(titles2026.includes('改后显示名'))
  assert(!titles2026.includes('CANARY_OLD_PRIVATE_TITLE'))

  // 勾选隐藏「改后显示名」后导出：仅剩「公开留存作」（3600 秒，subtotal），新旧标题与 7200 秒均不泄漏
  const maskedShare = studio.exportSanitizedShare({
    year: '2026',
    excludedTitles: new Set(['改后显示名'])
  })
  assert.equal(maskedShare.months.length, 1)
  assert.deepEqual(maskedShare.months[0]!.games.map(g => g.title), ['公开留存作'])
  assert.deepEqual(maskedShare.months[0]!.duration, { kind: 'subtotal', seconds: 3600 })
  assert.deepEqual(maskedShare.duration, { kind: 'subtotal', seconds: 3600 })
  assertNoPrivacyCanaries(JSON.stringify(maskedShare), [
    'CANARY_OLD_PRIVATE_TITLE',
    '改后显示名',
    '7200'
  ])

  // 不勾选隐藏直接导出：必须输出「改后显示名」，绝不泄漏历史「CANARY_OLD_PRIVATE_TITLE」
  const unmaskedShare = studio.exportSanitizedShare({ year: '2026' })
  const unmaskedTitles = unmaskedShare.months[0]!.games.map(g => g.title)
  assert(unmaskedTitles.includes('改后显示名'))
  assert(unmaskedTitles.includes('公开留存作'))
  assertNoPrivacyCanaries(JSON.stringify(unmaskedShare), ['CANARY_OLD_PRIVATE_TITLE'])
})

test('跨源异名关联后 Work.title 升级为官方名，隐藏官方名后旧别名与解锁计数一并剔除', async () => {
  const studio = createBrowserStudioClient()
  const platform = studio.client.platform!
  const subject = '76561199000000077'

  // 1) 先导入 2025-08 Steam Replay MHTML（AppID 984201，手填补名为 CANARY_2025_ALIAS）
  const replayArchive: ReplayArchive = {
    kind: 'steamReplayArchive',
    subject,
    reports: [{
      year: 2025,
      cutoffDate: '2025-12-14',
      folded: false,
      played: 1,
      cards: [{ appId: 984201, month: '2025-08', labels: ['25%'] }]
    }],
    titles: [{ appId: 984201, title: 'CANARY_2025_ALIAS', source: 'manual' }]
  }
  const p1 = await platform.preview(replayArchive)
  await platform.apply({
    previewToken: p1.previewToken,
    expectedManualVersion: (await studio.client.list()).version
  })

  // 2) 导入同账号 steamOfficial JSON（AppID 984201 官方名为「正式发售标题」，含 2026-05 两项解锁；另含同月同伴作品一项解锁）
  const unlock1 = Math.floor(Date.parse('2026-05-15T10:00:00Z') / 1000)
  const unlock2 = Math.floor(Date.parse('2026-05-16T10:00:00Z') / 1000)
  const peerUnlock = Math.floor(Date.parse('2026-05-20T09:00:00Z') / 1000)
  const p2 = await platform.preview({
    kind: 'steamOfficial',
    subject,
    scope: { mode: 'fullLibrary', includeAchievements: true },
    ownedJson: JSON.stringify({
      response: {
        games: [
          { appid: 984201, name: '正式发售标题', playtime_forever: 300 },
          { appid: 984202, name: '五月公开同伴', playtime_forever: 180 }
        ]
      }
    }),
    achievementsJson: {
      '984201': JSON.stringify({
        playerstats: {
          achievements: [
            { apiname: 'CANARY_ACH_1', achieved: 1, unlocktime: unlock1 },
            { apiname: 'CANARY_ACH_2', achieved: 1, unlocktime: unlock2 }
          ]
        }
      }),
      '984202': JSON.stringify({
        playerstats: {
          achievements: [
            { apiname: 'PUBLIC_ACH_1', achieved: 1, unlocktime: peerUnlock }
          ]
        }
      })
    }
  })
  await platform.apply({
    previewToken: p2.previewToken,
    expectedManualVersion: (await studio.client.list()).version
  })

  // 核对 2026 候选芯片名已同步为「正式发售标题」，且不暴露旧别名
  const titles2026 = studio.getSummary().titlesByYear.get('2026') ?? []
  assert(titles2026.includes('正式发售标题'))
  assert(titles2026.includes('五月公开同伴'))
  assert(!titles2026.includes('CANARY_2025_ALIAS'))

  const full2026 = studio.exportSanitizedShare({ year: '2026' })
  assert.equal(full2026.unlocks, 3)

  // 隐藏「正式发售标题」后导出 2026 分享包：新旧标题均不出现，且解锁数从 3 扣减为 1
  const masked2026 = studio.exportSanitizedShare({
    year: '2026',
    excludedTitles: new Set(['正式发售标题'])
  })
  assert.equal(masked2026.months.length, 1)
  assert.deepEqual(masked2026.months[0]!.games.map(g => g.title), ['五月公开同伴'])
  assert.equal(masked2026.unlocks, 1)
  assert.equal(masked2026.months[0]!.unlocks, 1)
  assertNoPrivacyCanaries(JSON.stringify(masked2026), [
    '正式发售标题',
    'CANARY_2025_ALIAS',
    'CANARY_ACH_1',
    'CANARY_ACH_2',
    '984201'
  ])
})

test('wipeAll 推进世代锁拒绝旧世代 previewToken 跨世代复活，并对非空未绑号旧档提示尾号警告', async () => {
  const studio = createBrowserStudioClient()
  const platform = studio.client.platform!

  assert.equal(studio.getSummary().epoch, 1)
  const oldVersion = (await studio.client.list()).version

  const oldPreview = await platform.preview({
    kind: 'psnGameplay',
    rows: [{ title: 'EPOCH1_PRIVATE_GAME', playedAt: '2026-04-10', durationSeconds: 3600 }]
  })

  // 清空后同为 0 次编辑，上一轮的预览和手填请求都必须失效。
  studio.wipeAll()
  assert.equal(studio.getSummary().epoch, 2)
  const newVersion = (await studio.client.list()).version
  assert.notEqual(newVersion, oldVersion)
  await assert.rejects(
    () => studio.client.apply({
      action: 'create', requestId: 'old-request', expectedVersion: oldVersion,
      entry: { title: '旧档案合成样本', source: 'Steam', device: 'PC', date: '2026-04', precision: 'month', minutes: 0 }
    }),
    (err: { code?: string }) => err.code === 'versionConflict'
  )

  await assert.rejects(
    () => platform.apply({ previewToken: oldPreview.previewToken, expectedManualVersion: newVersion }),
    (err: { code?: string }) => err.code === 'stalePreview'
  )
  assert.equal((await studio.client.list()).entries.length, 0)
  assert.equal((await studio.client.list()).works.length, 0)
  assert.equal((await studio.client.library()).snapshot, null)
  assert.equal((await platform.status()).sources.length, 0)

  // 非空未绑号状态首次预览 Steam Replay MHTML 时，应提示绑定账号尾号且绝不输出完整 17 位 SteamID64
  await studio.client.apply({
    requestId: 'unbound-local-1',
    expectedVersion: newVersion,
    action: 'create',
    entry: {
      title: '本页既有手填作',
      device: 'Switch 2',
      source: 'Nintendo',
      minutes: 90,
      precision: 'month',
      date: '2026-03'
    }
  })
  const subject = '76561199000009876'
  const replayPreview = await platform.preview({
    kind: 'steamReplayArchive',
    subject,
    reports: [{
      year: 2025,
      cutoffDate: '2025-12-14',
      folded: false,
      played: 1,
      cards: [{ appId: 984201, month: '2025-08', labels: ['15%'] }]
    }],
    titles: [{ appId: 984201, title: '回顾测试作', source: 'page' }]
  })
  assert(
    replayPreview.warnings.includes(
      '已有本页记录尚未核对 Steam 账号归属。确认合并后将在本页绑定账号尾号 9876。'
    )
  )
  assert(!JSON.stringify(replayPreview).includes(subject))
})
