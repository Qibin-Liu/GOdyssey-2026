import test from 'node:test'
import assert from 'node:assert/strict'
import { createPassage, filmPose, prewarm } from '../src/experience/passage.ts'

test('胶片与大图中心对齐，变换和裁切还原原始边界，包括竖屏及超宽屏', () => {
  for (const image of [
    { x: 0, y: 0, width: 1280, height: 720 },
    { x: 8, y: -11, width: 2560, height: 1080 },
    { x: 0, y: 112, width: 390, height: 414 }
  ]) {
    for (const film of [
      { x: 45, y: 550.5, width: 193.5, height: 62 },
      { x: 215, y: 680, width: 105, height: 78 }
    ]) {
      const pose = filmPose(film, image)!
      const width = (image.width - 2 * pose.insetX) * pose.scale
      const height = (image.height - 2 * pose.insetY) * pose.scale
      assert.ok(Math.abs(width - film.width) < .001)
      assert.ok(Math.abs(height - film.height) < .001)
      assert.ok(Math.abs(image.x + (image.width - width) / 2 + pose.x - film.x) < .001)
      assert.ok(Math.abs(image.y + (image.height - height) / 2 + pose.y - film.y) < .001)
      assert.ok(Math.min(pose.insetX, pose.insetY) < .001)
    }
  }
})

test('空画框及非有限几何退回普通切换', () => {
  const film = { x: 0, y: 0, width: 186, height: 67 }
  for (const patch of [{ x: NaN }, { y: Infinity }, { width: 0 }, { height: -1 }]) {
    assert.equal(filmPose({ ...film, ...patch }, film), undefined)
    assert.equal(filmPose(film, { ...film, ...patch }), undefined)
  }
})

test('无 DOM、减少动态、取消及卸载后均同步提交每一次导航，不吞掉状态错误', () => {
  const stage = createPassage()
  const events: string[] = []
  stage.run('enter', () => events.push('enter'), false)
  stage.run('forward', () => events.push('forward'), true)
  stage.cancel()
  stage.cancel()
  stage.run('backward', () => events.push('backward'), true)
  stage.dispose()
  stage.run('return', () => events.push('return'), true)
  assert.deepEqual(events, ['enter', 'forward', 'backward', 'return'])
  assert.throws(() => stage.run('fade', () => { throw Error('invalid transition') }, true), /invalid transition/)
})

test('预热仅加载本机内置图片，去重且可回收，外部文档内禁用', async () => {
  const loaded: string[] = []
  const released: string[] = []
  const doc = { URL: 'file:///demo/index.html' }
  class Picture {
    src = ''
    async decode() { loaded.push(this.src); throw Error('missing fixture') }
    removeAttribute(name: string) { if (name === 'src') released.push(this.src) }
  }
  const candidates = [
    './media/field.webp', './media/field.webp', './media/ruins.webp', './media/cover-tides.webp',
    '../media/horizon.webp', 'https://example.invalid/ruins.webp', 'file:///other.webp', 'data:image/png,xxx'
  ]
  const saved = ['Image', 'document'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  try {
    Object.assign(globalThis, { document: doc, Image: Picture })
    const done = prewarm(candidates)
    done()
    done()
    doc.URL = 'http://tauri.localhost/index.html'
    prewarm(['./media/field.webp'])()
    for (const origin of ['about:blank', 'file://server/demo/', 'https://example.invalid/', 'http://tauri.localhost.invalid/']) {
      doc.URL = origin
      prewarm(candidates)()
    }
    await Promise.resolve()
    assert.deepEqual(loaded, [
      'file:///demo/media/field.webp', 'file:///demo/media/ruins.webp', 'http://tauri.localhost/media/field.webp'
    ])
    assert.deepEqual(released, loaded)
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
