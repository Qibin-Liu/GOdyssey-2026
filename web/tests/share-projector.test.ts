import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Snapshot } from '../../app/src/report.ts'
import type { ManualList } from '../../app/src/manual/model.ts'
import {
  SHARE_SCHEMA_VERSION,
  shareReportToView,
  validateShareReportV1
} from '../contracts/share-report.v1.ts'
import {
  assertNoPrivacyCanaries,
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
  assert.throws(() => assertNoPrivacyCanaries('path C:\\Users\\liuqi\\test.txt'), /WINDOWS_PATH/)
  assert.throws(() => assertNoPrivacyCanaries('path /Users/andy/Library/test'), /POSIX_HOME_PATH/)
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
