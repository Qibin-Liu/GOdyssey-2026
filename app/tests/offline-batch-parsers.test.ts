import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  OfflineParseError,
  parseBatchPlatformText,
  parseSteamReplayHtml
} from '../src/manual/offline-batch-parsers.ts'

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

describe('parseSteamReplayHtml', () => {
  it('1. extracts entity-escaped data-replay_config from #application_config and normalizes percentage shares', () => {
    const rawJson = JSON.stringify({
      year: 2026,
      cutoff_date: '2026-12-14',
      monthly_playtime: [
        { month: 1, relative_playtime_percent: 33.3333334 },
        { month: '2026-02', relative_playtime_percent: 16.6666666 },
        { month: 12, relative_playtime_percent: 50 }
      ],
      playtime_stats: {
        games: [
          {
            appid: 4115450,
            name: "Harbor's Gate & Bells",
            months: [
              {
                month: 1,
                relative_playtime_percent: 42.5,
                active_dates: ['2026-01-03', '2025-12-31', '2026-01-03', '2026-01-19']
              }
            ]
          }
        ]
      }
    })

    const html = `<!doctype html><html><body><div id="application_config" data-replay_config="${escapeHtmlAttr(rawJson)}"></div></body></html>`
    const payload = parseSteamReplayHtml(html)

    assert.equal(payload.kind, 'steamReplay')
    assert.equal(payload.year, 2026)
    assert.equal(payload.cutoffDate, '2026-12-14')
    assert.equal(payload.decemberPartial, true)
    assert.deepEqual(payload.monthlyShares, [
      { month: '2026-01', fraction: 0.333333 },
      { month: '2026-02', fraction: 0.166667 },
      { month: '2026-12', fraction: 0.5 }
    ])
    assert.deepEqual(payload.games, [
      {
        appId: 4115450,
        title: "Harbor's Gate & Bells",
        months: [
          {
            month: '2026-01',
            shareFraction: 0.425,
            activeDates: ['2026-01-03', '2026-01-19']
          }
        ]
      }
    ])
  })

  it('2. supports numeric &#34; and &apos; entities in div[data-replay] and single-quoted data-config', () => {
    const htmlNumeric = `<div data-replay="&#34;bad&#34;"></div><div data-config="{&#34;year&#34;:2025,&#34;months&#34;:[{&#34;month&#34;:3,&#34;fraction&#34;:0.25},{&#34;month&#34;:4,&#34;fraction&#34;:0.75}],&#34;games&#34;:[{&#34;appId&#34;:410010,&#34;title&#34;:&#34;Cobalt Spire &amp; Co&apos;s&#34;,&#34;months&#34;:[{&#34;month&#34;:&#34;2025-03&#34;,&#34;shareFraction&#34;:0.25}]}]}"></div>`
    const res1 = parseSteamReplayHtml(htmlNumeric)
    assert.equal(res1.year, 2025)
    assert.equal(res1.games?.[0]?.title, "Cobalt Spire & Co's")

    const htmlSingleQuoted = `<div data-replay='{"year":2026,"games":[{"appId":420042,"title":"Paper &amp; Horizon","months":[{"month":"2026-06","shareFraction":0.5}]}]}'></div>`
    const res2 = parseSteamReplayHtml(htmlSingleQuoted)
    assert.equal(res2.games?.[0]?.title, 'Paper & Horizon')
  })

  it('3. extracts JSON from <script type="application/json" id="steam-replay-data">', () => {
    const html = `
      <html>
        <head>
          <script type="application/json" id="steam-replay-data">
            {
              "year": 2026,
              "cutoffDate": "2026-12-31",
              "monthlyShares": [
                { "month": "2026-01", "fraction": 0.4 },
                { "month": "2026-12", "fraction": 0.6 }
              ]
            }
          </script>
        </head>
      </html>
    `
    const payload = parseSteamReplayHtml(html)
    assert.equal(payload.year, 2026)
    assert.equal(payload.cutoffDate, '2026-12-31')
    assert.equal(payload.decemberPartial, false)
    assert.deepEqual(payload.monthlyShares, [
      { month: '2026-01', fraction: 0.4 },
      { month: '2026-12', fraction: 0.6 }
    ])
  })

  it('4. extracts JSON from window.__STEAM_REPLAY__ = {...} with nested braces in strings', () => {
    const html = `
      <script>
        window.__OTHER__ = { ignore: true };
        window.__STEAM_REPLAY__ = {
          "monthly_playtime": [
            { "month": 5, "share": 0.3 },
            { "month": 6, "share": 0.7 }
          ],
          "games": [
            {
              "appid": 419900,
              "name": "Neon Harbor {2077}",
              "months": [
                { "month": 5, "shareFraction": 0.3, "seconds": 7200 }
              ]
            }
          ]
        };
      </script>
    `
    const payload = parseSteamReplayHtml(html, 2026)
    assert.equal(payload.year, 2026)
    assert.equal(payload.decemberPartial, true)
    assert.equal(payload.games?.[0]?.title, 'Neon Harbor {2077}')
    assert.equal(payload.games?.[0]?.months[0]?.seconds, 7200)
  })

  it('5. strips all PII, tokens, cookies, sessionids, and URLs/paths from output', () => {
    const data = {
      year: 2026,
      steamid: '76561198000000001',
      accountid: 12345678,
      persona_name: 'SyntheticPlayer',
      avatar: 'https://avatars.example.invalid/synthetic.jpg',
      token: 'synthetic-jwt-placeholder',
      cookie: 'sessionPlaceholder=abc123',
      sessionid: 'deadbeef00112233',
      profile_url: 'https://example.invalid/profiles/76561198000000001',
      monthlyShares: [{ month: 1, fraction: 1 }],
      games: [
        {
          appid: 410570,
          name: 'Glass Harbor https://store.example.invalid/app/410570',
          avatar: 'https://cdn.example.invalid/harbor.png',
          steamid: '76561198000000001',
          months: [{ month: 1, shareFraction: 1 }]
        },
        {
          appid: 410571,
          name: 'C:\\LocalGames\\steamapps\\synthetic.exe',
          months: [{ month: 1, shareFraction: 0.5 }]
        }
      ]
    }

    const html = `<div id="application_config" data-replay_config="${escapeHtmlAttr(JSON.stringify(data))}"></div>`
    const payload = parseSteamReplayHtml(html)
    const serialized = JSON.stringify(payload)

    for (const forbidden of [
      'steamid',
      '76561198000000001',
      'accountid',
      '12345678',
      'persona_name',
      'SyntheticPlayer',
      'avatar',
      'token',
      'cookie',
      'sessionid',
      'https://',
      'C:\\\\LocalGames'
    ]) {
      assert.equal(serialized.includes(forbidden), false, `Output must not contain ${forbidden}`)
    }

    assert.equal(payload.games?.length, 1)
    assert.equal(payload.games?.[0]?.title, 'Glass Harbor')
  })

  it('6. never fabricates seconds from achievements/streaks and only keeps explicit non-negative integer seconds', () => {
    const data = {
      year: 2026,
      games: [
        {
          appid: 414536,
          name: 'Iron Lantern',
          achievements: 49,
          longest_streak_days: 18,
          first_played_year: 2020,
          months: [
            { month: 2, shareFraction: 0.4, achievements: 12, streak_days: 5 },
            { month: 3, shareFraction: 0.3, seconds: 5400 },
            { month: 4, shareFraction: 0.2, seconds: 12.5 },
            { month: 5, shareFraction: 0.1, seconds: -60 }
          ]
        }
      ]
    }
    const html = `<script type="application/json" id="steam-replay-data">${JSON.stringify(data)}</script>`
    const payload = parseSteamReplayHtml(html)
    const months = payload.games?.[0]?.months ?? []

    assert.equal(months.length, 4)
    assert.equal('seconds' in months[0]!, false)
    assert.equal(months[1]?.seconds, 5400)
    assert.equal('seconds' in months[2]!, false)
    assert.equal('seconds' in months[3]!, false)
  })

  it('7. enforces December partial cutoff rule strictly', () => {
    const mkHtml = (cutoff?: string) => {
      const body: Record<string, unknown> = {
        year: 2026,
        monthlyShares: [{ month: '2026-12', fraction: 1 }]
      }
      if (cutoff !== undefined) body.cutoff_date = cutoff
      return `<script type="application/json" id="steam-replay-data">${JSON.stringify(body)}</script>`
    }

    const absent = parseSteamReplayHtml(mkHtml(undefined))
    assert.equal(absent.decemberPartial, true)
    assert.equal(absent.cutoffDate, undefined)

    const partial = parseSteamReplayHtml(mkHtml('2026-12-30'))
    assert.equal(partial.decemberPartial, true)
    assert.equal(partial.cutoffDate, '2026-12-30')

    const complete = parseSteamReplayHtml(mkHtml('2026-12-31'))
    assert.equal(complete.decemberPartial, false)
    assert.equal(complete.cutoffDate, '2026-12-31')
  })

  it('8. rejects negative shares and total share sum > 1.005 with INVALID_SHARE_SUM while allowing 1.005', () => {
    const overFractionHtml = `<script type="application/json" id="steam-replay-data">${JSON.stringify({
      year: 2026,
      monthlyShares: [
        { month: 1, fraction: 0.6 },
        { month: 2, fraction: 0.5 }
      ]
    })}</script>`

    assert.throws(
      () => parseSteamReplayHtml(overFractionHtml),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'INVALID_SHARE_SUM'
    )

    const overPercentHtml = `<script type="application/json" id="steam-replay-data">${JSON.stringify({
      year: 2026,
      monthly_playtime: [
        { month: 1, relative_playtime_percent: 60 },
        { month: 2, relative_playtime_percent: 40.6 }
      ]
    })}</script>`

    assert.throws(
      () => parseSteamReplayHtml(overPercentHtml),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'INVALID_SHARE_SUM'
    )

    const negativeHtml = `<script type="application/json" id="steam-replay-data">${JSON.stringify({
      year: 2026,
      monthlyShares: [{ month: 1, fraction: -0.1 }]
    })}</script>`

    assert.throws(
      () => parseSteamReplayHtml(negativeHtml),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'INVALID_SHARE_SUM'
    )

    const boundaryHtml = `<script type="application/json" id="steam-replay-data">${JSON.stringify({
      year: 2026,
      monthlyShares: [
        { month: 1, fraction: 0.5025 },
        { month: 2, fraction: 0.5025 }
      ]
    })}</script>`
    const boundary = parseSteamReplayHtml(boundaryHtml)
    assert.equal(boundary.monthlyShares?.length, 2)
  })

  it('9. throws NO_REPLAY_DATA with exact message when HTML has no valid Replay payload', () => {
    assert.throws(
      () => parseSteamReplayHtml('<html><body><h1>Not a replay page</h1></body></html>'),
      (err: unknown) =>
        err instanceof OfflineParseError &&
        err.code === 'NO_REPLAY_DATA' &&
        err.message === '未在 HTML 中识别到有效的 Steam Replay 年度回顾数据'
    )
  })
})

