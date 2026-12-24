import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { attachHold } from '../experience/input.ts'
import type { Rect, SceneLayout, ViewMode } from '../experience/layout.ts'
import type { SoundStage } from '../experience/sound.ts'
import { review, type Drawing } from './catalog.ts'
import { paintAction, paintWeather, phaseAt } from './choreography.ts'
import { useDuel } from './duel.ts'

export function bounds(box:Rect) {
  return { left:box.x, top:box.y, width:box.width, height:box.height }
}

type Props = {
  card:Drawing, layout:SceneLayout, mode:ViewMode, enabled:boolean,
  sound:SoundStage, guides:boolean, changed:(phase:string)=>void,
  sample:{current:(()=>void)|null}, available:(ready:boolean)=>void
}

export function InkStage({card,layout,mode,enabled,sound,guides,changed,sample,available}:Props) {
  const field=useRef<HTMLDivElement>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  const button=useRef<HTMLButtonElement>(null)
  const plate=useRef<HTMLImageElement>(null)
  const player=useRef<HTMLVideoElement>(null)
  const [missing,fail]=useState(false)
  const [noVideo,noLoop]=useState(false)
  const main=card.key==='B', test=card.key==='custom'
  const drawing=useDuel(main&&enabled&&!missing)
  const [loaded,paintable]=useState('')
  const waiting=main&&enabled&&!missing&&!drawing.failed&&(!drawing.engine||drawing.engine.url!==loaded)
  const renderer=useRef(drawing)
  renderer.current=drawing
  const raw=mode==='raw', closeup=mode==='detail'
  const {image,center,diameter,safe}=layout

  useLayoutEffect(()=>{
    if (!canvas.current || !enabled || missing || test) return
    const art=canvas.current
    const dpr=Math.min(window.devicePixelRatio||1,2,2560/Math.max(1,image.width))
    art.width=Math.max(1,Math.round(image.width*dpr))
    art.height=Math.max(1,Math.round(image.height*dpr))
    art.getContext('2d')?.setTransform(art.width/1600,0,0,art.height/900,0,0)
  },[image.width,image.height,enabled,missing,test])

  useLayoutEffect(()=>{
    const holder=field.current!, target=button.current, surface=canvas.current
    const video=player.current
    const ctx=enabled && !missing && !test ? surface?.getContext('2d') : null
    const usingVideo=!!video && !!ctx && !noVideo
    let phase='', down:number|undefined, up:number|undefined, playing=false, disposed=false
    let raf=0, last=0, cleanup=0, automatic=false, rainPhase=0
    const cue=(value:string)=>{
      if (phase===value) return
      phase=value
      changed(value)
      if(target) target.dataset.phase=value
    }
    const showVideo=()=>{
      if (!usingVideo || disposed || document.hidden || down!==undefined) return
      video.muted=true
      void video.play().catch(e=>{
        if (!disposed && e.name!=='AbortError') noLoop(true)
      })
    }
    function videoReady() {
      if (!disposed && usingVideo && down===undefined) {
        playing=true
        holder.dataset.loop='on'
        ctx?.clearRect(0,0,1600,900)
      }
    }
    function idle() {
      automatic=false
      window.clearTimeout(cleanup)
      down=undefined;up=undefined
      delete holder.dataset.duel
      ctx?.clearRect(0,0,1600,900)
      cue('idle')
      showVideo()
    }
    function cancel() {
      sound.cancel()
      idle()
    }
    function queue() {
      if (!raf && ctx && !disposed && !document.hidden) raf=requestAnimationFrame(frame)
    }
    function frame(now:number) {
      raf=0
      if (disposed || !ctx || document.hidden || (playing && down===undefined)) return
      // 闲时雨丝限制在 24 fps。按住时按显示器帧率取样音频时钟。
      if (down===undefined && now-last<41) { queue(); return }
      last=now
      const at=sound.nowMs
      ctx.clearRect(0,0,1600,900)
      if (down!==undefined) {
        if(automatic && up===undefined && at-down>=review!.cues.fromPressMs.autoRelease) gesture.release()
        const held=(up??at)-down
        const after=up===undefined ? undefined : at-up
        const moment=phaseAt(held,after)
        if (moment==='idle') idle()
        else {
          cue(moment)
          const current=renderer.current
          if (holder.dataset.duel==='plate' && current.engine) {
            try { current.engine.draw(ctx,held,after,((rainPhase+at-down)%8000)/8000) }
            catch { holder.dataset.duel='light';current.reject() }
          } else {
            paintWeather(ctx,now)
            paintAction(ctx,card,held,after)
          }
        }
      } else if (!playing) paintWeather(ctx,now)
      if (!playing || down!==undefined) queue()
    }
    video?.addEventListener('playing',videoReady)
    const gesture={
      press() {
        if (automatic) { automatic=false;sound.cancel() }
        window.clearTimeout(cleanup)
        up=undefined
        down=sound.nowMs
        cue('draw')
        sound.press()
        if (ctx) {
          rainPhase=usingVideo ? video.currentTime*1000 : down%8000
          if (usingVideo) {
            playing=false
            delete holder.dataset.loop
            video.pause()
          }
          const ready = renderer.current.engine && plate.current?.complete && plate.current.naturalWidth
          holder.dataset.duel=main && ready ? 'plate':'light'
          queue()
        }
      },
      release() {
        if (down===undefined) return
        up=sound.nowMs
        sound.release()
        cue('fall')
        if (!ctx) cleanup=window.setTimeout(idle,600)
        else queue()
      }, cancel
    }
    const off=target ? attachHold(target,gesture) : undefined
    // 单次示范和实际长按共用时钟与清理逻辑，手动按下可随时接管。
    if (ctx && target && !waiting) sample.current=()=>{
      if (document.hidden) return
      if (down!==undefined) { cancel();return }
      gesture.press()
      automatic=true
    }
    available(!!sample.current)
    const lost=()=>{ if (down!==undefined) cancel() }
    const hide=()=>{
      if (document.hidden) {
        cancelAnimationFrame(raf);raf=0
        lost()
        video?.pause();playing=false;delete holder.dataset.loop
      } else { showVideo();queue() }
    }
    const escape=(e:KeyboardEvent)=>{
      if (e.key==='Escape' && down!==undefined) {
        e.preventDefault()
        lost()
      }
    }
    document.addEventListener('visibilitychange',hide)
    document.addEventListener('keydown',escape)
    window.addEventListener('blur',lost)
    if (target) target.dataset.phase='idle'
    showVideo()
    queue()
    return ()=>{
      disposed=true
      sample.current=null
      available(false)
      off?.()
      window.clearTimeout(cleanup)
      sound.cancel()
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange',hide)
      document.removeEventListener('keydown',escape)
      window.removeEventListener('blur',lost)
      video?.removeEventListener('playing',videoReady)
      video?.pause()
      delete holder.dataset.loop;delete holder.dataset.duel
      ctx?.clearRect(0,0,1600,900)
      changed('idle')
    }
  },[card,enabled,mode,sound,missing,noVideo,main,test,changed,safe,sample,available,waiting])

  return <>
    <div class="ink-art" ref={field} aria-hidden="true" data-rig={drawing.engine?'ready':drawing.failed?'fallback':undefined}>
      {!missing && <>
        {!raw && <img class="ink-bleed" src={card.src} alt="" />}
        <div class="ink-image" style={bounds(image)}>
          <img class="ink-still" src={card.src} alt="" onError={()=>fail(true)} />
          {main && enabled && <>
            {drawing.engine && <img class="ink-plate" ref={plate} src={drawing.engine.url} alt=""
              onLoad={e=>paintable(e.currentTarget.src)} onError={drawing.reject} />}
            {!noVideo && <video ref={player} class="ink-loop" muted loop playsInline disablePictureInPicture
              src={review!.loop} onError={()=>noLoop(true)}/>}
          </>}
          {enabled && !test && <canvas ref={canvas}/>}
          {guides && <div class="guide-edge"></div>}
        </div>
      </>}
    </div>
    {drawing.failed && <p class="media-fallback" role="status">水中人影暂不可用，保留静帧与触点。</p>}
    {missing ? <p class="media-fallback" role="status">画面暂不可用，请切换构图。</p> :
      <button type="button" ref={button} aria-label={test?'测试触点':'按住倒月'} aria-keyshortcuts="Space Enter"
        class={safe?'ink-target':'ink-proxy'} disabled={waiting}
        style={safe?{left:center[0],top:center[1],width:diameter,height:diameter}:undefined}>
        {safe?<span aria-hidden="true">{raw || closeup ? '' : test ? '测试触点' : waiting?'载入':'按住'}</span>:test?'测试触点':'按住倒月'}
      </button>}
  </>
}
