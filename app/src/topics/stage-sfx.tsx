import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import type { TopicId } from '../topics.ts'
import { stageBeats } from './stage-beats.ts'
import { crossingBlades, prepareBlades, type BladeBuffers } from './soundtrack.ts'

export const STAGE_CUE_MAX_PEAK = 0.45
export const STAGE_CUE_FADE_OUT_SECONDS = 0.03

export const CELESTA_MONTH_SCALE_HZ = [
  349.23, // 01 月 · F4
  392.00, // 02 月 · G4
  440.00, // 03 月 · A4
  466.16, // 04 月 · B♭4，F 大调的第四级
  523.25, // 05 月 · C5
  587.33, // 06 月 · D5
  659.25, // 07 月 · E5
  698.46, // 08 月 · F5
  783.99, // 09 月 · G5
  880.00, // 10 月 · A5
  932.33, // 11 月 · B♭5
  1046.50 // 12 月 · C6（叠入 C5 柔和八度双音共鸣）
] as const

export const FIVE_TOWERS_SCALE_HZ = [523.25, 587.33, 659.25, 783.99, 880.00] as const

export type SynthesizedStageCue = {
  left: Float32Array
  right: Float32Array
  durationSeconds: number
}

export type AudioParamLike = {
  value: number
  cancelAndHoldAtTime?: (cancelTime: number) => unknown
  cancelScheduledValues?: (cancelTime: number) => unknown
  setValueAtTime?: (value: number, startTime: number) => unknown
  linearRampToValueAtTime?: (value: number, endTime: number) => unknown
}

export type AudioNodeLike = {
  connect: (destination: unknown) => unknown
  disconnect: () => void
}

export type GainNodeLike = AudioNodeLike & {
  readonly gain: AudioParamLike
}

export type AudioBufferLike = {
  readonly length: number
  readonly duration?: number
  readonly sampleRate?: number
  readonly numberOfChannels?: number
  getChannelData: (channel: number) => Float32Array
}

export type AudioBufferSourceNodeLike = AudioNodeLike & {
  buffer: AudioBufferLike | null
  onended: (() => void) | null
  start: (when?: number, offset?: number, duration?: number) => void
  stop: (when?: number) => void
}

export type AudioContextLike = {
  readonly sampleRate: number
  readonly currentTime: number
  readonly state: string
  readonly destination: unknown
  resume: () => Promise<void> | void
  suspend?: () => Promise<void> | void
  close?: () => Promise<void> | void
  createBuffer: (numberOfChannels: number, length: number, sampleRate: number) => AudioBufferLike
  createBufferSource: () => AudioBufferSourceNodeLike
  decodeAudioData?: (encoded: ArrayBuffer) => Promise<AudioBufferLike>
  createGain: () => GainNodeLike
}

export type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContextLike

export type StageSfxPlayerOptions = {
  readonly AudioContext?: AudioContextConstructor
  readonly createContext?: () => AudioContextLike
  readonly isHidden?: () => boolean
  readonly onSfx?: (event: StageSfxEvent) => void
}

const TWO_PI = Math.PI * 2

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

export function normalizeCueStep(step: number, modulo: number): number {
  if (modulo <= 1) return 0
  const int = Number.isFinite(step) ? Math.trunc(step) : 0
  return ((int % modulo) + modulo) % modulo
}

type CueId = TopicId | 'gate-in' | 'gate-out' | 'chapter-turn'

// 仅上报公开的声音类别与相对耗时，不传入舞台键、播放路径或异常原文。
export type StageSfxEvent = {
  readonly type: 'start' | 'cancel' | 'error'
  readonly cue: CueId
  readonly kind: 'synth' | 'recording' | 'fallback'
  readonly elapsedMs: number
}

function stepModuloForTopic(topicId: CueId): number {
  switch (topicId) {
    case 'auto-save':
    case 'sunset-radio':
      return 3
    case 'one-more-floor':
      return 5
    case 'twelve-chimes':
      return 12
    default:
      return 1
  }
}

function hashSeed(topicId: string, step: number, salt: number): number {
  let h = (0x811c9dc5 ^ (salt * 0x9e3779b9)) >>> 0
  const key = `${topicId}#${step}#${salt}`
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h || 0x6d2b79f5
}

function createRng(topicId: string, step: number, salt = 1): () => number {
  let state = hashSeed(topicId, step, salt)
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1
  }
}

// 无条件稳定的梯形积分状态变量滤波器（支持逐采样平滑扫频）
class StateVariableFilter {
  private ic1 = 0
  private ic2 = 0

  process(input: number, sampleRate: number, cutoffHz: number, q: number): { lp: number, bp: number } {
    const fc = clamp(cutoffHz, 20, sampleRate * 0.44)
    const k = 1 / Math.max(0.35, q)
    const g = Math.tan((Math.PI * fc) / sampleRate)
    const a1 = 1 / (1 + g * (g + k))
    const a2 = g * a1
    const a3 = g * a2
    const v3 = input - this.ic2
    const v1 = a1 * this.ic1 + a2 * v3
    const v2 = this.ic2 + a2 * this.ic1 + a3 * v3
    this.ic1 = 2 * v1 - this.ic1
    this.ic2 = 2 * v2 - this.ic2
    return { lp: v2, bp: v1 }
  }
}

function addStereo(
  left: Float32Array,
  right: Float32Array,
  index: number,
  sample: number,
  pan: number
) {
  const angle = (clamp(pan, -1, 1) + 1) * (Math.PI * 0.25)
  left[index] += sample * Math.cos(angle)
  right[index] += sample * Math.sin(angle)
}

function smoothstep(u: number): number {
  const x = clamp(u, 0, 1)
  return x * x * (3 - 2 * x)
}

