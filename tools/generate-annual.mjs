// 在开发机重建全年演示。只有 --write 会更新合成文件，默认只比较可复现性。
// 以双月回归样本为锚点。静态 JSON 由桌面和浏览器预览共用，玩家机不需要此脚本。
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const contract = name => new URL('../docs/contracts/' + name + '.synthetic.json', import.meta.url)
const read = name => JSON.parse(readFileSync(contract(name), 'utf8'))
const annual = read('example')
assert.equal(annual.mode, 'synthetic')
const calendar = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')
const two = n => String(n).padStart(2, '0')
const dayOf = (month, day) => `2026-${two(month)}-${two(day)}`
const windows = Object.fromEntries(calendar.map((id, i) => [id, {
  origin: 'synthetic', from: dayOf(i + 1, 1), until: i === 11 ? '2027-01-01' : dayOf(i + 2, 1),
  zone: annual.reportZone, grain: 'month', coverage: 'complete'
}]))
annual.windows = { ...windows, ...annual.windows }
annual.generatedAt = '2027-01-01T00:05:00Z'

const catalog = new Map()
for (const [i, source] of annual.sources.entries()) {
  source.lastSuccessAt = `2027-01-01T00:0${i + 1}:00Z`
  source.completePlayWindows = calendar
  for (const game of source.games) catalog.set(game.id, { game, platform: source.platform })
}

function add(platform, id, title, tags, device) {
  assert(!catalog.has(id))
  const game = { id, title, tags: tags.split(' '), device, play: [] }
  annual.sources.find(s => s.platform === platform).games.push(game)
  catalog.set(id, { game, platform })
}
add('steam', 'orbit', '环星假日', '太空 经营')
add('steam', 'post', '泡沫邮局', '短篇 解谜')
add('steam', 'deck', '纸牌高塔', '构筑 策略')
add('steam', 'parry', '一招之差', '动作 对战')
add('steam', 'flat', '暖潮公寓', '装饰 休闲')
add('steam', 'late', '海湾夜班', '公路 开放世界')
add('nintendo', 'soup', '热汤号', '合作 烹饪', 'Switch')
add('nintendo', 'stars', '牧星小队', '策略 冒险', 'Switch 2')
add('nintendo', 'lens', '月轨相簿', '探索 摄影', 'Switch 2')
add('nintendo', 'mini', '小满便利店', '模拟', 'Switch')
add('nintendo', 'dinner', '小镇团圆饭', '合作 聚会', 'Switch 2')
add('psn', 'rain', '雨夜留声', '悬疑 解谜', 'PS5')
add('psn', 'pier', '第七码头', '潜入 谍战', 'PS5')
add('psn', 'bridge', '夜雨断桥', '武侠 动作', 'PS5')
add('psn', 'card', '无字请柬', '叙事 短篇', 'PS5')
add('xbox', 'ridge', '白线以北', '竞速 山道')
add('xbox', 'dusk', '会合在黄昏', '合作 冒险')
add('xbox', 'sail', '风帆合伙人', '合作 航海')
add('xbox', 'snow', '落雪之前', '剧情 冒险')

