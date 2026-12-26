import { topicMedia } from '../media.ts'
import { barSeconds, charts, ensemble, type SceneId } from './score.ts'
import { stageBeats } from './stage-beats.ts'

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
  if (!loop) audio.preload = 'auto'
  audio.volume = gain
  let done = false
  let disposed = false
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
      if (disposed) return
      disposed = true
      done = true
      audio.onerror = null
      audio.onplaying = null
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

// v07 48 kHz 双声道。拔刃首段 10ms 均方根峰在 240–250ms，1424ms 另有一个
// 高出约 14dB 的突峰，取首段自然衰减后的静区停播。刀击、水滴采样峰为 3.8、12ms。
const { draw, clash, drop, end } = stageBeats.duel
export const bladeTracks = [
  { id: 'draw', delay: draw - 245, gain: .82, until: draw + 700 },
  { id: 'clash', delay: clash - 4, gain: .28, until: clash + 960 },
  { id: 'drop', delay: drop - 12, gain: .62, until: end }
] as const

// 录音只在触发后从白名单载入。三段共用合成触点的起点，任何一段失效都不推迟后两拍。
export function crossingBlades(origin: number, failed: () => void): () => void {
  const tracks: ReturnType<typeof voice>[] = []
  const timers: number[] = []
  let active = true
  const stop = () => {
    if (!active) return
    active = false
    timers.forEach(id => window.clearTimeout(id))
    tracks.forEach(track => track.dispose())
  }
  const schedule = (ms: number, action: () => void) => {
    timers.push(window.setTimeout(() => {
      if (!active) return
      if (document.hidden) stop()
      else action()
    }, Math.max(0, origin + ms - performance.now())))
  }
  for (const { id, delay, gain, until } of bladeTracks) {
    try {
      let started = false, skipped = false
      const skip = () => {
        if (skipped || !active) return
        skipped = true
        track.dispose()
        failed()
      }
      const track = voice('sfx-' + id, false, gain, skip)
      tracks.push(track)
      track.audio.onplaying = () => {
        if (!active || skipped || document.hidden || performance.now() > origin + delay + 80) skip()
        else started = true
      }
      schedule(delay, () => {
        if (skipped) return
        if (performance.now() > origin + delay + 45) return skip()
        try { track.play() } catch { skip() }
      })
      // 不补播过期的录音。对应的 WebAudio 动作层已经在同一时间轴上。
      schedule(delay + 80, () => { if (!started) skip() })
      schedule(until, () => track.audio.pause())
    } catch { failed() }
  }
  schedule(end, stop)
  return stop
}
