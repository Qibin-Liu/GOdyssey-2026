import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import { attachHold } from './input.ts'
import { SoundStage } from './sound.ts'
import type { Skin } from '../theme.ts'

const touches = {
  ruins: { x: .518, y: .194, action: '按住月亮', feedback: '潮汐回响', cue: 'water' },
  field: { x: .852, y: .325, action: '按住风筝', feedback: '风过原野', cue: 'wind' }
} as const

export function useChimes(kind: Skin | undefined) {
  const [stage] = useState(() => new SoundStage({}))
  const [enabled, set] = useState(false)
  const [failed, warn] = useState(false)
  const generation = useRef(0)
  useLayoutEffect(() => {
    const stop = () => { generation.current++; stage.stop(); set(false) }
    const hide = () => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', stop)
    return () => {
      generation.current++
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', stop)
      stage.dispose()
    }
  }, [stage])
  useLayoutEffect(() => { generation.current++; stage.stop(); warn(false) }, [kind, stage])
  function cue() {
    if (!kind) return
    const id = ++generation.current
    void stage.cue(touches[kind].cue).then(ok => {
      if (!ok && id === generation.current) { set(false); warn(true) }
    })
  }
  function toggle() {
    warn(false)
    stage.setMuted(enabled)
    if (enabled) { generation.current++; stage.stop() }
    else cue()
    set(!enabled)
  }
  return { cue: () => { if (enabled) cue() }, enabled, failed, toggle }
}

export function ChimeToggle({ sound }: { sound: ReturnType<typeof useChimes> }) {
  const label = sound.failed ? '音效未能播放，点此重试' : sound.enabled ? '关闭触点音效' : '开启触点音效'
  return <button class="round motion" aria-label={label} aria-pressed={sound.enabled} title={label}
    onClick={sound.toggle}>{sound.failed ? '!' : <Icon name={sound.enabled ? 'volume' : 'quiet'} />}</button>
}

type Anchor = {x:number,y:number,w:number,h:number}
const range = (x:number) => Math.min(1, Math.max(0, x))

function trace(ctx: CanvasRenderingContext2D, a: Anchor, age: number, fade: number, sea: boolean) {
  const { x,y,w,h } = a
  ctx.save()
  ctx.translate(x,y)
  ctx.scale(w/1280,h/720)
  ctx.globalCompositeOperation = sea ? 'lighter' : 'source-over'
  ctx.lineCap = 'round'
  const halo = ctx.createRadialGradient(0,0,4,0,0,110)
  halo.addColorStop(0, sea ? '#98e1ff80' : '#fff9dcce')
  halo.addColorStop(1,'#ffffff00')
  ctx.globalAlpha = fade * range(age/180)
  ctx.fillStyle = halo
  ctx.fillRect(-110,-110,220,220)
  if (sea) {
    // 月色落向海面，远处的涟漪因透视压成椭圆。
    const light = ctx.createLinearGradient(0,0,0,420)
    light.addColorStop(0,'#8cd9fd10')
    light.addColorStop(.72,'#5ecbff2a')
    light.addColorStop(1,'#b9f9f400')
    ctx.fillStyle = light
    ctx.beginPath(); ctx.moveTo(-12,8); ctx.lineTo(15,8); ctx.lineTo(210,414); ctx.lineTo(36,414); ctx.fill()
    for (let i=0;i<6;i++) {
      const k = (age-170*i)/1470
      if (k < 0) break
      const t = k%1
      ctx.globalAlpha = fade * Math.sin(t*Math.PI)*.74
      ctx.strokeStyle = '#7ff3ed'
      ctx.lineWidth = 1.75-t
      ctx.beginPath(); ctx.ellipse(180,411,14+152*t,3+14*t,.018,0,2*Math.PI); ctx.stroke()
    }
    for (let i=0;i<42;i++) {
      const t = ((age/2800 + i*.365)%1)
      ctx.globalAlpha = range(age/420)*fade*Math.sin(t*Math.PI)*.7
      ctx.beginPath()
      ctx.arc(180 - 135*t + 126*Math.sin(i*71+t*.74), 415-t*346, 1+(i%8)*.24,0,Math.PI*2)
      ctx.fillStyle = '#a2e5fd'; ctx.fill()
    }
  } else {
    // 风线向右上方推进，麦穗在同一股风里先扬起，再落回地面。
    for (let i=0;i<5;i++) {
      const t = (age/2450+i*.26)%1
      ctx.globalAlpha = range(age/300)*fade*Math.sin(t*Math.PI)*.85
      ctx.strokeStyle = '#fff7d8'
      ctx.lineWidth = 1.5
      const u = t*820-690, v = 152-t*174+i*35
      ctx.beginPath(); ctx.moveTo(u,v); ctx.bezierCurveTo(u+90,v-74,u+170,v+15,u+278,v-91); ctx.stroke()
    }
    for (let i=0;i<32;i++) {
      const t = (age/(2500+i%4*230)+i*.264)%1
      ctx.globalAlpha = range(age/280)*fade*Math.sin(t*Math.PI)
      const w = i%5+3
      ctx.fillStyle = i%3 ? '#f8ce69' : '#fffbeb'
      ctx.beginPath()
      ctx.ellipse(-545+800*t,318-i%8*15-270*Math.sin(t*2.32)+Math.sin(t*18+i)*15,
        w,1.5, t*6+i,0,Math.PI*2); ctx.fill()
    }
  }
  ctx.restore()
}

