import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { batchPayload, blankImport, manualPayload } from '../src/manual/platform-input.ts'
import { dayText, preciseMinutes, PrivateReadout, unlockTime } from '../src/manual/readout-fields.ts'
import { readNintendoDay, readOne } from '../src/manual/readout.ts'
import { combinedSwitch } from '../src/manual/switch-reading.ts'

describe('粘贴记录是明确的草稿，不创建额外事实', () => {
  it('PSN 繁体标签、显示小时小数位、版本和日期型奖杯各自保留', () => {
    const source = ['遊戲名稱：暮色：新章', '主機：PS5', '遊玩時間：３９.０ 小時', '檢視日期：2026/12/20',
      '獎盃名稱：越過山巔', '獎盃等級：銀盃', '獲得日期：2026年3月4日', '返回'].join('\r\n')
    const { draft, ignored } = readOne('psn', source)
    assert.equal(ignored, 1)
    assert.equal(draft.psnTitle, '暮色：新章')
    const p = manualPayload('psn', draft)
    assert(p.kind === 'psnWrapUp')
    assert.equal(p.versions![0].edition, 'ps5')
    assert.deepEqual(p.lifetime![0].duration, { value: '39.0', unit: 'hours' })
    assert.equal(p.trophies![0].earnedOn, '2026-03-04')
    assert.equal(p.trophies![0].earnedAt, undefined)
    assert.equal(p.trophies![0].grade, 'silver')
    assert.equal(p.annual, undefined)
  })

  it('带时区的奖杯不修改时区，不要求补累计信息或查看日', () => {
    const time = '2026-01-01T00:30:01.23+10:00'
    const { draft } = readOne('psn', 'Title: A: B\nTrophy Name: The road\nTrophy Grade: Platinum\nEarned at: ' + time)
    const p = manualPayload('psn', draft)
    assert(p.kind === 'psnWrapUp')
    assert.equal(p.trophies![0].earnedAt, time)
    assert.equal(p.trophies![0].earnedOn, undefined)
    assert.equal(p.lifetime, undefined)
  })

  it('仅按这份本机来源与回顾年份建议新版，保留年度明确零与独立查看日', () => {
    const cards = [['psn-local-1', 2025, 5], ['psn-local-1', 2026, 4], ['psn-local-2', 2026, 9],
      ['psn-local-1', 2026, 1]].map(([s, y, r]) => ({ sourceId: String(s), year: +y, revision: +r, viewedOn: '2026-12-20' }))
    const { draft } = readOne('psnYear', 'PlayStation Wrap-Up 2026\n71.00 Total hours played\nTrophies earned: 0', cards)
    assert.equal(draft.psnWrapRev, '5')
    assert.equal(draft.psnWrapViewed, '')
    assert.throws(() => manualPayload('psn', draft), /查看日/)
    const p = manualPayload('psn', { ...draft, psnWrapViewed: '2027-01-02' })
    assert.deepEqual(p, { kind: 'psnWrapUp', annual: [{ year: 2026, revision: 5, viewedOn: '2027-01-02',
      duration: { unit: 'hours', value: '71.00' }, trophyMilestones: [{ kind: 'all', count: 0 }] }] })
    assert.equal(readOne('psnYear', '2026 年度回顾\n年度总小时: 0').draft.psnWrapHours, '0')
  })

  it('没有年份、没有总数、错误精度与跨场景混贴仍需人工核对', () => {
    for (const input of ['总时长: 12 小时', '2026 Wrap-Up\n奖杯总数: 50%', '2026 Wrap-Up\n总时长: 1天',
      '2026 Wrap-Up\nTrophies earned: 5/50', '2026 Wrap-Up\n总时长: 8h\n查看日:2025-12-14',
      '2026 Wrap-Up\nMultiplayer\nHours Played: 6', '2026 Wrap-Up\nTime played: 9h',
      '2026 Wrap-Up\n游戏名称: 渡口\n总时长: 71h', '年份: 2025\nTotal hours: 44\nTotal playtime: 21h']) {
      assert.throws(() => readOne('psnYear', input))
    }
    assert.throws(() => readOne('psn', 'PlayStation Wrap-Up 2026\nGame: Meadow\nTime played: 50 hrs'))
    assert.throws(() => readOne('psn', 'Time played: 3h\nAchievement name: Black Sun\nUnlocked on: 2026-01-01'))
  })

  it('Xbox 分行和制表符、天小时分钟、零分钟与仅日期解锁', () => {
    const raw = 'Game\t高空列车\nDevice: Xbox Series X|S\nTime played\n1d 2h 30m\nAchievement name: 黄昏\nUnlocked on: 2026-05-06'
    const p = manualPayload('xbox', readOne('xbox', raw).draft)
    assert.deepEqual(p, { kind: 'xboxStructured', titles: [{
      title: '高空列车', device: 'Xbox Series X|S', minutesPlayed: 1590,
      achievements: [{ id: '黄昏', title: '黄昏', unlockedOn: '2026-05-06' }]
    }] })
    const { draft } = readOne('xbox', 'Time played 0h\n340/1000G')
    assert.equal(draft.xboxMinutes, '0')
    assert.equal(draft.xboxTitle, '')
    assert.throws(() => manualPayload('xbox', draft), /名称/)
    assert.equal(readOne('xbox', '游戏：天时分\n游玩时间：2天5时12分').draft.xboxMinutes, '3192')
  })

  it('明确最近游玩日不携带累计值，不取收到数据的日期', () => {
    const { draft } = readOne('xbox', 'Game: Bell\nLast played: 2026-02-04\nReceived on: 2026-02-09\nTotal time played: 1.5 hours')
    assert.deepEqual(manualPayload('xbox', draft), { kind: 'xboxStructured', titles: [{
      title: 'Bell', minutesPlayed: 90, sessions: [{ date: '2026-02-04' }]
    }] })
    assert.throws(() => readOne('xbox', 'Game: Bell\nReceived on: 2026-03-01'))
  })

  it('奖杯组或状态不符合、百分比、成就分数和缺少日期均不能作为已获记录', () => {
    const trophy = 'Game: Bell\nTrophy name: Green Sky\nTrophy grade: Silver\nEarned on: 2026-08-01'
    for (const tag of ['Locked', 'DLC', '未獲得', '附加内容', '尚未获得']) {
      assert.throws(() => readOne('psn', tag + '\n' + trophy), tag)
    }
    assert.throws(() => readOne('psn', trophy.replace('Green Sky', '１／５０')))
    assert.throws(() => readOne('psn', 'Trophy name: a\nEarned on: 2026-08-01'))
    for (const title of ['５０Ｇ', '50 G', '34%', '1/42', '未解锁']) {
      assert.throws(() => readOne('xbox', 'Achievement name: ' + title + '\nUnlocked on: 2026-09-12'))
    }
    assert.throws(() => readOne('xbox', 'Achievement name: 灯塔'))
    assert.throws(() => readOne('xbox', 'Locked\nAchievement name: 灯塔\nUnlocked on: 2026-09-12'))
  })

  it('Nintendo 按用户选择保留主机约数，不自动决定设备', () => {
    const { draft } = readOne('nintendo', '游戏名称：漫游\nPlayed for 80 hours or more\n返回')
    assert.equal(draft.nswMinutes, '')
    assert.equal(draft.nswDevice, '')
    assert.throws(() => manualPayload('nintendo', draft), /设备/)
    assert.deepEqual(manualPayload('nintendo', { ...draft, nswDevice: combinedSwitch }), { kind: 'nintendoActivity',
      titles: [{ title: '漫游', device: combinedSwitch, displayPlaytimeText: 'Played for 80 hours or more' }] })
    assert.throws(() => readOne('nintendo', '设备：Switch / Switch 2\n总时长：80h'))
    assert.throws(() => readOne('nintendo', '设备：Switch / Switch 2\n约 50 小时\n最近游玩: 2026-12-01'))
  })

  it('Nintendo 的首次与最近记录离散保存，不填中间日期', () => {
    const { draft } = readOne('nintendo', 'ソフト名：雨の島\n本体：Nintendo Switch Lite\n初めてあそんだ日：2024年2月29日\n最後にあそんだ日：2026年4月8日\n総プレイ時間：0日3時間')
    assert.deepEqual(manualPayload('nintendo', draft), { kind: 'nintendoActivity',
      titles: [{ title: '雨の島', device: 'Switch', activeDates: ['2024-02-29', '2026-04-08'], cumulativeMinutes: 180 }] })
    assert.equal(readOne('nintendo', 'Date first played: 2024-08-03\nLast played: 2024-08-03').draft.nswDates, '2024-08-03')
    assert.throws(() => readOne('nintendo', '首次游玩: 2024-03-02\n最近游玩: 2024-03-01'))
    assert.throws(() => readOne('nintendo', '游玩日期: 2026-01-01\n游玩时长: 45分钟'))
    assert.throws(() => readOne('nintendo', '首次游玩: 3 days ago'))
    const recent = readOne('nintendo', 'First played: 3 days ago\nPlayed for a little while')
    assert.equal(recent.ignored, 1)
    assert.match(recent.hint, /相对日期/)
    assert.equal(recent.draft.nswApproxText, 'Played for a little while')
    assert.equal(recent.draft.nswDates, '')
  })

  it('同一天可同时输入已知、零与仅日期作品', () => {
    const day = '2026-09-02'
    const { draft } = readNintendoDay('岸边 | 1h30m\n群星\t0 分钟\n钟楼 | 仅日期', day, 'Switch 2')
    assert.deepEqual(batchPayload('nintendo', draft.batchPasteText), { kind: 'nintendoActivity', titles: [
      { title: '岸边', device: 'Switch 2', daily: [{ date: day, minutes: 90 }] },
      { title: '群星', device: 'Switch 2', daily: [{ date: day, minutes: 0 }] },
      { title: '钟楼', device: 'Switch 2', activeDates: [day] }
    ] })
    assert.deepEqual({ ...draft, batchPasteText: '' }, blankImport)
  })

  it('同日拒绝合计、签到、约数、行内日期、同名、超过一天、设备不明和列错位', () => {
    const parse = (text: string, device = 'Switch') => readNintendoDay(text, '2026-07-01', device)
    for (const text of ['纸岛 约 30 分钟', 'Boat less than 1 hour', 'Boat | less than 1h', '樱花 1日 2時間',
      '活动签到 | 仅日期', '总计 | 20 分钟', '合计 | 1h', 'チェックイン | 仅日期', 'Total Play Time | 3 hours',
      '合成桥 2026-09-16 | 30分钟', '桥 |30分\n桥 | 5分钟', 'A | 23h\nB | 61m', 'A | | 2h', 'A | 0',
      'A | 3h\nB | 30m\n合計 | 3h30m', 'A | 仅日期\n#B | 1h']) assert.throws(() => parse(text), text)
    for (const device of ['', combinedSwitch, 'Xbox']) assert.throws(() => parse('A | 30m', device))
  })

  it('系统识字分行时只接受整段逐作成对的记录，不猜空格或遗漏的行', () => {
    const parse = (s: string) => readNintendoDay(s, '2026-10-05', 'Switch')
    assert.equal(parse('Paper Islands 2\n１時間３分\n花园\n仅日期').draft.batchPasteText,
      'Paper Islands 2 | Switch | 2026-10-05=63m\n花园 | Switch | 2026-10-05')
    for (const s of ['A\n1h\nB', 'A\n1h\n总计\n1h', 'A\n1h\nB | 3h', 'A\n30m\n30m\n20m',
      '游玩时间\n3h', 'A\n约 30 分钟', 'A\n0h\n20 小时以上\n0m']) assert.throws(() => parse(s), s)
  })
})

