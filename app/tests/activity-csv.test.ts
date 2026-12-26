import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { filePayload } from '../src/manual/platform-input.ts'
import { parseOfflineTextPayload } from '../src/manual/platform.ts'
import { XlsxDurationChoice } from '../src/manual/xlsx-gameplay.ts'

const xbox = (text: string) => filePayload('xbox', 'default', 'sample.CSV', text)
const nintendo = (text: string) => filePayload('nintendo', 'default', 'sample.csv', text)

describe('Xbox 与 Nintendo 活动 CSV 只导入明确的证据', () => {
  it('兼容指南中的累计表和单日表，原样保留 SCID 和 TitleID 前导零', () => {
    assert.deepEqual(xbox('Title,SCID,Device,MinutesPlayed\nDriftwood Signal,scid-401,Xbox Series X,180\n'), {
      kind: 'xboxStructured',
      titles: [{ title: 'Driftwood Signal', scid: 'scid-401', device: 'Xbox Series X', minutesPlayed: 180 }]
    })
    assert.deepEqual(nintendo('Title,TitleID,Device,Date,Minutes\n纸岛,0100000000000ABC,Switch 2,2024-02-29,45'), {
      kind: 'nintendoActivity',
      titles: [{ title: '纸岛', titleId: '0100000000000ABC', device: 'Switch 2', daily: [{ date: '2024-02-29', minutes: 45 }] }]
    })
  })

  it('Xbox 当日分钟不写入生涯，明确零与未知可分别保留', () => {
    assert.deepEqual(xbox('Title,Date,Minutes\n风塔,2024-02-29,16\n雨塔,2024-03-01,0\n纸船,2024-03-02,'), {
      kind: 'xboxStructured',
      titles: [
        { title: '风塔', sessions: [{ date: '2024-02-29', minutes: 16 }] },
        { title: '雨塔', sessions: [{ date: '2024-03-01', minutes: 0 }] },
        { title: '纸船', sessions: [{ date: '2024-03-02' }] }
      ]
    })
    assert.deepEqual(xbox('Name,ActiveDate,Minutes,MinutesPlayed,TitleID\n风塔,2024/02/29,1440,2300,0007\n雨塔,,,0,0008'), {
      kind: 'xboxStructured',
      titles: [
        { title: '风塔', titleId: '0007', minutesPlayed: 2300, sessions: [{ date: '2024-02-29', minutes: 1440 }] },
        { title: '雨塔', titleId: '0008', minutesPlayed: 0 }
      ]
    })
  })

  it('Nintendo 明确设备，保留未知日、明确零与独立累计', () => {
    assert.deepEqual(nintendo([
      'Name,Device,ActiveDate,Minutes,CumulativeMinutes',
      '风塔,Switch,2024-02-29,,',
      '风塔,Switch 2,2024-03-01,0,0',
      '纸船,Switch Lite,,,3000',
      '灯塔,Switch OLED,2024-03-02,1440,1500'
    ].join('\r\n')), {
      kind: 'nintendoActivity',
      titles: [
        { title: '风塔', device: 'Switch', activeDates: ['2024-02-29'] },
        { title: '风塔', device: 'Switch 2', cumulativeMinutes: 0, daily: [{ date: '2024-03-01', minutes: 0 }] },
        { title: '纸船', device: 'Switch Lite', cumulativeMinutes: 3000 },
        { title: '灯塔', device: 'Switch OLED', cumulativeMinutes: 1500, daily: [{ date: '2024-03-02', minutes: 1440 }] }
      ]
    })
  })

  it('Nintendo 约数原文可单独提交，独立日期和日时长仍有效，约数不与精确累计共填', () => {
    assert.deepEqual(nintendo([
      'Title,Device,DisplayPlaytimeText,Date,Minutes',
      '风塔,Switch 2,至少 50 小时,,',
      '纸船,Switch,少於 1 小時,2024-03-01,',
      '光塔,Switch 2,約 30 時間,2024-03-03,20'
    ].join('\n')), {
      kind: 'nintendoActivity',
      titles: [
        { title: '风塔', device: 'Switch 2', displayPlaytimeText: '至少 50 小时' },
        { title: '纸船', device: 'Switch', displayPlaytimeText: '少於 1 小時', activeDates: ['2024-03-01'] },
        { title: '光塔', device: 'Switch 2', displayPlaytimeText: '約 30 時間', daily: [{ date: '2024-03-03', minutes: 20 }] }
      ]
    })
    for (const value of ['0', '60']) {
      assert.throws(() => nintendo('Title,Device,CumulativeMinutes,DisplayPlaytimeText\n风塔,Switch,' + value + ',约 1 小时'), /约数/)
    }
  })

  it('兼容 UTF-8 BOM、大小写、单独日期、CSV 转义逗号和引号以及不同换行', () => {
    for (const eol of ['\n', '\r\n', '\r']) {
      const text = '\uFEFF"NAME", activeDate , DEVICE' + eol + eol + '"海, ""风""",2024-10-01,PC' + eol
      assert.deepEqual(xbox(text), {
        kind: 'xboxStructured', titles: [{ title: '海, "风"', device: 'PC', sessions: [{ date: '2024-10-01' }] }]
      })
    }
  })

  it('无效分钟、非分钟单位、越界或日期缺失不降级为未知或生涯', () => {
    for (const bad of ['20min', '1h', '2小时', '1.5', '-1', '+1', '1e2', 'NaN', '∞', '0x10', 'null', '150119987579017']) {
      assert.throws(() => xbox('Title,Date,Minutes\n风塔,2024-02-29,' + bad), /分钟/)
      assert.throws(() => nintendo('Title,Device,Date,Minutes\n风塔,Switch,2024-02-29,' + bad), /分钟/)
      assert.throws(() => xbox('Title,MinutesPlayed\n风塔,' + bad), /分钟/)
      assert.throws(() => nintendo('Title,Device,CumulativeMinutes\n风塔,Switch,' + bad), /分钟/)
    }
    assert.throws(() => xbox('Title,Minutes\n风塔,12'), /MinutesPlayed/)
    assert.throws(() => nintendo('Title,Device,Minutes\n风塔,Switch,12'), /CumulativeMinutes/)
    for (const [read, device] of [[xbox, 'PC'], [nintendo, 'Switch 2']] as const) {
      const prefix = 'Title,Device,Date,Minutes\n风塔,' + device + ','
      assert.throws(() => read(prefix + ',0'), /日期|Date/)
      assert.throws(() => read(prefix + '2024-03-01,1441'), /1440/)
      assert.throws(() => read(prefix + ','), /提供/)
    }
  })

  it('非法闰日、日期歧义、未来或平台最早年份之前的记录整批退回', () => {
    for (const date of ['2023-02-29', '2024-04-31', '2024-13-01', '2024-01-00', '2024/02-29',
      '2024-02-29 00:00', '02/03/2024', '1970-01-01', '9999-12-31']) {
      assert.throws(() => xbox('Title,Date\n纸船,' + date), /日期/)
      assert.throws(() => nintendo('Title,Device,Date\n纸船,Switch,' + date), /日期/)
    }
    assert.throws(() => xbox('Title,Date\n纸船,2000-12-31'), /日期/)
    assert.throws(() => nintendo('Title,Device,Date\n纸船,Switch,2016-12-31'), /日期/)
  })

  it('不忽略错列、断引号、多行单元格、歧义表头和无效后续行，报实际行号且不回显原文', () => {
    for (const bad of [
      '风塔,2024-01-02', '风塔,2024-01-02,1,2', '风,塔,2024-01-02,1',
      '"风塔,2024-01-02,1', '风"塔",2024-01-02,1', '"风塔"外,2024-01-02,1',
      '"风塔\n光塔",2024-01-02,1', ',2024-01-02,1', '风塔,2024-01-02,SECRET_CELL'
    ]) {
      assert.throws(() => xbox('Title,Date,Minutes\r\n纸船,2024-01-01,1\r\n\r\n' + bad), (e: unknown) => {
        assert.ok(e instanceof Error)
        assert.match(e.message, /第 4 行/)
        assert.doesNotMatch(e.message, /SECRET_CELL|风塔|光塔|纸船/)
        return true
      })
    }
    for (const header of ['Title,Name,Date', 'Title,Date,ActiveDate', 'Title,Date,DATE', 'Title,,Date', 'Title,Date,COOKIE']) {
      assert.throws(() => xbox(header + '\nA,B,C'), /第 1 行/)
    }
    for (const empty of ['', '\n', 'Title,MinutesPlayed\n']) assert.throws(() => xbox(empty), /为空/)
  })

  it('不能通过错平台、额外字段或设备混入其他记录', () => {
    for (const wrong of [
      'Title,Device,Date\n风塔,Switch 2,2024-03-01',
      'Title,CumulativeMinutes\n风塔,10',
      'Title,Device,DisplayPlaytimeText\n风塔,Switch,10h',
      'Name,Date Of Play,Session Duration\n风塔,2024-03-01,10m',
      'Title,MinutesPlayed,kind\n风塔,10,steamOfficialLive'
    ]) assert.throws(() => xbox(wrong))
    for (const wrong of [
      'Title,Device,MinutesPlayed\n风塔,Switch,10',
      'Title,Device,Date,SCID\n风塔,Switch,2024-03-01,123',
      'Title,Device,Date,unlocks\n风塔,Switch,2024-03-01,0',
      'Title,Device,Date\n风塔,Xbox Series X,2024-03-01',
      'Title,Date\n风塔,2024-03-01',
      'Title,Device,Date\n风塔,,2024-03-01'
    ]) assert.throws(() => nintendo(wrong))
    assert.throws(() => xbox('Title,SCID,MinutesPlayed\n风塔,1.2E+30,1'), /SCID/)
    assert.throws(() => nintendo('Title,Device,TitleID,Date\n风塔,Switch,1.2E+30,2024-01-01'), /TitleID/)
    assert.throws(() => filePayload('steam', 'replay', 'sample.csv', 'Title,MinutesPlayed\n风塔,0'))
  })

  it('与宿主按 Unicode 字符计数一致，拦截损坏文本与超长字段', () => {
    const title = '🌙'.repeat(200)
    assert.deepEqual(xbox('Title,MinutesPlayed\n' + title + ',0'), {
      kind: 'xboxStructured', titles: [{ title, minutesPlayed: 0 }]
    })
    assert.throws(() => xbox('Title,MinutesPlayed\n' + title + 'A,0'), /名称/)
    assert.throws(() => xbox('Title,Device,MinutesPlayed\n纸船,' + 'A'.repeat(65) + ',0'), /设备/)
    assert.throws(() => nintendo('Title,Device,DisplayPlaytimeText\n纸船,Switch,' + '约'.repeat(121)), /约数/)
    for (const bad of ['\0', '\uFFFD', '\u2028', '\t']) {
      assert.throws(() => xbox('Title,MinutesPlayed\n风' + bad + '塔,0'), /第 2 行/)
    }
  })

  it('按宿主单批上限检查全部数据，最后一行超额时整批拒绝', () => {
    for (const [read, device, limit] of [[xbox, 'PC', 10_000], [nintendo, 'Switch', 5_000]] as const) {
      const rows = Array.from({ length: limit }, (_, i) => '船' + i + ',' + device + ',2024-04-01')
      const text = 'Title,Device,Date\n' + rows.join('\n')
      const batch = read(text)
      assert.ok(batch.kind === 'xboxStructured' || batch.kind === 'nintendoActivity')
      assert.equal(batch.titles.length, limit)
      assert.throws(() => read(text + '\n风塔,' + device + ',2024-05-02'), /上限.*分批/)
    }
  })

  it('PSN 仍走已有 Gameplay Online CSV 路径，单位歧义交给原有确认流程', () => {
    const read = (text: string) => parseOfflineTextPayload('psn', 'xlsx', 'sample.csv', text)
    assert.deepEqual(read('Name,Date Of Play,Seconds\n纸船,2024-08-31,120'), {
      kind: 'psnGameplay', rows: [{ title: '纸船', playedAt: '2024-08-31', durationSeconds: 120 }], ignoredSheets: []
    })
    assert.throws(() => read('Name,Date Of Play,Session Duration\n纸船,2024-08-31,120'), XlsxDurationChoice)
  })
})
