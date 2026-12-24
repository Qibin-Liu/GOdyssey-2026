import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { SoundStage, type SoundTuning, type TrackData } from '../src/experience/sound.ts'

// 记录调度。真实编解码和 Web Audio 输出在离线浏览器中另测。
class Param {
  value = 1
  ramps: [number, number][] = []
  cancelAndHoldAtTime() {}
  setValueAtTime(value: number) { this.value = value }
  linearRampToValueAtTime(value: number, time: number) {
    this.ramps.push([value, time])
    this.value = value
  }
}
class NodeStub {
  context: Clock
  next?: NodeStub
  constructor(clock: Clock) { this.context = clock }
  connect(node: NodeStub) { this.next = node; return node }
  disconnect() { this.next = undefined }
}
class Voice extends NodeStub {
  buffer!: { key?: number, samples?: Float32Array[] }
  playbackRate = new Param()
  loop = false
  startTime = 0
  stopTime?: number
  start(time: number) { this.startTime = time }
  stop(time: number) { this.stopTime = time }
}
class Clock {
  sampleRate = 48000
  currentTime = 10
  state = 'suspended'
  destination = new NodeStub(this)
  sources: Voice[] = []
  decodes = 0
  wait?: Promise<void>
  resume() { this.state = 'running' }
  async suspend() { this.state = 'suspended' }
  async close() { this.state = 'closed' }
  createGain() { return Object.assign(new NodeStub(this), { gain: new Param() }) }
  createStereoPanner() { return Object.assign(new NodeStub(this), { pan: new Param() }) }
  createDynamicsCompressor() {
    return Object.assign(new NodeStub(this), {
      threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param()
    })
  }
  createBufferSource() {
    const voice = new Voice(this)
    this.sources.push(voice)
    return voice
  }
  createBuffer(channels: number, length: number) {
    const samples = Array.from({ length: channels }, () => new Float32Array(length))
    return { length, samples, getChannelData: (i: number) => samples[i] }
  }
  async decodeAudioData(buffer: ArrayBuffer) {
    this.decodes++
    if (this.wait) await this.wait
    const key = new Uint8Array(buffer)[0]
    if (!key) throw new Error('unsupported audio')
    return { key }
  }
}

const all: TrackData = { score: 'AQ==', rain: 'Ag==', draw: 'Aw==', clash: 'BA==', drop: 'BQ==' }
function fixture(t: TestContext, bank: TrackData = all, tuning?: SoundTuning) {
  const clock = new Clock()
  const old = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext')
  let activations = 0
  Object.defineProperty(globalThis, 'AudioContext', {
    configurable: true,
    value: class { constructor() { activations++; return clock } }
  })
  const stage = new SoundStage(bank, tuning)
  t.after(() => {
    stage.dispose()
    if (old) Object.defineProperty(globalThis, 'AudioContext', old)
    else Reflect.deleteProperty(globalThis, 'AudioContext')
  })
  return { clock, stage, calls: () => activations }
}

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, String(actual))
test('仅用户启动后建音频上下文，雨先于配乐 680 ms。1500 ms 唯一一次拼刀，松手 490 ms 落水', async t => {
  const { clock, stage, calls } = fixture(t)
  stage.press()
  stage.release()
  assert.equal(calls(), 0)
  assert.equal(stage.mode, 'off')
  const before = stage.nowMs
  assert.ok(await stage.start('mix'))
  assert.equal(stage.mode, 'mix')
  assert.equal(stage.available.size, 5)
  assert.equal(calls(), 1)
  assert.equal(clock.decodes, 5)
  const [rain, music] = clock.sources
  assert.equal(rain.buffer.key, 2)
  assert.equal(music.buffer.key, 1)
  assert.ok(music.loop && rain.loop)
  near(music.startTime - rain.startTime, .68)
  const origin = stage.nowMs
  assert.ok(origin >= before)
  clock.currentTime += 1
  near(stage.nowMs - origin, 1000)
  stage.press()
  stage.press()
  assert.deepEqual(clock.sources.slice(2).map(v => v.buffer.key), [3, 4])
  for (const [i, delay] of [.02, 1.5].entries()) near(clock.sources[i + 2].startTime, clock.currentTime + delay)
  near(clock.sources[2].playbackRate.value, 1)
  near((clock.sources[2].next as NodeStub & {gain:Param}).gain.value, .43)
  near(clock.sources[3].playbackRate.value, 1)
  near((clock.sources[3].next as NodeStub & {gain:Param}).gain.value, .64)
  const soundtrack=music.next!.next!.next as NodeStub & {gain:Param}
  const bed=rain.next!.next!.next as NodeStub & {gain:Param}
  assert.deepEqual(soundtrack.gain.ramps.map(r=>r[0]),[.28,.038,.145])
  assert.deepEqual(bed.gain.ramps.map(r=>r[0]),[.21,.055,.19])
  clock.currentTime += 4.2
  stage.release()
  stage.release()
  assert.equal(clock.sources.length, 5)
  assert.equal(clock.sources[4].buffer.key, 5)
  near(clock.sources[4].startTime, clock.currentTime + .49)
  near(clock.sources[4].playbackRate.value, 1.03)
  near((clock.sources[4].next as NodeStub & {gain:Param}).gain.value, .44)

  const rollback = fixture(t, all, {
    draw: { rate: .82, gain: .23 }, clash: { rate: .68, gain: .86 }, drop: { rate: 1.03, gain: .44 }
  })
  await rollback.stage.start('mix')
  rollback.stage.press()
  near(rollback.clock.sources[2].playbackRate.value, .82)
  near(rollback.clock.sources[3].playbackRate.value, .68)
})

