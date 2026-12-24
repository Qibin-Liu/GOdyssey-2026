import type { Point } from '../experience/layout.ts'
import type { SoundTuning, TrackData } from '../experience/sound.ts'

export type Drawing = {
  key: 'A' | 'B' | 'C' | 'custom', title: string, src: string, id: string, version: string,
  anchors: { moon: Point, tip: Point, splash: Point, strike: Point },
  bounds?: [number,number,number,number]
}
type Catalog = {
  scope:string, releaseEligible:boolean, taskId:string,
  gate:{schemaVersion:number,scope:string,releaseEligible:boolean,taskId:string,status:string},
  scenes: Drawing[], study: string, loop: string, mix: SoundTuning,
  cues: {
    contacts: [{point:Point,afterPressMs:number}], lockedMs:number, sourceVersion:string,
    fromPressMs: { draw: number, clash: [number], autoRelease: number },
    fromReleaseMs: { return: number, landing: number, clear: number }
  }
}
declare const localReview: Catalog | undefined
type InkDrawing = {
  version:string, plate:string,
  create(): {
    init(surface:(w:number,h:number)=>HTMLCanvasElement, plate:HTMLImageElement):void,
    draw(c:CanvasRenderingContext2D, at:number,back:number|null,phase:number,holding:boolean):void,
    contacts:number[], autoHold:number
  }
}
declare global {
  var localSound: TrackData | undefined
  var inkDrawing: InkDrawing | undefined
}

const allowedMixes: Record<string, SoundTuning> = {
  v07: { draw: { rate: 1, gain: .43 }, clash: { rate: 1, gain: .64 }, drop: { rate: 1.03, gain: .44 } },
  v06: { draw: { rate: .82, gain: .23 }, clash: { rate: .68, gain: .86 }, drop: { rate: 1.03, gain: .44 } }
}

function sameTuning(actual: SoundTuning | undefined, expected: SoundTuning) {
  if (!actual) return false
  for (const k of ['draw', 'clash', 'drop'] as const) {
    if (actual[k]?.rate !== expected[k].rate || actual[k]?.gain !== expected[k].gain) return false
  }
  return true
}

// 只接受这次独立试演经构建校验的三幅候选（默认 v07 清锋，支持 v06 整套回滚，禁止跨版本混配）。
function point(p:unknown):p is Point {
  return Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&n>=0&&n<=1)
}
function catalog(): Catalog | undefined {
  if (typeof localReview === 'undefined' || !localReview) return
  const r=localReview
  const g=r.gate,c=r.cues
  const version = c?.sourceVersion
  if ((version!=='v07' && version!=='v06') || r.taskId!=='ink-rain.hero.'+version) return
  if (!sameTuning(r.mix, allowedMixes[version])) return
  if (g?.schemaVersion!==1 || g.scope!=='review' || g.taskId!=='ink-rain.hero.v01' ||
      g.status!=='passed' || g.releaseEligible!==false || r.scope!=='local-experience' ||
      r.releaseEligible!==false ||
      r.study!=='./review/blades.webp' || r.loop!=='./review/rain-loop.mp4' ||
      !Array.isArray(r.scenes) || r.scenes.length!==3) return
  if (!Array.isArray(c?.contacts)||c.contacts.length!==1||!point(c.contacts[0]?.point)||
      c.contacts[0].afterPressMs!==1500||c.fromPressMs?.draw!==20||
      !Array.isArray(c.fromPressMs.clash)||c.fromPressMs.clash.length!==1||c.fromPressMs.clash[0]!==1500||
      c.fromPressMs.autoRelease!==4200||c.lockedMs!==2700||
      c.fromReleaseMs?.landing!==490||c.fromReleaseMs.return!==410||c.fromReleaseMs.clear!==1910) return
  for (let i=0;i<3;i++) {
    const item=r.scenes[i], key='ABC'[i]
    if (item?.key!==key || item.src!=='./review/'+key+'.webp' || item.id!=='theme.ink-rain.background.'+key.toLowerCase() ||
      typeof item.title!=='string'||typeof item.version!=='string'||!item.anchors ||
      ![item.anchors.moon,item.anchors.tip,item.anchors.strike,item.anchors.splash].every(point)) return
  }
  if(r.scenes[1].anchors.strike.join()!==c.contacts[0].point.join()) return
  return r
}
export const review = catalog()

function lazy<T>(file:'./review/sound.js'|'./review/drawing.js',value:()=>T|undefined) {
  let pending:Promise<T>|undefined
  return async ()=>{
    if(!review) throw new Error('no exhibit')
    const loaded=value()
    if(loaded) return loaded
    if(!pending) pending=new Promise<T>((resolve,reject)=>{
      const script=document.createElement('script')
      script.src=file
      script.onload=()=>{
        script.remove()
        const ready=value()
        if(ready) resolve(ready)
        else reject(new Error('incomplete media'))
      }
      script.onerror=()=>{ script.remove();reject(new Error('missing media')) }
      document.head.append(script)
    }).finally(()=>{pending=undefined})
    return pending
  }
}
export const requestAudio=lazy('./review/sound.js',()=>globalThis.localSound)
export const requestDrawing=lazy('./review/drawing.js',()=>globalThis.inkDrawing)
