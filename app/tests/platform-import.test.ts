import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { buildSyntheticXlsx, parseDurationText, parseGameplayOnlineXlsx, XlsxError } from '../src/manual/xlsx-gameplay.ts'
import { parseOfflineTextPayload, platformApplyErrorMessage, platformErrorMessage, replayShareLine } from '../src/manual/platform.ts'
import { personalReport } from '../src/manual/report.ts'
import type { Library, ManualList } from '../src/manual/model.ts'

describe('PSN 官方导出 .xlsx 零依赖内存解析器', () => {
  it('仅解析 Gameplay Online 工作表并显式跳过 Transaction Detail 与 Stars', async () => {
    const xlsxBytes = await buildSyntheticXlsx([
      {
        name: 'Transaction Detail',
        rows: [
          ['Order ID', 'Amount', 'Date'],
          ['ORD-9991', '468.00 HKD', '2026-02-01']
        ]
      },
      {
        name: 'Gameplay Online',
        rows: [
          ['Name', 'Date Of Play', 'Session Duration', 'Total Session'],
          ['Glass Harbor', '2026-08-15 20:30:00', '01:30:00', '1'],
          ['Kite North & Beyond', '2026-09-02', '2700', '2'],
          ['Paper Station', '2026-09-05', '45:30', '']
        ]
      },
      {
        name: 'Stars',
        rows: [
          ['Points', 'Tier'],
          ['1200', '3']
        ]
      }
    ])
    const parsed = await parseGameplayOnlineXlsx(xlsxBytes, { numericUnit: 'seconds', clockUnit: 'minutesSeconds' })
    assert.deepEqual(parsed.ignoredSheets, ['Transaction Detail', 'Stars'])
    assert.equal(parsed.rows.length, 3)
    assert.deepEqual(parsed.rows[0], {
      title: 'Glass Harbor',
      playedAt: '2026-08-15 20:30:00',
      durationSeconds: 5400,
      totalSessions: 1
    })
    assert.deepEqual(parsed.rows[1], {
      title: 'Kite North & Beyond',
      playedAt: '2026-09-02',
      durationSeconds: 2700,
      totalSessions: 2
    })
    assert.deepEqual(parsed.rows[2], {
      title: 'Paper Station',
      playedAt: '2026-09-05',
      durationSeconds: 2730
    })
  })

  it('缺失 Gameplay Online 工作表或非法时长时闭锁报错', async () => {
    const onlyPurchase = await buildSyntheticXlsx([
      { name: 'Transaction Detail', rows: [['Order'], ['1']] }
    ])
    await assert.rejects(
      () => parseGameplayOnlineXlsx(onlyPurchase),
      (err: unknown) => err instanceof XlsxError && err.code === 'MISSING_GAMEPLAY_ONLINE_SHEET'
    )
    assert.throws(() => parseDurationText('-120'), (err: unknown) => err instanceof XlsxError)
    assert.equal(parseDurationText('0.0625', true), 5400)
  })
})

