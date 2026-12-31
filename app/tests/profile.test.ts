import assert from 'node:assert/strict'
import test from 'node:test'
import { checkedTransfer, changeDescription, profileMessage, receiptFacts, type ImportReceipt } from '../src/manual/profile.ts'

test('换机预览只接受完整的时间和合法范围，错误提示不回显路径或档案内容', () => {
  const summary = {
    version: '1'.repeat(64), createdAt: '2026-12-24T00:00:00Z', bytes: 145, entries: 7, sources: 2,
    games: 9, points: 4, pages: 7, links: 0
  }
  assert.equal(checkedTransfer(summary), summary)
  for (const patch of [
    { version: 'bad' }, { createdAt: '2026-02-30T00:00:00Z' }, { bytes: 0 }, { bytes: 128 * 1024 * 1024 + 1 },
    { pages: -1 }, { links: 4097 }, { points: 6 }, { games: 1.5 }, { sources: NaN }, { entries: 2 ** 54 }
  ]) assert.throws(() => checkedTransfer({ ...summary, ...patch }))
  for (const code of ['transferExists', 'transferTooLarge', 'transferDamaged', 'profileExists',
    'versionConflict', 'nothingToUndo', 'other']) {
    assert.doesNotMatch(profileMessage({ code, file: 'synthetic-file-name' }), /synthetic-file-name/)
  }
})

test('导入回执区分新增、修订、已知零与无读数，月卡按月显示', () => {
  const receipt: ImportReceipt = {
    platform: 'psn', channelLabel: 'PSN', newGames: 0, updatedGames: 1, addedEntries: 0, addedPeriods: 2,
    updatedPeriods: 1, addedUnlocks: 0, updatedUnlocks: 1, changedCards: null, addedShares: 0,
    overlapHints: 0, changes: []
  }
  assert.deepEqual(receiptFacts(receipt), [['更新作品', 1], ['新增游玩记录', 2], ['更新游玩记录', 1], ['更新解锁', 1]])
  const game = { title: '合成船票', added: true, month: null, beforeSeconds: null, afterSeconds: null }
  assert.equal(changeDescription(game), '新增')
  assert.equal(changeDescription({ ...game, afterSeconds: 0 }), '新增 · 生涯 0 分钟')
  assert.equal(changeDescription({ ...game, added: false, beforeSeconds: 0, afterSeconds: 90 }), '更新 · 生涯 0 分钟 → 1 分钟 30 秒')
  assert.equal(changeDescription({ ...game, month: '2025-10' }), '2025-10 · 新增月卡')
})