// 月内日历由手工编排。时长用小时或「小时:分钟」，后两列为打卡日、解锁日（可多次）。
// PSN 的奖杯以 b/s/g/p 指明等级。时长与事件分开记录，不据解锁次数估时。
function month(m, entries) {
  const window = calendar[m - 1]
  for (const [id, duration, days, earned = [], grades = ''] of entries) {
    const { game, platform } = catalog.get(id)
    const [h, min = 0] = String(duration).split(':').map(Number)
    assert(min < 60 && h * 60 + min > 0)
    assert(!game.play.some(p => p.window === window))
    const activeDates = days.map(day => dayOf(m, day))
    assert.deepEqual(activeDates, [...new Set(activeDates)].sort())
    for (const date of activeDates) assert.equal(new Date(date).toISOString().slice(0, 10), date)
    if (!game.play.length || id === 'tides') game.firstPlayedOn = activeDates[0]
    game.play.push({ window, seconds: h * 3600 + min * 60, activeDates })
    if (!earned.length) continue
    assert.notEqual(platform, 'nintendo')
    assert.equal(grades.length, platform === 'psn' ? earned.length : 0)
    const events = earned.map((day, index) => {
      assert(days.includes(day))
      const kind = platform === 'psn'
        ? ({ b: 'bronze', s: 'silver', g: 'gold', p: 'platinum' })[grades[index]]
        : 'achievement'
      assert(kind)
      // 工作日晚间与周末午后，固定在上海日历内。白金紧接同日最后一枚金杯。
      const localDay = new Date(dayOf(m, day))
      const start = [0, 6].includes(localDay.getUTCDay()) ? 13 : 19
      const seed = day * 71 + m * 13 + id.charCodeAt(0) * 37
      const elapsed = kind === 'platinum' ? 2 : (index - earned.indexOf(day)) * 2335
      const clock = (start - 8) * 3600 + (seed * 47) % 10800 + elapsed
      const at = new Date(localDay.getTime() + clock * 1000).toISOString()
      return { id: `${id}-${window}-${two(index + 1)}`, kind, at }
    })
    game.unlocks ??= []
    game.unlocks.push({ window, events })
  }
}