function finalizeCue(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  targetPeak: number
): SynthesizedStageCue {
  const n = left.length
  if (n === 0) return { left, right, durationSeconds: 0 }

  // 1. 消除直流偏移（DC offset）
  let sumL = 0
  let sumR = 0
  for (let i = 0; i < n; i++) {
    const l = Number.isFinite(left[i]) ? left[i] : 0
    const r = Number.isFinite(right[i]) ? right[i] : 0
    left[i] = l
    right[i] = r
    sumL += l
    sumR += r
  }
  const meanL = sumL / n
  const meanR = sumR / n
  for (let i = 0; i < n; i++) {
    left[i] -= meanL
    right[i] -= meanR
  }

  // 2. 首尾余弦平滑淡入淡出，彻底消除首尾截断咔哒爆音
  const fadeIn = Math.min(Math.max(8, Math.round(sampleRate * 0.0045)), Math.floor(n / 4))
  const fadeOut = Math.min(Math.max(16, Math.round(sampleRate * 0.024)), Math.floor(n / 3))
  for (let i = 0; i < fadeIn; i++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn)
    left[i] *= w
    right[i] *= w
  }
  for (let i = 0; i < fadeOut; i++) {
    const idx = n - 1 - i
    const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeOut)
    left[idx] *= w
    right[idx] *= w
  }

  // 3. 双声道联动归一化与严格 <= 0.45 温和限幅
  let peak = 0
  for (let i = 0; i < n; i++) {
    const aL = Math.abs(left[i])
    const aR = Math.abs(right[i])
    if (aL > peak) peak = aL
    if (aR > peak) peak = aR
  }
  const safeCeiling = Math.min(STAGE_CUE_MAX_PEAK, Math.max(0.05, targetPeak))
  const scale = peak > 1e-9 ? safeCeiling / peak : 0
  for (let i = 0; i < n; i++) {
    const l = clamp(left[i] * scale, -STAGE_CUE_MAX_PEAK, STAGE_CUE_MAX_PEAK)
    const r = clamp(right[i] * scale, -STAGE_CUE_MAX_PEAK, STAGE_CUE_MAX_PEAK)
    left[i] = l === 0 ? 0 : l
    right[i] = r === 0 ? 0 : r
  }
  left[0] = 0
  right[0] = 0
  left[n - 1] = 0
  right[n - 1] = 0

  return {
    left,
    right,
    durationSeconds: n / sampleRate
  }
}

type Pan = number | readonly [number, number]

// 一次触点只合成一对 PCM。事件按毫秒落在采样点上，不用 DOM 计时器逐次敲响。
class Foley {
  private readonly left: Float32Array
  private readonly right: Float32Array
  private readonly noise: () => number

  constructor(private readonly sr: number, ms: number, id: TopicId, step = 0) {
    const length = Math.round(ms * sr / 1000)
    this.left = new Float32Array(length)
    this.right = new Float32Array(length)
    this.noise = createRng(id, step)
  }

  layer(at: number, ms: number, pan: Pan, sample: (dt: number, u: number) => number) {
    const start = Math.round(at * this.sr / 1000)
    const length = Math.round(ms * this.sr / 1000)
    const end = Math.min(start + length, this.left.length)
    const from = typeof pan === 'number' ? pan : pan[0]
    const span = typeof pan === 'number' ? 0 : pan[1] - from
    const angle = (from + 1) * Math.PI / 4
    const l = Math.cos(angle), r = Math.sin(angle)
    for (let i = start; i < end; i++) {
      const j = i - start, u = j / length
      const value = sample(j / this.sr, u)
      if (span) addStereo(this.left, this.right, i, value, from + span * smoothstep(u))
      else {
        this.left[i] += value * l
        this.right[i] += value * r
      }
    }
  }

  // 一根绳、一片簧或一块木板的单个振型。指数变频的相位按时间积分，避免起音跑调。
  mode(at: number, hz: number, level: number, decayMs: number, pan: Pan,
    attackMs = 1, bend = 0, settleMs = 18) {
    const settle = settleMs / 1000
    this.layer(at, decayMs * 6, pan, (dt, u) => {
      const phase = hz * dt + (bend ? bend * settle * (1 - Math.exp(-dt / settle)) : 0)
      const envelope = (1 - Math.exp(-1000 * dt / attackMs)) * Math.exp(-1000 * dt / decayMs)
      return Math.sin(TWO_PI * phase) * level * envelope * (1 - smoothstep((u - .9) * 10))
    })
  }

  // 摩擦只在物体运动期间发声。改变接触速度、纹理间距、滤波中心与重心位置。
  rub(at: number, ms: number, from: number, to: number, level: number, pan: Pan,
    textureHz = 0, crest = .25, q = 1.4) {
    const filter = new StateVariableFilter()
    this.layer(at, ms, pan, (dt, u) => {
      const envelope = u < crest ? smoothstep(u / crest) : smoothstep((1 - u) / (1 - crest))
      const grain = textureHz ? .72 + .28 * Math.sin(TWO_PI * textureHz * dt * (1 + .16 * u)) : 1
      const noise = filter.process(this.noise(), this.sr, from + (to - from) * u, q)
      return level * envelope * grain * noise.bp
    })
  }

  finish(peak = .30) {
    return finalizeCue(this.left, this.right, this.sr, peak)
  }
}

function synthArcadiaOpen(sr: number): SynthesizedStageCue {
  const { knot, rift } = stageBeats.arcadia
  const f = new Foley(sr, rift + 190, 'arcadia-open')
  // 尼龙绳从指尖滑开，绳扣弹起，海风沿气球轨迹渐远。
  f.rub(0, 68, 2450, 1220, .62, .32, 90, .08)
  f.mode(0, 310, .17, 14, .32, 1, 135)
  f.mode(knot, 235, .38, 35, .31, .8, 96, 12)
  f.mode(knot, 494, .12, 22, .26, 1, 190, 10)
  f.rub(knot, rift - knot, 350, 1280, .65, [.32, -.05], 5, .42)
  f.rub(knot + 60, rift - knot - 70, 620, 1650, .34, [.12, .24], 7, .6)
  f.mode(knot + 40, 523.25, .059, 485, [.24, .02], 130, -174, 65)
  // 裂隙边缘两次极短干放电，随气球消失。
  f.rub(rift, 36, 2850, 950, .50, .12, 0, .08)
  f.mode(rift, 1220, .10, 24, .10, .6, 230, 7)
  f.rub(rift + 41, 50, 2140, 670, .38, .06, 0, .08)
  return f.finish()
}

