import assert from 'node:assert/strict'
import test from 'node:test'
import type { Point } from '../src/experience/layout.ts'
import { actorAt, beats, cameraAt, contact, duelTimeline, moon, phaseAt, reflected, splash, threadAt, world } from '../src/topics/duel-pose.ts'
import { paintDuel } from '../src/topics/duel-water.ts'
import { stageArt, Element } from './stage-art.ts'

test('十月单次激活按动作时钟在 1500 毫秒碰刃，停住后落穗，回波后清场', () => {
  const before = [0,1040,beats.clash,beats.hold,beats.drop,beats.end]
  const expected = ['draw','approach','locked','fall','splash','idle']
  assert.deepEqual(before.map(phaseAt),expected)
  assert.deepEqual(before.map(ms => phaseAt(ms-1)),['idle',...expected.slice(0,-1)])
  assert.equal(beats.clash,1500)
  assert.equal(beats.drop-beats.hold,490)
  assert.equal(beats.end-beats.drop,1420)
  assert.equal(phaseAt(beats.end+1e6),'idle')
  assert.equal(phaseAt(0),'draw')
})

test('声画同源，静音接续，冷启动和音频停滞时不倒放、不无限等候', () => {
  const muted = duelTimeline()
  assert.deepEqual([0, 540, 1500, 3960].map(muted), [0, 540, 1500, 3960])
  let audio: number | undefined
  const progress = duelTimeline(() => audio)
  assert.equal(progress(90), 90)
  audio = 60
  assert.equal(progress(100), 90)
  audio = 1420
  assert.equal(progress(1505), 1420)
  audio = 1500
  assert.equal(progress(1585), 1500)
  audio = undefined
  assert.equal(progress(1670), 1585)
  assert.equal(progress(2100), 2015)
  audio = 0
  const blocked = duelTimeline(() => audio)
  assert.equal(blocked(0), 0)
  assert.equal(blocked(140), 0)
  assert.ok(blocked(200) > 0)
  assert.ok(blocked(4600) >= beats.end)
  const slow = duelTimeline(() => audio)
  for (let wall = 0; wall <= 4600; wall += 100) {
    audio = wall / 2
    const t = slow(wall)
    assert.ok(t >= wall - 500 && t <= wall)
  }
})

test('两把刀以各自的真刃相抵，姿势、发束和腕部停在同一帧', () => {
  const uv = contact.map((v,i) => +(v/world[i]).toFixed(6))
  assert.deepEqual(uv,[.730568,.779935])
  assert.ok(contact[1] < moon[1])
  const dist = (a: Point, b: Point) => Math.hypot(a[0]-b[0],a[1]-b[1])
  for (const side of [0,1] as const) {
    const o = actorAt(beats.clash,side)
    const grip = reflected(o.grip,side), tip = reflected(o.tip,side)
    assert.ok(Math.abs(dist(grip,contact)+dist(contact,tip)-o.length) < 1e-8)
    assert.ok(dist(grip,contact) > 25 && dist(contact,tip) > 25)
    assert.deepEqual(actorAt(beats.hold-1,side),o)
    assert.notDeepEqual(actorAt(beats.clash-1,side),o)
    assert.ok(dist(actorAt(beats.draw,side).grip,actorAt(1240,side).grip)>140)
  }
})

test('整段推镜中双刃不出画，倒月和伞穗的落点互相独立', () => {
  const uv = (p: Point) => p.map((v,i) => +(v/world[i]).toFixed(6))
  assert.deepEqual(uv(moon),[.717,.854])
  assert.deepEqual(uv(threadAt(beats.hold)),[.829,.327])
  assert.deepEqual(uv(threadAt(beats.drop)),[.808,.805])
  assert.deepEqual(threadAt(beats.end),splash)
  assert.ok(threadAt((beats.hold+beats.drop)/2)[1] < (threadAt(beats.hold)[1]+splash[1])/2)
  assert.equal(cameraAt(0),1)
  assert.equal(cameraAt(beats.clash),cameraAt(beats.hold))
  assert.equal(cameraAt(beats.end),1)
  for (let t=0; t<=beats.drop; t+=5) {
    for (const side of [0,1] as const) {
      const tip=reflected(actorAt(t,side).tip,side)
      tip.forEach((v,i) => {
        const camera = contact[i] + cameraAt(t)*(v-contact[i])
        assert.ok(camera>0 && camera<world[i])
      })
    }
  }
})

