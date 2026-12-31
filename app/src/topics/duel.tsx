import { useLayoutEffect, useRef } from 'preact/hooks'
import { topicMedia } from '../media.ts'
import { sceneEvents } from '../scene-events.ts'
import { beats, cameraAt, contact, ease, phaseAt, world } from './duel-pose.ts'
import { makePool, paintDuel } from './duel-water.ts'

type Props = { motion: boolean, active: boolean, strike: number }
// 起手先让原片继续播放，等触点淡出再接上水面，避开第一段本地拟音的解码窗口。
const reveal = 136

export function Duel({ motion, active, strike }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const plate = useRef<HTMLImageElement>()
  const bed = useRef<ReturnType<typeof makePool>>()
  const stillStrike = useRef<number>()
  const src = topicMedia.get('theme.ink-rain.plate')

  // 提前解码无刃底图。只在十月画境驻留，读图失败时仍能在原静帧上演出。
  useLayoutEffect(() => {
    if (!src) return
    const img = new Image()
    img.decoding = 'async'
    img.src = src
    plate.current = img
    void img.decode().catch(() => { /* 静帧保底 */ })
    return () => { plate.current = undefined; img.removeAttribute?.('src') }
  }, [src])

  // 在月页空闲时准备纸纹和岸边遮罩，给点击后的第一段刀声留出主线程。
  useLayoutEffect(() => {
    if (active || !motion || bed.current) return
    const prepare = () => { if (!document.hidden) bed.current ??= makePool() }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prepare,{ timeout: 380 })
      return () => window.cancelIdleCallback(id)
    }
    const id=window.setTimeout(prepare,100)
    return () => window.clearTimeout(id)
  }, [active,motion])

  useLayoutEffect(() => {
    if (!active) { stillStrike.current = undefined; return }
    if (document.hidden) return
    const started = performance.now()
    const node = canvas.current!
    let c: CanvasRenderingContext2D | null = null
    const img = plate.current
    const fallback = node.parentElement?.querySelector<HTMLImageElement>('img[data-still]')
    if (!motion) stillStrike.current = strike
    // 已在减少动效模式下收住的这一刀，不会因切换偏好而脱离声音重新起手。
    const moving = motion && stillStrike.current !== strike
    let raf = 0, cancelled = false, paintedAt = -Infinity, reportedLocked = false, reportedSplash = false
    const clear = () => {
      cancelled = true
      cancelAnimationFrame(raf)
      c?.clearRect(0,0,...world)
      node.dataset.phase = 'idle'
      node.style.opacity = '0'
    }
    const frame = (now: number) => {
      if (cancelled) return
      if (document.hidden) return clear()
      const t = moving ? Math.max(0, now-started) : beats.clash+135
      if (t >= beats.end) return clear()
      const phase = moving ? phaseAt(t) : 'still'
      if (moving && (t<reveal || (node.dataset.phase === phase && t-paintedAt < 1000/90))) {
        raf=requestAnimationFrame(frame)
        return
      }
      if (!c) {
        const width = node.parentElement?.clientWidth || 1600
        const scale = Math.min(1, Math.max(.4, width * Math.max(1.18,devicePixelRatio) / world[0]))
        node.width = Math.round(world[0]*scale)
        node.height = Math.round(world[1]*scale)
        c = node.getContext('2d')
        if (!c) return clear()
        c.setTransform(node.width/world[0],0,0,node.height/world[1],0,0)
      }
      paintedAt=t
      if (moving && !reportedLocked && t >= beats.clash) {
        reportedLocked = true
        sceneEvents.report?.({ event: 'frame', result: 'locked', cue: 'ink-rain', ms: t })
      }
      if (node.dataset.phase !== phase) {
        node.dataset.phase = phase
        if (phase === 'splash' && !reportedSplash) {
          reportedSplash = true
          sceneEvents.report?.({ event: 'frame', result: 'splash', cue: 'ink-rain', ms: t })
        }
      }
      const ready = img?.complete && img.naturalWidth === 2560 && img.naturalHeight === 1440
      const rest = fallback?.complete && fallback.naturalWidth===2560 && fallback.naturalHeight===1440 ? fallback : undefined
      const underlay = ready ? img : rest
      const source = ready ? 'ready' : 'fallback'
      if (node.dataset.plate !== source) {
        node.dataset.plate = source
        sceneEvents.report?.({ event: 'frame', result: source, cue: 'ink-rain', ms: performance.now() - started })
      }
      c.clearRect(0,0,...world)
      c.save()
      if (underlay) {
        const zoom = moving ? cameraAt(t) : 1
        c.translate(contact[0]*(1-zoom),contact[1]*(1-zoom))
        c.scale(zoom,zoom)
        c.drawImage(underlay,0,0,...world)
      }
      bed.current ??= makePool()
      paintDuel(c,t,bed.current,ready ? rest : undefined)
      c.restore()
      node.style.opacity = String(ease((t-reveal)/94)*(1-ease((t-beats.end+260)/260)))
      if (moving) raf=requestAnimationFrame(frame)
    }
    const onHide = () => { if (document.hidden) clear() }
    document.addEventListener('visibilitychange',onHide)
    window.addEventListener('pagehide',clear)
    if (moving) {
      node.dataset.phase='draw'
      delete node.dataset.plate
      node.style.opacity='0'
      raf=requestAnimationFrame(frame)
    } else frame(started)
    return () => {
      clear()
      window.removeEventListener('pagehide',clear)
      document.removeEventListener('visibilitychange',onHide)
    }
  },[active,motion,strike])

  return active
    ? <canvas ref={canvas} class="water-cut duel-canvas" aria-hidden="true" data-fx="ink-rain" data-strike={strike}/>
    : null
}
