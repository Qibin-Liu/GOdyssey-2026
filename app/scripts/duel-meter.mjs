import assert from 'node:assert/strict'

// 仅供无头验收。观察送入 AudioContext 的双声道片段和实际 start/stop 参数，测试不操纵时钟。
export function installDuelMeter() {
  const buffers = new WeakMap(), active = new WeakMap()
  const names = ['draw','clash','drop']
  const meter = window.duelMeter = { clips: [], decoded: 0, takes: [], buffers }
  // 在相位切换的那一帧取样，跨进程轮询有时会漏掉只有半秒的碰刃。
  new MutationObserver(records => {
    for (const { target } of records) {
      if (!target.matches('.duel-canvas')) continue
      const take = meter.takes.at(-1)
      if (!take) continue
      const now = take.ctx.currentTime
      const rect = target.getBoundingClientRect()
      take.frames.push({
        phase: target.dataset.phase, plate: target.dataset.plate, at: Math.round(performance.now() - take.wall),
        visible: target.isConnected && rect.width > 0 && rect.height > 0 &&
          getComputedStyle(target).visibility === 'visible' && Number(target.style.opacity) > 0,
        elapsed: Math.round((now - take.when) * 1000),
        offsets: take.clips.map(c => [c.name, (now - c.when) * 1000])
      })
    }
  }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-phase'] })
  const decode = AudioContext.prototype.decodeAudioData
  AudioContext.prototype.decodeAudioData = async function (bytes) {
    const name = names[meter.decoded++ % names.length]
    const buffer = await decode.call(this, bytes)
    buffers.set(buffer, name)
    return buffer
  }
  const start = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (...args) {
    const name = buffers.get(this.buffer)
    if (name) {
      const [when, offset, duration] = args
      const take = meter.takes.at(-1)
      const clip = { name, when, offset, duration, stopped: false, ended: false, buffer: this.buffer, ctx:this.context }
      // 录音可以在下一次操作前播完，不能把自然结束误判为仍在发声。
      this.addEventListener('ended', () => { clip.ended = true }, { once:true })
      take?.clips.push(clip)
      meter.clips.push(clip)
      active.set(this,clip)
    } else if (Math.abs(this.buffer?.duration - 3.96) < .001) {
      meter.takes.push({ when:args[0], wall: performance.now(), ctx:this.context, clips:[], frames:[] })
    }
    return start.apply(this,args)
  }
  const stop = AudioBufferSourceNode.prototype.stop
  AudioBufferSourceNode.prototype.stop = function (...args) {
    const clip = active.get(this)
    if (clip) clip.stopped = true
    return stop.apply(this,args)
  }
  meter.inspect = () => {
    const take = meter.takes.at(-1)
    if (!take) throw Error('未收到本次十月动作')
    if (meter.takes.slice(0,-1).some(old => old.clips.some(c => !c.stopped && !c.ended))) throw Error('旧刀声未回收')
    return take.clips.map(clip => {
      const { buffer, name, when, ctx, offset, duration } = clip
      if (ctx !== take.ctx || clip.stopped) throw Error('音频时钟错误或当前声音已被取消')
      const left=buffer.getChannelData(0), right=buffer.getChannelData(1), sr=buffer.sampleRate
      // 拔刀的首段用 10 ms 窗口找最响的摩擦，刀击和水滴取实际瞬态峰。
      const size = name === 'draw' ? Math.round(sr/100) : 1
      let peak=-1, pos=0
      const limit=Math.min(left.length,Math.floor((offset+duration)*sr))
      for(let i=Math.round(offset*sr);i+size<=limit;i+=size) {
        let power=0
        for(let j=i;j<i+size;j++) power+=left[j]**2+right[j]**2
        if(power>peak) { peak=power; pos=i+size/2 }
      }
      if(peak<=0) throw Error('空白录音')
      const startMs = (when-take.when-offset)*1000
      return [name, Math.round(startMs), Math.round(startMs+pos/sr*1000)]
    }).sort((a,b)=>a[1]-b[1])
  }
}

export async function checkDuelSync(page) {
  await page.waitForFunction(() => window.duelMeter.takes.at(-1)?.frames.some(f => f.phase === 'splash'))
  const frames = await page.evaluate(() => window.duelMeter.takes.at(-1).frames)
  console.log('十月触点首帧时间（毫秒）', frames.map(({phase, at, elapsed}) => [phase, at, elapsed]))
  assert.deepEqual(await page.evaluate(() => window.duelMeter.inspect().map(row => row[0])), ['draw','clash','drop'])
  const actions = frames.filter(f => f.phase === 'locked' || f.phase === 'splash')
  assert.deepEqual(actions.map(f => f.phase), ['locked','splash'])
  for (const { phase, plate, visible, offsets } of actions) {
    assert.equal(plate, 'ready')
    assert(visible, phase + ' 首帧不可见')
    const sounds = new Map(offsets)
    const active = phase === 'locked' ? ['draw', 'clash'] : ['draw','clash','drop']
    for (const cue of active) {
      assert(sounds.get(cue) >= -55, phase + ' 画面领先 ' + cue + ' 超过 55 毫秒或缺少本次声音')
    }
  }
}