describe('片段范围、完整性和隐私', () => {
  it('不采用单独的导航或推测上一行标题，不接受多作或多个同项', () => {
    const result = readOne('xbox', '已安装\n纸岛\nTime played: 38h\n65%\n返回')
    assert.equal(result.draft.xboxTitle, '')
    assert.equal(result.ignored, 4)
    assert(!JSON.stringify(result).includes('纸岛'))
    for (const text of ['Game: Blue\nGame: Red\nTime played: 3h', 'Time played: 1m\nTime played: 1m',
      'Game\nTime played: 3h', 'Game: A\nGamerscore: 300/1000', '已安装 苍穹秘境 38小时 奖杯65% 24/40 返回',
      'Game: A\nTime played: 3h\nTitle: A', 'Game\nUnexpected field: X\nTime played: 3h']) {
      assert.throws(() => readOne('xbox', text))
    }
  })

  it('区间、好友和分项不能被当作本人累计', () => {
    for (const value of ['时间范围: 过去 7 天', 'last 30 days', '2026年9月', 'Daily Play Time', '今週のきろく',
      '本月', 'This week', 'Friend: SYNTH', '多人游戏', '活动签到', '今日', '2026-03-05']) {
      assert.throws(() => readOne('xbox', 'Game: Test\n' + value + '\nTime played: 30m'), value)
    }
  })

  it('隐私拦截不回显输入，不返回局部候选', () => {
    for (const part of ['線上ID：SYNTH', '帳戶：SYNTH', 'Order ID: SYNTH', 'Gamertag\nSYNTH',
      '电邮：SYNTH', 'https://example.invalid', 'user@example.invalid', '账号 SYNTH', 'Bearer SYNTH',
      'API KEY: SYNTH', 'cookie: SYNTH', '交易編號: SYNTH', 'SYN\u202eTH', 'xuid SYNTH', '1234567891234567']) {
      assert.throws(() => readOne('xbox', 'Game\n' + part + '\nTime played: 1h'),
        err => err instanceof PrivateReadout && !err.message.includes('SYNTH'), part)
    }
    assert.throws(() => readOne('psn', 'x'.repeat(6001)), PrivateReadout)
    assert.throws(() => readOne('psn', '常见\n'.repeat(81)), PrivateReadout)
    assert.throws(() => readNintendoDay('SYNTH@example.invalid | 1m', '2026-09-01', 'Switch'), PrivateReadout)
  })

  it('数值单位、日历与时区无歧义才可采用', () => {
    for (const s of ['01:30', '1.001h', '0', '1h 63m', '1日25小时', '12:50:01', '50h or more', '30%']) {
      assert.throws(() => preciseMinutes(s), s)
    }
    assert.throws(() => readOne('xbox', 'Hours played: 15m'))
    for (const s of ['0001-01-01', '2025-02-29', '2026-02-30', '2026-05-00', '12/01/2026', '2026-03/04']) assert.throws(() => dayText(s))
    for (const s of ['2026-08-01T23:59:59', '2026-12-32T01:00:00Z', '2026-02-21T24:00:00+01:00']) assert.throws(() => unlockTime(s))
    assert.equal(preciseMinutes('0天 0时 0分'), 0)
  })
})