function synthAutoSave(sr: number, step: number): SynthesizedStageCue {
  const variant = normalizeCueStep(step, 3)
  const pitch = [.945, 1, 1.058][variant]
  const beat = stageBeats.typing
  const f = new Foley(sr, beat.return + 300, 'auto-save', variant)
  // 先压键帽。五个字锤各自有键杆、纸背与油墨带的瞬态，力度微错开。
  f.mode(0, 410 * pitch, .19, 15, .26, 1, 130)
  f.rub(0, 44, 1250, 2200, .39, .26, 0, .10)
  beat.keys.forEach((at, i) => {
    const pan = .19 + .025 * i
    const force = [1, .81, .94, .79, 1.06][i]
    f.mode(at, 186 * pitch, .29 * force, 18, pan, .6, 112, 7)
    f.mode(at, 1490 * pitch, .21 * force, 7.5, pan, .5)
    f.mode(at + 3, 2690 * pitch, .10 * force, 6, pan, .5)
    f.rub(at + 1, 28, 2260, 930, .40 * force, pan, 0, .07)
    f.mode(at + 28, 735 * pitch, .054 * force, 9, pan, .8)
  })
  // 齿轨快速退回，止挡和温和短铃落在走纸帧。
  f.rub(beat.keys[4] + 22, 130, 1160, 2090, .65, [.29, -.12], 80, .46)
  f.mode(beat.return, 142 * pitch, .36, 25, -.12, 1, 95, 8)
  f.mode(beat.return, 892 * pitch, .10, 12, -.12, .6)
  f.mode(beat.return + 8, 1670 * pitch, .099, 71, .05, 2)
  f.mode(beat.return + 8, 2565 * pitch, .037, 38, .05)
  return f.finish(.285)
}

function synthOneMoreFloor(sr: number, step: number): SynthesizedStageCue {
  const card = normalizeCueStep(step, 5)
  const pan = -.37 + card * .08
  const tune = 1 + (card - 2) * .024
  const { land } = stageBeats.cards
  const f = new Foley(sr, land + 1420, 'one-more-floor', card)
  // 五张牌都在地图左下。纸角翘起，厚牌沿桌滑行，拍落后才出现各张牌的动作。
  f.mode(0, 375 * tune, .19, 16, pan, .8, 112)
  f.rub(0, 48, 2680, 1430, .51, pan, 0, .1)
  f.rub(12, land - 12, 780 * tune, 1690, .84, [pan - .12, pan], 24, .44)
  f.rub(24, land - 32, 2780, 1280 * tune, .44, [pan + .10, pan], 29, .68)
  f.mode(land, 126 * tune, .45, 39, pan)
  f.mode(land, 279 * tune, .20, 24, pan + .05)
  f.mode(land, 535 * tune, .11, 12, pan)
  f.rub(land, 25, 1310, 520, .56, pan, 0, .08)
  if (card === 0) {
    f.rub(land, 393, 340, 970, .68, pan, 16)
    for (const offset of [0, 92, 184, 276]) f.rub(land + offset, 45, 2600, 1040, .38, pan, 0, .08)
  } else if (card === 1) {
    for (const offset of [0, 110, 220]) {
      f.rub(land + offset, 88, 1280, 2640, .37, pan, 0, .3)
      f.mode(land + offset, 1720, .092, 23, pan, .9, 145, 12)
    }
  } else if (card === 2) {
    for (const offset of [0, 65, 130, 195]) {
      f.rub(land + offset, 30, 3400, 1150, .56, pan, 165, .08)
      f.mode(land + offset, 894, .095, 13, pan, .45, 567, 9)
    }
  } else if (card === 3) {
    f.rub(land + 60, 240, 610, 1890, .67, [pan, -.04], 0, .68)
    f.mode(land + 288, 1320, .112, 81, -.11)
    f.mode(land + 288, 2137, .053, 36, -.11)
  } else {
    f.rub(land + 180, 458, 880, 1910, .49, [pan, .12], 28)
    f.mode(land + 665, 315, .19, 21, .12, 1, 76)
  }
  // 路线从桌面移往右侧。盾牌通往篝火，其余路线掠过三枚标记。
  f.rub(land + 490, 362, 2140, 1200, .32, [.09, .27], 62)
  if (card === 0) {
    f.rub(land + 1050, 283, 670, 1820, .42, .15, 28)
    f.rub(land + 1150, 47, 2600, 1350, .25, .17, 0, .09)
  } else {
    for (const offset of [900, 1080, 1260]) {
      f.rub(land + offset, 72, 1720, 750, .27, .25, 0, .10)
      f.mode(land + offset, 360, .061, 18, .26, 1.3, 72)
    }
  }
  return f.finish()
}

function synthLunarStudio(sr: number): SynthesizedStageCue {
  const { shutter, photo, petal } = stageBeats.lunar
  const f = new Foley(sr, petal + 180, 'lunar-studio')
  f.mode(0, 630, .14, 10, .09, .7, 108)
  f.rub(0, 40, 2240, 1120, .39, .06, 0, .1)
  shutter.forEach((at, i) => {
    const pan = i ? .16 : -.16
    f.mode(at, i ? 453 : 529, i ? .22 : .27, 15, pan, .9, 220, 14)
    f.mode(at, i ? 1380 : 1630, .08, 6, pan, .5)
    f.rub(at, 38, 1730, 2400, .54, pan, 0, .1)
  })
  // 相纸推入后才出现玻璃微鸣。花瓣边缘逐片掠过纸面。
  f.rub(shutter[1] + 36, 240, 780, 1800, .43, [.23, -.12], 37, .62)
  f.mode(photo, 987.77, .14, 255, .09, 17)
  f.mode(photo + 4, 1481, .068, 216, -.1, 26)
  f.rub(photo, petal - photo, 1720, 750, .26, [-.16, .24], 8, .28)
  for (const at of [photo + 343, photo + 675, petal]) {
    f.rub(at, 128, 2760, 1130, .28, [.1, .29], 29, .16)
    f.mode(at, 1980, .052, 35, .16, 4)
  }
  return f.finish(.28)
}