month(1, [
  ['orbit', '23:17', [1, 2, 3, 4, 7, 9, 10, 11, 17, 18, 23, 25, 31], [1, 1, 2, 3, 7, 10, 11, 18, 23, 31]],
  ['clouds', '7:20', [2, 5, 13, 24], [5, 24]],
  ['post', '0:40', [14], [14]],
  ['moss', '3:35', [8, 11, 26, 28]],
  ['soup', '1:25', [18]],
  ['castle', 7, [6, 16, 20, 29], [6, 20, 29], 'bbs'],
  ['ridge', 4, [22, 25, 30], [22, 25, 30]]
])
month(2, [
  ['rain', '12:46', [6, 7, 8, 12, 13, 14, 21], [6, 7, 7, 8, 12, 13, 13, 14, 21], 'bbbsbbsbg'],
  ['orbit', '5:35', [1, 11, 19, 22], [11]],
  ['clouds', '1:25', [28]],
  ['frost', 3, [4, 26], [26]],
  ['soup', 5, [16, 17, 18]]
])
month(3, [
  ['deck', '44:23', [1, 2, 4, 5, 6, 7, 8, 10, 13, 14, 15, 17, 19, 20, 21, 22, 24, 25, 27, 29, 30],
    [1, 1, 2, 4, 6, 7, 7, 8, 10, 13, 15, 17, 20, 22, 24, 25, 29, 30]],
  ['sunken', '3:20', [11, 16], [11, 16]],
  ['parry', '0:40', [26]],
  ['rain', 8, [3, 9, 18, 23, 28], [3, 9, 23, 28], 'bssg'],
  ['garden', 2, [21, 31], [31], 'b'],
  ['stars', '6:30', [5, 12, 14, 18, 21, 25]],
  ['soup', '1:30', [8]],
  ['frost', 5, [12, 14, 27], [14, 27]]
])
month(4, [
  ['lens', '14:12', [4, 5, 6, 8, 11, 12, 16, 18, 19, 23, 25]],
  ['moss', 3, [13, 20, 26]],
  ['deck', '8:15', [1, 4, 10, 17, 21], [10, 21]],
  ['parry', '1:45', [24], [24]],
  ['garden', 5, [2, 9, 29], [2, 9, 29], 'bbs']
])
month(5, [
  ['ridge', '30:33', [1, 2, 3, 4, 7, 9, 10, 13, 15, 16, 17, 20, 23, 24, 30],
    [1, 2, 2, 3, 7, 9, 10, 13, 15, 17, 20, 24, 30]],
  ['frost', '1:40', [26]],
  ['dusk', '3:20', [8, 22], [8, 22]],
  ['tides', '1:25', [6]],
  ['deck', '6:35', [5, 11, 18, 27], [11]],
  ['lens', 8, [4, 5, 8, 10, 19, 21, 29, 31]],
  ['sand', 3, [14, 28], [14, 28], 'bb']
])
month(6, [
  ['pier', '12:21', [5, 6, 7, 12, 13, 19, 20], [5, 6, 6, 7, 12, 13, 19, 20], 'bbbsbbbs'],
  ['sand', 3, [9, 25], [9], 'b'],
  ['ridge', 4, [1, 14, 28], [14]],
  ['mini', '1:10', [3, 11]],
  ['stars', '1:50', [21, 27]]
])
month(7, [
  ['sail', '27:27', [3, 4, 5, 10, 11, 12, 17, 18, 19, 24, 25, 26, 31], [3, 4, 5, 10, 11, 11, 17, 19, 25, 31]],
  ['ridge', 8, [1, 8, 15, 23, 30], [8, 23]],
  ['deck', '5:20', [7, 14, 21, 28], [28]],
  ['sunken', '1:40', [6]],
  ['pier', 11, [2, 9, 13, 20, 22, 29], [2, 13, 22, 29], 'bssg'],
  ['moss', 6, [5, 12, 16, 18, 25, 27]]
])
// 08、09 来自 example，五月六日之后的下一次出海仍为八月八日。
month(10, [
  ['bridge', '35:08', [1, 2, 3, 4, 5, 6, 8, 10, 11, 15, 17, 18, 20, 23, 24, 25, 27, 30, 31],
    [1, 1, 2, 3, 3, 4, 5, 5, 6, 8, 10, 11, 17, 18, 20, 23, 25, 30, 31], 'bbbbbsbbsbbbssbbssg'],
  ['sand', 8, [7, 12, 14, 19, 26], [12, 14, 26], 'bsg'],
  ['prairie', '6:40', [2, 3, 9, 13, 16, 22, 28]],
  ['moss', '1:20', [29]],
  ['frost', 4, [16, 23, 30], [16]],
  ['deck', '6:37', [7, 9, 14, 21, 28], [9, 21]],
  ['flat', 2, [4, 31], [4, 31]]
])
month(11, [
  ['late', '28:43', [1, 2, 6, 7, 8, 10, 12, 13, 14, 15, 20, 21, 22, 27, 28, 29],
    [1, 2, 6, 7, 7, 8, 10, 12, 14, 15, 21, 22, 28, 29]],
  ['clouds', 6, [4, 11, 18, 25], [25]],
  ['bridge', '8:45', [3, 5, 9, 16, 23, 24], [3, 9, 16, 23, 24, 24], 'bbssgp'],
  ['sail', 6, [6, 20, 27]],
  ['prairie', 2, [17, 19, 26]]
])
month(12, [
  ['dinner', '14:48', [5, 6, 11, 12, 13, 19, 20, 24, 25, 26, 27, 31]],
  ['prairie', '5:20', [1, 4, 9, 14, 21, 29]],
  ['lens', '4:40', [2, 10, 15, 23, 30]],
  ['card', 2, [28], [28, 28], 'bs'],
  ['late', 6, [3, 8, 16, 22], [8, 22]],
  ['deck', 2, [7, 17]],
  ['snow', 2, [18], [18]]
])

for (const { game } of catalog.values()) {
  game.play.sort((a, b) => annual.windows[a.window].from.localeCompare(annual.windows[b.window].from))
  game.unlocks?.sort((a, b) => annual.windows[a.window].from.localeCompare(annual.windows[b.window].from))
}

if (process.argv[2] === '--write') {
  writeFileSync(contract('annual'), JSON.stringify(annual, null, 2) + '\n')
} else {
  assert.deepEqual(JSON.parse(JSON.stringify(annual)), read('annual'), '请先核对更改，再使用 --write 重建全年快照')
}
