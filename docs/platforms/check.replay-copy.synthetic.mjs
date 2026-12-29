// 仅使用虚构的简中统计与结构，绝不读玩家页面或调用账号。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readSteamCopy } from './replay-copy-reader.js'
import { filePayload } from '../../app/src/manual/platform-input.ts'
import { replayShareLine } from '../../app/src/manual/platform.ts'

const heading = '2026 年 STEAM 回顾'
const overview = [
  heading, '虚构封面', heading, '42', '玩过的游戏数量', '去年 16 款游戏',
  '12', '新玩游戏数量', '0', '试用版数量', '1,023', '解锁的成就数量',
  '去年 33 个成就', '14', '稀有成就数量', '2', '已完成的集合',
  '65%', '的时间是用键盘和鼠标游玩', '35%', '的游戏时间使用了控制器'
].join('\n')
const months = Array.from({ length: 12 }, (_, i) => (i + 1) + ' 月')
const period = '2026 年 Steam 回顾包括 1 月 1 日第 1 秒起至 12 月 14 日最后 1 秒（GMT）的游戏时间。'
const page = [
  '虚构用户 CANARY_LOCAL_NAME', overview, '游戏时间占比', '123', '游戏会话数',
  '您的每月游戏时间', '0%', '10%', '20%', '30%', '40%', ...months,
  '17', '玩过的游戏数量', ...months.flatMap(m => [m, '首次运行时间：2025', '41%']),
  '显示更多', '常见问题', period
].join('\n')

test('识别封面后的摘要，忽略去年对照、坐标刻度、设备图与月卡', () => {
  const data = readSteamCopy(page)
  assert.deepEqual(data, {
    year: 2026,
    counts: { played: 42, newGames: 12, trials: 0, unlocks: 1023, rare: 14, sets: 2 },
    devices: { keyboard: '65%', controller: '35%' },
    period: '1 月 1 日至 12 月 14 日（GMT）'
  })
  assert.throws(() => filePayload('steam', 'replay', 'summary.json', JSON.stringify(data)), /月度占比/)
})

test('整页、CRLF、全角数字、不换行空格与制表符识别一致', () => {
  for (const sep of ['\r\n', '\t', '\r']) {
    assert.deepEqual(readSteamCopy(page.replaceAll('\n', sep).replaceAll(' ', '\u00a0')
      .replace('42', '４２').replace('65%', '６５％')), readSteamCopy(page))
  }
})

test('2024 年模拟保存页可核对摘要，封面和卡片百分比不能代替逐月总占比', () => {
  const headingAndStats = overview.replaceAll('2026', '2024')
  const faq = period.replace('2026', '2024')
  const monthCards = months.map(m => [m, '首次运行时间：2023', '20%', '显示更多'])
  const text = [headingAndStats, '您的每月游戏时间', '0%', '25%', ...months, ...monthCards.flat(), faq].join('\n')
  const data = readSteamCopy(text)
  assert.deepEqual(data, { ...readSteamCopy(page), year: 2024 })
  assert.equal(text.split('\n').some(line => replayShareLine(line)), false)
  const cards = monthCards.map(([m, first, share, more]) =>
    `<section><h2>${m}</h2><a><img src="./fixture_files/cover.jpg">${first}<span>${share}</span></a><button>${more}</button></section>`
  ).join('')
  const html = `<!doctype html><html><body><div>${headingAndStats}</div>${cards}<p>${faq}</p></body></html>`
  assert.throws(() => filePayload('steam', 'replay', 'fixture.html', html), { code: 'NO_REPLAY_DATA' })
})

test('明确零保留，缺项、非法数值和缺失的截止日不补默认', () => {
  const data = readSteamCopy(overview.replace('12\n新玩', '0\n新玩')
    .replace('2\n已完成', '负数\n已完成').replace('65%', '101%').replace('35%', '0%'))
  assert.equal(data.counts.newGames, 0)
  assert.equal(data.counts.trials, 0)
  assert.equal('sets' in data.counts, false)
  assert.deepEqual(data.devices, { controller: '0%' })
  assert.equal('period' in data, false)
  assert.equal('rare' in readSteamCopy(overview.replace('14\n稀有', '\n稀有')).counts, false)
})

test('孤立网址、仅有图表、超长内容和重复粘贴不能产生摘要', () => {
  for (const raw of ['', 'https://store.steampowered.com/replay/', heading + '\n您的每月游戏时间\n10%',
    'a'.repeat(1_000_001), page + '\n' + page, overview + '\n2025 年 Steam 回顾',
    overview + '\n' + period.replace('2026', '2025'), overview + '\n' + period + '\n' + period.replace('14 日', '18 日')]) {
    assert.deepEqual(Object.keys(readSteamCopy(raw)), ['error'])
  }
})

test('总数矛盾、同一摘要两套读数或标签顺序错误均提示核对', () => {
  for (const raw of [overview.replace('12\n新玩', '43\n新玩'), overview.replace('14\n稀有', '1,024\n稀有'),
    overview.replace('0\n试用版数量', '0\n试用版数量\n3\n试用版数量'),
    overview.replace('12\n新玩游戏数量\n0\n试用版数量', '0\n试用版数量\n12\n新玩游戏数量')]) {
    assert.deepEqual(Object.keys(readSteamCopy(raw)), ['error'])
  }
})

test('输入中的署名、任意链接及标签文本不进入输出', () => {
  const marker = 'CANARY_PRIVATE'
  const decorated = marker + '\nhttps://example.invalid/' + marker + '\n' + page + '\n<img src="' + marker + '">'
  assert.deepEqual(readSteamCopy(decorated), readSteamCopy(page))
  assert.doesNotMatch(JSON.stringify(readSteamCopy(decorated)), /CANARY|<img|https:/)
})
