import test from 'node:test'
import assert from 'node:assert/strict'
import annual from '../../docs/contracts/annual.synthetic.json' with { type: 'json' }
import type { Snapshot } from '../src/evidence.ts'
import { projectSyntheticDemoShare } from '../../web/projector/redact.ts'
import { saveShare } from '../src/share/download.ts'

const sample = projectSyntheticDemoShare(annual as Snapshot, {
  includedMonths: new Set(['2026-03']), includedTitles: new Set(['纸牌高塔'])
})

test('桌面文件选择器只接收已校验的脱敏内容，撤销及写入错误不报告成功', async t => {
  const history: string[] = []
  let outcome = 'saved'
  let captured: Blob | undefined
  const picker = async ({ suggestedName, types }: {
    suggestedName: string, types: Array<{ accept: Record<string, string[]> }>
  }) => {
    history.push('pick')
    assert.equal(suggestedName, 'godyssey-share-2026.v1.json')
    assert.deepEqual(types[0].accept, { 'application/json': ['.json'] })
    if (outcome === 'cancel') throw new DOMException('', 'AbortError')
    if (outcome === 'denied') throw new DOMException('', 'NotAllowedError')
    return {
      createWritable: async () => ({
        async write(blob: Blob) {
          history.push('write')
          if (outcome === 'full') throw new Error('full')
          captured = blob
        },
        async close() { history.push('close') },
        async abort() { history.push('abort') }
      })
    }
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { value: { showSaveFilePicker: picker }, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const unsafe = { ...sample, secretField: true }
  await assert.rejects(saveShare(unsafe, 'json', true), /Unexpected field/)
  assert.deepEqual(history, [])
  assert.equal(await saveShare(sample, 'json', true), 'saved')
  assert.deepEqual(history.splice(0), ['pick', 'write', 'close'])
  assert.ok(captured)
  assert.match(captured.type, /^application\/json/)
  assert.deepEqual(JSON.parse(await captured.text()), JSON.parse(JSON.stringify(sample)))
  outcome = 'cancel'
  assert.equal(await saveShare(sample, 'json', true), 'cancelled')
  assert.deepEqual(history.splice(0), ['pick'])
  outcome = 'denied'
  await assert.rejects(saveShare(sample, 'json', true), { name: 'NotAllowedError' })
  assert.deepEqual(history.splice(0), ['pick'])
  outcome = 'full'
  await assert.rejects(saveShare(sample, 'json', true), /full/)
  assert.deepEqual(history, ['pick', 'write', 'abort'])
})
