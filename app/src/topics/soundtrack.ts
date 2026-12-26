import { topicMedia } from '../media.ts'
import { barSeconds, charts, ensemble, type SceneId } from './score.ts'
import { sceneEvents } from '../scene-events.ts'
import type { AudioBufferLike, AudioBufferSourceNodeLike, AudioContextLike, GainNodeLike } from './stage-sfx.tsx'
import { stageBeats } from './stage-beats.ts'

const crossing = 1.15
type Part = { fade: () => void, dispose: () => void }
const ink = (key: string) => topicMedia.get('theme.ink-rain.' + key)
const sceneTrack = (scene: SceneId) => topicMedia.get('theme.' + scene + '.bgm')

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
function voiceUrl(url: string, failed: () => void, getClock?: () => AudioContext) {
  const audio = new Audio()
  audio.loop = true
  audio.volume = 0
  // iOS Safari 锁定 HTMLMediaElement.volume 为只读 1；同源 http(s) 下改走 GainNode 保持交叉淡化与混音比。
  const canRouteGain = typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')
  let gainNode: GainNode | undefined
  let mediaNode: MediaElementAudioSourceNode | undefined
  let currentLevel = 0
  if (audio.volume !== 0 && canRouteGain && getClock) {
    try {
      const ctx = getClock()
      mediaNode = ctx.createMediaElementSource(audio)
      gainNode = ctx.createGain()
      gainNode.gain.value = 0
      mediaNode.connect(gainNode).connect(ctx.destination)
    } catch {
      gainNode = undefined
      mediaNode = undefined
    }
  }
  let done = false
  let disposed = false
  const error = () => {
    if (done) return
    done = true
    failed()
  }
  const preferAac = typeof window !== 'undefined' &&
    (window as Window & { __GO_PREFER_AAC__?: boolean }).__GO_PREFER_AAC__ === true
  const resolvedUrl = preferAac && url.endsWith('.ogg') ? url.slice(0, -4) + '.m4a' : url
  audio.onerror = error
  audio.src = resolvedUrl
  return {
    audio,
    getLevel() { return currentLevel },
    setLevel(level: number) {
      const clamped = Math.max(0, Math.min(1, level))
      currentLevel = clamped
      if (gainNode) gainNode.gain.value = clamped
      else audio.volume = clamped
    },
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
      mediaNode?.disconnect()
      gainNode?.disconnect()
    }
  }
}

function recordedScore(
  bgmUrl: string,
  rainUrl: string | undefined,
  failed: () => void,
  getClock?: () => AudioContext
): Part {
  const score = voiceUrl(bgmUrl, failed, getClock)
  let rain: ReturnType<typeof voiceUrl> | undefined
  if (rainUrl) rain = voiceUrl(rainUrl, () => rain?.dispose(), getClock)
  const start = performance.now()
  let frame = 0
  let mixLevel = 0
  function blend(from: number, to: number, begin: number) {
    const t = Math.min(1, (performance.now() - begin) / (1000 * crossing))
    const level = from + (to - from) * t
    mixLevel = level
    score.setLevel(level * .53)
    rain?.setLevel(level * .26)
    if (t < 1) frame = requestAnimationFrame(() => blend(from, to, begin))
  }
  score.play()
  rain?.play()
  blend(0, 1, start)
  return {
    fade() {
      cancelAnimationFrame(frame)
      blend(mixLevel, 0, performance.now())
    },
    dispose() {
      cancelAnimationFrame(frame)
      score.dispose()
      rain?.dispose()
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
      const bgmUrl = sceneTrack(scene)
      if (bgmUrl) {
        const rainUrl = scene === 'ink-rain' ? ink('sfx-rain') : undefined
        if (scene === 'ink-rain' && !rainUrl) throw Error('缺失雨声')
        this.current = recordedScore(bgmUrl, rainUrl, reject, () => {
          const ctx = this.clock ??= new AudioContext({ latencyHint: 'playback' })
          if (ctx.state !== 'running') void ctx.resume().catch(() => {})
          return ctx
        })
        return
      }
      if (scene === 'ink-rain') throw Error('缺失音轨')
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

declare const __DUEL_OPUS__: readonly string[]
declare const __DUEL_AAC__: readonly string[] | undefined
export type BladeBuffers = readonly Promise<AudioBufferLike | undefined>[]

// 由构建器按顺序取三段已批准的 Opus 原始字节（网页端可附带 AAC 后备字节以兼容 iOS Safari）。默认静音时不创建解码器。
export function prepareBlades(ctx: AudioContextLike): BladeBuffers {
  const opus = typeof __DUEL_OPUS__ === 'undefined' ? [] : __DUEL_OPUS__
  const aac = typeof __DUEL_AAC__ === 'undefined' || !__DUEL_AAC__ ? [] : __DUEL_AAC__
  const preferAac = typeof window !== 'undefined' &&
    (window as Window & { __GO_PREFER_AAC__?: boolean }).__GO_PREFER_AAC__ === true
  return bladeTracks.map(async (_, index) => {
    if (!ctx.decodeAudioData) return
    const candidates = preferAac ? [aac[index], opus[index]] : [opus[index], aac[index]]
    for (const encoded of candidates) {
      if (!encoded) continue
      try {
        const data = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
        return await ctx.decodeAudioData(data.buffer.slice(0))
      } catch { /* 继续尝试后备编码 */ }
    }
    return
  })
}

// 用合成层同一个 AudioContext 的采样时钟，定时不依赖视频首帧、磁盘或 DOM 回调。
// 解码略迟可从对应采样点接入。漏掉主响时只保留同步合成层，避免补播。
export function crossingBlades(ctx: AudioContextLike, origin: number, output: GainNodeLike,
  clips: BladeBuffers, failed: () => void) {
  let active = true
  const nodes = new Set<AudioBufferSourceNodeLike>()
  bladeTracks.forEach(({id,delay,gain,until}, index) => {
    void clips[index].then(buffer => {
      if (!active) return
      const when = origin + delay / 1000
      const begin = Math.max(when, ctx.currentTime)
      const offset = begin - when
      const missed = () => {
        sceneEvents.report?.({event:'track', result:`${id}Missed`, cue:'ink-rain', ms:(begin-origin)*1000})
        failed()
      }
      if (!buffer || ctx.state !== 'running' || offset > (id === 'draw' ? .145 : .002)) return missed()
      const duration = Math.min((until - delay)/1000, buffer.length / ctx.sampleRate) - offset
      if (duration <= 0) return missed()
      const source = ctx.createBufferSource()
      const level = ctx.createGain()
      const release = () => {
        source.onended = null
        nodes.delete(source)
        source.disconnect()
        level.disconnect()
      }
      try {
        level.gain.value = gain
        level.gain.setValueAtTime?.(gain, begin + Math.max(0,duration-.014))
        level.gain.linearRampToValueAtTime?.(0, begin + duration)
        source.buffer = buffer
        source.connect(level)
        level.connect(output)
        nodes.add(source)
        source.onended = release
        source.start(begin, offset, duration)
        sceneEvents.report?.({ event:'track',result:id,cue:'ink-rain',ms:(begin-origin)*1000 })
      } catch { release(); missed() }
    }).catch(() => { if (active) failed() })
  })
  return () => {
    active = false
    for (const source of nodes) {
      try { source.stop(ctx.currentTime + .03) } catch { source.disconnect() }
    }
    nodes.clear()
  }
}
