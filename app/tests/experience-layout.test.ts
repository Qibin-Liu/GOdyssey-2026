import test from 'node:test'
import assert from 'node:assert/strict'
import { fitScene, project, type LayoutInput, type Point, type ViewMode } from '../src/experience/layout.ts'

// 01、03 来自首版交接，02 使用第三版 cues02。测试不依赖素材文件或用户档案。
const a: Point = [0.702, 0.853], b: Point = [0.717, 0.854], c: Point = [0.655, 0.913]
const modes: ViewMode[] = ['full', 'short', 'raw', 'detail']
const reference = { width: 1600, height: 900, anchor: b } as const
const delta = 1e-6
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) <= delta, `${actual} ≠ ${expected}`)
}

function check(input: LayoutInput) {
  const layout = fitScene(input)
  const { image, center, diameter, clearance } = layout
  const [x, y] = center
  const inset = diameter / 2 + 8
  assert.equal(layout.safe, true, JSON.stringify(input))
  assert.deepEqual(center, project(image, input.anchor))
  close(image.width / image.height, input.aspect ?? 16 / 9)
  close(clearance, (input.footerTop ?? input.height) - y - diameter / 2)
  assert.ok(clearance >= 8 - delta)
  assert.ok(y - inset >= (input.headerBottom ?? 0) - delta)
  assert.ok(x - inset >= -delta && x + inset <= input.width + delta)
  assert.ok(diameter >= 44)
  if (input.text) {
    const t = input.text
    assert.ok(x + inset <= t.x + delta || x - inset >= t.x + t.width - delta ||
      y + inset <= t.y + delta || y - inset >= t.y + t.height - delta)
  }
  if (input.mode !== 'detail') {
    assert.ok(image.x >= -delta && image.y >= -delta)
    assert.ok(image.x + image.width <= input.width + delta)
    assert.ok(image.y + image.height <= input.height + delta)
  }
  return layout
}

test('16∶9 参考画框中各稿遵守同一投影，圆直径不跟随画面缩放', () => {
  for (const [mode, scale] of [['full', 0.78], ['short', 0.93], ['raw', 1]] as const) {
    for (const anchor of [a, b, c]) {
      const { image, center, diameter } = check({ ...reference, mode, anchor })
      close(image.width, 1600 * scale)
      close(image.y, 0)
      close(center[0], (1 - scale + scale * anchor[0]) * 1600)
      close(center[1], scale * anchor[1] * 900)
      close(diameter, 86.4)
    }
  }
  const detail = check({ ...reference, mode: 'detail' })
  close(detail.image.x, -0.932 * 1600)
  close(detail.image.y, -1.16 * 900)
  close(detail.image.width, 2.28 * 1600)
  close(detail.center[0], 0.70276 * 1600)
  close(detail.center[1], 0.78712 * 900)
  const [contactX, contactY] = project(detail.image, [0.7147, 0.632803])
  close(contactX, (-0.932 + 2.28 * 0.7147) * 1600)
  close(contactY, (-1.16 + 2.28 * 0.632803) * 900)
})

test('合成演示与个人样例的实测底栏及顶栏，六个窗口、三稿、四视图和三档缩放', () => {
  // 离线 Edge 量到的 CSS 边界。左侧文字保守放宽至全宽 40%。
  const samples = [
    [960, 600, 56, 437.69, 108, 429.23],
    [1280, 720, 56, 546.19, 108, 549.23],
    [1600, 900, 67, 690.81, 126.19, 688.86],
    [1920, 1080, 72.39, 847, 135.80, 854.59],
    [1920, 1200, 76, 963.39, 139.41, 970.98],
    [2560, 1080, 72.39, 835.36, 135.97, 854.44]
  ]
  for (const [width, height, top1, bottom1, top2, bottom2] of samples) {
    for (const [headerBottom, footerTop] of [[top1, bottom1], [top2, bottom2]]) {
      const text = { x: 0, y: headerBottom, width: width * 0.4, height: footerTop - headerBottom }
      for (const mode of modes) for (const anchor of [a, b, c]) for (const zoom of [0.75, 1, 1.25]) {
        check({ width, height, mode, anchor, zoom, headerBottom, footerTop, text })
      }
    }
  }
})

test('窄窗、竖屏与尺寸分界点保持圆形触点，原画与非标准画幅保持等比', () => {
  for (const width of [320, 390, 690, 691, 820]) {
    for (const anchor of [a, b, c]) for (const mode of modes) {
      const height = width * 9 / 16
      const footerTop = height * (mode === 'full' ? 0.7775 : mode === 'short' ? 0.929896 : 1)
      const layout = check({ width, height, mode, anchor, footerTop, headerBottom: 32 })
      close(layout.diameter, Math.max(44, width * (width <= 690 ? 0.095 : 0.054)))
    }
  }
  for (const mode of modes) {
    check({ width: 390, height: 844, mode, anchor: c, headerBottom: 100, footerTop: 664,
      text: { x: 20, y: 338, width: 350, height: 238 } })
  }
  const raw = check({ width: 960, height: 600, mode: 'raw', anchor: b })
  close(raw.image.y, 30)
  const square = check({ ...reference, mode: 'raw', aspect: 1 })
  close(square.image.x, 350)
  close(square.image.height, 900)
})

test('文字和底栏相遇时调整整个画面，尺寸不变时手调放大保留触点跟随', () => {
  const frame = { width: 1280, height: 720, anchor: b, mode: 'full' } as const
  const original = check(frame)
  const wideText = check({ ...frame, footerTop: 540, text: { x: 8, y: 20, width: 987, height: 512 } })
  assert.ok(wideText.image.width < original.image.width)
  assert.ok(wideText.center[0] > original.center[0])
  const highFooter = check({ ...frame, footerTop: 410 })
  assert.ok(highFooter.image.height < original.image.height)
  close(highFooter.clearance, 8)
  const zoomed = check({ ...frame, zoom: 1.1 })
  close(zoomed.image.width, original.image.width * 1.1)
  close(zoomed.diameter, original.diameter)
  assert.deepEqual(check({ ...frame, zoom: 0.1 }), check({ ...frame, zoom: 0.75 }))
  assert.deepEqual(check({ ...frame, zoom: 10 }), check({ ...frame, zoom: 1.25 }))
})

test('触点没有可用区域时请求独立入口，无效尺寸或锚点不传播非有限值', () => {
  const frame = { ...reference, mode: 'full' } as const
  const blocked = fitScene({ ...frame, text: { x: 0, y: 0, width: 1600, height: 900 } })
  assert.equal(blocked.safe, false)
  assert.deepEqual(blocked.image, fitScene(frame).image)
  const small = fitScene({ ...frame, headerBottom: 400, footerTop: 420 })
  assert.equal(small.safe, false)
  assert.ok(small.clearance < 0)
  for (const change of [{ width: 0 }, { height: -2 }, { width: NaN }, { height: Infinity },
    { text: { x: NaN, y: 8, width: 600, height: 250 } },
    { anchor: [0, -0.1] as const }, { anchor: [NaN, 0] as const }]) {
    const result = fitScene({ ...frame, ...change })
    assert.equal(result.safe, false)
    assert.ok([...result.center, ...Object.values(result.image), result.diameter, result.clearance].every(Number.isFinite))
  }
})
