import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  archiveMessage, automaticHint, automaticNames, blocked, canPin, checkedArchive, commitArchive,
  orderedPoints, pointFor, primaryHint, primarySummary, slotNames,
  type ArchiveClient, type ArchiveStatus, type Slot
} from '../src/manual/archive.ts'

const file = new URL('../../docs/backend/manual-backup-fixtures.json', import.meta.url)
const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
const fixtures = Object.fromEntries(Object.entries(raw).map(([name, s]) => [name, checkedArchive(s)]))
function capture(after = fixtures.restored) {
  const requests: unknown[] = []
  const client: ArchiveClient = {
    async status() { requests.push('status'); return fixtures.saved },
    async backup(input) { requests.push(input); return fixtures.saved },
    async restore(input) { requests.push(input); return after }
  }
  return { client, requests }
}

test('验收后端 11 份合成元数据，未知与明确零条分开', () => {
  assert.equal(Object.keys(fixtures).length, 11)
  for (const [name, state] of Object.entries(fixtures)) {
    assert.deepEqual(checkedArchive(raw[name]), state)
    assert(automaticNames[state.automatic])
    assert(automaticHint(state))
    assert.equal(blocked(state), ['missing', 'damaged', 'behind'].includes(name))
    assert.equal(canPin(state), state.primary === 'ready')
    for (const p of state.points) assert.equal(pointFor(state, p.slot), p)
    for (const key of state.unusable) assert.equal(pointFor(state, key), undefined)
    if (state.entries === null) {
      assert.match(primarySummary(state), /条数未知/)
      assert.doesNotMatch(primarySummary(state), /0 条|修订 0/)
    }
  }
  assert.match(primarySummary(fixtures.initialized), /修订 0 · 0 条/)
  assert.match(primarySummary(fixtures.afterDelete), /修订 2 · 0 条/)
  assert.match(primaryHint(fixtures.behind), /已暂停/)
  assert.match(primarySummary(fixtures.behind), /修订 3 · 1 条/)
})

test('不可用槽位不会成为候选，自动副本不可用不影响健康主库', () => {
  const health = fixtures.bothAutosUnusable
  assert.equal(blocked(health), false)
  assert.equal(canPin(health), true)
  assert.deepEqual(orderedPoints(health).map(p => p.slot), ['saved', 'beforeRestore', 'beforeReturn'])
  const collision: ArchiveStatus = { ...fixtures.saved, unusable: ['saved'] }
  assert.equal(canPin(collision), false)
  assert.equal(pointFor(collision, 'saved'), undefined)
  assert(!orderedPoints(collision).some(p => p.slot === 'saved'))
  assert.throws(() => checkedArchive(collision))
})

test('超出安全整数的修订号按精确十进制顺序排列，时间与字母不影响选择', () => {
  const data = structuredClone(fixtures.afterDelete)
  data.points[0].revision = '9007199254740992'
  data.points[1].revision = '9007199254740993'
  data.points[1].modifiedAt = '2026-01-01T00:00:00.113456Z'
  const order = () => orderedPoints(checkedArchive(data)).map(p => p.slot)
  assert.deepEqual(order(), ['saved', 'autoB', 'autoA'])
  data.points[0].revision = '10000000000000000'
  assert.deepEqual(order(), ['saved', 'autoA', 'autoB'])
  assert.equal(data.points[0].slot, 'autoA')
})

test('错误字段、重复位置、路径、未知条数伪造为零与非法时间均不生成可操作状态', () => {
  const s = fixtures.saved
  for (const patch of [
    { version: 'listVersion' }, { primary: 'constructor' }, { automatic: 'other' },
    { entries: -1 }, { entries: 1.5 }, { entries: null }, { path: 'ignored' }, { revision: 2 },
    { primary: 'damaged', revision: null, entries: 0 }, { unusable: ['unknown'] },
    { unusable: ['autoB','autoB'] }, { points: [s.points[0], s.points[0]] }, { points: [null] }
  ]) assert.throws(() => checkedArchive({ ...s, ...patch }))
  for (const patch of [
    { slot: '../input' }, { entries: Number.MAX_SAFE_INTEGER + 1 }, { canUndo: 1 }, { revision: 'NaN' },
    { modifiedAt: '2026-02-30T00:00:00Z' }, { modifiedAt: 'bad' }, { note: 'fixture-only' }
  ]) assert.throws(() => checkedArchive({ ...s, points: [{ ...s.points[0], ...patch }] }))
})

