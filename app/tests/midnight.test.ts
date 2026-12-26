import assert from 'node:assert/strict'
import test from 'node:test'
import { topics, type StageDish } from '../src/topics.ts'
import { stageBeats } from '../src/topics/stage-beats.ts'
import { stageArt, Element } from './stage-art.ts'

const dishes = topics.find(stage => stage.id==='twelve-chimes')!.touch!.dishes!

async function mount() {
  const {plate,chimeAt}=await stageArt()
  const root = new Element('http://www.w3.org/1999/xhtml','div')
  return { chimeAt, root, select(active?:StageDish, strike=1, motion=true) {
    const original = Object.getOwnPropertyDescriptor(globalThis,'document')
    Object.defineProperty(globalThis,'document',{ configurable:true,value:{
      createElementNS: (ns:string,name:string) => new Element(ns,name)
    } })
    try { plate(root,active,strike,motion) }
    finally {
      if (original) Object.defineProperty(globalThis,'document',original)
      else Reflect.deleteProperty(globalThis,'document')
    }
  }}
}

test('十二钟点与小食按钮共用画面坐标，每一刻都有独立的局部图案',async () => {
  const { select,root,chimeAt }=await mount()
  const details = new Set<string>()
  assert.equal(dishes.length,12)
  for (const [i,dish] of dishes.entries()) {
    const { x,y,radius,sector } = chimeAt(dish)
    assert.ok(radius>287 && radius<312)
    assert.ok(Math.abs(((sector+360)%360 - ((i+1)*30)%360 + 540)%360 - 180)<3)
    select(dish)
    const current = root.all().find(el=>el.attrs.get('data-chime')===dish.month)!
    assert.equal(current.firstChild.attrs.get('transform'),`translate(${x} ${y})`)
    assert.equal(current.byClass('chime-fire').length,dish.month==='12' ? 12 : 0)
    assert.equal(current.byClass('chime-trail').length,2)
    details.add(current.firstChild.all().map(e=>e.attrs.get('d') || e.attrs.get('class')).join('|'))
  }
  assert.equal(details.size,12)
})

test('十二点两处烟花落在两声拟音上。重敲只替换当前钟点，减动与跳过撤掉余焰',async () => {
  const { select,root }=await mount()
  const hit = () => root.all().find(el=>el.attrs.has('data-chime'))
  const dish=dishes[11]
  select(dish)
  const first = hit(), wick = root.byClass('candle-wick')[0]
  assert.ok(wick && first)
  const { tap,light,center,fireworks } = stageBeats.chimes
  assert.equal(first.style['--plate-tap'],tap+'ms')
  assert.equal(first.style['--plate-light'],light+'ms')
  assert.equal(first.style['--plate-travel'],(center-light)+'ms')
  assert.deepEqual(root.byClass('chime-bloom').map(el=>el.style.animationDelay),fireworks.map(ms=>ms+'ms'))
  select(dish,2)
  assert.notEqual(hit(),first)
  assert.equal(root.byClass('candle-wick')[0],wick)
  assert.equal(root.byClass('chime-fire').length,12)
  select(dish,2,false)
  assert.ok(hit())
  assert.equal(root.byClass('chime-motion').length,0)
  assert.equal(root.byClass('candle-wick').length,0)
  select(dish,2,true)
  assert.equal(root.byClass('chime-fire').length,0)
  select(dish,3,true)
  assert.equal(root.byClass('chime-fire').length,12)
  select()
  assert.equal(hit(),undefined)
  assert.equal(root.byClass('chime-fire').length,0)
  assert.equal(root.byClass('candle-wick').length,3)
})
