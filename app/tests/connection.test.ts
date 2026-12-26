import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { connectionId, personalSteamId, steamApplication } from '../src/manual/connection.ts'
import { blankImport, manualPayload, batchPayload } from '../src/manual/platform-input.ts'
import { parseExactDuration } from '../src/manual/offline-batch-parsers.ts'

describe('连接页的本人确认与读取范围', () => {
  it('Steam 只接受有效的个人账号范围，不经浮点数转换', () => {
    const base = 76561197960265728n
    for (const n of [base + 1n, base + 4294967295n]) {
      assert.equal(personalSteamId(' ' + n + ' '), String(n))
    }
    for (const bad of [String(base), String(base - 1n), String(base + 4294967296n), '+76561198000000001', '76561198000000001a', '1.0']) {
      assert.equal(personalSteamId(bad), undefined)
    }
  })
  it('单作范围只提取 Valve 商店 AppID，拒绝混淆链接、非十进制和越界数字', () => {
    assert.equal(steamApplication(' https://store.steampowered.com/app/980001/synthetic/?k=discard-me '), 980001)
    assert.equal(steamApplication('4294967295'), 4294967295)
    for (const bad of ['0','0001','1.5','1e2','1?app=2','4294967296','https://store.steampowered.com.invalid/app/1',
      'https://example.org/app/1','http://store.steampowered.com/app/1','https://store.steampowered.com/app/1a']) {
      assert.equal(steamApplication(bad), undefined)
    }
  })
  it('各次操作拥有独立任务号，取消不会指向前一次', () => {
    const ids = Array.from({ length: 128 }, connectionId)
    assert.equal(new Set(ids).size, ids.length)
    for (const id of ids) assert.match(id, /^[a-f0-9]{64}$/)
  })
})

describe('主机页面按读数原样录入', () => {
  it('整分钟和带明确单位的组合均可读，无单位小数和不可整除的值拒绝', () => {
    for (const [raw, num] of [['2天1小时5分', 2945], ['1d 2h 3m', 1563], ['1.5h', 90], ['17小時30分鐘', 1050], ['0m', 0]] as const) {
      assert.equal(parseExactDuration(raw).totalMinutes, num)
    }
    for (const raw of ['0.5','1:30','1.003h','100.2m','大约 2h','-3分钟','1'.repeat(900) + 'h','2026-12-01']) {
      assert.throws(() => manualPayload('xbox', { ...blankImport, xboxTitle: '纸城', xboxMinutes: raw }))
    }
    assert.deepEqual(manualPayload('xbox', { ...blankImport, xboxTitle: '纸城', xboxMinutes: '1d 2h 5m' }),
      {kind:'xboxStructured',titles:[{title:'纸城',minutesPlayed:1565}]})
  })
  it('仅日、绝对时刻和解锁日期未知互不冒充，原样支持中文名称', () => {
    const draft = { ...blankImport, xboxTitle:'小径', xboxAchId:'清晨出发' }
    for (const [xboxAchTime, evidence] of [
      ['', {timeUnlocked:null}], ['2024-02-29', {unlockedOn:'2024-02-29'}],
      ['2024-03-01T00:30:00+08:00', {timeUnlocked:'2024-03-01T00:30:00+08:00'}]
    ] as const) {
      assert.deepEqual(manualPayload('xbox', { ...draft, xboxAchTime }),
        {kind:'xboxStructured', titles:[{title:'小径', achievements:[{id:'清晨出发',title:'清晨出发',...evidence}]}]})
    }
    for (const raw of ['2025-02-29','2024-04-01 09:43','2024-04-01T01:00:00']) {
      assert.throws(() => manualPayload('xbox', { ...draft, xboxAchTime: raw }), /解锁日期/)
    }
  })
  it('PSN 可以直接记录官方显示的中文本体奖杯名，代号不依赖日期和等级', () => {
    const draft = { ...blankImport, psnTitle: '小径', psnTrophyId: '一段旅程', psnTrophyGrade:'gold' as const }
    const keys = ['2025-08-01','2025-09-03'].map(psnTrophyDate => {
      const p = manualPayload('psn', { ...draft, psnTrophyDate })
      assert(p.kind === 'psnWrapUp')
      assert.equal(p.trophies?.[0]?.title, draft.psnTrophyId)
      return p.trophies![0]!.id
    })
    assert.match(keys[0]!, /^name-[0-9a-f]{16}$/)
    assert.equal(keys[0], keys[1])
  })
  it('Switch 纯约数可单独保存，两种入口都不生成伪造的生涯数和日期', () => {
    const draft = { ...blankImport, nswTitle:'纸城', nswDevice:'Switch 2', nswApproxText:'至少 50 小时' }
    const expected = { kind:'nintendoActivity', titles:[{title:'纸城', device:'Switch 2', displayPlaytimeText:'至少 50 小时'}] }
    assert.deepEqual(manualPayload('nintendo',draft),expected)
    assert.deepEqual(batchPayload('nintendo','纸城 | Switch 2 | | 至少 50 小时'),expected)
    assert.throws(() => manualPayload('nintendo',{ ...draft, nswMinutes:'0' }),/约数/)
  })
})
