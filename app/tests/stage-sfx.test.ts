import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { topics, type TopicId } from '../src/topics.ts'
import { stageBeats } from '../src/topics/stage-beats.ts'
import { bladeTracks } from '../src/topics/soundtrack.ts'
import type * as StageSfxModule from '../src/topics/stage-sfx.tsx'

type RenderedNode = {
  type: string
  props: Record<string, unknown>
  children: Array<RenderedNode | string>
}

type HookMountResult = {
  readonly getSound: () => ReturnType<typeof StageSfxModule.useStageSfx>
  readonly snapshot: () => Array<RenderedNode | string>
  readonly clickButton: () => Promise<void>
  readonly flush: () => Promise<void>
  readonly rerender: (nextKey?: string) => void
  readonly unmount: () => void
}

async function loadStageSfxHarness() {
  const entry = `
    import { h, render } from 'preact'
    import * as sfx from './src/topics/stage-sfx.tsx'
    export * from './src/topics/stage-sfx.tsx'

    class MiniNode {
      constructor() {
        this.parentNode = null
        this.childNodes = []
      }
      get firstChild() { return this.childNodes[0] || null }
      get nextSibling() {
        if (!this.parentNode) return null
        const idx = this.parentNode.childNodes.indexOf(this)
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] || null) : null
      }
      appendChild(child) {
        return this.insertBefore(child, null)
      }
      insertBefore(child, ref) {
        if (child.parentNode) child.parentNode.removeChild(child)
        child.parentNode = this
        const idx = ref ? this.childNodes.indexOf(ref) : -1
        if (idx >= 0) this.childNodes.splice(idx, 0, child)
        else this.childNodes.push(child)
        return child
      }
      removeChild(child) {
        const idx = this.childNodes.indexOf(child)
        if (idx >= 0) {
          this.childNodes.splice(idx, 1)
          child.parentNode = null
        }
        return child
      }
    }

    class MiniText extends MiniNode {
      constructor(data) {
        super()
        this.nodeType = 3
        this.data = String(data)
      }
      set nodeValue(v) { this.data = String(v ?? '') }
      get nodeValue() { return this.data }
    }

    class MiniElement extends MiniNode {
      constructor(tag, ns) {
        super()
        this.nodeType = 1
        this.nodeName = tag
        this.localName = tag
        this.namespaceURI = ns || 'http://www.w3.org/1999/xhtml'
        this.attributes = new Map()
        this.listeners = new Map()
        this.style = {}
        this.onclick = null
      }
      setAttribute(k, v) { this.attributes.set(k, String(v)) }
      setAttributeNS(_ns, k, v) { this.attributes.set(k, String(v)) }
      removeAttribute(k) { this.attributes.delete(k) }
      removeAttributeNS(_ns, k) { this.attributes.delete(k) }
      addEventListener(type, fn) {
        const list = this.listeners.get(type) || []
        list.push(fn)
        this.listeners.set(type, list)
      }
      removeEventListener(type, fn) {
        const list = this.listeners.get(type) || []
        this.listeners.set(type, list.filter(item => item !== fn))
      }
      dispatchClick() {
        const list = this.listeners.get('click') || []
        const evt = { type: 'click', target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }
        for (const fn of [...list]) fn.call(this, evt)
      }
    }

    function createMiniDoc() {
      const docListeners = new Map()
      return {
        hidden: false,
        createElement(tag) { return new MiniElement(tag, 'http://www.w3.org/1999/xhtml') },
        createElementNS(ns, tag) { return new MiniElement(tag, ns) },
        createTextNode(text) { return new MiniText(text) },
        addEventListener(type, fn) {
          const list = docListeners.get(type) || []
          list.push(fn)
          docListeners.set(type, list)
        },
        removeEventListener(type, fn) {
          const list = docListeners.get(type) || []
          docListeners.set(type, list.filter(item => item !== fn))
        },
        emit(type) {
          const list = docListeners.get(type) || []
          for (const fn of [...list]) fn({ type })
        }
      }
    }

    function serialize(node) {
      if (node.nodeType === 3) return node.data
      const props = Object.fromEntries(node.attributes.entries())
      return {
        type: node.localName,
        props,
        children: node.childNodes.map(serialize)
      }
    }

    export function mountHookHarness(initialKey, options, customDoc) {
      const doc = customDoc || createMiniDoc()
      const container = new MiniElement('div')
      container.ownerDocument = doc
      let latestSound = null

      function Probe(props) {
        latestSound = sfx.useStageSfx(props.activeKey, options)
        return h(sfx.StageSoundButton, { sound: latestSound })
      }

      function withDoc(fn) {
        const prevDoc = globalThis.document
        globalThis.document = doc
        try {
          return fn()
        } finally {
          if (prevDoc === undefined) delete globalThis.document
          else globalThis.document = prevDoc
        }
      }

      async function withDocAsync(fn) {
        const prevDoc = globalThis.document
        globalThis.document = doc
        try {
          await fn()
          await new Promise(r => setTimeout(r, 0))
        } finally {
          if (prevDoc === undefined) delete globalThis.document
          else globalThis.document = prevDoc
        }
      }

      withDoc(() => render(h(Probe, { activeKey: initialKey }), container))

      return {
        getSound() { return latestSound },
        snapshot() { return container.childNodes.map(serialize) },
        async clickButton() {
          await withDocAsync(() => {
            const btn = container.childNodes[0]
            btn.dispatchClick()
          })
        },
        async flush() {
          await withDocAsync(() => {})
        },
        rerender(nextKey) {
          withDoc(() => render(h(Probe, { activeKey: nextKey }), container))
        },
        unmount() {
          withDoc(() => render(null, container))
        }
      }
    }

    export { createMiniDoc }
  `
  const bundled = await build({
    stdin: {
      contents: entry,
      resolveDir: resolve('.'),
      sourcefile: 'stage-sfx-harness.tsx',
      loader: 'tsx'
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false
  })
  const code = bundled.outputFiles[0].text
  const url = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64')
  return import(url) as Promise<typeof StageSfxModule & {
    mountHookHarness: (
      initialKey?: string,
      options?: StageSfxModule.AudioContextConstructor | StageSfxModule.StageSfxPlayerOptions,
      customDoc?: { hidden: boolean, emit: (type: string) => void }
    ) => HookMountResult
    createMiniDoc: () => {
      hidden: boolean
      emit: (type: string) => void
      addEventListener: (type: string, fn: () => void) => void
      removeEventListener: (type: string, fn: () => void) => void
    }
  }>
}

class MockParam implements StageSfxModule.AudioParamLike {
  value = 1
  setCalls: Array<[number, number]> = []
  ramps: Array<[number, number]> = []
  cancelledAt: number[] = []
  cancelAndHoldAtTime(time: number) { this.cancelledAt.push(time) }
  cancelScheduledValues(time: number) { this.cancelledAt.push(time) }
  setValueAtTime(value: number, time: number) {
    this.value = value
    this.setCalls.push([value, time])
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.value = value
    this.ramps.push([value, time])
  }
}

class MockGain implements StageSfxModule.GainNodeLike {
  gain = new MockParam()
  connectedTo: unknown = undefined
  disconnected = false
  connect(dest: unknown) { this.connectedTo = dest; return dest }
  disconnect() { this.disconnected = true; this.connectedTo = undefined }
}

class MockSource implements StageSfxModule.AudioBufferSourceNodeLike {
  buffer: StageSfxModule.AudioBufferLike | null = null
  onended: (() => void) | null = null
  connectedGain?: MockGain
  disconnected = false
  startedAt?: number
  stoppedAt?: number
  connect(dest: unknown) {
    this.connectedGain = dest as MockGain
    return dest
  }
  disconnect() {
    this.disconnected = true
    this.connectedGain = undefined
  }
  start(when = 0) { this.startedAt = when }
  stop(when = 0) { this.stoppedAt = when }
}

class MockAudioClock implements StageSfxModule.AudioContextLike {
  sampleRate = 48000
  currentTime = 5
  state = 'suspended'
  destination = { kind: 'destination' }
  sources: MockSource[] = []
  gains: MockGain[] = []
  resumes = 0
  suspends = 0
  closes = 0
  failResume = false

  async resume() {
    this.resumes++
    if (this.failResume) throw new Error('audio blocked')
    this.state = 'running'
  }
  async suspend() {
    this.suspends++
    this.state = 'suspended'
  }
  async close() {
    this.closes++
    this.state = 'closed'
  }
  createBuffer(channels: number, length: number, sampleRate: number): StageSfxModule.AudioBufferLike {
    const data = Array.from({ length: channels }, () => new Float32Array(length))
    return {
      length,
      sampleRate,
      numberOfChannels: channels,
      duration: length / sampleRate,
      getChannelData: (ch: number) => data[ch]
    }
  }
  createBufferSource(): MockSource {
    const src = new MockSource()
    this.sources.push(src)
    return src
  }
  createGain(): MockGain {
    const g = new MockGain()
    this.gains.push(g)
    return g
  }
}

function rmsRange(buf: Float32Array, sr: number, tStart: number, tEnd: number): number {
  const i0 = Math.max(0, Math.floor(tStart * sr))
  const i1 = Math.min(buf.length, Math.ceil(tEnd * sr))
  if (i1 <= i0) return 0
  let sum = 0
  for (let i = i0; i < i1; i++) sum += buf[i] * buf[i]
  return Math.sqrt(sum / (i1 - i0))
}

function stereoRmsRange(cue: StageSfxModule.SynthesizedStageCue, sr: number, tStart: number, tEnd: number): number {
  const l = rmsRange(cue.left, sr, tStart, tEnd)
  const r = rmsRange(cue.right, sr, tStart, tEnd)
  return Math.sqrt(0.5 * (l * l + r * r))
}

// Goertzel 单频点能量提取，用于精确核验音阶基频与泛音区分度
function goertzelMagnitude(
  buf: Float32Array,
  sr: number,
  targetHz: number,
  tStart = 0,
  tEnd?: number
): number {
  const i0 = Math.max(0, Math.floor(tStart * sr))
  const i1 = Math.min(buf.length, tEnd !== undefined ? Math.ceil(tEnd * sr) : buf.length)
  const count = i1 - i0
  if (count <= 2) return 0
  const omega = (2 * Math.PI * targetHz) / sr
  const coeff = 2 * Math.cos(omega)
  let s1 = 0
  let s2 = 0
  for (let i = i0; i < i1; i++) {
    const s0 = buf[i] + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2
  return Math.sqrt(Math.max(0, power)) / count
}

function zeroCrossingRate(buf: Float32Array, sr: number, tStart: number, tEnd: number): number {
  const i0 = Math.max(1, Math.floor(tStart * sr))
  const i1 = Math.min(buf.length, Math.ceil(tEnd * sr))
  if (i1 <= i0) return 0
  let crossings = 0
  for (let i = i0; i < i1; i++) {
    if ((buf[i - 1] >= 0 && buf[i] < 0) || (buf[i - 1] < 0 && buf[i] >= 0)) crossings++
  }
  return crossings / ((i1 - i0) / sr)
}

const sfxPromise = loadStageSfxHarness()

const EXPECTED_DURATIONS: Record<TopicId, number> = {
  'arcadia-open': 1.54,
  'auto-save': 0.92,
  'one-more-floor': 1.70,
  'lunar-studio': 1.48,
  'snow-turn': 1.17,
  'seventh-window': 0.818,
  'full-sail': 1.265,
  'five-towers': 1.75,
  'autumn-rise': 1.255,
  'ink-rain': 3.96,
  'sunset-radio': 1.125,
  'twelve-chimes': 0.90
}

test('全部 12 章纯双声道 PCM 确定性合成：时长、首尾平滑无爆音、零 DC 偏移、立体声差异与峰值 <= 0.45', async () => {
  const sfx = await sfxPromise
  const sr = 48000
  assert.equal(topics.length, 12)

  for (const stage of topics) {
    const id = stage.id
    const cueA = sfx.synthesizeStageCue(sr, id, 0)
    const cueB = sfx.synthesizeStageCue(sr, id, 0)

    // 1. 纯数学 100% 确定性
    assert.equal(cueA.left.length, cueA.right.length)
    assert.deepEqual(cueA.left, cueB.left, `${id} 左声道必须完全确定性一致`)
    assert.deepEqual(cueA.right, cueB.right, `${id} 右声道必须完全确定性一致`)

    // 2. 时长精度核验
    assert.ok(
      Math.abs(cueA.durationSeconds - EXPECTED_DURATIONS[id]) < 0.015,
      `${id} 时长偏离预期: ${cueA.durationSeconds} vs ${EXPECTED_DURATIONS[id]}`
    )

    // 3. 峰值严格 <= 0.45，无 NaN / Infinity，且有清晰有效声能
    let peak = 0
    let sumL = 0
    let sumR = 0
    let stereoDiffEnergy = 0
    let maxStepDelta = 0
    for (let i = 0; i < cueA.left.length; i++) {
      const l = cueA.left[i]
      const r = cueA.right[i]
      assert.ok(Number.isFinite(l) && Number.isFinite(r), `${id} 出现非有限采样点`)
      peak = Math.max(peak, Math.abs(l), Math.abs(r))
      sumL += l
      sumR += r
      stereoDiffEnergy += (l - r) * (l - r)
      if (i > 0) {
        maxStepDelta = Math.max(
          maxStepDelta,
          Math.abs(l - cueA.left[i - 1]),
          Math.abs(r - cueA.right[i - 1])
        )
      }
    }
    assert.ok(peak >= 0.25 && peak <= 0.45, `${id} 峰值越界: ${peak}`)
    assert.ok(Math.abs(sumL / cueA.left.length) < 0.0015, `${id} 左声道存在残留 DC 偏移`)
    assert.ok(Math.abs(sumR / cueA.right.length) < 0.0015, `${id} 右声道存在残留 DC 偏移`)
    assert.ok(stereoDiffEnergy > 1e-3, `${id} 必须具备真实双声道立体声空间相位差`)
    assert.ok(maxStepDelta < 0.18, `${id} 相邻采样斜率过大，疑似脉冲爆音: ${maxStepDelta}`)

    // 4. 首尾严格归零与包络平滑起落
    assert.equal(cueA.left[0], 0, `${id} 首采样未归零`)
    assert.equal(cueA.right[0], 0, `${id} 首采样未归零`)
    assert.equal(cueA.left[cueA.left.length - 1], 0, `${id} 尾采样未归零`)
    assert.equal(cueA.right[cueA.right.length - 1], 0, `${id} 尾采样未归零`)
    assert.ok(Math.abs(cueA.left[1]) < 0.005 && Math.abs(cueA.right[1]) < 0.005, `${id} 淡入过陡`)
    assert.ok(
      Math.abs(cueA.left[cueA.left.length - 2]) < 0.005 &&
        Math.abs(cueA.right[cueA.right.length - 2]) < 0.005,
      `${id} 淡出过陡`
    )
  }
})

test('各月声学特征核验：01 上滑泛音、02 打字机三档音高与落锤、03 五卡摆位与低频木叩、05 左向右掠弯、06 双段高阻尼棘轮', async () => {
  const sfx = await sfxPromise
  const sr = 48000

  // 01: 弹绳后上滑至 C5，气球碰到裂隙时留下极短的擦响。
  const c01 = sfx.synthesizeStageCue(sr, 'arcadia-open', 0)
  const early523 = goertzelMagnitude(c01.left, sr, 523.25, 0.03, 0.16)
  const late523 = goertzelMagnitude(c01.left, sr, 523.25, 0.30, 0.62)
  assert.ok(late523 > early523 * 1.4, '01 上滑后段 C5 泛音应显著增强')

  // 02: step % 3 三档音高区分，逐一核对键锤与回车止挡。
  const c02Steps = [0, 1, 2, 3].map(s => sfx.synthesizeStageCue(sr, 'auto-save', s))
  assert.deepEqual(c02Steps[0].left, c02Steps[3].left, '02 step % 3 应循环同构')
  assert.notDeepEqual(c02Steps[0].left, c02Steps[1].left)
  assert.notDeepEqual(c02Steps[1].left, c02Steps[2].left)
  const zcr02 = [0, 1, 2].map(i => zeroCrossingRate(c02Steps[i].left, sr, 0.02, 0.17))
  assert.ok(zcr02[0] < zcr02[1] && zcr02[1] < zcr02[2], `02 三档音高应单调递增: ${zcr02}`)
  for (const cue of c02Steps) {
    for (const at of [...stageBeats.typing.keys, stageBeats.typing.return]) {
      const t = at / 1000
      const strike = stereoRmsRange(cue, sr, t, t + .017)
      const gap = stereoRmsRange(cue, sr, t - .018, t - .003)
      assert.ok(strike > gap * 2.5, '02 键锤或回车应有清晰瞬态 ' + at)
    }
  }

  // 03: step % 5 五张卡牌从左到右轻微立体声摆位 + 沉稳低频木桌轻叩
  const balances03 = [0, 1, 2, 3, 4].map(step => {
    const cue = sfx.synthesizeStageCue(sr, 'one-more-floor', step)
    return rmsRange(cue.right, sr, 0.02, 0.34) - rmsRange(cue.left, sr, 0.02, 0.34)
  })
  for (let i = 1; i < balances03.length; i++) {
    assert.ok(balances03[i] > balances03[i - 1], `03 卡牌立体声摆位应随 step % 5 递增: ${balances03}`)
  }
  const c03Center = sfx.synthesizeStageCue(sr, 'one-more-floor', 2)
  const woodLow = goertzelMagnitude(c03Center.left, sr, 126, 0.28, 0.39)
  const woodHigh = goertzelMagnitude(c03Center.left, sr, 2000, 0.28, 0.39)
  assert.ok(woodLow > woodHigh * 6, '03 木桌轻叩应以沉稳低频共鸣为主')

  // 05: 山道胎噪由左向右掠弯
  const c05 = sfx.synthesizeStageCue(sr, 'snow-turn', 0)
  const earlyL = rmsRange(c05.left, sr, 0.03, 0.20)
  const earlyR = rmsRange(c05.right, sr, 0.03, 0.20)
  const lateL = rmsRange(c05.left, sr, 0.30, 0.62)
  const lateR = rmsRange(c05.right, sr, 0.30, 0.62)
  assert.ok(earlyL > earlyR * 1.45, `05 入弯前段应偏左声道 (${earlyL} vs ${earlyR})`)
  assert.ok(lateR > lateL * 1.45, `05 出弯后段应掠向右声道 (${lateR} vs ${lateL})`)

  // 06: 两声极短高阻尼机械脉冲，中间有清晰高阻尼静音谷
  const c06 = sfx.synthesizeStageCue(sr, 'seventh-window', 0)
  const pulse1 = stereoRmsRange(c06, sr, .08, .10)
  const valley = stereoRmsRange(c06, sr, .14, .195)
  const pulse2 = stereoRmsRange(c06, sr, .215, .235)
  const tail06 = stereoRmsRange(c06, sr, .265, .355)
  assert.ok(pulse1 > valley * 8 && pulse2 > valley * 8, '06 双段棘轮脉冲间必须呈高阻尼快速衰减')
  assert.ok(pulse2 > tail06 * 10, '06 第二声调焦咔哒后须迅速收止')
})

test('04 相纸、07 帆布、10 水声，08 五塔接力、09 四层窗光、11 调频三台及 12 零点八度共鸣', async () => {
  const sfx = await sfxPromise
  const sr = 48000

  // 04 vs 07 vs 10 频谱重心区分
  const c04 = sfx.synthesizeStageCue(sr, 'lunar-studio', 0)
  const c07 = sfx.synthesizeStageCue(sr, 'full-sail', 0)
  const c10 = sfx.synthesizeStageCue(sr, 'ink-rain', 0)
  assert.ok(
    zeroCrossingRate(c04.left, sr, 0.12, 0.55) > zeroCrossingRate(c07.left, sr, 0.20, 0.70) * 1.5,
    '04 玻璃微鸣过零率应显著高于 07 鼓帆声'
  )
  // 10 水滴先升调后克制留白
  assert.ok(
    stereoRmsRange(c10, sr, 2.54, 2.67) > stereoRmsRange(c10, sr, 3.12, 3.60) * 8,
    '10 一滴雨水入水后尾段须保持克制留白'
  )

  // 08: 五声音阶 (C5-D5-E5-G5-A5) 声像随五塔由中间向右，对岸回应位于蓝塔左侧。
  const c08 = sfx.synthesizeStageCue(sr, 'five-towers', 0)
  const towerOnsets = stageBeats.towers.lights.map(ms => ms / 1000)
  const towerEnergies: number[] = []
  for (let idx = 0; idx < 5; idx++) {
    const t0 = towerOnsets[idx]
    const t1 = t0 + 0.13
    const expectedHz = sfx.FIVE_TOWERS_SCALE_HZ[idx]
    towerEnergies.push(stereoRmsRange(c08, sr, t0, t1))

    // 当前塔对应的五声音阶频点能量高于其他四塔频点
    const mix = new Float32Array(c08.left.length)
    for (let i = 0; i < mix.length; i++) mix[i] = c08.left[i] + c08.right[i]
    const targetMag = goertzelMagnitude(mix, sr, expectedHz, t0, t1)
    for (let other = 0; other < 5; other++) {
      if (other === idx) continue
      const otherMag = goertzelMagnitude(mix, sr, sfx.FIVE_TOWERS_SCALE_HZ[other], t0, t1)
      assert.ok(targetMag > otherMag * 1.8, `08 第 ${idx + 1} 塔主频应为 ${expectedHz}Hz`)
    }

    const lRms = rmsRange(c08.left, sr, t0, t1)
    const rRms = rmsRange(c08.right, sr, t0, t1)
    assert.ok(rRms > lRms, `08 第 ${idx + 1} 塔应偏右`)
  }
  const balance = (start: number) => rmsRange(c08.right, sr, start, start + .1) / rmsRange(c08.left, sr, start, start + .1)
  assert.ok(balance(1.36) > 1 && balance(1.36) < balance(1.06), '对岸回应应靠右且在蓝塔左侧')
  for (let idx = 1; idx < 5; idx++) {
    assert.ok(towerEnergies[idx] < towerEnergies[idx - 1], `08 五塔能量应由近及远递减: ${towerEnergies}`)
  }

  // 09: 四层窗光晶莹玻璃泛音逐级上行琶音
  const c09 = sfx.synthesizeStageCue(sr, 'autumn-rise', 0)
  const tierWindows: Array<[number, number]> = [
    [0.02, 0.17],
    [0.26, 0.41],
    [0.50, 0.65],
    [0.74, 0.89]
  ]
  const tierZcr = tierWindows.map(([a, b]) => zeroCrossingRate(c09.right, sr, a, b))
  for (let i = 1; i < tierZcr.length; i++) {
    assert.ok(tierZcr[i] > tierZcr[i - 1], `09 四层琶音频谱应逐层上行: ${tierZcr}`)
  }

  // 11: 调频沙声持续到指针锁定，三台标识音各有不同频点。
  const c11 = [0, 1, 2].map(s => sfx.synthesizeStageCue(sr, 'sunset-radio', s))
  const lockTargets = [659.25, 880.00, 1174.66]
  for (let ch = 0; ch < 3; ch++) {
    const hissRms = stereoRmsRange(c11[ch], sr, 0.065, 0.225)
    assert.ok(hissRms > 0.02, '11 调频时应有沙声')
    const mix = new Float32Array(c11[ch].left.length)
    for (let i = 0; i < mix.length; i++) mix[i] = c11[ch].left[i] + c11[ch].right[i]
    const ownLock = goertzelMagnitude(mix, sr, lockTargets[ch], .33, .55)
    for (let other = 0; other < 3; other++) {
      if (other === ch) continue
      const otherLock = goertzelMagnitude(mix, sr, lockTargets[other], .33, .55)
      assert.ok(ownLock > otherLock * 2.5, `11 频道 ${ch} 锁定频点必须独立可辨`)
    }
  }

  // 12: step % 12 精确映射 12 个自然月音阶，第 12 声（step=11）叠入柔和八度双音共鸣（C5 523.25Hz + C6 1046.50Hz）
  for (let step = 0; step < 12; step++) {
    const cue = sfx.synthesizeStageCue(sr, 'twelve-chimes', step)
    const mix = new Float32Array(cue.left.length)
    for (let i = 0; i < mix.length; i++) mix[i] = cue.left[i] + cue.right[i]
    const targetHz = sfx.CELESTA_MONTH_SCALE_HZ[step]
    const ownMag = goertzelMagnitude(mix, sr, targetHz, 0.02, 0.65)
    const neighborHz = sfx.CELESTA_MONTH_SCALE_HZ[(step + 3) % 12]
    const neighborMag = goertzelMagnitude(mix, sr, neighborHz, 0.02, 0.65)
    assert.ok(ownMag > neighborMag * 3, `12 第 ${step + 1} 月钟琴主频应精确落在 ${targetHz}Hz`)
  }
  assert.deepEqual(
    sfx.synthesizeStageCue(sr, 'twelve-chimes', -1).left,
    sfx.synthesizeStageCue(sr, 'twelve-chimes', 11).left,
    '12 负数 step 应安全归一化至对应月份'
  )

  const chime11 = sfx.synthesizeStageCue(sr, 'twelve-chimes', 10) // 11 月 B♭5 单音
  const chime12 = sfx.synthesizeStageCue(sr, 'twelve-chimes', 11) // 12 月 C6 + C5 八度双音
  const mix11 = chime11.left.map((v, i) => v + chime11.right[i])
  const mix12 = chime12.left.map((v, i) => v + chime12.right[i])
  const c5In12 = goertzelMagnitude(mix12, sr, 523.25, 0.02, 0.70)
  const c6In12 = goertzelMagnitude(mix12, sr, 1046.50, 0.02, 0.70)
  const b4In11 = goertzelMagnitude(mix11, sr, 466.16, 0.02, 0.70)
  const b5In11 = goertzelMagnitude(mix11, sr, 932.33, 0.02, 0.70)
  assert.ok(
    c5In12 > c6In12 * 0.45 && b4In11 < b5In11 * 0.08,
    '12 第 12 声星树姜饼必须叠入显著的低八度 C5 双音共鸣，而普通月份保持单音钟琴'
  )
})

test('十二声从 F4 依次上行至 C6，独立扫描实际 PCM 主峰，两个 fa 都是降 B', async () => {
  const sfx = await sfxPromise
  // 从 F 大调的全半音推导参考频率，扫描时不引用程序的频率常量。
  const semitones = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19]
  for (const sr of [44100, 48000]) {
    for (const [step, interval] of semitones.entries()) {
      const cue = sfx.synthesizeStageCue(sr, 'twelve-chimes', step)
      const mix = cue.left.map((x, i) => x + cue.right[i])
      let peak = 0, found = 0
      const probe = (hz: number) => {
        const energy = goertzelMagnitude(mix, sr, hz, .06, .45)
        if (energy > peak) { peak = energy; found = hz }
      }
      for (let hz = 300; hz <= 1100; hz += 2) probe(hz)
      const coarse = found
      for (let i = -60; i <= 60; i++) probe(coarse + i / 50)
      const expected = 440 * 2 ** ((interval - 4) / 12)
      const cents = 1200 * Math.log2(found / expected)
      assert.ok(Math.abs(cents) < .5, `第 ${step + 1} 声在 ${sr} Hz 下实测 ${found} Hz，偏差 ${cents} 音分`)
      if (step === 3 || step === 10) {
        const natural = goertzelMagnitude(mix, sr, expected * 2 ** (1 / 12), .06, .45)
        assert.ok(peak > 24 * natural, '两个 fa 不应仍有明显的还原 B')
      }
    }
  }
})

test('全年触点在前 12 毫秒响应，动作点都有可测能量且尾声收束', async () => {
  const sfx = await sfxPromise
  const b = stageBeats
  const beats: Record<TopicId, readonly number[]> = {
    'arcadia-open': [b.arcadia.knot, b.arcadia.rift],
    'auto-save': [...b.typing.keys, b.typing.return],
    'one-more-floor': [b.cards.land],
    'lunar-studio': [...b.lunar.shutter, b.lunar.photo, b.lunar.petal],
    'snow-turn': [b.road.dust, b.road.leaf, b.road.snow],
    'seventh-window': [...b.lens.clicks, b.lens.flash],
    'full-sail': [b.sail.rope, ...b.sail.sails, b.sail.bow],
    'five-towers': [...b.towers.lights, b.towers.reply],
    'autumn-rise': b.autumn.floors,
    'ink-rain': [b.duel.draw, b.duel.clash, b.duel.hold, b.duel.drop],
    'sunset-radio': [b.radio.dial, b.radio.lock],
    'twelve-chimes': [b.chimes.tap, b.chimes.light, b.chimes.center, ...b.chimes.fireworks]
  }
  const sr = 48000
  for (const { id } of topics) {
    const cue = sfx.synthesizeStageCue(sr, id, id === 'twelve-chimes' ? 11 : 0)
    assert.ok(stereoRmsRange(cue, sr, 0, .012) > .015, `${id} 起音过晚`)
    for (const ms of beats[id]) {
      const t = ms / 1000
      assert.ok(stereoRmsRange(cue, sr, t, t + .045) > .010, `${id} 在 ${ms}ms 缺一拍`)
    }
    const end = cue.durationSeconds
    assert.ok(stereoRmsRange(cue, sr, end - .016, end) < .01, `${id} 尾声应衰减`)
  }
})

test('十月三轨按 v07 首段能量峰与采样峰反推起播时间，避开拔刀末尾的额外冲击', () => {
  assert.deepEqual(bladeTracks.map(t => t.id), ['draw', 'clash', 'drop'])
  const peakMs = [245, 3.79, 11.96]
  const targets = [300, 1500, 2540]
  for (const [index, track] of bladeTracks.entries()) {
    assert.ok(Math.abs(track.delay + peakMs[index] - targets[index]) < 1)
    assert.ok(track.until > targets[index] && track.until <= stageBeats.duel.end)
  }
  assert.ok(bladeTracks[0].until < bladeTracks[0].delay + 1240)
})

test('五张牌与三台各自的收尾声对应分镜，纸牌落桌后才走路线', async () => {
  const sfx = await sfxPromise
  const sr = 48000
  const cards = Array.from({ length: 5 }, (_, i) => sfx.synthesizeStageCue(sr, 'one-more-floor', i))
  const channels = Array.from({ length: 3 }, (_, i) => sfx.synthesizeStageCue(sr, 'sunset-radio', i))
  const sound = (cue: StageSfxModule.SynthesizedStageCue, ms: number, width = 50) =>
    stereoRmsRange(cue, sr, ms / 1000, (ms + width) / 1000)
  const land = stageBeats.cards.land
  // 火花、三把短刃、四道电弧、剑芒、按图指尖。
  const offsets = [[92,184,276], [110,220], [65,130,195], [288], [665]]
  for (const [i, card] of cards.entries()) {
    for (const delay of offsets[i]) assert.ok(sound(card, land + delay) > .01, '牌面动作 ' + i)
    assert.ok(sound(card, land + 560) > .004, '路线笔迹 ' + i)
    if (i === 0) {
      assert.ok(sound(card, land + 1050) > .005 && sound(card, land + 900) < .001, '盾牌通往篝火')
    } else {
      for (const delay of [900, 1080, 1260]) assert.ok(sound(card, land + delay) > .008, '三处标记 ' + i)
    }
  }
  const lock = stageBeats.radio.lock
  assert.ok(sound(channels[0], lock + 705) > .01 && sound(channels[1], lock + 705) < .001, '旋翼远去')
  assert.ok(sound(channels[1], lock + 510) > .015 && sound(channels[2], lock + 510) < .001, '霓虹最后一次接通')
  assert.ok(sound(channels[2], lock + 230) > .025, '纸币翻动')
})

test('StageSfxPlayer：默认静音零 AudioContext、30ms 平滑淡出防叠音、stop/dispose 立即断开、document.hidden 自动静音退出', async () => {
  const sfx = await sfxPromise
  let created = 0
  let clock = new MockAudioClock()
  const doc = sfx.createMiniDoc()

  const player = new sfx.StageSfxPlayer({
    createContext: () => {
      created++
      return clock
    },
    isHidden: () => doc.hidden
  })

  // 1. 初始化与 enabled === false 时严禁创建 AudioContext 或调用 start
  assert.equal(player.enabled, false)
  assert.equal(player.hasContext, false)
  assert.equal(created, 0)
  assert.equal(await player.play('ink-rain', 0), false)
  assert.equal(created, 0)
  assert.equal(clock.sources.length, 0)

  // 2. 开启后懒创建 AudioContext，play 播放第一条音效
  const prevDoc = globalThis.document
  ;(globalThis as unknown as { document: unknown }).document = doc
  try {
    player.dispose()
  } finally {
    if (prevDoc === undefined) Reflect.deleteProperty(globalThis, 'document')
    else (globalThis as unknown as { document: unknown }).document = prevDoc
  }

  // 重新在绑定了模拟 document 的环境下验证完整生命周期
  created = 0
  clock = new MockAudioClock()
  ;(globalThis as unknown as { document: unknown }).document = doc
  try {
    const active = new sfx.StageSfxPlayer({
      createContext: () => {
        created++
        return clock
      },
      isHidden: () => doc.hidden
    })
    assert.equal(created, 0)
    assert.equal(await active.enable(), true)
    assert.equal(active.enabled, true)
    assert.equal(created, 1)
    assert.equal(clock.sources.length, 0, '仅开启音效开关不应擅自触发音源播放')

    assert.equal(await active.play('five-towers', 0), true)
    assert.equal(clock.sources.length, 1)
    const first = clock.sources[0]
    const firstGain = clock.gains[0]
    assert.equal(first.startedAt, 5)
    assert.equal(first.stoppedAt, undefined)

    // 3. 快速连点或切月时，上一条未播完音源必须在 30ms 内平滑淡出停止，绝不叠音
    clock.currentTime = 5.12
    assert.equal(await active.play('sunset-radio', 2), true)
    assert.equal(created, 1, '复用同一 AudioContext 实例')
    assert.equal(clock.sources.length, 2)
    assert.ok(
      Math.abs((first.stoppedAt ?? 0) - (5.12 + 0.03)) < 1e-6,
      `前一条未播完音源应在 currentTime + 0.03s 停止，实际: ${first.stoppedAt}`
    )
    assert.ok(
      firstGain.gain.ramps.some(([val, at]) => val === 0 && Math.abs(at - 5.15) < 1e-6),
      '前一条音源增益必须在 30ms 内线性淡出至 0'
    )

    // 4. stop() 立即静音并断开所有活跃音源，但保留 enabled 偏好
    clock.currentTime = 5.20
    active.stop()
    assert.equal(active.enabled, true)
    assert.equal(active.activeVoiceCount, 0)
    assert.equal(clock.sources[1].disconnected, true)
    assert.equal(clock.gains[1].disconnected, true)
    assert.equal(clock.gains[1].gain.value, 0)

    // 5. 切后台（document.hidden === true）自动 stop() 并退出开启态
    assert.equal(await active.play('twelve-chimes', 11), true)
    assert.equal(active.activeVoiceCount, 1)
    doc.hidden = true
    doc.emit('visibilitychange')
    assert.equal(active.enabled, false, '切后台必须自动退出开启态')
    assert.equal(active.activeVoiceCount, 0, '切后台必须立即静音断开活跃音源')
    assert.equal(clock.sources[2].disconnected, true)
    assert.equal(await active.play('twelve-chimes', 0), false)

    // 6. dispose() 彻底释放上下文并拒绝后续激活
    doc.hidden = false
    assert.equal(await active.enable(), true)
    active.dispose()
    assert.equal(active.enabled, false)
    assert.equal(clock.closes, 1)
    assert.equal(await active.enable(), false)
    assert.equal(await active.play('arcadia-open', 0), false)
  } finally {
    if (prevDoc === undefined) Reflect.deleteProperty(globalThis, 'document')
    else (globalThis as unknown as { document: unknown }).document = prevDoc
  }
})

test('useStageSfx 与 StageSoundButton：无障碍标签、Icon 切换、activeKey 切章自动止响保偏好、异常重试与隐藏自动关闭', async () => {
  const sfx = await sfxPromise
  let created = 0
  const clock = new MockAudioClock()
  const doc = sfx.createMiniDoc()

  const mounted = sfx.mountHookHarness(
    '2026-08:five-towers',
    {
      createContext: () => {
        created++
        return clock
      },
      isHidden: () => doc.hidden
    },
    doc
  )

  // 1. 初始默认关闭：class="round motion"，aria-label="开启触点音效"，aria-pressed="false"，零 AudioContext
  assert.equal(mounted.getSound().enabled, false)
  assert.equal(mounted.getSound().failed, false)
  assert.equal(created, 0)

  const initialBtn = mounted.snapshot()[0] as RenderedNode
  assert.equal(initialBtn.type, 'button')
  assert.equal(initialBtn.props.class, 'round motion')
  assert.equal(initialBtn.props['aria-label'], '开启触点音效')
  assert.equal(initialBtn.props['aria-pressed'], 'false')
  assert.equal((initialBtn.children[0] as RenderedNode).type, 'svg')

  // 默认关闭时触发 play/cue 绝不创建 AudioContext
  assert.equal(await mounted.getSound().play('five-towers', 0), false)
  assert.equal(created, 0)

  // 2. 点击开启触点音效 -> aria-label="关闭触点音效"，aria-pressed="true"，Icon 切换为 volume
  await mounted.clickButton()
  assert.equal(mounted.getSound().enabled, true)
  assert.equal(created, 1)
  const activeBtn = mounted.snapshot()[0] as RenderedNode
  assert.equal(activeBtn.props['aria-label'], '关闭触点音效')
  assert.equal(activeBtn.props['aria-pressed'], 'true')
  const quietPath = ((initialBtn.children[0] as RenderedNode).children[0] as RenderedNode).props.d
  const volumePath = ((activeBtn.children[0] as RenderedNode).children[0] as RenderedNode).props.d
  assert.notEqual(quietPath, volumePath, '开启前后应切换 quiet / volume 图标路径')

  // 3. 播放当前章音效后切换 activeKey -> 自动 stop 当前残响，但保留 enabled=true 会话偏好
  assert.equal(await mounted.getSound().play('five-towers', 0), true)
  assert.equal(clock.sources.length, 1)
  assert.equal(clock.sources[0].disconnected, false)

  mounted.rerender('2026-09:autumn-rise')
  assert.equal(clock.sources[0].disconnected, true, 'activeKey 变化时必须自动 stop 断开上一章残响')
  assert.equal(mounted.getSound().enabled, true, 'activeKey 变化应保留用户当前会话的 enabled 开启态')

  // 4. 页面切后台（document.hidden）自动退出开启态
  assert.equal(await mounted.getSound().play('autumn-rise', 0), true)
  doc.hidden = true
  doc.emit('visibilitychange')
  await mounted.flush()
  assert.equal(mounted.getSound().enabled, false)
  assert.equal(clock.sources[1].disconnected, true)

  // 5. 音频设备恢复失败时提示「音效未能播放，点此重试」，修复后点击可恢复
  doc.hidden = false
  clock.state = 'suspended'
  clock.failResume = true
  await mounted.clickButton()
  assert.equal(mounted.getSound().enabled, false)
  assert.equal(mounted.getSound().failed, true)
  const failedBtn = mounted.snapshot()[0] as RenderedNode
  assert.equal(failedBtn.props['aria-label'], '音效未能播放，点此重试')
  assert.equal(failedBtn.props['aria-pressed'], 'false')

  clock.failResume = false
  await mounted.clickButton()
  assert.equal(mounted.getSound().enabled, true)
  assert.equal(mounted.getSound().failed, false)

  // 6. 用户再次点击主动关闭触点音效
  assert.equal(await mounted.getSound().play('autumn-rise', 0), true)
  await mounted.clickButton()
  assert.equal(mounted.getSound().enabled, false)
  assert.equal(clock.sources[2].disconnected, true)
  assert.equal((mounted.snapshot()[0] as RenderedNode).props['aria-label'], '开启触点音效')

  mounted.unmount()
  assert.equal(clock.closes, 1)
})

test('十月只在点击后加载，快速重播、拒播、迟到、切月与隐藏均不会串音', async t => {
  const sfx = await sfxPromise
  const clock = new MockAudioClock()
  const doc = sfx.createMiniDoc()
  const log: StageSfxModule.StageSfxEvent[] = []
  const media: Clip[] = []
  const plays: Array<[number, string]> = []
  let now = 0, seq = 0
  let failedId = '', stalledId = ''
  const tasks = new Map<number, { at: number, job: () => void }>()
  const advance = (ms: number) => {
    const end = now + ms
    for (;;) {
      const next = [...tasks.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (!next || next[1].at > end) break
      now = next[1].at
      clock.currentTime = 5 + now / 1000
      tasks.delete(next[0])
      next[1].job()
    }
    now = end
    clock.currentTime = 5 + now / 1000
  }
  class Clip {
    src = ''
    preload = ''
    loop = false
    paused = true
    onplaying: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor() { media.push(this) }
    play() {
      plays.push([now, this.src])
      if (failedId && this.src.includes(failedId)) return Promise.reject(Error('不得写入事件的异常原文'))
      if (stalledId && this.src.includes(stalledId)) return new Promise<void>(() => {})
      this.paused = false
      this.onplaying?.()
      return Promise.resolve()
    }
    pause() { this.paused = true }
    removeAttribute(name: string) { if (name === 'src') this.src = '' }
    load() {}
  }
  const win = {
    setTimeout(job: () => void, ms: number) { tasks.set(++seq, { at: now + ms, job }); return seq },
    clearTimeout(id: number) { tasks.delete(id) }
  }
  t.mock.method(performance, 'now', () => now)
  for (const [key, value] of Object.entries({ document: doc, window: win, Audio: Clip })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const player = new sfx.StageSfxPlayer({ createContext: () => clock, onSfx: event => log.push(event) })
  t.after(() => player.dispose())
  player.prepare('ink-rain', 0)
  assert.equal(await player.play('ink-rain'), false)
  assert.equal(player.hasContext, false)
  assert.equal(await player.enable(), true)
  player.prepare('ink-rain', 0)
  assert.equal(media.length, 0)
  assert.equal(log.length, 0)
  assert.equal(await player.play('ink-rain'), true)
  assert.equal(media.length, 3)
  assert.ok(media.every(clip => clip.paused && !clip.loop && clip.preload === 'auto'))
  assert.deepEqual(media.map(clip => clip.src), bladeTracks.map(track => './media/topic-ink-rain-sfx-' + track.id + '.ogg'))
  advance(55)
  assert.equal(plays.length, 1)
  const staleError = media[0].onerror
  advance(145)
  assert.equal(await player.play('ink-rain'), true)
  assert.ok(media.slice(0, 3).every(clip => clip.paused && !clip.src))
  staleError?.()
  advance(4100)
  assert.deepEqual(plays.map(([at]) => at), [55, 255, 1696, 2728])
  assert.equal(player.activeVoiceCount, 0)
  assert.equal(tasks.size, 0)
  assert.deepEqual(log.map(entry => entry.type), ['start', 'cancel', 'start'])
  assert.equal(log[1].elapsedMs, 200)

  failedId = 'clash'
  assert.equal(await player.play('ink-rain'), true)
  advance(1500)
  await Promise.resolve()
  assert.equal(log.at(-1)?.type, 'error')
  assert.equal(log.at(-1)?.kind, 'fallback')
  assert.equal(clock.sources.length, 3, '拒播不从头重放触点')
  advance(1100)
  assert.ok(plays.at(-1)?.[1].endsWith('drop.ogg'), '刀击拒播不影响后续落水')
  assert.equal(player.enabled, true)
  assert.equal(await player.play('sunset-radio'), true)
  assert.ok(media.every(clip => clip.paused && !clip.src))
  assert.equal(tasks.size, 0)
  advance(700)

  failedId = ''
  stalledId = 'draw'
  assert.equal(await player.play('ink-rain'), true)
  advance(138)
  assert.equal(log.at(-1)?.type, 'error')
  assert.equal(log.at(-1)?.kind, 'fallback')
  assert.equal(media.at(-3)?.src, '', '超时的首段不能在画面过后补播')
  player.disable()
  assert.equal(player.activeVoiceCount, 0)
  assert.equal(tasks.size, 0)
  assert.ok(media.every(clip => clip.paused && !clip.src))
  assert.equal(await player.enable(), true)
  stalledId = ''
  assert.equal(await player.play('ink-rain'), true)
  advance(100)
  const count = plays.length
  doc.hidden = true
  doc.emit('visibilitychange')
  advance(5000)
  assert.equal(plays.length, count)
  assert.equal(player.enabled, false)
  assert.equal(player.activeVoiceCount, 0)
  assert.ok(media.every(clip => clip.paused && !clip.src))
  assert.equal(log.at(-1)?.type, 'cancel')
  assert.equal(log.filter(entry => entry.type === 'error').length, 2)
  for (const event of log) {
    assert.deepEqual(Object.keys(event).sort(), ['cue', 'elapsedMs', 'kind', 'type'])
    assert.ok(Number.isInteger(event.elapsedMs) && event.elapsedMs >= 0)
  }
  assert.doesNotMatch(JSON.stringify(log), /异常原文|\.ogg|media\//)
})

test('异步音频恢复取消、快速重复敲击与声源启动异常均能回收，统计失败不影响发声', async () => {
  const sfx = await sfxPromise
  const clock = new MockAudioClock()
  const events: StageSfxModule.StageSfxEvent[] = []
  const player = new sfx.StageSfxPlayer({
    createContext: () => clock,
    onSfx(event) { events.push(event); throw Error('测试观察器不工作') }
  })
  player.setEnabled(true)
  const pending = player.play('ink-rain')
  player.stop()
  assert.equal(await pending, false)
  assert.deepEqual(events.map(item => item.type), ['cancel'])
  assert.equal(clock.sources.length, 0)
  for (let i = 0; i < 30; i++) {
    assert.equal(await player.play('twelve-chimes', 11), true)
    assert.ok(player.activeVoiceCount <= 2)
  }
  assert.equal(events.filter(item => item.type === 'start').length, 30)
  player.stop()
  assert.equal(events.filter(item => item.type === 'cancel').length, 31)
  assert.ok(clock.sources.every(node => node.disconnected))
  const makeSource = clock.createBufferSource.bind(clock)
  clock.createBufferSource = () => {
    const source = makeSource()
    source.start = () => { throw Error('模拟设备不可用') }
    return source
  }
  assert.equal(await player.play('auto-save'), false)
  assert.equal(events.at(-1)?.type, 'error')
  assert.equal(player.activeVoiceCount, 0)
  assert.ok(clock.gains.every(node => node.disconnected))
  player.dispose()
})

test('净机白名单铁律自检：源码与单测零审阅/原片/夹具禁词残留', () => {
  const tsxContent = readFileSync(resolve('src/topics/stage-sfx.tsx'), 'utf8')
  const testContent = readFileSync(resolve('tests/stage-sfx.test.ts'), 'utf8')

  const forbidden = [
    ['assets', '_review/'].join(''),
    ['assets', '_review\\'].join(''),
    ['assets', '_raw/'].join(''),
    ['assets', '_raw\\'].join(''),
    ['ink-rain', '.hero.v'].join(''),
    ['fixture', '-only'].join(''),
    ['isolated', '-test-data'].join(''),
    ['src', '/review/'].join(''),
    ['review', '/sound.js'].join(''),
    ['review', '/drawing.js'].join(''),
    ['墨雨', '试演'].join(''),
    ['B-plate', '.webp'].join(''),
    ['rain-loop', '.mp4'].join('')
  ]

  for (const [name, content] of [['stage-sfx.tsx', tsxContent], ['stage-sfx.test.ts', testContent]] as const) {
    for (const word of forbidden) {
      assert.equal(
        content.toLowerCase().includes(word.toLowerCase()),
        false,
        `${name} 出现净机白名单禁止字样: ${word}`
      )
    }
  }
})
