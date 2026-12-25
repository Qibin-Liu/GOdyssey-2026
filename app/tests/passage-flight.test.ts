import assert from 'node:assert/strict'
import test from 'node:test'
import { filmFlight } from '../src/experience/passage.ts'

type Box = { x: number, y: number, width: number, height: number }

// 将首帧的缩放、位移和四边裁切重新投影到视口。返回使用完全相同的末帧。
function projectedFrame(frame: Box, stage: Box, viewport: Box) {
  const pose = filmFlight(frame, stage, viewport)
  assert.ok(pose)
  const { scale, x, y, inset: [top, right, bottom, left] } = pose
  return [
    stage.x + (stage.width - stage.width * scale) / 2 + x + left * scale,
    stage.y + (stage.height - stage.height * scale) / 2 + y + top * scale,
    (stage.width - left - right) * scale,
    (stage.height - top - bottom) * scale
  ]
}

test('展开和归位对齐被卷轴裁切后的可见部分，保持整张插画的比例和裁切中心', () => {
  const viewport = { x: 20, y: 660, width: 1160, height: 110 }
  const frames = [
    { x: -36, y: 670, width: 140, height: 80 },
    { x: 630.5, y: 660, width: 200, height: 73 },
    { x: 1090, y: 650, width: 185, height: 75 },
    { x: 40, y: 692, width: 90, height: 122 }
  ]
  for (const stage of [
    { x: 368, y: 0, width: 912, height: 513 },
    { x: 755.5, y: 134.7, width: 500, height: 281.25 },
    { x: 0, y: 120, width: 375, height: 211 }
  ]) {
    const projected = frames.map(frame => projectedFrame(frame, stage, viewport)
      .map(n => Math.round(n * 100) / 100))
    assert.deepEqual(projected, [
      [20, 670, 84, 80],
      [630.5, 660, 200, 73],
      [1090, 660, 90, 65],
      [40, 692, 90, 78]
    ])
  }
})

test('胶片不可见、位于首尾边界外或画框尚无尺寸时退回柔和切换', () => {
  const frame = { x: 84, y: 650, width: 128, height: 72 }
  const stage = { x: 0, y: 0, width: 1280, height: 720 }
  for (const patch of [{ x: 212 }, { y: 722 }, { x: -44 }, { y: 578 }, { x: NaN }, { width: Infinity }, { width: 0 }]) {
    assert.equal(filmFlight(frame, stage, { ...frame, ...patch }), undefined)
  }
  assert.equal(filmFlight(frame, { ...stage, height: 0 }, stage), undefined)
})
