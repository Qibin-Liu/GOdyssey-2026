import { topicMedia } from '../media.ts'
import { barSeconds, charts, ensemble, type SceneId } from './score.ts'

const crossing = 1.15
type Part = { fade: () => void, dispose: () => void }
const ink = (key: string) => topicMedia.get('theme.ink-rain.' + key)

function fade(node: GainNode, to: number) {
  const now = node.context.currentTime
  const level = node.gain.value
  node.gain.cancelScheduledValues(now)
  node.gain.setValueAtTime(level, now)
  node.gain.linearRampToValueAtTime(to, now + crossing)
}

function perform(ctx: AudioContext, scene: Exclude<SceneId,'ink-rain'>): Part {
  const chart = charts[scene], out = ctx.createGain()
  out.gain.value = 0
  out.connect(ctx.destination)
  const band = ensemble(ctx,out)
  let at = ctx.currentTime + .045, measure = 0
  const schedule = () => {
    if (at > ctx.currentTime + .42) return
    // 系统计时若被挂起，丢掉过期拍点，避免恢复时同时播放积压的小节。
    at = Math.max(at,ctx.currentTime + .018)
    band.bar(chart,measure++,at)
    at += barSeconds(chart)
  }
  schedule()
  const clock = window.setInterval(schedule,180)
  fade(out,.94)
  return {
    fade() { clearInterval(clock); fade(out,0) },
    dispose() { clearInterval(clock); out.disconnect(); band.dispose() }
  }
}

// 使用内嵌的同源媒体路径，file 预览与 WebView 均不需要 fetch 或外部解码器。
function voice(id: string, loop: boolean, gain: number, failed: () => void) {
  const url = ink(id)
  if (!url) throw Error('缺失音轨')
  const audio = new Audio()
  audio.loop = loop
  audio.volume = gain
  let done = false
  const error = () => {
    if (done) return
    done = true
    failed()
  }
  audio.onerror = error
  audio.src = url
  return {
    audio,
    play() { if (!done) void audio.play().catch(error) },
    dispose() {
      done = true
      audio.onerror = null
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }
}

function rainScore(failed: () => void): Part {
  const score = voice('bgm',true,0,failed)
  const rain = voice('sfx-rain',true,0,() => rain.dispose())
  const start = performance.now()
  let frame = 0
  function blend(from: number, to: number, begin: number) {
    const t = Math.min(1, (performance.now() - begin) / (1000 * crossing))
    const level = from + (to-from) * t
    score.audio.volume = level * .53
    rain.audio.volume = level * .26
    if (t < 1) frame = requestAnimationFrame(() => blend(from,to,begin))
  }
  score.play()
  rain.play()
  blend(0,1,start)
  return {
    fade() {
      cancelAnimationFrame(frame)
      blend(score.audio.volume/.53,0,performance.now())
    },
    dispose() {
      cancelAnimationFrame(frame)
      score.dispose()
      rain.dispose()
    }
  }
}

// 只在主动打开音乐后建立时钟。快速跨月最多留下一个淡出声部。
export class Soundtrack {
  private clock?: AudioContext
  private current?: Part
  private outgoing?: Part
  private timer?: number
  private serial = 0

  private clearTail() {
    clearTimeout(this.timer)
    this.outgoing?.dispose()
    this.outgoing = undefined
  }

  async select(scene: SceneId, failed: () => void) {
    const request = ++this.serial
    const reject = () => {
      if (request !== this.serial) return
      this.stop()
      failed()
    }
    try {
      this.clearTail()
      if (this.current) {
        this.outgoing = this.current
        this.current = undefined
        this.outgoing.fade()
        this.timer = window.setTimeout(() => this.clearTail(), crossing * 1000 + 50)
      }
      if (document.hidden) return reject()
      if (scene === 'ink-rain') {
        this.current = rainScore(reject)
        return
      }
      const ctx = this.clock ??= new AudioContext({ latencyHint: 'playback' })
      if (ctx.state !== 'running') await ctx.resume()
      if (request !== this.serial) return
      if (document.hidden || ctx.state !== 'running') return reject()
      this.current = perform(ctx,scene)
    } catch { reject() }
  }

  stop() {
    this.serial++
    this.clearTail()
    this.current?.dispose()
    this.current = undefined
    const ctx = this.clock
    this.clock = undefined
    if (ctx) void ctx.close().catch(() => {})
  }
}

// 只随十月触点播放。取消、切月、关闭音效时清除尚未到点的刀鸣与水滴。
export function crossingBlades(fallback: () => void): () => void {
  const tracks: ReturnType<typeof voice>[] = []
  const timers: number[] = []
  let active = true
  const stop = () => {
    active = false
    timers.forEach(id => clearTimeout(id))
    tracks.forEach(track => track.dispose())
  }
  const failed = () => {
    if (!active) return
    stop()
    fallback()
  }
  try {
    const cue = (name: string, delay: number, gain: number) => {
      const track = voice('sfx-' + name,false,gain,failed)
      tracks.push(track)
      if (delay === 0) track.play()
      else timers.push(window.setTimeout(() => { if (active) track.play() },delay))
    }
    cue('draw',0,.43)
    cue('clash',550,.64)
    cue('drop',1460,.44)
    timers.push(window.setTimeout(stop,3150))
  } catch { failed() }
  return stop
}
