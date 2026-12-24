import { useLayoutEffect, useState } from 'preact/hooks'
import { requestDrawing, review } from './catalog.ts'

type Surface=CanvasRenderingContext2D
type Engine = {
  url:string,
  draw:(ctx:Surface,held:number,after:number|undefined,phase:number)=>void
}
function makeSurface(width:number,height:number) {
  const canvas=document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  return canvas
}

// file: 的邻接文件不能直接用于读取画布像素。只解码构建时锁定的无刃底图，
// 用当前窗口的临时对象地址初始化水纹与人物。没有磁盘读取 API、网络或持久化。
export function useDuel(active:boolean) {
  const [engine,ready]=useState<Engine>()
  const [failed,fail]=useState(false)
  useLayoutEffect(()=>{
    ready(undefined)
    fail(false)
    if(!active) return
    let closed=false,url=''
    async function init() {
      const source=await requestDrawing()
      if(closed) return
      if(!review || source.version!==review.cues.sourceVersion) throw new Error('wrong choreography')
      const raw=atob(source.plate)
      const bytes=new Uint8Array(raw.length)
      for(let i=0;i<bytes.length;i++) bytes[i]=raw.charCodeAt(i)
      const image=new Image()
      url=URL.createObjectURL(new Blob([bytes],{type:'image/webp'}))
      image.src=url
      await image.decode()
      if(closed) return
      if(image.naturalWidth!==2560||image.naturalHeight!==1440) throw new Error('wrong plate')
      const actors=source.create()
      if(actors.contacts.length!==1 || actors.contacts[0]!==1.48 || actors.autoHold!==4.18) throw new Error('wrong beats')
      actors.init(makeSurface,image)
      ready({
        url,
        draw(ctx,held,after,phase) {
          ctx.save()
          try {
            ctx.scale(1600/2720,900/1530)
            actors.draw(ctx,Math.max(0,held-20)/1000,after===undefined?null:after/1000,
              phase,after===undefined && held>=20)
          } finally { ctx.restore() }
        }
      })
    }
    void init().catch(()=>{ if(!closed) fail(true) })
    return ()=>{ closed=true; if(url) URL.revokeObjectURL(url) }
  },[active])
  return {engine:active?engine:undefined, failed:active&&failed, reject:()=>{ready(undefined);fail(true)}}
}