describe('parseBatchPlatformText - PSN', () => {
  it('10. parses multi-line PSN batch with comments, tabs/pipes, defaults, and exact 1.5h -> 90 minutes conversion', () => {
    const text = [
      '# PSN Wrap-Up synthetic batch',
      '// comment line',
      '',
      'Glass Harbor | ps5 | 38h | 2026-12-20',
      'Tidal Bell\tps4\t135m',
      'Cobalt Spire | | 1.5h',
      'Paper Horizon | combined | 25 hours | 2026-11-15',
      'Frost Observatory | unspecified | 90 minutes'
    ].join('\r\n')

    const payload = parseBatchPlatformText('psn', text, { viewedOn: '2026-12-24' })

    assert.equal(payload.kind, 'psnWrapUp')
    assert.deepEqual(payload.versions, [
      { id: 'auto-ps5-385b651dc536985f', title: 'Glass Harbor', edition: 'ps5' },
      { id: 'auto-ps4-e59bc38a76a1ebc4', title: 'Tidal Bell', edition: 'ps4' },
      { id: 'auto-unspecified-e64e992030ad0aad', title: 'Cobalt Spire', edition: 'unspecified' },
      { id: 'auto-combined-ffb539f3b576a35e', title: 'Paper Horizon', edition: 'combined' },
      { id: 'auto-unspecified-9600b46f72b3b9b9', title: 'Frost Observatory', edition: 'unspecified' }
    ])
    assert.deepEqual(payload.lifetime, [
      { version: 'auto-ps5-385b651dc536985f', viewedOn: '2026-12-20', duration: { value: '38', unit: 'hours' } },
      { version: 'auto-ps4-e59bc38a76a1ebc4', viewedOn: '2026-12-24', duration: { value: '135', unit: 'minutes' } },
      { version: 'auto-unspecified-e64e992030ad0aad', viewedOn: '2026-12-24', duration: { value: '90', unit: 'minutes' } },
      { version: 'auto-combined-ffb539f3b576a35e', viewedOn: '2026-11-15', duration: { value: '25', unit: 'hours' } },
      { version: 'auto-unspecified-9600b46f72b3b9b9', viewedOn: '2026-12-24', duration: { value: '90', unit: 'minutes' } }
    ])
  })

  it('11. rejects empty batch input and fractional hours that cannot convert cleanly to exact integer minutes', () => {
    assert.throws(
      () => parseBatchPlatformText('psn', '# only comment\n   '),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'EMPTY_BATCH'
    )
    assert.throws(
      () => parseBatchPlatformText('psn', 'Sunset Circuit | ps5 | 1.33h'),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'INVALID_DURATION'
    )
  })

  it('12. rejects Transaction Detail, PlayStation Stars, Order ID, HKD, and USD with FORBIDDEN_SECTION', () => {
    const forbiddenLines = [
      'Transaction Detail | ps5 | 10h',
      'PlayStation Stars Reward | ps5 | 5h',
      'Order ID 123456789 | ps5 | 2h',
      'Glass Harbor | ps5 | HKD 468',
      'Cobalt Spire | ps5 | USD 69.99'
    ]
    for (const line of forbiddenLines) {
      assert.throws(
        () => parseBatchPlatformText('psn', line),
        (err: unknown) => err instanceof OfflineParseError && err.code === 'FORBIDDEN_SECTION',
        `Should reject forbidden line: ${line}`
      )
    }
  })
})

