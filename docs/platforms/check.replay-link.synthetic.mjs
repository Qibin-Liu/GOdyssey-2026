// Steam 分享链接可行性复核，单独运行。只构造合成字符串，不访问平台、凭据或玩家档案。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { personalSteamId, steamApplication } from '../../app/src/manual/connection.ts'
import { blankImport, filePayload, manualPayload } from '../../app/src/manual/platform-input.ts'
import { createBrowserStudioClient } from '../../web/src/studio-client.ts'

const origin = 'https://store.steampowered.com'
const sampleId = String(76_561_199_000_000_001n) // 与模拟宿主使用相同的合成编号
const link = `${origin}/replay/${sampleId}/2026`
const fromFile = (name, raw) => filePayload('steam', 'replay', name, raw)
const fromForm = replayShares => manualPayload('steam', {
  ...blankImport, replayYear: '2026', replayCutoff: '2026-12-14', replayShares
})
const sample = {
  year: 2026, cutoffDate: '2026-12-14', decemberPartial: true,
  monthlyShares: [{ month: '2026-08', fraction: 0.6 }, { month: '2026-12', fraction: 0.4 }],
  games: [{ appId: 4115450, title: '合成远航', months: [{ month: '2026-08', activeDates: ['2026-08-12'] }] }]
}

test('本地拆解示例路径能读出编号和年，现有商店链接与 SteamID 输入框均不接收回顾链接', () => {
  const url = new URL(link)
  assert.equal(url.origin, origin)
  const [, kind, id, year] = url.pathname.split('/')
  assert.equal(kind, 'replay')
  assert.equal(personalSteamId(id), sampleId)
  assert.equal(year, '2026')
  assert.equal(personalSteamId(link), undefined)
  assert.equal(steamApplication(link), undefined)
  assert.equal(steamApplication(origin + '/app/4115450'), 4115450)
})

test('即使补上年份与截止日，链接也不能充当月度占比', () => {
  assert.throws(() => fromForm(link), /占比/)
  assert.deepEqual(fromForm('2026-08: 60%\n2026-12: 40%').monthlyShares, sample.monthlyShares)
})

test('仅有网址、跳转链接或可见文字的 HTML 没有可解析的回顾数据', () => {
  for (const html of [link, `<h1>Sign in</h1><a href="${link}">Steam Replay 2026</a>`,
    '<h1>Steam Replay 2026</h1><p>2026-08: 60%</p><p>2026-12: 40%</p>']) {
    assert.throws(() => fromFile('sample.html', html), { code: 'NO_REPLAY_DATA' })
  }
})

test('只有年份和网址的 JSON 不会被当成一份报告', () => {
  const raw = JSON.stringify({ kind: 'steamReplay', year: 2026, url: link })
  assert.throws(() => fromFile('pointer.json', raw), /月度占比/)
})

test('对照组使用相同合成统计，兼容 HTML 与 JSON 均可预览，放弃后来源数仍为零', async () => {
  const client = createBrowserStudioClient().client.platform
  const data = JSON.stringify(sample)
  const html = `<script type="application/json">${data}</script>`
  for (const [name, raw] of [['sample.html', html], ['sample.json', data]]) {
    const payload = fromFile(name, raw)
    assert.deepEqual(payload, { kind: 'steamReplay', ...sample })
    const result = await client.preview(payload)
    assert.equal(result.summary.timeShares, 2)
    assert.equal(result.games.length, 1)
    assert.equal(result.games[0].title, sample.games[0].title)
    assert.equal(await client.discard(result.previewToken), true)
    const status = await client.status()
    assert.equal(status.hasStagedPreview, false)
    assert.deepEqual(status.sources, [])
  }
})