function synthSnowTurn(sr: number): SynthesizedStageCue {
  const { dust, leaf, snow } = stageBeats.road
  const f = new Foley(sr, snow + 370, 'snow-turn')
  // 胎块咬地，车身外侧扬尘。弯心和转向留给胎噪，不让高频冰晶盖住车的运动。
  f.mode(0, 135, .19, 39, -.49, 1.8, 77, 28)
  f.rub(0, 125, 1120, 520, .8, -.47, 75, .055)
  f.rub(0, leaf + 108, 220, 730, 1.6, [-.60, .22], 39, .5)
  f.rub(dust, 210, 1860, 810, .89, [-.48, -.05], 63, .1)
  f.rub(leaf - 98, snow - leaf + 115, 1160, 305, 1.23, [.18, .62], 29, .26)
  for (const [i, delay] of [0, 127, 254].entries()) {
    f.rub(leaf + delay, 112, 2380, 1120, .79 - i * .14, [.39, .58], 33, .10)
  }
  f.mode(leaf, 103, .14, 110, .46, 4, 80, 67)
  f.rub(snow, 350, 500, 1290, .51, [.23, -.1], 0, .2)
  f.mode(snow, 1460, .043, 103, .38, 9)
  return f.finish()
}

function synthSeventhWindow(sr: number): SynthesizedStageCue {
  const { clicks, flash } = stageBeats.lens
  const f = new Foley(sr, flash + 198, 'seventh-window')
  // 手指拧过滚花，两道不同阻尼的棘爪。留白之后才收到对面镜片的反光。
  f.rub(0, 75, 910, 1820, .57, [-.08, .03], 92, .08)
  f.mode(0, 297, .12, 13, -.08, .8)
  clicks.forEach((at, i) => {
    const pan = i ? .19 : .03
    f.mode(at, i ? 1365 : 1140, .25, 6, pan, .45)
    f.mode(at, i ? 2840 : 2420, .135, 5, pan, .47)
    f.mode(at, i ? 4320 : 3860, .063, 4, pan, .38)
    f.rub(at, 15, 2800, 1380, .21, pan, 0, .07)
  })
  f.mode(flash, 1917, .077, 43, .31, 3)
  f.mode(flash, 2830, .032, 28, .27, 1.6)
  f.rub(flash, 87, 2470, 760, .19, .25)
  return f.finish(.27)
}

function synthFullSail(sr: number): SynthesizedStageCue {
  const { rope, sails, bow } = stageBeats.sail
  const f = new Foley(sr, bow + 415, 'full-sail')
  // 拉直缆绳的粗糙纤维，接滑轮短促的木吱声。
  f.rub(0, 216, 465, 1490, 1.27, [-.26, -.10], 46, .05)
  f.mode(0, 212, .21, 23, -.22, 1, 63)
  f.mode(rope, 328, .22, 54, -.15, 2, -113, 27)
  f.mode(rope + 48, 412, .14, 40, -.08, 2, -108, 23)
  // 帆布被风撑满的一记低扑和边缘抖动，逐面移向船首。
  sails.forEach((at, i) => {
    const pan = (i - 1) * .26
    f.mode(at, 104 - i * 8, .27 + i * .03, 44, pan, 2.4, 85, 21)
    f.rub(at, 190, 540, 184, 1.21, pan, 12, .14)
    f.rub(at + 11, 105, 1290, 550, .52, pan + .10, 27, .17)
  })
  f.rub(bow, 406, 491, 1840, .88, [.18, -.34], 9, .19)
  f.rub(bow, 382, 1210, 730, .64, [.26, .44], 17, .22)
  f.mode(bow, 123, .14, 51, .19, 3.2, 48, 18)
  return f.finish()
}

function synthFiveTowers(sr: number): SynthesizedStageCue {
  const { lights, reply } = stageBeats.towers
  const f = new Foley(sr, reply + 410, 'five-towers')
  // 灯座轻叩与五座塔同帧，声像对应红、黄、黑、绿、蓝灯在画面中的横向位置。
  const pan = [.05, .04, .23, .20, .35]
  lights.forEach((at, i) => {
    const hz = FIVE_TOWERS_SCALE_HZ[i]
    const amp = .49 - i * .053
    f.mode(at, 230 + 19 * i, amp * .32, 12, pan[i], .9)
    f.rub(at, 24, 1830, 915, .36, pan[i], 0, .12)
    f.mode(at, hz, amp, 106, pan[i], 2.4)
    f.mode(at, hz * 2, amp * .21, 58, pan[i], 1)
    f.mode(at, hz * 3.01, amp * .063, 35, pan[i])
  })
  f.mode(reply, FIVE_TOWERS_SCALE_HZ[4], .115, 123, .17, 8)
  f.mode(reply, FIVE_TOWERS_SCALE_HZ[4] * 2, .027, 70, .16, 9)
  f.rub(reply, 144, 1680, 830, .21, .15)
  return f.finish(.285)
}

function synthAutumnRise(sr: number): SynthesizedStageCue {
  const { floors } = stageBeats.autumn
  const f = new Foley(sr, floors[3] + 535, 'autumn-rise')
  // 四层红窗自下而上，双窗间有轻微回响。干叶擦声在相邻两层之间穿过。
  const panes = [[698.46, 783.99], [880, 1046.50], [1174.66, 1396.91], [1760]]
  floors.forEach((at, i) => {
    f.mode(at, [146, 196, 246, 293][i], .12, 75, .22, 2)
    f.rub(at, 88, 2340, 1060, .53, [.20, .30], 37, .10)
    panes[i].forEach((hz, j) => {
      const t = at + j * 72
      f.mode(t, hz, i === 3 ? .23 : .185, i === 3 ? 169 : 111, .19 + j * .14, 4)
      f.mode(t, hz * 2.003, .028, 51, .23, 2)
    })
    f.rub(at + 78, 234, 1620, 3160, .28, [-.1 + i * .07, .13 + i * .06], 28, .39)
  })
  return f.finish(.28)
}