export function SceneTouch({ kind, motion, quiet, cue, pause }: {
  kind:Skin, motion:boolean, quiet:boolean, cue:()=>void, pause:()=>void
}) {
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const surface = useRef<HTMLCanvasElement>(null)
  const latest = useRef({cue,pause})
  latest.current = {cue,pause}
  const [touching, setTouching] = useState(false)
  const point = touches[kind]
  useLayoutEffect(() => {
    const el = root.current!, target = button.current!, canvas = surface.current!
    const img = el.parentElement!.querySelector<HTMLImageElement>('.art img')
    if (!img) { target.hidden = true; return }
    const ctx = canvas.getContext('2d')
    let anchor: Anchor
    let start = 0, finish = 0, frame = 0, clearing = 0
    function update() {
      const size = el.getBoundingClientRect(), box = img!.getBoundingClientRect()
      if (!img!.naturalWidth || !box.width || !size.width || !size.height) { target.hidden = true; return }
      const style = getComputedStyle(img!)
      const scale = (style.objectFit==='contain' ? Math.min : Math.max)(box.width/img!.naturalWidth,box.height/img!.naturalHeight)
      const w=img!.naturalWidth*scale,h=img!.naturalHeight*scale
      const [px,py] = style.objectPosition.split(' ').map(n => parseFloat(n)/100)
      const x=box.x-size.x+(box.width-w)*px+point.x*w, y=box.y-size.y+(box.height-h)*py+point.y*h
      anchor = { x,y,w,h }
      target.style.left=x+'px'
      target.style.top=y+'px'
      target.style.setProperty('--hint-shift',Math.max(48-x,Math.min(0,size.width-48-x))+'px')
      const covered = [...el.parentElement!.querySelectorAll('header,.record-tools,.footprints,.chapter-copy')].some(e => {
        const r=e.getBoundingClientRect()
        return r.width > 0 && x>r.x-size.x-24 && x<r.right-size.x+24 && y>r.y-size.y-24 && y<r.bottom-size.y+24
      })
      target.hidden = covered || x<24 || x>size.width-24 || y<24 || y>size.height-24
      const d=Math.min(devicePixelRatio,1.5,2000/size.width,1200/size.height)
      canvas.width = Math.round(size.width*d)
      canvas.height = Math.round(size.height*d)
      ctx?.setTransform(d,0,0,d,0,0)
    }
    function draw(now:number) {
      if (!ctx || !anchor) return
      ctx.clearRect(0,0,el.clientWidth,el.clientHeight)
      const fade=finish ? range(1-(now-finish)/1220) : 1
      if (!fade) return
      trace(ctx,anchor,Math.max(0,now-start),fade,kind==='ruins')
      frame = requestAnimationFrame(draw)
    }
    const reset = () => {
      window.clearTimeout(clearing)
      cancelAnimationFrame(frame)
      ctx?.clearRect(0,0,el.clientWidth,el.clientHeight)
      setTouching(false)
    }
    const hide = () => { if (document.hidden) reset() }
    const off = attachHold(target, {
      press() {
        reset()
        latest.current.pause()
        latest.current.cue()
        setTouching(true)
        start=performance.now()
        finish=0
        if (motion) frame=requestAnimationFrame(draw)
      },
      release() {
        finish=performance.now()
        clearing=window.setTimeout(() => setTouching(false),520)
      },
      cancel:reset
    })
    const observer = new ResizeObserver(update)
    observer.observe(el); observer.observe(img)
    for(const node of el.parentElement!.querySelectorAll('header,.record-tools,.footprints,.chapter-copy')) observer.observe(node)
    img.addEventListener('load',update)
    document.addEventListener('visibilitychange',hide)
    update()
    return () => {
      off(); reset(); observer.disconnect()
      img.removeEventListener('load',update)
      document.removeEventListener('visibilitychange',hide)
    }
  }, [kind,motion,point,quiet])
  return <div class="echo-layer" ref={root}>
    <canvas ref={surface} aria-hidden="true"/>
    <button type="button" class={'echo-target'+(quiet && !touching ? ' subdued':'')}
      aria-label={point.action} data-held={touching || undefined} ref={button}>
      <span aria-live="polite">{touching ? point.feedback : point.action}</span>
    </button>
  </div>
}