describe('四平台离线文本转换与错误脱敏提示', () => {
  it('提交结果不明不保证未写入，冲突和过期要求重新核对，不回显内部错误', () => {
    for (const failure of [{ code: 'unavailable' }, new Error('internal-test-only'), null, 'internal-test-only']) {
      const message = platformApplyErrorMessage(failure)
      assert.match(message, /未能确认平台写入结果.*先核对.*避免重复提交/)
      assert.doesNotMatch(message, /保持不变|未作修改|internal-test-only/)
    }
    assert.match(platformApplyErrorMessage({ code: 'versionConflict' }), /版本已变化.*核对.*重新生成预览/)
    assert.match(platformApplyErrorMessage({ code: 'stalePreview' }), /预览已失效.*核对.*重新生成预览/)
    assert.match(platformApplyErrorMessage({ code: 'conflictingHistory' }), /同期记录冲突.*核对/)
    assert.match(platformApplyErrorMessage({ code: 'forbidden' }), /无权修改/)
    assert.match(platformErrorMessage(new Error('预览字段缺少年份')), /缺少年份/)
  })

  it('手录 Replay 时尊重百分号，并支持旧版的小数比例', () => {
    for (const [text, fraction] of [['1%', .01], ['1 ％', .01], ['0.5%', .005], ['0.01', .01],
      ['1', 1], ['0%', 0], ['60', .6], ['100%', 1]] as const) {
      assert.deepEqual(replayShareLine('2026-08: ' + text), { month: '2026-08', fraction })
    }
    assert.equal(replayShareLine('2026-08: 120%'), undefined)
  })

  it('文件只能触发当前平台的离线预览，不能请求直连或跨平台提交', () => {
    const inputs = {
      steam: ['steamReplay', 'steamOfficial'], psn: ['psnGameplay', 'psnWrapUp'],
      nintendo: ['nintendoActivity'], xbox: ['xboxStructured']
    }
    for (const tab of Object.keys(inputs) as (keyof typeof inputs)[]) {
      const read = (kind: unknown) => parseOfflineTextPayload(tab, 'default', 'synthetic.json', JSON.stringify({ kind }))
      for (const kind of Object.values(inputs).flat()) {
        if (inputs[tab].includes(kind)) assert.equal(read(kind).kind, kind)
        else assert.throws(() => read(kind), /当前平台的离线数据/)
      }
      for (const kind of ['steamOfficialLive', '', 'unknown', null, 4, ['steamReplay']]) {
        assert.throws(() => read(kind), /当前平台的离线数据/)
      }
    }
  })

  it('支持 CSV 与 JSON 载荷归一化并剥离 PSN 草案 draft 头', () => {
    const psnWrap = parseOfflineTextPayload(
      'psn',
      'wrapup',
      'wrap.json',
      JSON.stringify({
        draft: 'psn-manual-1',
        annual: [{ year: 2026, revision: 1, viewedOn: '2026-12-20', duration: { value: '64', unit: 'hours' } }],
        versions: [],
        lifetime: [],
        trophies: []
      })
    )
    assert.equal(psnWrap.kind, 'psnWrapUp')
    assert.equal('draft' in psnWrap, false)

    const xboxCsv = parseOfflineTextPayload(
      'xbox',
      'default',
      'xbox.csv',
      'Title,SCID,Device,MinutesPlayed\nDriftwood Signal,scid-401,Xbox Series X,180\n'
    )
    assert.equal(xboxCsv.kind, 'xboxStructured')
    if (xboxCsv.kind === 'xboxStructured') {
      assert.equal(xboxCsv.titles[0]?.minutesPlayed, 180)
      assert.equal(xboxCsv.titles[0]?.scid, 'scid-401')
    }
  })

  it('针对哨兵时刻、禁填成就与财务字段返回明确中文拦截说明', () => {
    assert.match(platformErrorMessage({ code: 'forbiddenField', field: 'unlocks' }), /不支持成就字段/)
    assert.match(platformErrorMessage({ code: 'forbiddenField', field: 'psnDisallowedSection' }), /Transaction Detail/)
    assert.match(platformErrorMessage({ code: 'invalidInput', field: 'sentinelTimeUnlocked' }), /0001-01-01/)
    assert.match(platformErrorMessage({ code: 'missingApiKey' }), /32 位/)
  })
})