function synthInkRain(sr: number): SynthesizedStageCue {
  const { draw, clash, hold, drop, end } = stageBeats.duel
  const f = new Foley(sr, end, 'ink-rain')
  // 触柄、拔刃、交锋、断穗和水圈自成一条时间线。正式录音未就绪也无需等候或重放前拍。
  f.mode(0, 254, .24, 26, .23, .8, 109)
  f.rub(0, 57, 1680, 660, .6, .23, 0, .08)
  f.mode(16, 1080, .074, 30, .20)
  f.rub(draw - 144, 365, 590, 2330, .71, [.31, -.22], 14, .40)
  f.mode(draw, 1740, .124, 115, [.17, -.18], 3, -240, 82)
  f.mode(draw, 2750, .046, 77, -.14, 1.9)
  f.rub(clash - 250, 250, 394, 1730, .68, [-.28, .12], 0, .8)
  f.mode(clash, 210, .32, 43, .03, .8, 95)
  f.mode(clash, 1325, .12, 105, -.10, .5)
  f.mode(clash, 2204, .091, 127, .16, .9)
  f.rub(clash, 92, 2380, 680, .50, .10, 0, .05)
  f.rub(hold, 99, 2350, 1380, .29, .26, 33, .11)
  f.mode(hold + 5, 1040, .045, 29, .18, 1, -182)
  f.mode(drop, 816, .23, 64, .21, 1.8, -612, 33)
  f.rub(drop, 104, 1520, 460, .49, .20, 0, .07)
  f.mode(drop + 128, 670, .086, 99, .09, 5, -316, 26)
  f.mode(drop + 335, 523, .037, 158, .30, 7, -118, 43)
  return f.finish(.255)
}

function synthSunsetRadio(sr: number, step: number): SynthesizedStageCue {
  const { dial, lock } = stageBeats.radio
  const channel = normalizeCueStep(step, 3)
  const f = new Foley(sr, lock + 845, 'sunset-radio', channel)
  const pan = .17 + channel * .08
  // 旋钮压下、越过挡位，调频沙声随指针扫过并在锁定瞬间退净。
  f.mode(0, 307, .17, 13, .21, 1, 72)
  f.rub(0, 31, 1120, 1780, .35, .21, 0, .11)
  f.mode(dial, 835, .20, 12, .22, .6)
  f.mode(dial, 1530, .091, 7, .23, .5)
  f.rub(dial, lock - dial, 680, 1830 + channel * 210, .65, [.25, pan], 19, .43, .92)
  f.rub(dial + 56, lock - dial - 56, 2280, 960, .40, [.12, pan], 33, .48)
  f.mode(lock, 158, .2, 16, pan, .6, 79, 7)
  const first = [523.25, 698.46, 932.33][channel]
  const ident = [659.25, 880, 1174.66][channel]
  f.mode(lock, first, .18, 41, pan, 2)
  f.mode(lock + 49, ident, .26, 78, pan, 3)
  f.mode(lock + 49, ident * 2, .038, 43, pan)
  // 频点锁定后听到各台画面里的物件。旋翼掠过、霓虹灯接通、钞票翻动。
  if (channel === 0) {
    f.rub(lock, 776, 385, 158, .59, [-.27, -.08], 21, .35)
    for (const offset of [180, 355, 530, 705]) {
      f.mode(lock + offset, 115, .054, 30, -.18, 4, 39)
    }
  } else if (channel === 1) {
    for (const offset of [130, 285, 510]) {
      f.rub(lock + offset, 28, 2350, 1630, .32, .17, 0, .09)
      f.mode(lock + offset, 1550, .052, 32, .16, 1, -173, 8)
    }
  } else {
    f.rub(lock, 230, 760, 2450, .41, [.14, -.06], 27, .45)
    f.rub(lock + 230, 122, 2550, 1160, .42, .03, 43, .16)
    f.mode(lock + 230, 486, .072, 19, .02, .8, 132)
  }
  return f.finish(.28)
}

function synthTwelveChimes(sr: number, step: number): SynthesizedStageCue {
  const index = normalizeCueStep(step, 12)
  const hz = CELESTA_MONTH_SCALE_HZ[index]
  const midnight = index === 11
  const { tap, light, center, fireworks, end } = stageBeats.chimes
  const length = midnight ? end : 900
  const pan = Math.sin((index + 1) * Math.PI / 6) * .28
  const f = new Foley(sr, length, 'twelve-chimes', index)

  // 钟琴簧片按下即响。保留基音和原有谐波关系，瓷碟触点与光晕只带出同音泛音。
  f.layer(2, length - 2, pan, dt => {
    const phase = TWO_PI * hz * dt
    const tine = .052 * Math.sin(5.38 * phase) * Math.exp(-44 * dt)
    return .58 * (1 - Math.exp(-420 * dt)) * (
      Math.sin(phase) * Math.exp(-3.15 * dt) +
      .22 * Math.sin(2 * phase) * Math.exp(-5.4 * dt) +
      .075 * Math.sin(3 * phase) * Math.exp(-9.6 * dt) + tine
    )
  })
  f.rub(tap, 25, 2280, 1180, .29, pan, 0, .08)
  f.mode(tap, hz * 3, .053, 31, pan - .08)
  f.mode(light, hz * 2, .063, 96, pan + .11, 5)
  f.mode(center, hz, .047, 137, -.08, 14)

  if (midnight) {
    // 仅十二点在 C6 下补 C5，远处两朵烟花各自有闷响和稀疏的金星落点。
    f.mode(14, hz / 2, .378, 351, -.16, 3.3)
    fireworks.forEach((at, i) => {
      const side = i ? .29 : -.27
      f.mode(at, 98 - 12 * i, .114, 55, side, 2, 76, 18)
      f.rub(at, 311, 425, 1780, .43, [side, side * 1.5], 17, .11)
      for (const offset of [63, 98, 156, 232, 351, 420]) {
        f.rub(at + offset, 43, 2630, 1250, .26 * (1 - offset / 540), side, 0, .1)
      }
    })
  }
  return f.finish(midnight ? .31 : .29)
}

