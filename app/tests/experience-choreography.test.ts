import test from 'node:test'
import assert from 'node:assert/strict'
import { phaseAt } from '../src/review/choreography.ts'
import { project, fitScene, type Point } from '../src/experience/layout.ts'

const anchor:Point=[.717,.854]
const contact:Point=[.730568,.779935]

test('月前拼刀只出现一次，持续长按保持姿势，提前松开不经过定格',()=>{
  assert.equal(phaseAt(0),'draw')
  assert.equal(phaseAt(1499),'approach')
  assert.equal(phaseAt(1500),'locked')
  assert.equal(phaseAt(4200),'locked')
  assert.equal(phaseAt(60000),'locked')
  assert.equal(phaseAt(700,0),'fall')
  assert.equal(phaseAt(700,489),'fall')
  assert.equal(phaseAt(700,490),'splash')
  assert.equal(phaseAt(4200,1910),'idle')
})

test('同一坐标系内的水面接触点和倒月随画幅移动，接触点在倒月上方',()=>{
  for(const mode of ['full','short','raw','detail'] as const){
    for (const [width,height] of [[960,600],[1600,900],[2560,1080],[390,844]]) {
      const {image,center}=fitScene({width,height,anchor,mode})
      const [x,y]=project(image,contact)
      assert.ok(x>0&&x<width&&y>0&&y<center[1])
      assert.ok(Math.abs((y-center[1])/image.height-(contact[1]-anchor[1]))<.000001)
    }
  }
})

test('竖屏把图放到文案上方，倒月、近景和上下栏均可同时操作',()=>{
  for(const width of [320,375,390,430,600]) {
    const top=115
    const y=top+width*.60
    for(const mode of ['full','short','detail'] as const) {
      const {safe,image,center,diameter}=fitScene({width,height:1024,anchor,mode,
        headerBottom:top,footerTop:930,text:{x:12,y,width:width-24,height:265}})
      assert.ok(safe)
      assert.ok(center[1]+diameter/2<=y-7.999)
      if (mode!=='detail') assert.equal(image.width,width)
    }
  }
})