describe('个人报告四平台联合派生与证据粒度边界', () => {
  it('同一档案同时接入 Steam、PSN、Xbox、Switch 时保留无时刻生涯解锁且隐藏任天堂成就', () => {
    const emptyList: ManualList = { version: 'v1', canUndo: false, entries: [], works: [] }
    const library: Library = {
      status: { state: 'ready', failures: [] },
      snapshot: {
        schemaVersion: 2,
        mode: 'personal',
        generatedAt: '2026-12-25T04:00:00Z',
        reportZone: 'Asia/Shanghai',
        windows: {
          'steam-unlock-utc-2026-08-10': {
            origin: 'official-api', grain: 'day', coverage: 'partial',
            zone: 'UTC', from: '2026-08-10', until: '2026-08-11'
          },
          'steam-undated-career': {
            origin: 'official-api', grain: 'range', coverage: 'partial',
            zone: 'Asia/Shanghai', from: '2003-09-12', until: '2026-12-26'
          },
          'steam-replay-2026-partial-2026-12-15': {
            origin: 'user-import', grain: 'range', coverage: 'partial',
            zone: 'Asia/Shanghai', from: '2026-01-01', until: '2026-12-15'
          },
          'steam-replay-2026-08': {
            origin: 'user-import', grain: 'month', coverage: 'partial',
            zone: 'Asia/Shanghai', from: '2026-08-01', until: '2026-09-01'
          },
          'psn-day-2026-08-15': {
            origin: 'user-import', grain: 'day', coverage: 'partial',
            zone: 'Asia/Shanghai', from: '2026-08-15', until: '2026-08-16'
          },
          'xbox-undated-career': {
            origin: 'user-import', grain: 'range', coverage: 'partial',
            zone: 'Asia/Shanghai', from: '2005-11-22', until: '2026-12-26'
          },
          'nintendo-day-2026-09-03': {
            origin: 'user-import', grain: 'day', coverage: 'partial',
            zone: 'Asia/Shanghai', from: '2026-09-03', until: '2026-09-04'
          }
        },
        sources: [
          {
            id: 'steam-local-1',
            platform: 'steam',
            state: 'ok',
            timeShares: [
              {
                window: 'steam-replay-2026-08',
                ofWindow: 'steam-replay-2026-partial-2026-12-15',
                denominator: 'source',
                fraction: 0.55
              }
            ],
            games: [
              {
                id: '990101',
                title: 'Amber Circuit',
                device: 'PC',
                lifetimeSeconds: 7200,
                unlocks: [
                  { window: 'steam-unlock-utc-2026-08-10', events: [{ id: 'ach1', kind: 'achievement', at: '2026-08-10T10:00:00Z' }] },
                  { window: 'steam-undated-career', events: [{ id: 'ach_old', kind: 'achievement' }] }
                ]
              }
            ]
          },
          {
            id: 'psn-local-1',
            platform: 'psn',
            state: 'ok',
            games: [
              {
                id: 'psn-xlsx-harbor',
                title: 'Glass Harbor',
                device: 'PlayStation',
                play: [{ window: 'psn-day-2026-08-15', seconds: 5400, activeDates: ['2026-08-15'] }]
              }
            ]
          },
          {
            id: 'xbox-local-1',
            platform: 'xbox',
            state: 'ok',
            games: [
              {
                id: 'xbox-scid-402',
                title: 'Velvet Lantern',
                device: 'Xbox360',
                lifetimeSeconds: 3600,
                unlocks: [
                  { window: 'xbox-undated-career', events: [{ id: 'x360_1', kind: 'achievement' }] }
                ]
              }
            ]
          },
          {
            id: 'nintendo-local-1',
            platform: 'nintendo',
            state: 'ok',
            games: [
              {
                id: 'nsw-1000',
                title: 'Clockwork Orchard',
                device: 'Switch / Switch 2',
                lifetimeSeconds: 9300,
                play: [{ window: 'nintendo-day-2026-09-03', seconds: 2700, activeDates: ['2026-09-03'] }]
              }
            ]
          }
        ]
      }
    }

    const report = personalReport(emptyList, library)
    // 只生成真实有日期证据的 2026-08 与 2026-09 两个月，2003 / 2005 无时刻历史窗口绝不制造幽灵月！
    const year2026 = report.years.find(y => y.key === '2026')
    assert.ok(year2026)
    assert.deepEqual(year2026.months.map(m => m.key), ['2026-08', '2026-09'])
    assert.equal(report.years.length, 1)

    // 生涯包含全部 4 个平台来源、4 款作品、3 项总解锁（1 项归月 + 2 项无日期仅归生涯）
    assert.equal(report.career.sources, 4)
    assert.equal(report.career.footprintCount, 4)
    assert.equal(report.career.unlocks, 3)

    // 九月主角为 Switch / Switch 2 作品，成就指标严格为 undefined
    const sep = year2026.months.find(m => m.key === '2026-09')!
    assert.equal(sep.hero?.title, 'Clockwork Orchard')
    assert.equal(sep.hero?.unlocks, undefined)
  })
})