// 门内浪声缓慢聚拢再散开，翻页只留一记短促的纸响。
function threshold(sr: number, id: 'gate-in' | 'gate-out' | 'chapter-turn') {
  const page = id === 'chapter-turn'
  const n = Math.round((page ? .26 : .94) * sr)
  const left = new Float32Array(n), right = new Float32Array(n)
  const noise = createRng(id,0)
  let fast = 0, slow = 0, air = 0
  for (let i = 0; i < n; i++) {
    const u = i / n, x = id === 'gate-out' ? 1-u : u
    const t = i / sr
    const v = noise()
    fast += (1 - Math.exp(-TWO_PI * (page ? 2800 : 460 + x*930) / sr)) * (v-fast)
    slow += (1 - Math.exp(-TWO_PI * (page ? 720 : 140) / sr)) * (v-slow)
    air += .06 * (noise()-air)
    const env = Math.sin(u*Math.PI) ** 2 * (1.1 - x*.56)
    addStereo(left,right,i,env*(fast-slow), x-.5)
    addStereo(left,right,i,env*air*.6, .76-x)
    if (!page) {
      const shimmer = Math.sin(TWO_PI*293.66*t) + .46*Math.sin(TWO_PI*440*t)
      addStereo(left,right,i,shimmer*.088*Math.sin(Math.PI*u)*x,.25-x*.56)
    }
  }
  return finalizeCue(left,right,sr,page ? .097 : .19)
}

export function synthesizeStageCue(
  sampleRate: number,
  topicId: CueId,
  step = 0
): SynthesizedStageCue {
  const sr = Number.isFinite(sampleRate) && sampleRate >= 8000 ? Math.round(sampleRate) : 48000
  switch (topicId) {
    case 'gate-in':
    case 'gate-out':
    case 'chapter-turn':
      return threshold(sr,topicId)
    case 'arcadia-open':
      return synthArcadiaOpen(sr)
    case 'auto-save':
      return synthAutoSave(sr, step)
    case 'one-more-floor':
      return synthOneMoreFloor(sr, step)
    case 'lunar-studio':
      return synthLunarStudio(sr)
    case 'snow-turn':
      return synthSnowTurn(sr)
    case 'seventh-window':
      return synthSeventhWindow(sr)
    case 'full-sail':
      return synthFullSail(sr)
    case 'five-towers':
      return synthFiveTowers(sr)
    case 'autumn-rise':
      return synthAutumnRise(sr)
    case 'ink-rain':
      return synthInkRain(sr)
    case 'sunset-radio':
      return synthSunsetRadio(sr, step)
    case 'twelve-chimes':
      return synthTwelveChimes(sr, step)
  }
}

type CueRun = {
  readonly cue: CueId
  readonly at: number
  kind: StageSfxEvent['kind']
  audioStart?: number
  stopTracks?: () => void
}

type ActiveVoice = {
  readonly run: CueRun
  readonly source: AudioBufferSourceNodeLike
  readonly gainNode: GainNodeLike
  stopAt: number
  disconnected: boolean
  fading?: boolean
}

function defaultIsHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden)
}

function scheduleGainFadeOut(param: AudioParamLike, now: number, fadeSeconds: number) {
  const current = Number.isFinite(param.value) ? param.value : 1
  if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now)
  else if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now)

  if (fadeSeconds <= 0) {
    if (typeof param.setValueAtTime === 'function') param.setValueAtTime(0, now)
    param.value = 0
    return
  }

  if (typeof param.setValueAtTime === 'function') param.setValueAtTime(current, now)
  if (typeof param.linearRampToValueAtTime === 'function') {
    param.linearRampToValueAtTime(0, now + fadeSeconds)
  } else {
    param.value = 0
  }
}

type StateChangeReason = 'user' | 'background' | 'failed' | 'dispose'

export class StageSfxPlayer {
  private readonly createCtx?: () => AudioContextLike
  private readonly checkHidden: () => boolean
  private readonly cache = new Map<string, AudioBufferLike>()
  private readonly voices = new Set<ActiveVoice>()
  private readonly listeners = new Set<(enabled: boolean, reason: StateChangeReason) => void>()
  private readonly onSfx?: StageSfxPlayerOptions['onSfx']
  private current?: CueRun
  private blades?: BladeBuffers
  private context?: AudioContextLike
  private _enabled = false
  private closed = false
  private playGeneration = 0
  private readonly onVisibilityChange: () => void
  private readonly onPageHide: () => void