test('无底图时各关键帧可独立重画，坐标有效，画布状态不泄漏到下一帧', () => {
  function render(t: number) {
    let depth=0, ops=0, sum=0
    const g = new Proxy({ globalAlpha: 1 }, {
      get(target, prop) {
        if (prop in target) return Reflect.get(target,prop)
        return (...args: unknown[]) => {
          for (const n of args) if (typeof n === 'number') {
            assert.ok(Number.isFinite(n))
            sum+=n
          }
          if (prop === 'save') depth++
          if (prop === 'restore') assert.ok(--depth>=0)
          ops++
          return { addColorStop() {} }
        }
      }
    }) as CanvasRenderingContext2D
    paintDuel(g,t)
    assert.equal(depth,0)
    assert.ok(ops>100)
    return [ops,sum]
  }
  for (const t of [0,beats.draw,610,1190,1411,beats.clash,beats.hold,2300,beats.drop,2880,beats.end-1]) {
    assert.deepEqual(render(t),render(t))
  }
})

test('无声模拟宿主中按下、重播、减动、隐藏与移除均只保留当次画面',async t => {
  const { duel,close } = await stageArt()
  let clock=0, ticket=0, decoded=false, contexts=0
  const requests=new Map<number,FrameRequestCallback>()
  const schedule=(fn:FrameRequestCallback) => { requests.set(++ticket,fn);return ticket }
  const advance=(ms:number) => {
    clock+=ms
    const callbacks=[...requests.values()]
    requests.clear()
    callbacks.forEach(fn=>fn(clock))
  }
  class Canvas extends Element {
    getContext() {
      contexts++
      return new Proxy({globalAlpha:1,canvas:this},{
        get(target,prop) {
          return prop in target ? Reflect.get(target,prop) : () => ({addColorStop() {}})
        }
      })
    }
  }
  const scene = Object.assign(new EventTarget(),{
    hidden:false,createElementNS:(ns:string,name:string) => new Canvas(ns,name),
    createElement:(name:string)=>new Canvas('',name)
  })
  const view = Object.assign(new EventTarget(),{
    requestIdleCallback:schedule,cancelIdleCallback:(id:number)=>requests.delete(id)
  })
  const root = new Element('http://www.w3.org/1999/xhtml','div')
  for (const [key,value] of Object.entries({
    window:view,document:scene,devicePixelRatio:1,performance:{ now:()=>clock },
    requestAnimationFrame:schedule,cancelAnimationFrame:(id:number)=>requests.delete(id),
    Image: class {
      get complete(){ return decoded }
      naturalWidth=2560
      naturalHeight=1440
      async decode(){}
    }
  })) {
    const original=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{configurable:true,value})
    t.after(()=>{
      if (original) Object.defineProperty(globalThis,key,original)
      else Reflect.deleteProperty(globalThis,key)
    })
  }
  duel(root,false,0,true)
  advance(160)
  assert.equal(requests.size,0)
  const warmed=contexts
  duel(root,true,1,true)
  let canvas = root.firstChild
  assert.equal(canvas.dataset.phase,'draw')
  advance(135)
  assert.equal(contexts,warmed)
  assert.equal(canvas.style.opacity,'0')
  advance(115)
  assert.equal(contexts,warmed+1)
  assert.equal(canvas.dataset.plate,'fallback')
  decoded=true
  advance(1250)
  assert.equal(canvas.dataset.plate,'ready')
  assert.equal(canvas.dataset.phase,'locked')
  const late = [...requests.values()][0]
  duel(root,true,2,true)
  advance(300)
  late(clock)
  assert.equal(canvas.dataset.phase,'draw')
  assert.equal(canvas.style.opacity,'1')
  assert.equal(requests.size,1)
  advance(beats.end-300)
  assert.equal(canvas.dataset.phase,'idle')
  assert.equal(requests.size,0)
  duel(root,true,3,false)
  assert.equal(canvas.dataset.phase,'still')
  assert.equal(requests.size,0)
  duel(root,true,3,true)
  assert.equal(canvas.dataset.phase,'still')
  duel(root,true,4,true)
  advance(245)
  scene.hidden=true
  scene.dispatchEvent(new Event('visibilitychange'))
  assert.equal(canvas.dataset.phase,'idle')
  assert.equal(canvas.style.opacity,'0')
  assert.equal(requests.size,0)
  scene.hidden=false
  duel(root,false,4,true)
  assert.equal(root.childNodes.length,0)
  let sample: number | undefined = beats.clash-100
  duel(root,true,5,true,() => sample)
  canvas = root.firstChild
  advance(beats.clash)
  assert.equal(canvas.dataset.phase,'approach')
  sample = beats.clash
  advance(100)
  assert.equal(canvas.dataset.phase,'locked')
  sample = beats.drop - 1
  advance(1040)
  assert.equal(canvas.dataset.phase,'fall')
  sample = undefined
  advance(16)
  assert.equal(canvas.dataset.phase,'splash')
  assert.equal(requests.size,1)
  close(root)
  assert.equal(requests.size,0)
})
