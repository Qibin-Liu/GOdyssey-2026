// 独立本机体验版的混音器。音源只来自构建时传入的白名单字节和本地合成反馈。
export type TrackKey = 'score' | 'rain' | 'draw' | 'clash' | 'drop'
export type TrackData = Partial<Record<TrackKey, string>>
export type SoundMode = 'off' | 'mix' | 'rain'
export type VoiceTuning = { readonly rate: number, readonly gain: number }
export type SoundTuning = {
  readonly draw: VoiceTuning
  readonly clash: VoiceTuning
  readonly drop: VoiceTuning
}
export const defaultTuning: SoundTuning = {
  draw: { rate: 1, gain: .43 },
  clash: { rate: 1, gain: .64 },
  drop: { rate: 1.03, gain: .44 }
}
type Active = Exclude<SoundMode, 'off'>
type Bank = Partial<Record<TrackKey, AudioBuffer>>
type Cue = 'water' | 'wind'
type Stop = (seconds: number) => void

const tracks: TrackKey[] = ['score', 'rain', 'draw', 'clash', 'drop']
const hidden = () => typeof document !== 'undefined' && document.hidden

async function decode(context: AudioContext, data: TrackData): Promise<Bank> {
  const result: Bank = {}
  await Promise.all(tracks.map(async key => {
    const encoded = data[key]
    if (!encoded) return
    try {
      const raw = atob(encoded)
      const bytes = new Uint8Array(raw.length)
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
      result[key] = await context.decodeAudioData(bytes.buffer)
    } catch { /* 单轨不可用时保留其余声音。 */ }
  }))
  return result
}

function bus(context: AudioContext, output: AudioNode, level: number) {
  const node = context.createGain()
  node.gain.value = level
  node.connect(output)
  return node
}

// 每次都从当前增益衔接，避免在半次渐变中反向调节时跳变。
function fade(node: GainNode, to: number, seconds: number, delay = 0) {
  const now = node.context.currentTime
  const g = node.gain
  const level = g.value
  if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(now)
  else g.cancelScheduledValues(now)
  g.setValueAtTime(level, now)
  if (delay) g.setValueAtTime(level, now + delay)
  g.linearRampToValueAtTime(to, now + delay + seconds)
}

function play(context: AudioContext, output: AudioNode, voices: Set<Stop>, buffer: AudioBuffer | undefined,
  start: number, loop = false, rate = 1, level = 1, pan = 0) {
  if (!buffer) return
  const source = context.createBufferSource()
  const position = context.createStereoPanner()
  const trim = bus(context, position, level)
  position.pan.value = pan
  position.connect(output)
  source.buffer = buffer
  source.loop = loop
  source.playbackRate.value = rate
  source.connect(trim)
  let stopAt = Infinity
  const stop: Stop = seconds => {
    const now = context.currentTime
    // 尚未起音的交锋、配乐和落水必须撤销预约，不能穿过淡出窗口。
    const duration = start > now || context.state !== 'running' ? 0 : seconds
    // 切换后立即停止时，可以缩短仍在淡出的尾声，不能反向延长。
    if (now + duration >= stopAt) return
    stopAt = now + duration
    if (duration) fade(trim, 0, duration)
    source.stop(stopAt)
  }
  voices.add(stop)
  source.onended = () => {
    voices.delete(stop)
    source.disconnect()
    trim.disconnect()
    position.disconnect()
  }
  source.start(start)
}

function silence(voices: Set<Stop>, seconds: number) {
  for (const stop of voices) stop(seconds)
}

class Scene {
  context: AudioContext
  bank: Bank
  mode: Active
  private tuning: SoundTuning
  private output: GainNode
  private music: GainNode
  private rain: GainNode
  private effects = new Set<Stop>()
  private held = false

  constructor(context: AudioContext, master: GainNode, bank: Bank, mode: Active, loops: Set<Stop>, tuning: SoundTuning) {
    this.context = context
    this.bank = bank
    this.mode = mode
    this.tuning = tuning
    const start = context.currentTime + .04
    this.output = bus(context, master, 0)
    this.music = bus(context, this.output, mode === 'mix' ? .8 : 0)
    this.rain = bus(context, this.output, mode === 'mix' && bank.score ? .43 : .76)
    play(context, this.rain, loops, bank.rain, start, true)
    play(context, this.music, loops, bank.score, start + (bank.rain ? .68 : 0), true)
    fade(this.output, 1, .42)
  }

  private restore(released: boolean) {
    fade(this.music, this.mode === 'mix' ? .8 : 0, released ? .58 : .24, released ? .41 : 0)
    fade(this.rain, this.mode === 'mix' && this.bank.score ? .43 : .76, released ? .52 : .25, released ? .46 : 0)
  }

  change(mode: Active) {
    if (this.mode === mode) return
    this.mode = mode
    this.cancel()
  }