  constructor(options?: AudioContextConstructor | StageSfxPlayerOptions) {
    if (typeof options === 'function') {
      const Ctor = options
      this.createCtx = () => new Ctor({ latencyHint: 'interactive', sampleRate: 48000 })
      this.checkHidden = defaultIsHidden
    } else {
      if (options?.createContext) {
        this.createCtx = options.createContext
      } else if (options?.AudioContext) {
        const Ctor = options.AudioContext
        this.createCtx = () => new Ctor({ latencyHint: 'interactive', sampleRate: 48000 })
      }
      this.checkHidden = options?.isHidden ?? defaultIsHidden
      this.onSfx = options?.onSfx
    }

    this.onVisibilityChange = () => {
      if (this.checkHidden()) this.handleBackgrounded()
    }
    this.onPageHide = () => {
      this.handleBackgrounded()
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.onVisibilityChange)
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', this.onPageHide)
    }
  }

  get enabled(): boolean {
    return this._enabled
  }

  get hasContext(): boolean {
    return this.context !== undefined
  }

  get activeVoiceCount(): number {
    this.pruneCompletedVoices()
    return this.voices.size
  }

  subscribe(listener: (enabled: boolean, reason: StateChangeReason) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(reason: StateChangeReason) {
    for (const listener of this.listeners) listener(this._enabled, reason)
  }

  private event(run: CueRun, type: StageSfxEvent['type']) {
    try {
      this.onSfx?.({
        type, cue: run.cue, kind: run.kind,
        elapsedMs: Math.max(0, Math.round(performance.now() - run.at))
      })
    } catch { /* 统计失败不能影响操作或声音。 */ }
  }

  private finish(run: CueRun, reason?: 'cancel' | 'error') {
    if (this.current !== run) return
    this.current = undefined
    run.stopTracks?.()
    if (reason) this.event(run, reason)
  }

  private handleBackgrounded() {
    const wasEnabled = this._enabled
    this._enabled = false
    this.stop()
    if (this.context && this.context.state === 'running' && typeof this.context.suspend === 'function') {
      void Promise.resolve(this.context.suspend()).catch(() => {})
    }
    if (wasEnabled) this.notify('background')
  }

  private applyEnabled(next: boolean, reason: StateChangeReason): void {
    if (this.closed) return
    if (!next || this.checkHidden()) {
      const changed = this._enabled
      this._enabled = false
      this.stop()
      if (changed) this.notify(this.checkHidden() ? 'background' : reason)
      return
    }
    if (!this._enabled) {
      this._enabled = true
      this.notify(reason)
    }
  }

  setEnabled(next: boolean): void {
    this.applyEnabled(next, 'user')
  }

  async enable(): Promise<boolean> {
    if (this.closed || this.checkHidden()) {
      this.applyEnabled(false, 'background')
      return false
    }
    this.applyEnabled(true, 'user')
    const request = ++this.playGeneration
    const ctx = await this.activate()
    if (request !== this.playGeneration) return this._enabled
    if (!ctx || !this._enabled || this.closed || this.checkHidden()) {
      this.applyEnabled(false, this.checkHidden() ? 'background' : 'failed')
      return false
    }
    return true
  }

  disable({ release = false } = {}): void {
    this.setEnabled(false)
    if (release) this.releaseAudio()
  }

  private resolveConstructor(): (() => AudioContextLike) | undefined {
    if (this.createCtx) return this.createCtx
    const GlobalCtor = (globalThis as unknown as { AudioContext?: AudioContextConstructor }).AudioContext
    if (typeof GlobalCtor === 'function') {
      return () => new GlobalCtor({ latencyHint: 'interactive', sampleRate: 48000 })
    }
    return undefined
  }

  private async activate(): Promise<AudioContextLike | undefined> {
    if (!this._enabled || this.closed || this.checkHidden()) return undefined
    try {
      if (!this.context) {
        const factory = this.resolveConstructor()
        if (!factory) return undefined
        this.context = factory()
      }
      const ctx = this.context
      if (ctx.state !== 'running') {
        await ctx.resume()
      }
      if (ctx.state !== 'running' || !this._enabled || this.closed || this.checkHidden()) {
        return undefined
      }
      return ctx
    } catch {
      return undefined
    }
  }

  private disconnectVoice(voice: ActiveVoice) {
    if (voice.disconnected) return
    this.finish(voice.run)
    voice.disconnected = true
    this.voices.delete(voice)
    voice.source.onended = null
    try { voice.source.disconnect() } catch { /* 已断开 */ }
    try { voice.gainNode.disconnect() } catch { /* 已断开 */ }
  }

  private pruneCompletedVoices() {
    const ctx = this.context
    if (!ctx || this.voices.size === 0) return
    const now = ctx.currentTime
    for (const voice of [...this.voices]) {
      if (now >= voice.stopAt) {
        this.disconnectVoice(voice)
      }
    }
  }

  private fadeOutActiveVoices(fadeSeconds: number) {
    const ctx = this.context
    if (!ctx || this.voices.size === 0) return
    const now = ctx.currentTime
    const duration = ctx.state === 'running' ? Math.max(0, fadeSeconds) : 0
    const targetStop = now + duration
    for (const voice of [...this.voices]) {
      if (voice.fading || now >= voice.stopAt) {
        this.disconnectVoice(voice)
        continue
      }
      voice.fading = true
      if (targetStop >= voice.stopAt) continue
      voice.stopAt = targetStop
      scheduleGainFadeOut(voice.gainNode.gain, now, duration)
      try { voice.source.stop(targetStop) } catch { this.disconnectVoice(voice) }
    }
  }

  private getOrCreateBuffer(ctx: AudioContextLike, topicId: CueId, step: number): AudioBufferLike {
    const normalized = normalizeCueStep(step, stepModuloForTopic(topicId))
    const key = `${ctx.sampleRate}:${topicId}:${normalized}`
    let buffer = this.cache.get(key)
    if (!buffer) {
      const cue = synthesizeStageCue(ctx.sampleRate, topicId, normalized)
      buffer = ctx.createBuffer(2, cue.left.length, ctx.sampleRate)
      buffer.getChannelData(0).set(cue.left)
      buffer.getChannelData(1).set(cue.right)
      this.cache.set(key, buffer)
    }
    return buffer
  }

  primeDuel() {
    if (!this._enabled || this.closed || this.checkHidden() || !this.context) return
    this.blades ??= prepareBlades(this.context)
  }

  prepare(topicId: TopicId, step: number) {
    if (!this._enabled || this.closed || this.checkHidden() || this.context?.state !== 'running') return
    try { this.getOrCreateBuffer(this.context, topicId, step) } catch { /* 触发时重试。 */ }
  }

  // 只读本次拼刀的采样时钟。重播、关闭、切页后旧画面不能借用下一次的起点。
  duelClock() {
    if (this.current?.cue !== 'ink-rain') return
    const generation = this.playGeneration
    return () => {
      const start = this.current?.audioStart
      if (generation !== this.playGeneration || start === undefined || this.context?.state !== 'running') return
      return (this.context.currentTime - start) * 1000
    }
  }

  async play(topicId: CueId, step = 0): Promise<boolean> {
    if (this.closed) return false
    if (this.checkHidden()) {
      this.handleBackgrounded()
      return false
    }
    if (!this._enabled) return false

    // 连点立即撤下旧录音和定时器，合成层最多保留一个极短的淡出尾音。
    this.pruneCompletedVoices()
    if (this.current) this.finish(this.current, 'cancel')
    this.fadeOutActiveVoices(STAGE_CUE_FADE_OUT_SECONDS)

    const request = ++this.playGeneration
    const run: CueRun = { cue: topicId, at: performance.now(), kind: topicId === 'ink-rain' ? 'recording' : 'synth' }
    this.current = run
    const ctx = this.context?.state === 'running' ? this.context : await this.activate()
    if (request !== this.playGeneration) return false
    if (!ctx || !this._enabled || this.closed || this.checkHidden()) {
      if (this.checkHidden()) this.handleBackgrounded()
      else this.finish(run, 'error')
      return false
    }

    let voice: ActiveVoice | undefined
    try {
      const buffer = this.getOrCreateBuffer(ctx, topicId, step)
      const source = ctx.createBufferSource()
      const gainNode = ctx.createGain()
      const now = ctx.currentTime
      const duration = buffer.length / ctx.sampleRate

      const next: ActiveVoice = { run, source, gainNode, stopAt: now + duration, disconnected: false }
      voice = next
      gainNode.gain.value = 1
      if (typeof gainNode.gain.setValueAtTime === 'function') {
        gainNode.gain.setValueAtTime(1, now)
      }
      source.buffer = buffer
      source.connect(gainNode)
      gainNode.connect(ctx.destination)

      this.voices.add(next)
      source.onended = () => this.disconnectVoice(next)
      source.start(now)
      if (topicId === 'ink-rain') {
        run.audioStart = now
        const failed = () => {
          if (this.current !== run || run.kind === 'fallback') return
          run.kind = 'fallback'
          this.event(run, 'error')
        }
        this.primeDuel()
        if (this.blades) run.stopTracks = crossingBlades(ctx, now, gainNode, this.blades, failed)
        else failed()
      }
      this.event(run, 'start')
      return true
    } catch {
      this.finish(run, 'error')
      if (voice) this.disconnectVoice(voice)
      return false
    }
  }

  stop(): void {
    this.playGeneration++
    this.pruneCompletedVoices()
    if (this.current) this.finish(this.current, 'cancel')
    const ctx = this.context
    const now = ctx ? ctx.currentTime : 0
    for (const voice of [...this.voices]) {
      scheduleGainFadeOut(voice.gainNode.gain, now, 0)
      try { voice.source.stop(now) } catch { /* 已停止 */ }
      this.disconnectVoice(voice)
    }
    this.voices.clear()
  }

  private releaseAudio(): void {
    this.cache.clear()
    this.blades = undefined
    const ctx = this.context
    this.context = undefined
    if (ctx && typeof ctx.close === 'function') {
      void Promise.resolve(ctx.close()).catch(() => {})
    }
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    const wasEnabled = this._enabled
    this._enabled = false
    this.stop()
    this.releaseAudio()
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange)
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', this.onPageHide)
    }
    if (wasEnabled) this.notify('dispose')
    this.listeners.clear()
  }
}