describe('parseBatchPlatformText - Xbox', () => {
  it('13. parses Xbox multi-line batch with default device, duration, UUID scid, and sessions', () => {
    const text = [
      '# Xbox synthetic batch',
      'Velvet Lantern | Xbox Series X | 240m | 00000000-0000-4000-a000-000000000402 | 2026-05-01, 2026-05-02=45m',
      'Ridge Drift | | 4h | | 2026-06-10=1.5h'
    ].join('\n')

    const payload = parseBatchPlatformText('xbox', text)
    assert.equal(payload.kind, 'xboxStructured')
    assert.deepEqual(payload.titles, [
      {
        title: 'Velvet Lantern',
        device: 'Xbox Series X',
        scid: '00000000-0000-4000-a000-000000000402',
        minutesPlayed: 240,
        sessions: [
          { date: '2026-05-01' },
          { date: '2026-05-02', minutes: 45 }
        ]
      },
      {
        title: 'Ridge Drift',
        device: 'Xbox Series X',
        minutesPlayed: 240,
        sessions: [
          { date: '2026-06-10', minutes: 90 }
        ]
      }
    ])
  })

  it('14. rejects Xbox sentinel dates 0001-01-01 and 1970-01-01 with SENTINEL_DATE', () => {
    assert.throws(
      () =>
        parseBatchPlatformText(
          'xbox',
          'Velvet Lantern | Xbox Series X | 2h | 00000000-0000-4000-a000-000000000402 | 0001-01-01'
        ),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'SENTINEL_DATE'
    )

    assert.throws(
      () =>
        parseBatchPlatformText(
          'xbox',
          'Velvet Lantern | Xbox Series X | 2h | | 2026-03-01, 1970-01-01=30m'
        ),
      (err: unknown) => err instanceof OfflineParseError && err.code === 'SENTINEL_DATE'
    )
  })
})