  press() {
    if (this.mode !== 'mix' || this.held) return
    silence(this.effects, .045)
    this.held = true
    if (!this.bank.draw && !this.bank.clash && !this.bank.drop) return
    // 一刀定格。唯一的接触前收低环境，锁住姿势时只恢复少量底乐。
    const now = this.context.currentTime
    const hit=now+1.50
    for(const [channel,pre,minimum,tail] of [[this.music,.28,.038,.145],[this.rain,.21,.055,.19]] as const){
      fade(channel,pre,.17)
      const gain=channel.gain
      gain.setValueAtTime(pre,hit-.56)
      gain.linearRampToValueAtTime(minimum,hit-.25)
      gain.setValueAtTime(minimum,hit+.26)
      gain.linearRampToValueAtTime(tail,hit+.67)
    }
    play(this.context, this.output, this.effects, this.bank.draw, now+.02, false, this.tuning.draw.rate, this.tuning.draw.gain)
    play(this.context, this.output, this.effects, this.bank.clash, hit, false, this.tuning.clash.rate, this.tuning.clash.gain)
  }

  release() {
    if (!this.held) return
    this.held = false
    silence(this.effects, .075)
    play(this.context, this.output, this.effects, this.bank.drop, this.context.currentTime + .49, false, this.tuning.drop.rate, this.tuning.drop.gain, .22)
    this.restore(true)
  }

  cancel() {
    this.held = false
    silence(this.effects, .045)
    this.restore(false)
  }
}

// 本地生成短反馈。水滴先升调再向两侧衰减，风铃用三枚不同泛音的铃声错开入场。
function feedback(context: AudioContext, kind: Cue) {
  const water = kind === 'water'
  const sampleRate = context.sampleRate
  const buffer = context.createBuffer(2, Math.ceil(sampleRate * (water ? 1.13 : 2.65)), sampleRate)
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1)
  const notes = water
    ? [[0, 420, .22, -.15], [.116, 670, .087, .34], [.247, 480, .047, -.58], [.416, 715, .023, .68]]
    : [[0, 783.99, .096, -.45], [.146, 1174.66, .065, .34], [.331, 987.77, .052, .08]]
  for (const [delay, hz, level, pan] of notes) {
    const start = Math.round(delay * sampleRate)
    for (let i = start; i < buffer.length; i++) {
      const t = (i - start) / sampleRate
      const phase = 2 * Math.PI * hz * (water ? t + .061 * (Math.exp(-13 * t) - 1) : t)
      const envelope = (1 - Math.exp(-(water ? 600 : 280) * t)) * Math.exp(-(water ? 14 : 2.65) * t)
      const harmonics = water
        ? Math.sin(phase) + .22 * Math.sin(2 * phase)
        : Math.sin(phase) + (.3 * Math.sin(2.017 * phase) + .12 * Math.sin(4.13 * phase)) * Math.exp(-5 * t)
      const sample = envelope * harmonics * level * Math.min(1, (buffer.length - i) / (.03 * sampleRate))
      left[i] += sample * Math.sqrt((1 - pan) / 2)
      right[i] += sample * Math.sqrt((1 + pan) / 2)
    }
  }
  return buffer
}

export class SoundStage {
  private context?: AudioContext
  private master?: GainNode
  private scene?: Scene
  private data: TrackData
  private tuning: SoundTuning
  private decoded = new WeakMap<TrackData, Promise<Bank>>()
  private cues: Partial<Record<Cue, AudioBuffer>> = {}
  private feedback = new Set<Stop>()
  private loops = new Set<Stop>()
  private idle?: ReturnType<typeof setTimeout>
  private pausing?: Promise<void>
  private loading = false
  private generation = 0
  private cueGeneration = 0
  private closed = false
  private silent = false
  private level = .8
  private origin?: number
  private last = 0

  constructor(data: TrackData, tuning: SoundTuning = defaultTuning) {
    this.data = data
    this.tuning = tuning
  }

  get muted() { return this.silent }
  get volume() { return this.level }
  get mode(): SoundMode { return this.scene?.mode ?? 'off' }
  get available(): ReadonlySet<TrackKey> {
    return new Set(tracks.filter(key => this.scene?.bank[key]))
  }

  // 与 performance.now() 同一原点。加载中、暂停和音乐恢复时切换时钟不会回跳。
  get nowMs() {
    const context = this.context
    if (!this.scene || !context || context.state !== 'running') {
      this.origin = undefined
      return this.last = Math.max(this.last, performance.now())
    }
    const current = context.currentTime * 1000
    this.origin ??= Math.max(this.last, performance.now()) - current
    return this.last = Math.max(this.last, current + this.origin)
  }

