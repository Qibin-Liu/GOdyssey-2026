import { test } from 'node:test'
import assert from 'node:assert/strict'
import { topics } from '../src/topics.ts'
import { stageBox } from '../src/topics/geometry.ts'
import { project } from '../src/experience/layout.ts'

test('场景保持等比，分栏右侧完整容纳插画，窄窗按钮独立，纯画面回到整张图', () => {
  for (const [w,h] of [[320,568],[390,844],[690,400],[900,720],[901,640],[960,600],[1920,1080],[3440,1440]]) {
    const body = { x:w*.035, y:h*.2, width:w*.93, height:h*.5 }
    for (const stage of topics) {
      for (const raw of [true, false]) {
        const { image, anchor, separate } = stageBox(stage.layout,raw,w,h,body,stage.touch?.anchor)
        assert.ok(Math.abs(image.width/image.height - 16/9)<1e-9)
        assert.ok(image.x>=-1e-8 && image.x+image.width<=w+1e-8)
        if (raw) {
          assert.ok(image.y>=-1e-8 && image.y+image.height<=h+1e-8)
          assert.ok(Math.abs(image.x*2 + image.width - w)<1e-8)
        }
        if (!stage.touch) { assert.equal(anchor,undefined); continue }
        if (!raw && w<=900) assert.equal(separate,true)
        if (!raw && w>900) {
          const rightEdge = (stage.layout.safeArea.x + stage.layout.safeArea.width) * w
          if (stage.layout.mode === 'split') {
            assert.ok(image.x>w*.35 && image.y>=body.y && image.y+image.height<=body.y+body.height)
          } else {
            assert.ok(image.y>=-1e-8 && image.y+image.height<=body.y+body.height)
          }
          assert.ok(anchor && anchor[0] > rightEdge)
        }
        if (anchor) assert.deepEqual(anchor, project(image, stage.touch.anchor))
      }
    }
  }
})

test('分栏区域收缩后让交互退到独立控件，不把换台按钮压在报告上', () => {
  const radio = topics[10]
  const layout = stageBox(radio.layout,false,1200,400,{x:42,y:140,width:1116,height:90},radio.touch!.anchor)
  assert.equal(layout.separate,true)
  assert.equal(layout.anchor,undefined)
})
