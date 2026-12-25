import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../common.tsx'
import type { TopicId } from '../topics.ts'

export const STAGE_CUE_MAX_PEAK = 0.45
export const STAGE_CUE_FADE_OUT_SECONDS = 0.03

export const CELESTA_MONTH_SCALE_HZ = [
  349.23, // 01 月 · F4
  392.00, // 02 月 · G4
  440.00, // 03 月 · A4
  493.88, // 04 月 · B4
  523.25, // 05 月 · C5
  587.33, // 06 月 · D5
  659.25, // 07 月 · E5
  698.46, // 08 月 · F5
  783.99, // 09 月 · G5
  880.00, // 10 月 · A5
  987.77, // 11 月 · B5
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
  start: (when?: number) => void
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
  createGain: () => GainNodeLike
}

export type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContextLike

export type StageSfxPlayerOptions = {
  readonly AudioContext?: AudioContextConstructor
  readonly createContext?: () => AudioContextLike
  readonly isHidden?: () => boolean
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

function synthArcadiaOpen(sr: number): SynthesizedStageCue {
  const n = Math.round(0.75 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rngL = createRng('arcadia-open', 0, 1)
  const rngR = createRng('arcadia-open', 0, 2)
  const breezeL = new StateVariableFilter()
  const breezeR = new StateVariableFilter()

  let pluckPhase = 0
  let glidePhase1 = 0
  let glidePhase2 = 0

  for (let i = 0; i < n; i++) {
    const t = i / sr

    // 绳结松脱微弹
    if (t >= 0.004 && t < 0.12) {
      const dt = t - 0.004
      const freq = 236 + 52 * Math.exp(-32 * dt)
      pluckPhase += (TWO_PI * freq) / sr
      const env = (1 - Math.exp(-480 * dt)) * Math.exp(-36 * dt)
      const val = env * (Math.sin(pluckPhase) + 0.28 * Math.sin(2 * pluckPhase)) * 0.18
      addStereo(left, right, i, val, 0.22)
    }

    // 轻盈上浮微风（由右侧沙滩飘向左上裂隙）
    if (t >= 0.012 && t < 0.735) {
      const u = (t - 0.012) / 0.723
      const fc = 460 + 820 * smoothstep(u)
      const env = Math.pow(Math.sin(Math.PI * u), 1.3) * 0.22
      const airL = breezeL.process(rngL(), sr, fc, 3.2).bp
      const airR = breezeR.process(rngR(), sr, fc * 1.04, 3.2).bp
      const pan = 0.26 - 0.48 * smoothstep(u)
      addStereo(left, right, i, airL * env, pan - 0.12)
      addStereo(left, right, i, airR * env, pan + 0.12)
    }

    // 柔和空灵上滑五度泛音（F4 -> C5 与 A4 -> E5 平滑上扬并悬浮共鸣）
    if (t >= 0.024) {
      const dt = t - 0.024
      const f1 = 349.23 + (523.25 - 349.23) * smoothstep(dt / 0.26)
      glidePhase1 += (TWO_PI * f1) / sr
      const env1 = (1 - Math.exp(-36 * dt)) * Math.exp(-2.05 * dt)
      const tone1 =
        env1 *
        (Math.sin(glidePhase1) +
          0.24 * Math.sin(2 * glidePhase1) * Math.exp(-2.2 * dt) +
          0.07 * Math.sin(3 * glidePhase1) * Math.exp(-4.5 * dt)) *
        0.56
      addStereo(left, right, i, tone1, 0.16 - 0.34 * Math.min(1, dt / 0.68))
    }

    if (t >= 0.068) {
      const dt = t - 0.068
      const f2 = 440.0 + (659.25 - 440.0) * smoothstep(dt / 0.27)
      glidePhase2 += (TWO_PI * f2) / sr
      const env2 = (1 - Math.exp(-34 * dt)) * Math.exp(-2.25 * dt)
      const tone2 = env2 * (Math.sin(glidePhase2) + 0.18 * Math.sin(2 * glidePhase2)) * 0.34
      addStereo(left, right, i, tone2, -0.22 + 0.18 * Math.min(1, dt / 0.65))
    }
  }

  return finalizeCue(left, right, sr, 0.34)
}

function synthAutoSave(sr: number, step: number): SynthesizedStageCue {
  const variant = normalizeCueStep(step, 3)
  const pitch = [0.945, 1.0, 1.058][variant]
  const n = Math.round(0.45 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rng = createRng('auto-save', variant, 11)
  const railFilter = new StateVariableFilter()
  const paperFilter = new StateVariableFilter()

  let railPhase = 0
  let stopPhase = 0
  let thudBodyPhase = 0
  let hammerPhase = 0

  for (let i = 0; i < n; i++) {
    const t = i / sr
    const noise = rng()

    // 1. 回车滑轨棘齿清脆滑行（0.006s - 0.186s）
    if (t >= 0.006 && t < 0.186) {
      const dt = t - 0.006
      const u = dt / 0.18
      const teeth = 0.52 + 0.48 * Math.max(0, Math.sin(TWO_PI * (90 * pitch) * dt))
      const env = Math.sin(Math.PI * u) * teeth
      const fc = (1680 + 980 * u) * pitch
      const zip = railFilter.process(noise, sr, fc, 4.4).bp
      railPhase += (TWO_PI * (2240 + 320 * u) * pitch) / sr
      const sample = env * (zip * 0.52 + Math.sin(railPhase) * 0.14)
      addStereo(left, right, i, sample, 0.36 - 0.58 * u)
    }

    // 2. 滑轨止挡微响（0.192s）
    if (t >= 0.192 && t < 0.255) {
      const dt = t - 0.192
      stopPhase += (TWO_PI * 1080 * pitch) / sr
      const env = (1 - Math.exp(-1300 * dt)) * Math.exp(-105 * dt)
      const tick = env * (Math.sin(stopPhase) + 0.45 * Math.sin(2.38 * stopPhase)) * 0.34
      addStereo(left, right, i, tick, -0.22)
    }

    // 3. 纸页短促落锤音（0.244s）
    if (t >= 0.244) {
      const dt = t - 0.244
      const bodyHz = (148 + 92 * Math.exp(-85 * dt)) * pitch
      thudBodyPhase += (TWO_PI * bodyHz) / sr
      hammerPhase += (TWO_PI * 1490 * pitch) / sr
      const bodyEnv = (1 - Math.exp(-1100 * dt)) * Math.exp(-46 * dt)
      const strikeEnv = (1 - Math.exp(-1600 * dt)) * Math.exp(-118 * dt)
      const fiber = dt < 0.025 ? paperFilter.process(noise, sr, 1950 * pitch, 2.2).bp * Math.exp(-150 * dt) : 0
      const thud =
        bodyEnv * Math.sin(thudBodyPhase) * 0.62 +
        strikeEnv * (Math.sin(hammerPhase) + 0.38 * Math.sin(2.04 * hammerPhase)) * 0.34 +
        fiber * 0.32
      addStereo(left, right, i, thud, -0.06 + (variant - 1) * 0.06)
    }
  }

  return finalizeCue(left, right, sr, 0.38)
}

function synthOneMoreFloor(sr: number, step: number): SynthesizedStageCue {
  const cardIdx = normalizeCueStep(step, 5)
  const basePan = [-0.40, -0.20, 0, 0.20, 0.40][cardIdx]
  const woodTune = 1 + (cardIdx - 2) * 0.024
  const n = Math.round(0.38 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rngL = createRng('one-more-floor', cardIdx, 21)
  const rngR = createRng('one-more-floor', cardIdx, 22)
  const parchmentBody = new StateVariableFilter()
  const parchmentEdge = new StateVariableFilter()
  const woodSnap = new StateVariableFilter()

  let mode1 = 0
  let mode2 = 0
  let mode3 = 0

  for (let i = 0; i < n; i++) {
    const t = i / sr

    // 1. 厚羊皮纸卡牌抽收摩挲声（0.005s - 0.165s）
    if (t >= 0.005 && t < 0.165) {
      const dt = t - 0.005
      const u = dt / 0.16
      const grain = 0.76 + 0.24 * Math.sin(TWO_PI * 26 * dt)
      const env = Math.sin(Math.PI * u) * grain
      const body = parchmentBody.process(rngL(), sr, (860 + 720 * u) * woodTune, 2.3).bp
      const edge = parchmentEdge.process(rngR(), sr, (2550 - 650 * u) * woodTune, 3.1).bp
      const pan = clamp(basePan - 0.08 * (1 - u), -0.9, 0.9)
      addStereo(left, right, i, env * body * 0.42, pan - 0.05)
      addStereo(left, right, i, env * edge * 0.24, pan + 0.05)
    }

    // 2. 沉稳低频木桌轻叩（0.152s - 0.38s）
    if (t >= 0.152) {
      const dt = t - 0.152
      const f1 = (124 + 26 * Math.exp(-70 * dt)) * woodTune
      const f2 = 236 * woodTune
      const f3 = 438 * woodTune
      mode1 += (TWO_PI * f1) / sr
      mode2 += (TWO_PI * f2) / sr
      mode3 += (TWO_PI * f3) / sr

      const att = 1 - Math.exp(-950 * dt)
      const knock =
        att *
        (Math.sin(mode1) * Math.exp(-24 * dt) * 0.76 +
          Math.sin(mode2) * Math.exp(-38 * dt) * 0.34 +
          Math.sin(mode3) * Math.exp(-72 * dt) * 0.18)
      const transient = dt < 0.018 ? woodSnap.process(rngL(), sr, 620 * woodTune, 1.8).lp * Math.exp(-190 * dt) * 0.18 : 0
      addStereo(left, right, i, knock + transient, basePan)
      // 木桌面腔体微立体声宽度
      const room = att * Math.sin(mode2 + 0.7) * Math.exp(-34 * dt) * 0.06
      addStereo(left, right, i, room, clamp(basePan + 0.22, -0.95, 0.95))
      addStereo(left, right, i, -room, clamp(basePan - 0.22, -0.95, 0.95))
    }
  }

  return finalizeCue(left, right, sr, 0.37)
}

function synthLunarStudio(sr: number): SynthesizedStageCue {
  const n = Math.round(0.65 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rng = createRng('lunar-studio', 0, 31)
  const wipe1 = new StateVariableFilter()
  const wipe2 = new StateVariableFilter()

  let curtain1Phase = 0
  let curtain2Phase = 0
  let ringL1 = 0
  let ringR1 = 0
  let ringL2 = 0
  let ringR2 = 0
  let crystalPhase = 0

  for (let i = 0; i < n; i++) {
    const t = i / sr
    const noise = rng()

    // 柔润快门双帘轻擦
    if (t >= 0.006 && t < 0.095) {
      const dt = t - 0.006
      const hz = 520 + 250 * Math.exp(-65 * dt)
      curtain1Phase += (TWO_PI * hz) / sr
      const air = wipe1.process(noise, sr, 1580 + 420 * (dt / 0.09), 2.7).bp
      const env = (1 - Math.exp(-700 * dt)) * Math.exp(-52 * dt)
      addStereo(left, right, i, env * (Math.sin(curtain1Phase) * 0.22 + air * 0.28), -0.18)
    }

    if (t >= 0.052 && t < 0.145) {
      const dt = t - 0.052
      const hz = 460 + 180 * Math.exp(-70 * dt)
      curtain2Phase += (TWO_PI * hz) / sr
      const air = wipe2.process(noise, sr, 2080, 3.0).bp
      const env = (1 - Math.exp(-750 * dt)) * Math.exp(-58 * dt)
      addStereo(left, right, i, env * (Math.sin(curtain2Phase) * 0.18 + air * 0.24), 0.18)
    }

    // 晶莹高音显影微鸣（B5 + F#6 + C#7 轻微双耳温润相位差）
    if (t >= 0.068) {
      const dt = t - 0.068
      ringL1 += (TWO_PI * 987.1) / sr
      ringR1 += (TWO_PI * 988.5) / sr
      ringL2 += (TWO_PI * 1480.8) / sr
      ringR2 += (TWO_PI * 1479.2) / sr
      crystalPhase += (TWO_PI * 2217.46) / sr

      const att = 1 - Math.exp(-52 * dt)
      const envMain = att * Math.exp(-4.1 * dt)
      const envHigh = att * Math.exp(-7.4 * dt)
      const sparkle = Math.sin(crystalPhase) * envHigh * 0.14

      left[i] += envMain * (Math.sin(ringL1) * 0.44 + Math.sin(ringL2) * 0.24) + sparkle * 0.82
      right[i] += envMain * (Math.sin(ringR1) * 0.40 + Math.sin(ringR2) * 0.28) + sparkle * 1.12
    }
  }

  return finalizeCue(left, right, sr, 0.33)
}

function synthSnowTurn(sr: number): SynthesizedStageCue {
  const n = Math.round(0.70 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rngWind = createRng('snow-turn', 0, 41)
  const rngAir = createRng('snow-turn', 0, 42)
  const windFilter = new StateVariableFilter()
  const roadFilter = new StateVariableFilter()

  const crystals = [
    { onset: 0.245, hz: 1174.66, amp: 0.36, pan: 0.38 },
    { onset: 0.282, hz: 1479.98, amp: 0.30, pan: 0.54 },
    { onset: 0.318, hz: 1760.00, amp: 0.26, pan: 0.44 },
    { onset: 0.356, hz: 2349.32, amp: 0.19, pan: 0.62 }
  ] as const

  for (let i = 0; i < n; i++) {
    const t = i / sr

    // 低机位掠弯风声扫频（立体声由左 -0.84 向右 +0.84 掠过）
    if (t >= 0.004 && t < 0.585) {
      const u = (t - 0.004) / 0.581
      const apex = Math.sin(Math.PI * Math.pow(u, 0.82))
      const fc = 300 + 1060 * apex
      const env = Math.pow(Math.sin(Math.PI * u), 0.88)
      const wind = windFilter.process(rngWind(), sr, fc, 2.6).bp
      const lowRush = roadFilter.process(rngAir(), sr, 185 + 95 * apex, 1.3).lp
      const pan = -0.84 + 1.68 * smoothstep(u)
      addStereo(left, right, i, env * (wind * 0.56 + lowRush * 0.20), pan)
    }

    // 出弯见雪清透高音冰晶泛音
    for (const c of crystals) {
      if (t >= c.onset) {
        const dt = t - c.onset
        const phase = TWO_PI * c.hz * dt
        const env = (1 - Math.exp(-240 * dt)) * Math.exp(-5.8 * dt)
        const val = env * (Math.sin(phase) + 0.16 * Math.sin(2.004 * phase) * Math.exp(-8 * dt)) * c.amp
        addStereo(left, right, i, val, c.pan)
      }
    }
  }

  return finalizeCue(left, right, sr, 0.36)
}

function synthSeventhWindow(sr: number): SynthesizedStageCue {
  const n = Math.round(0.32 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rng1 = createRng('seventh-window', 0, 51)
  const rng2 = createRng('seventh-window', 0, 52)
  const snap1 = new StateVariableFilter()
  const snap2 = new StateVariableFilter()

  const pulses = [
    { onset: 0.022, f1: 1140, f2: 2420, f3: 3860, damp: 168, pan: -0.20, glint: 0, filter: snap1, rng: rng1, snapHz: 2550 },
    { onset: 0.150, f1: 1365, f2: 2840, f3: 4320, damp: 176, pan: 0.22, glint: 0.026, filter: snap2, rng: rng2, snapHz: 3050 }
  ] as const

  for (let i = 0; i < n; i++) {
    const t = i / sr
    for (const p of pulses) {
      if (t >= p.onset) {
        const dt = t - p.onset
        if (dt < 0.075) {
          const att = 1 - Math.exp(-2400 * dt)
          const env = att * Math.exp(-p.damp * dt)
          const modes =
            Math.sin(TWO_PI * p.f1 * dt) * 0.56 +
            Math.sin(TWO_PI * p.f2 * dt) * 0.38 +
            Math.sin(TWO_PI * p.f3 * dt) * 0.22
          const transient =
            dt < 0.012 ? p.filter.process(p.rng(), sr, p.snapHz, 4.2).bp * Math.exp(-340 * dt) * 0.55 : 0
          addStereo(left, right, i, env * modes + transient, p.pan)
        }
        if (p.glint > 0 && dt < 0.15) {
          const glintEnv = (1 - Math.exp(-400 * dt)) * Math.exp(-28 * dt)
          addStereo(left, right, i, glintEnv * Math.sin(TWO_PI * 1975.53 * dt) * p.glint, p.pan + 0.12)
        }
      }
    }
  }

  return finalizeCue(left, right, sr, 0.38)
}

function synthFullSail(sr: number): SynthesizedStageCue {
  const n = Math.round(0.80 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rngRope = createRng('full-sail', 0, 61)
  const rngSea = createRng('full-sail', 0, 62)
  const ropeFilter = new StateVariableFilter()
  const breezeFilterL = new StateVariableFilter()
  const breezeFilterR = new StateVariableFilter()

  const creaks = [
    { onset: 0.010, fStart: 238, fEnd: 315, pan: -0.26, amp: 0.32 },
    { onset: 0.056, fStart: 272, fEnd: 352, pan: -0.18, amp: 0.29 },
    { onset: 0.104, fStart: 306, fEnd: 388, pan: -0.10, amp: 0.26 }
  ]
  const creakPhases = [0, 0, 0]

  // G 大三和弦开阔排布（G4 - B4 - D5 - G5）
  const chord = [
    { onset: 0.125, hz: 392.00, amp: 0.42, pan: -0.40 },
    { onset: 0.158, hz: 493.88, amp: 0.35, pan: 0.36 },
    { onset: 0.190, hz: 587.33, amp: 0.32, pan: -0.04 },
    { onset: 0.222, hz: 783.99, amp: 0.20, pan: 0.20 }
  ] as const

  for (let i = 0; i < n; i++) {
    const t = i / sr

    // 1. 麻绳缆索拉紧木滑轮微响
    for (let k = 0; k < creaks.length; k++) {
      const c = creaks[k]
      if (t >= c.onset && t < c.onset + 0.075) {
        const dt = t - c.onset
        const hz = c.fStart + (c.fEnd - c.fStart) * (1 - Math.exp(-42 * dt))
        creakPhases[k] += (TWO_PI * hz) / sr
        const env = (1 - Math.exp(-650 * dt)) * Math.exp(-46 * dt)
        const wood = Math.sin(creakPhases[k]) + 0.36 * Math.sin(2 * creakPhases[k]) + 0.18 * Math.sin(3 * creakPhases[k])
        const hemp = ropeFilter.process(rngRope(), sr, 1180 + k * 140, 3.4).bp * 0.45
        addStereo(left, right, i, env * (wood * 0.65 + hemp) * c.amp, c.pan)
      }
    }

    // 2. 开阔大三和弦海风鼓帆泛音
    if (t >= 0.12 && t < 0.785) {
      const u = (t - 0.12) / 0.665
      const swell = Math.pow(Math.sin(Math.PI * u), 1.15) * 0.13
      const seaNoise = rngSea()
      const airL = breezeFilterL.process(seaNoise, sr, 660 + 300 * u, 2.8).bp
      const airR = breezeFilterR.process(-seaNoise * 0.8 + rngRope() * 0.6, sr, 710 + 310 * u, 2.8).bp
      addStereo(left, right, i, airL * swell, -0.32)
      addStereo(left, right, i, airR * swell, 0.32)
    }

    for (const voice of chord) {
      if (t >= voice.onset) {
        const dt = t - voice.onset
        const phase = TWO_PI * voice.hz * dt
        const env = (1 - Math.exp(-19 * dt)) * Math.exp(-2.85 * dt)
        const harmonic = Math.sin(phase) + 0.24 * Math.sin(2 * phase) * Math.exp(-2.5 * dt)
        addStereo(left, right, i, env * harmonic * voice.amp, voice.pan)
      }
    }
  }

  return finalizeCue(left, right, sr, 0.36)
}

function synthFiveTowers(sr: number): SynthesizedStageCue {
  const n = Math.round(1.15 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)

  // 五声音阶 C5-D5-E5-G5-A5 由近及远，立体声左右交替，末尾附峡谷对岸微弱回响
  const beacons = [
    { onset: 0.020, hz: FIVE_TOWERS_SCALE_HZ[0], amp: 0.62, pan: -0.54, bright: 1.0 },
    { onset: 0.195, hz: FIVE_TOWERS_SCALE_HZ[1], amp: 0.50, pan: 0.48, bright: 0.84 },
    { onset: 0.370, hz: FIVE_TOWERS_SCALE_HZ[2], amp: 0.40, pan: -0.40, bright: 0.70 },
    { onset: 0.545, hz: FIVE_TOWERS_SCALE_HZ[3], amp: 0.31, pan: 0.34, bright: 0.56 },
    { onset: 0.720, hz: FIVE_TOWERS_SCALE_HZ[4], amp: 0.24, pan: -0.26, bright: 0.44 },
    { onset: 0.900, hz: FIVE_TOWERS_SCALE_HZ[4], amp: 0.11, pan: 0.36, bright: 0.22 }
  ] as const

  for (let i = 0; i < n; i++) {
    const t = i / sr
    for (const b of beacons) {
      if (t >= b.onset) {
        const dt = t - b.onset
        const phase = TWO_PI * b.hz * dt
        const env = (1 - Math.exp(-260 * dt)) * Math.exp(-9.2 * dt)
        const overtones =
          Math.sin(phase) +
          0.25 * b.bright * Math.sin(2 * phase) * Math.exp(-10 * dt) +
          0.08 * b.bright * Math.sin(3 * phase) * Math.exp(-16 * dt)
        addStereo(left, right, i, env * overtones * b.amp, b.pan)
      }
    }
  }

  return finalizeCue(left, right, sr, 0.37)
}

function synthAutumnRise(sr: number): SynthesizedStageCue {
  const n = Math.round(0.95 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)

  // 四层七扇窗（2 + 2 + 2 + 1）晶莹玻璃泛音逐级上行琶音
  const windows = [
    { onset: 0.020, hz: 698.46, amp: 0.36, pan: -0.28 }, // Tier 1-A (F5)
    { onset: 0.095, hz: 783.99, amp: 0.35, pan: 0.24 },  // Tier 1-B (G5)
    { onset: 0.195, hz: 880.00, amp: 0.35, pan: -0.32 }, // Tier 2-A (A5)
    { onset: 0.270, hz: 1046.50, amp: 0.34, pan: 0.28 }, // Tier 2-B (C6)
    { onset: 0.370, hz: 1174.66, amp: 0.33, pan: -0.22 }, // Tier 3-A (D6)
    { onset: 0.445, hz: 1396.91, amp: 0.33, pan: 0.32 }, // Tier 3-B (F6)
    { onset: 0.560, hz: 1760.00, amp: 0.38, pan: 0.08 }  // Tier 4   (A6 顶层天际单窗)
  ] as const

  for (let i = 0; i < n; i++) {
    const t = i / sr
    for (let wIdx = 0; wIdx < windows.length; wIdx++) {
      const w = windows[wIdx]
      if (t >= w.onset) {
        const dt = t - w.onset
        const phase = TWO_PI * w.hz * dt
        const decay = wIdx === 6 ? 4.4 : 6.4
        const env = (1 - Math.exp(-340 * dt)) * Math.exp(-decay * dt)
        const glass =
          Math.sin(phase) +
          0.19 * Math.sin(2.003 * phase) * Math.exp(-7 * dt) +
          (wIdx === 6 ? 0.16 * Math.sin(TWO_PI * 2093.0 * dt) * Math.exp(-6.5 * dt) : 0)
        addStereo(left, right, i, env * glass * w.amp, w.pan)
      }
    }
  }

  return finalizeCue(left, right, sr, 0.35)
}

function synthInkRain(sr: number): SynthesizedStageCue {
  const n = Math.round(0.85 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)

  // 一滴雨水落入水面倒月的上扬频率包络与两圈克制涟漪回响
  const drops = [
    { onset: 0.015, hz: 436, chirp: 0.061, att: 600, dec: 13.8, amp: 0.62, pan: 0.16 },
    { onset: 0.155, hz: 668, chirp: 0.042, att: 420, dec: 11.2, amp: 0.23, pan: -0.26 },
    { onset: 0.320, hz: 524, chirp: 0.022, att: 240, dec: 6.2, amp: 0.11, pan: 0.34 }
  ] as const

  for (let i = 0; i < n; i++) {
    const t = i / sr
    for (const d of drops) {
      if (t >= d.onset) {
        const dt = t - d.onset
        const phase = TWO_PI * d.hz * (dt + d.chirp * (Math.exp(-13 * dt) - 1))
        const env = (1 - Math.exp(-d.att * dt)) * Math.exp(-d.dec * dt)
        const harmonics = Math.sin(phase) + 0.22 * Math.sin(2 * phase) * Math.exp(-4 * dt)
        addStereo(left, right, i, env * harmonics * d.amp, d.pan)
      }
    }
  }

  return finalizeCue(left, right, sr, 0.34)
}

function synthSunsetRadio(sr: number, step: number): SynthesizedStageCue {
  const channel = normalizeCueStep(step, 3)
  const n = Math.round(0.36 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const rngL = createRng('sunset-radio', channel, 71)
  const rngR = createRng('sunset-radio', channel, 72)
  const bandL = new StateVariableFilter()
  const bandR = new StateVariableFilter()
  const warmL = new StateVariableFilter()
  const warmR = new StateVariableFilter()

  const stations = [
    { f1: 523.25, f2: 659.25, pan: -0.24 }, // FM 89.4 路况台
    { f1: 698.46, f2: 880.00, pan: 0.00 },  // FM 96.8 点歌台
    { f1: 932.33, f2: 1174.66, pan: 0.24 }  // FM 104.2 新闻台
  ] as const
  const station = stations[channel]

  for (let i = 0; i < n; i++) {
    const t = i / sr

    // 1. 35ms 短促温暖调频白噪沙沙声 + 旋钮轻触（0.004s - 0.039s）
    if (t >= 0.004 && t < 0.039) {
      const dt = t - 0.004
      const u = dt / 0.035
      const env = Math.sin(Math.PI * u)
      const bpL = bandL.process(rngL(), sr, 1180 + 520 * u, 0.9).bp
      const bpR = bandR.process(rngR(), sr, 1260 + 520 * u, 0.9).bp
      const hissL = warmL.process(bpL, sr, 2650, 0.75).lp
      const hissR = warmR.process(bpR, sr, 2650, 0.75).lp
      const dialClick = dt < 0.012 ? Math.sin(TWO_PI * 440 * dt) * Math.exp(-220 * dt) * 0.24 : 0
      addStereo(left, right, i, env * hissL * 0.98 + dialClick, station.pan - 0.14)
      addStereo(left, right, i, env * hissR * 0.98 + dialClick, station.pan + 0.14)
    }

    // 2. 锁定电台双短音（0.042s & 0.104s）
    if (t >= 0.042 && t < 0.145) {
      const dt = t - 0.042
      const phase = TWO_PI * station.f1 * dt
      const env = (1 - Math.exp(-380 * dt)) * Math.exp(-15 * dt)
      const val = env * (Math.sin(phase) + 0.16 * Math.sin(2 * phase)) * 0.44
      addStereo(left, right, i, val, station.pan - 0.08)
    }
    if (t >= 0.104) {
      const dt = t - 0.104
      const phase = TWO_PI * station.f2 * dt
      const env = (1 - Math.exp(-360 * dt)) * Math.exp(-9.8 * dt)
      const val = env * (Math.sin(phase) + 0.14 * Math.sin(2 * phase) * Math.exp(-6 * dt)) * 0.52
      addStereo(left, right, i, val, station.pan + 0.08)
    }
  }

  return finalizeCue(left, right, sr, 0.36)
}

function synthTwelveChimes(sr: number, step: number): SynthesizedStageCue {
  const monthIdx = normalizeCueStep(step, 12)
  const hz = CELESTA_MONTH_SCALE_HZ[monthIdx]
  const isMidnightFinale = monthIdx === 11
  const n = Math.round(0.90 * sr)
  const left = new Float32Array(n)
  const right = new Float32Array(n)

  const plateAngle = ((monthIdx + 1) % 12) * (Math.PI / 6)
  const clockPan = isMidnightFinale ? 0.20 : Math.sin(plateAngle) * 0.28

  for (let i = 0; i < n; i++) {
    const t = i / sr
    if (t >= 0.008) {
      const dt = t - 0.008
      const phase = TWO_PI * hz * dt
      const att = 1 - Math.exp(-420 * dt)
      const tine = 0.052 * Math.sin(5.38 * phase) * Math.exp(-44 * dt)
      const celesta =
        att *
        (Math.sin(phase) * Math.exp(-3.15 * dt) +
          0.22 * Math.sin(2 * phase) * Math.exp(-5.4 * dt) +
          0.075 * Math.sin(3 * phase) * Math.exp(-9.6 * dt) +
          tine)
      addStereo(left, right, i, celesta * (isMidnightFinale ? 0.46 : 0.58), clockPan)

      // 钟琴音板微立体声空间余韵
      const chamber = att * Math.sin(phase + 0.65) * Math.exp(-3.8 * dt) * 0.065
      addStereo(left, right, i, chamber, clamp(clockPan + 0.25, -0.95, 0.95))
      addStereo(left, right, i, -chamber, clamp(clockPan - 0.25, -0.95, 0.95))

      // 第 12 声（12 月 · 星树姜饼）叠入柔和低八度 C5 双音共鸣与星顶微光
      if (isMidnightFinale && t >= 0.014) {
        const dtLow = t - 0.014
        const lowHz = hz * 0.5
        const lowPhase = TWO_PI * lowHz * dtLow
        const lowAtt = 1 - Math.exp(-300 * dtLow)
        const lowVoice =
          lowAtt *
          (Math.sin(lowPhase) * Math.exp(-2.85 * dtLow) * 0.44 +
            0.18 * Math.sin(2 * lowPhase) * Math.exp(-4.6 * dtLow) * 0.44 +
            0.08 * Math.sin(TWO_PI * (hz * 2) * dtLow) * Math.exp(-7.2 * dtLow))
        addStereo(left, right, i, lowVoice, -0.22)
      }
    }
  }

  return finalizeCue(left, right, sr, isMidnightFinale ? 0.39 : 0.36)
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

type ActiveVoice = {
  readonly source: AudioBufferSourceNodeLike
  readonly gainNode: GainNodeLike
  stopAt: number
  disconnected: boolean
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

  disable(): void {
    this.setEnabled(false)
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
      if (now >= voice.stopAt) {
        this.disconnectVoice(voice)
        continue
      }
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

  async play(topicId: CueId, step = 0): Promise<boolean> {
    if (this.closed) return false
    if (this.checkHidden()) {
      this.handleBackgrounded()
      return false
    }
    if (!this._enabled) return false

    // 快速连点或切月时，先把上一条未播完的节点在 30ms 内平滑淡出停止
    this.pruneCompletedVoices()
    this.fadeOutActiveVoices(STAGE_CUE_FADE_OUT_SECONDS)

    const request = ++this.playGeneration
    const ctx = await this.activate()
    if (request !== this.playGeneration) return false
    if (!ctx || !this._enabled || this.closed || this.checkHidden()) {
      if (this.checkHidden()) this.handleBackgrounded()
      return false
    }

    try {
      this.pruneCompletedVoices()
      this.fadeOutActiveVoices(STAGE_CUE_FADE_OUT_SECONDS)

      const buffer = this.getOrCreateBuffer(ctx, topicId, step)
      const source = ctx.createBufferSource()
      const gainNode = ctx.createGain()
      const now = ctx.currentTime
      const duration = buffer.length / ctx.sampleRate

      gainNode.gain.value = 1
      if (typeof gainNode.gain.setValueAtTime === 'function') {
        gainNode.gain.setValueAtTime(1, now)
      }
      source.buffer = buffer
      source.connect(gainNode)
      gainNode.connect(ctx.destination)

      const voice: ActiveVoice = {
        source,
        gainNode,
        stopAt: now + duration,
        disconnected: false
      }
      this.voices.add(voice)
      source.onended = () => {
        this.disconnectVoice(voice)
      }
      source.start(now)
      return true
    } catch {
      return false
    }
  }

  stop(): void {
    this.playGeneration++
    const ctx = this.context
    const now = ctx ? ctx.currentTime : 0
    for (const voice of [...this.voices]) {
      scheduleGainFadeOut(voice.gainNode.gain, now, 0)
      try { voice.source.stop(now) } catch { /* 已停止 */ }
      this.disconnectVoice(voice)
    }
    this.voices.clear()
  }

  dispose(): void {
    if (this.closed) return
    this.closed = true
    const wasEnabled = this._enabled
    this._enabled = false
    this.stop()
    this.cache.clear()
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange)
    }
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('pagehide', this.onPageHide)
    }
    if (wasEnabled) this.notify('dispose')
    this.listeners.clear()
    const ctx = this.context
    this.context = undefined
    if (ctx && typeof ctx.close === 'function') {
      void Promise.resolve(ctx.close()).catch(() => {})
    }
  }
}

export function useStageSfx(
  activeKey?: string,
  options?: AudioContextConstructor | StageSfxPlayerOptions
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

  function cue(topicId: CueId, step = 0): void {
    if (!player.enabled) return
    void play(topicId, step)
  }

  function stop(): void {
    generation.current++
    player.stop()
  }

  function toggle(): void {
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

  return { enabled, failed, toggle, play, cue, stop }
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
