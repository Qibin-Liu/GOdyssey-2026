import type { Point } from '../experience/layout.ts'
import type { TrackData } from '../experience/sound.ts'

export type Drawing = {
  key: 'A' | 'B' | 'C' | 'custom', title: string, src: string, id: string, version: string,
  anchors: { moon: Point, tip: Point, splash: Point, strike: Point },
  bounds?: [number,number,number,number]
}
type Catalog = {
  scope:string, releaseEligible:boolean, taskId:string,
  gate:{schemaVersion:number,scope:string,releaseEligible:boolean,taskId:string,status:string},
  scenes: Drawing[], study: string, loop: string,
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

// 只接受这次独立试演经构建校验的三幅候选。页面不查找其他目录。
function point(p:unknown):p is Point {
  return Array.isArray(p)&&p.length===2&&p.every(n=>Number.isFinite(n)&&n>=0&&n<=1)
}
function catalog(): Catalog | undefined {
  if (typeof localReview === 'undefined' || !localReview) return
  const r=localReview
  const g=r.gate,c=r.cues
  if (g?.schemaVersion!==1 || g.scope!=='review' || g.taskId!=='ink-rain.hero.v01' ||
      g.status!=='passed' || g.releaseEligible!==false || r.scope!=='local-experience' ||
      r.releaseEligible!==false || r.taskId!=='ink-rain.hero.v06' ||
      r.study!=='./review/blades.webp' || r.loop!=='./review/rain-loop.mp4' ||
      !Array.isArray(r.scenes) || r.scenes.length!==3) return
  if (!Array.isArray(c?.contacts)||c.contacts.length!==1||!point(c.contacts[0]?.point)||
      c.sourceVersion!=='v06'||c.contacts[0].afterPressMs!==1500||c.fromPressMs?.draw!==20||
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