  // 短反馈结束后暂停空闲渲染线程，保留缓冲区供下一次主动操作复用。
  private restAfter(ms = 260) {
    clearTimeout(this.idle)
    const context = this.context
    if (!context || this.closed || this.scene || this.loading) return
    this.idle = setTimeout(() => {
      if (this.scene || this.loading || this.closed || context.state !== 'running') return
      const pause = context.suspend().catch(() => {})
      this.pausing = pause
      void pause.then(() => { if (this.pausing === pause) this.pausing = undefined })
    }, ms)
  }

  private async activate() {
    clearTimeout(this.idle)
    if (this.pausing) await this.pausing
    if (this.closed || hidden() || typeof AudioContext === 'undefined') return
    if (!this.context) {
      const context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })
      this.context = context
      context.onstatechange = () => { this.origin = undefined }
      const limiter = context.createDynamicsCompressor()
      limiter.threshold.value = -3
      limiter.knee.value = 2
      limiter.ratio.value = 10
      limiter.attack.value = .003
      limiter.release.value = .17
      limiter.connect(context.destination)
      this.master = bus(context, limiter, this.silent ? 0 : this.level)
    }
    const context = this.context
    if (context.state !== 'running') await context.resume()
    if (context.state === 'running' && this.master) return { context, master: this.master }
  }

  start(mode: Active) {
    return this.switchTracks(this.data, mode)
  }

  async switchTracks(data: TrackData, mode: Active): Promise<boolean> {
    const request = ++this.generation
    this.loading = true
    try {
      const ready = await this.activate()
      if (request !== this.generation) return false
      if (!ready || hidden()) { this.stop(); return false }
      const { context, master } = ready
      let pending = this.decoded.get(data)
      if (!pending) {
        pending = decode(context, data)
        this.decoded.set(data, pending)
      }
      const bank = await pending
      if (request !== this.generation) return false
      if (hidden() || context.state !== 'running' || (mode === 'rain' ? !bank.rain : !Object.keys(bank).length)) {
        this.decoded.delete(data)
        this.stop()
        return false
      }
      this.cancelFeedback()
      if (this.scene && data === this.data) this.scene.change(mode)
      else {
        this.scene?.cancel()
        silence(this.loops, .42)
        this.scene = new Scene(context, master, bank, mode, this.loops, this.tuning)
        this.data = data
      }
      return true
    } catch {
      if (request === this.generation) this.stop()
      return false
    } finally {
      if (request === this.generation) this.loading = false
    }
  }

  setMode(mode: SoundMode) {
    if (mode === 'off' || (mode === 'rain' && !this.scene?.bank.rain)) { this.stop(); return }
    this.cancelFeedback()
    this.scene?.change(mode)
  }

  setMuted(muted: boolean) {
    this.silent = muted
    if (muted) this.cancel()
    if (this.master) fade(this.master, muted ? 0 : this.level, .09)
  }

  setVolume(level: number) {
    if (!Number.isFinite(level)) return
    this.level = Math.max(0, Math.min(level, 1))
    if (this.master && !this.silent) fade(this.master, this.level, .06)
  }

  press() {
    if (!this.silent && !hidden() && this.context?.state === 'running') this.scene?.press()
  }

  release() {
    if (this.silent || hidden() || this.context?.state !== 'running') this.cancel()
    else this.scene?.release()
  }

  cancel() {
    this.scene?.cancel()
    this.cancelFeedback()
  }

  private cancelFeedback() {
    this.cueGeneration++
    silence(this.feedback, .045)
    this.restAfter()
  }

  private canCue() {
    return !this.silent && this.level > 0 && !hidden() && !this.closed && this.mode !== 'rain'
  }

  // 一次性反馈独立于持续声轨。mode=off 时也只有明确调用 cue 才出声。
  async cue(kind: Cue): Promise<boolean> {
    if (!this.canCue()) return false
    const request = ++this.cueGeneration
    try {
      const ready = await this.activate()
      if (request !== this.cueGeneration) return false
      if (!ready || !this.canCue()) { this.restAfter(); return false }
      const { context, master } = ready
      const buffer = this.cues[kind] ??= feedback(context, kind)
      silence(this.feedback, .075)
      play(context, master, this.feedback, buffer, context.currentTime)
      this.restAfter(Math.ceil(buffer.length * 1000 / context.sampleRate) + 180)
      return true
    } catch {
      if (request === this.cueGeneration) this.restAfter()
      return false
    }
  }

  stop() {
    this.generation++
    this.loading = false
    this.cancel()
    silence(this.loops, .12)
    this.scene = undefined
    this.origin = undefined
    this.restAfter()
  }

  dispose() {
    if (this.closed) return
    this.closed = true
    this.stop()
    const context = this.context
    this.context = undefined
    this.master = undefined
    this.cues = {}
    this.decoded = new WeakMap()
    if (context) {
      context.onstatechange = null
      setTimeout(() => { void context.close().catch(() => {}) }, 150)
    }
  }
}