test('请求仅含 ArchiveStatus.version、固定槽位与明确确认。返回副本不依赖 canUndo', async () => {
  const { requests, client } = capture()
  const data = structuredClone(fixtures.saved)
  const { version } = data
  data.points[1].canUndo = false
  await commitArchive(client, data, { kind: 'save', version })
  await commitArchive(client, data, { kind: 'restore', slot: 'saved', version })
  assert.deepEqual(requests, [{ expectedVersion: version }, { expectedVersion: version, slot: 'saved', confirm: true }])
  const back = capture(fixtures.returned)
  const result = await commitArchive(back.client, fixtures.restored,
    { kind: 'restore', slot: 'beforeRestore', version: fixtures.restored.version })
  assert.equal(result.entries, 0)
  assert.deepEqual(back.requests, [{ expectedVersion: fixtures.restored.version, slot: 'beforeRestore', confirm: true }])
})

test('11 份状态分别检查固定保存、5 个位置及 5 个过期确认，失效选择一律不发送', async () => {
  let sent = 0, refused = 0
  for (const status of Object.values(fixtures)) {
    const { version } = status
    const requests: unknown[] = []
    const client: ArchiveClient = {
      async status() { throw new Error('选择时不应自动重取版本') },
      async backup(input) {
        requests.push(input)
        const saved = { ...fixtures.saved.points[1], revision: status.revision, entries: status.entries }
        return { ...status, version: 'c'.repeat(64), points: [...status.points.filter(p => p.slot !== 'saved'), saved] }
      },
      async restore(input) {
        requests.push(input)
        const point = status.points.find(p => p.slot === input.slot)!
        return { ...status, primary: 'ready', version: 'd'.repeat(64), revision: '9', entries: point.entries }
      }
    }
    const pin = commitArchive(client, status, { kind: 'save', version })
    if (status.primary === 'ready' && !status.unusable.includes('saved')) {
      await pin
      assert.deepEqual(requests.shift(), { expectedVersion: version })
      sent++
    } else {
      await assert.rejects(pin, { code: 'unavailable' })
      refused++
    }
    for (const slot of Object.keys(slotNames) as Slot[]) {
      const selection = { kind: 'restore' as const, slot, version }
      const restore = commitArchive(client, status, selection)
      if (status.points.some(p => p.slot === slot)) {
        await restore
        assert.deepEqual(requests.shift(), { expectedVersion: version, slot, confirm: true })
        sent++
      } else {
        await assert.rejects(restore, { code: 'notFound' })
        refused++
      }
      await assert.rejects(commitArchive(client, status, { ...selection, version: 'e'.repeat(64) }), { code: 'versionConflict' })
      refused++
      assert.deepEqual(requests, [])
    }
  }
  assert.deepEqual([sent, refused], [43, 78])
  const { requests, client } = capture()
  for (const key of ['autoB', 'unknown', '../other'] as Slot[]) {
    await assert.rejects(commitArchive(client, fixtures.outdated, {
      kind: 'restore', slot: key, version: fixtures.outdated.version
    }), { code: 'notFound' })
  }
  assert.deepEqual(requests, [])
})

test('版本冲突及不明确应答绝不自动提交第二次，错误消息不包含内部细节', async () => {
  const status = fixtures.saved
  const { client, requests } = capture(status)
  const request = { kind: 'restore' as const, slot: 'saved' as const, version: status.version }
  await assert.rejects(commitArchive(client, status, request), { code: 'unavailable' })
  assert.equal(requests.length, 1)
  const wrongCount = capture(fixtures.returned)
  await assert.rejects(commitArchive(wrongCount.client, status, request), { code: 'unavailable' })
  assert.equal(wrongCount.requests.length, 1)
  const prior = capture()
  await assert.rejects(commitArchive(prior.client, fixtures.afterDelete,
    { kind: 'save', version: fixtures.afterDelete.version }), { code: 'unavailable' })
  assert.equal(prior.requests.length, 1)
  let attempts = 0
  client.restore = async () => { ++attempts; throw { code: 'versionConflict', info: 'fixture-only' } }
  await assert.rejects(commitArchive(client, status, request), { code: 'versionConflict' })
  assert.equal(attempts, 1)
  assert.match(archiveMessage({ code: 'versionConflict' }, 'restore'), /重新选择并确认/)
  assert.doesNotMatch(archiveMessage({ code: 'unavailable', info: 'fixture-only' }, 'restore'), /fixture-only/)
})