export function useStageSfx(
  activeKey?: string,
  options?: AudioContextConstructor | StageSfxPlayerOptions,
  lightweight = false
) {
  const [player] = useState(() => new StageSfxPlayer(options))
  const [enabled, setEnabled] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const prevKey = useRef(activeKey)

  useLayoutEffect(() => {
    const unsubscribe = player.subscribe((nextEnabled, reason) => {
      if (!nextEnabled && (reason === 'background' || reason === 'dispose')) {
        generation.current++
        setFailed(false)
      }
      setEnabled(nextEnabled)
    })
    return () => {
      generation.current++
      unsubscribe()
      player.dispose()
    }
  }, [player])

  useLayoutEffect(() => {
    if (!lightweight) return
    generation.current++
    player.disable({ release: true })
    setFailed(false)
  }, [player, lightweight])

  useLayoutEffect(() => {
    if (prevKey.current !== activeKey) {
      prevKey.current = activeKey
      generation.current++
      player.stop()
      setFailed(false)
    }
  }, [activeKey, player])

  function play(topicId: CueId, step = 0): Promise<boolean> {
    if (!player.enabled) return Promise.resolve(false)
    const id = ++generation.current
    return player.play(topicId, step).then(ok => {
      if (!ok && id === generation.current && player.enabled) {
        player.disable()
        setEnabled(false)
        setFailed(true)
      }
      return ok
    })
  }

  function cue(topicId: CueId, step = 0) {
    if (!player.enabled) return
    void play(topicId, step)
    if (topicId === 'ink-rain') return player.duelClock()
  }

  function stop(): void {
    generation.current++
    player.stop()
  }

  function toggle(): void {
    if (lightweight) return
    setFailed(false)
    if (player.enabled) {
      generation.current++
      player.disable()
      setEnabled(false)
      return
    }
    const id = ++generation.current
    player.setEnabled(true)
    setEnabled(true)
    void player.enable().then(ok => {
      if (!ok && id === generation.current) {
        player.disable()
        setEnabled(false)
        setFailed(true)
      }
    })
  }

  const prepare = (topic: TopicId, step: number) => player.prepare(topic, step)
  return { enabled, failed, toggle, play, cue, stop, prepare, primeDuel: () => player.primeDuel() }
}

export function StageSoundButton({ sound }: { sound: ReturnType<typeof useStageSfx> }) {
  const label = sound.failed
    ? '音效未能播放，点此重试'
    : sound.enabled
      ? '关闭触点音效'
      : '开启触点音效'
  return <button type="button" class="round motion" aria-label={label} aria-pressed={sound.enabled} title={label}
    onClick={sound.toggle}>{sound.failed ? '!' : <Icon name={sound.enabled ? 'volume' : 'quiet'} />}</button>
}