test('早松立即撤回尚未起音的交锋，重入及中断清理旧落水', async t => {
  const { stage, clock } = fixture(t)
  await stage.start('mix')
  stage.press()
  clock.currentTime += .30
  stage.release()
  const [, , draw, first, pendingDrop] = clock.sources
  near(draw.stopTime!, clock.currentTime + .075)
  near(first.stopTime!, clock.currentTime)
  clock.currentTime += .45
  stage.press()
  near(pendingDrop.stopTime!, clock.currentTime)
  stage.cancel()
  stage.release()
  assert.equal(clock.sources.filter(v => v.buffer.key === 5).length, 1)
  assert.ok(clock.sources.slice(2).every(v => v.stopTime !== undefined))
  stage.press()
  stage.release()
  stage.setMuted(true)
  near(clock.sources.at(-1)!.stopTime!, clock.currentTime)
})

test('独听、静音、音量、再次开启及切换题材不会重复创建循环', async t => {
  const { stage, clock } = fixture(t)
  assert.ok(await stage.start('rain'))
  stage.press()
  stage.release()
  assert.equal(await stage.cue('wind'), false)
  assert.equal(clock.sources.length, 2)
  assert.ok(await stage.start('mix'))
  assert.equal(clock.decodes, 5)
  stage.setMuted(true)
  stage.setVolume(-1)
  assert.equal(stage.volume, 0)
  stage.setVolume(2)
  assert.equal(stage.volume, 1)
  stage.setVolume(NaN)
  assert.equal(stage.volume, 1)
  stage.setMuted(false)
  stage.setMode('rain')
  stage.setMode('mix')
  assert.equal(clock.sources.length, 2)
  clock.currentTime += 1
  assert.ok(await stage.switchTracks({ score: 'Bg==' }, 'mix'))
  near(clock.sources[0].stopTime!, clock.currentTime + .42)
  near(clock.sources[1].stopTime!, clock.currentTime + .42)
  assert.equal(clock.sources[2].buffer.key, 6)
  assert.equal(clock.sources.length, 3)
  stage.setMode('off')
  assert.equal(stage.mode, 'off')
  assert.ok(clock.sources.every(v => v.stopTime !== undefined))
  near(clock.sources[0].stopTime!, clock.currentTime + .12)
  near(clock.sources[1].stopTime!, clock.currentTime + .12)
})

test('停止后暂停空闲音频线程，下一次主动开启复用解码结果', async t => {
  const { stage, clock, calls } = fixture(t)
  await stage.start('mix')
  const first = stage.nowMs
  stage.stop()
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(clock.state, 'suspended')
  const paused = stage.nowMs
  assert.ok(paused >= first)
  assert.ok(await stage.start('rain'))
  assert.equal(clock.state, 'running')
  assert.ok(stage.nowMs >= paused)
  assert.equal(calls(), 1)
  assert.equal(clock.decodes, 5)
})

test('缺轨和解码失败局部降级，独听失败时不会偷偷改成音乐', async t => {
  const { stage, clock } = fixture(t, { score: 'AQ==', draw: '??', rain: 'AA==' })
  assert.ok(await stage.start('mix'))
  assert.deepEqual([...stage.available], ['score'])
  assert.equal(clock.sources.length, 1)
  assert.equal(await stage.start('rain'), false)
  assert.equal(stage.mode, 'off')
  assert.equal(await stage.switchTracks({}, 'mix'), false)
  assert.equal(await stage.switchTracks({ rain: 'AA==' }, 'rain'), false)
  assert.equal(clock.sources.length, 1)
})

test('停止、卸载或后发请求阻止迟到的音轨解码结果重新发声', async t => {
  const { stage, clock } = fixture(t)
  let complete!: () => void
  clock.wait = new Promise<void>(resolve => { complete = resolve })
  const first = stage.start('mix')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(clock.decodes, 5)
  stage.stop()
  clock.wait = undefined
  const second = stage.switchTracks({ rain: 'CA==' }, 'rain')
  assert.ok(await second)
  complete()
  assert.equal(await first, false)
  assert.equal(clock.sources.length, 1)
  assert.equal(clock.sources[0].buffer.key, 8)
  stage.dispose()
  assert.equal(await stage.start('mix'), false)
  assert.equal(await stage.cue('water'), false)
})

test('离线水滴和风铃按需生成，支持静音、打断与在途撤销', async t => {
  const { stage, clock } = fixture(t, {})
  assert.ok(await stage.cue('water'))
  assert.equal(stage.mode, 'off')
  assert.ok(await stage.cue('wind'))
  assert.equal(clock.sources.length, 2)
  for (const source of clock.sources) {
    const samples = source.buffer.samples!
    assert.equal(samples.length, 2)
    for (const side of samples) {
      const peak = side.reduce((a, v) => Math.max(a, Math.abs(v)), 0)
      assert.ok(peak > .035 && peak < .4, 'peak=' + peak)
      assert.ok(Math.abs(side[side.length - 1]) < 1e-5)
    }
  }
  assert.ok(clock.sources[0].stopTime)
  const delayed = stage.cue('water')
  stage.stop()
  assert.equal(await delayed, false)
  assert.ok(clock.sources[1].stopTime)
  stage.setMuted(true)
  assert.equal(await stage.cue('wind'), false)
  assert.equal(clock.sources.length, 2)
})
