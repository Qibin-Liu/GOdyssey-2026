import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { OfflineParseError, parseBatchPlatformText } from '../src/manual/offline-batch-parsers.ts'
import { psnVersionId } from '../src/manual/psn-identity.ts'

const batch = (text: string) => parseBatchPlatformText('psn', text, { viewedOn: '2026-09-22' })
const withCode = (code: string) => (error: unknown) => error instanceof OfflineParseError && error.code === code

describe('PSN 分版作品代号', () => {
  it('汉字、表情与拉丁标题和 Rust 共用固定向量，忽略大小写和多余空格', () => {
    assert.equal(psnVersionId('试验湾', 'unspecified'), 'auto-unspecified-6a6737a28adfcfe9')
    assert.equal(psnVersionId('纸船 🌊', 'ps4'), 'auto-ps4-26189fc4a66f665a')
    assert.equal(psnVersionId('  gLAss　 HARBOR  ', 'ps5'), 'auto-ps5-385b651dc536985f')
    assert.match(psnVersionId('船'.repeat(200), 'combined'), /^[a-z][a-z0-9_-]{0,63}$/)
    for (const bad of ['', ' ', '船'.repeat(201), '纸\0船', '\ud800']) {
      assert.throws(() => psnVersionId(bad, 'ps4'), /作品名称/)
    }
  })

  it('分批、换序、改查看日和更新时长不改变本机代号，版别分别保留', () => {
    const first = batch('游戏甲 | ps4 | 12h\n游戏乙 | ps5 | 0m')
    const second = batch('游戏乙 | PS5 | 1m | 2026-10-01\n游戏甲 | PS4 | 13h')
    assert.deepEqual(first.versions, second.versions?.slice().reverse())
    assert.equal(first.versions?.[0]?.id, batch('游戏甲|ps4|1h').lifetime?.[0]?.version)
    assert.notEqual(first.versions?.[0]?.id, batch('游戏乙|ps4|1h').lifetime?.[0]?.version)
    const split = batch('游戏甲|ps4|0m\n游戏甲|ps5|0m\n游戏甲|combined|0m\n游戏甲|0m')
    assert.equal(new Set(split.versions?.map(v => v.id)).size, 4)
    assert.equal(split.versions?.[3]?.edition, 'unspecified')
    assert.deepEqual(split.versions?.map(v => v.id), split.lifetime?.map(v => v.version))
    assert.deepEqual(batch('游戏甲|0m'), batch('游戏甲||0m'))
    assert.throws(() => parseBatchPlatformText('psn', '游戏甲|0m'), /查看日/)
  })

  it('重复行只保留一份，冲突的累计读数或查看日请玩家核对', () => {
    const row = 'Glass Harbor | ps5 | 0m | 2026-09-22'
    assert.deepEqual(batch(row + '\nglass    harbor | PS5 | 0m'), batch(row))
    for (const other of [row.replace('0m', '1m'), row.replace('09-22', '09-21')]) {
      assert.throws(() => batch(row + '\n' + other), withCode('PSN_LIFETIME_CONFLICT'))
    }
  })

  it('第五列可沿用显式代号，同名同版本不同代号保留，代号冲突拒绝', () => {
    const row = '试验湾|PS4|0m||Bay_4'
    const payload = batch(row + '\n试验湾|ps4|1h||bay-4-alt')
    assert.deepEqual(payload.versions?.map(v => v.id), ['bay_4', 'bay-4-alt'])
    assert.equal(payload.lifetime?.[0]?.version, psnVersionId('试验湾', 'ps4', ' Bay_4 '))
    assert.equal(psnVersionId('试验湾', 'ps4', 'psn-batch-1'), 'psn-batch-1')
    assert.equal(psnVersionId('试验湾', 'ps4', 'a'.repeat(64)), 'a'.repeat(64))
    for (const other of [row.replace('PS4', 'PS5'), row.replace('试验湾', '纸船')]) {
      assert.throws(() => batch(row + '\n' + other), withCode('PSN_VERSION_CONFLICT'))
    }
    for (const bad of ['1bay', 'a'.repeat(65), 'bad name', 'a.b', '代号', 'a|b']) {
      assert.throws(() => batch('试验湾|ps4|0m||' + bad), withCode('INVALID_PSN_ROW'))
    }
  })
})