describe('parseBatchPlatformText - Nintendo', () => {
  it('15. separates approximate displayPlaytimeText (including 少于 1 小时) from exact cumulativeMinutes', () => {
    const text = [
      'Clockwork Orchard | Switch | 2026-01-10, 2026-01-11 | 至少 50 小时',
      'Harbor Kart | | 2026-06-05=45m, 2026-06-06=30m | 50 hours or more',
      'Ink Meadow | Switch 2 | 2026-07-01 | 少于 1 小时',
      'Lunar Relay | Switch 2 | 2026-08-01 | 120m',
      'Orchard Builders | Switch | 2026-08-02 | 2h',
      'Zero Trial | Switch 2 | 2026-08-03 | 0m'
    ].join('\n')

    const payload = parseBatchPlatformText('nintendo', text)
    assert.equal(payload.kind, 'nintendoActivity')
    assert.deepEqual(payload.titles, [
      {
        title: 'Clockwork Orchard',
        device: 'Switch',
        activeDates: ['2026-01-10', '2026-01-11'],
        displayPlaytimeText: '至少 50 小时'
      },
      {
        title: 'Harbor Kart',
        device: 'Switch 2',
        daily: [
          { date: '2026-06-05', minutes: 45 },
          { date: '2026-06-06', minutes: 30 }
        ],
        displayPlaytimeText: '50 hours or more'
      },
      {
        title: 'Ink Meadow',
        device: 'Switch 2',
        activeDates: ['2026-07-01'],
        displayPlaytimeText: '少于 1 小时'
      },
      {
        title: 'Lunar Relay',
        device: 'Switch 2',
        activeDates: ['2026-08-01'],
        cumulativeMinutes: 120
      },
      {
        title: 'Orchard Builders',
        device: 'Switch',
        activeDates: ['2026-08-02'],
        cumulativeMinutes: 120
      },
      {
        title: 'Zero Trial',
        device: 'Switch 2',
        activeDates: ['2026-08-03'],
        cumulativeMinutes: 0
      }
    ])

    assert.equal(payload.titles[0]?.cumulativeMinutes, undefined)
    assert.equal(payload.titles[1]?.cumulativeMinutes, undefined)
    assert.equal(payload.titles[2]?.cumulativeMinutes, undefined)
    assert.equal(payload.titles[3]?.displayPlaytimeText, undefined)
  })

  it('16. strictly rejects 5th column or achievement/trophy/unlock keywords with NINTENDO_UNLOCKS_FORBIDDEN', () => {
    const forbiddenCases = [
      'Clockwork Orchard | Switch 2 | 2026-01-01 | 2h | extra-col',
      'Clockwork Orchard | Switch 2 | 2026-01-01 | 10 achievements',
      'Clockwork Orchard | Switch 2 | 2026-01-01 | trophy unlocked',
      'Clockwork Orchard | Switch 2 | 2026-01-01 | 解锁奖杯',
      'Clockwork Orchard | Switch 2 | 2026-01-01 | 成就 12/20'
    ]

    for (const line of forbiddenCases) {
      assert.throws(
        () => parseBatchPlatformText('nintendo', line),
        (err: unknown) =>
          err instanceof OfflineParseError &&
          err.code === 'NINTENDO_UNLOCKS_FORBIDDEN' &&
          err.message === 'Nintendo 来源禁止导入成就字段',
        `Should reject Nintendo forbidden line: ${line}`
      )
    }
  })

  it('17. preserves seconds-only game months and separates explicit fraction from auto-scaled share in Steam Replay HTML', () => {
    const html = `<script type="application/json" id="application_config">${JSON.stringify({
      replay_config: {
        year: 2026,
        cutoffDate: '2026-12-31',
        monthlyShares: [
          { month: 1, fraction: 0.5 },
          { month: 2, share: 50 }
        ],
        games: [
          {
            appId: 400,
            title: 'Portal Harbor',
            months: [
              { month: '2026-01', seconds: 1800 },
              { month: '2026-02', seconds: 0 }
            ]
          }
        ]
      }
    })}</script>`
    const parsed = parseSteamReplayHtml(html)
    assert.deepEqual(parsed.monthlyShares, [
      { month: '2026-01', fraction: 0.5 },
      { month: '2026-02', fraction: 0.5 }
    ])
    assert.deepEqual(parsed.games?.[0]?.months, [
      { month: '2026-01', seconds: 1800 },
      { month: '2026-02', seconds: 0 }
    ])
  })
})
