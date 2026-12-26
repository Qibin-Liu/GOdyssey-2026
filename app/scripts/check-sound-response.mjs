// 使用已有的只读合成预览。仅在隔离的无头页面里测量 WebAudio 缓冲与已批准的三段触点录音。
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { topics, monthCodes } from '../src/topics.ts'
import { stageBeats } from '../src/topics/stage-beats.ts'
import { openMonth } from './check-annual.mjs'

delete process.env.PWDEBUG
const browser = await chromium.launch({
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})

try {
  const page = await browser.newPage({
    offline: true, serviceWorkers: 'block', reducedMotion: 'no-preference', viewport: { width: 1280, height: 720 }
  })
  const errors = []
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!r.url().startsWith('file:')) errors.push('意外网络请求') })
  await page.addInitScript(() => {
    const probe = window.soundProbe = { sources: [], media: [], requests: [], faults: [] }
    document.addEventListener('securitypolicyviolation', e => probe.faults.push(e.effectiveDirective))
    const NativeAudio = window.Audio
    window.Audio = class extends NativeAudio {
      constructor() { super(); probe.media.push(this) }
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      if (this instanceof HTMLAudioElement) {
        const id = /sfx-(draw|clash|drop)\.ogg$/.exec(this.src)?.[1]
        if (!id || this.loop) probe.faults.push('意外音轨')
        const track = { id, at: performance.now(), started: null }
        probe.requests.push(track)
        this.addEventListener('playing', () => { track.started = performance.now() }, { once: true })
      }
      return play.apply(this, args)
    }
    const start = AudioBufferSourceNode.prototype.start
    const stop = AudioBufferSourceNode.prototype.stop
    const records = new WeakMap()
    AudioBufferSourceNode.prototype.start = function (...args) {
      const record = { at: performance.now(), buffer: this.buffer, stopIn: null }
      probe.sources.push(record)
      records.set(this, record)
      return start.apply(this, args)
    }
    AudioBufferSourceNode.prototype.stop = function (when = 0) {
      const record = records.get(this)
      if (record) record.stopIn = Math.max(0, when - this.context.currentTime)
      return stop.call(this, when)
    }

    // 按真实 DOM 顺序连续触发，每次只等一帧。采样与频率估计在所有点击完成后另行执行。
    probe.series = async actions => {
      const state = () => document.querySelector('.topic-image :is([data-action], [data-chime], .duel-canvas)')
      const results = []
      for (const action of actions) {
        const previous = state()
        const strike = previous?.dataset.strike
        const before = probe.sources.length
        const node = action === 'touch' ? document.querySelector('.stage-touch button')
          : document.querySelectorAll(action.dish ? '.stage-dish' : '.stage-channels button')[action.index]
        const at = performance.now()
        node.click()
        await new Promise(requestAnimationFrame)
        const current = state()
        const first = probe.sources[before]
        results.push({
          key: before, starts: probe.sources.length - before,
          ms: first ? first.at - at : null, active: !!current,
          replay: !!current && (current !== previous || strike !== current.dataset.strike),
          dish: current?.dataset.chime, card: current?.dataset.card, channel: current?.dataset.panel,
          caption: document.querySelector('.stage-caption [role=status]')?.textContent
        })
      }
      return results
    }
    probe.measure = keys => keys.map(key => {
      const { buffer, stopIn } = probe.sources[key]
      const left = buffer.getChannelData(0)
      const right = buffer.getChannelData(1)
      let first = -1, peak = 0
      for (let i = 0; i < left.length; i++) {
        const level = Math.max(Math.abs(left[i]), Math.abs(right[i]))
        if (first < 0 && level > .02) first = i
        peak = Math.max(peak, level)
      }
      return { first: first / buffer.sampleRate * 1000, peak, stopIn }
    })
    probe.pitch = keys => keys.map(key => {
      const { buffer } = probe.sources[key]
      const sr = buffer.sampleRate
      const left = buffer.getChannelData(0), right = buffer.getChannelData(1)
      // 从实际送入声卡的双声道合成缓冲扫描主峰。避开瓷盘触击与烟花段。
      let hz = 0, peak = 0
      const inspect = f => {
        const c = 2 * Math.cos(2 * Math.PI * f / sr)
        let a = 0, b = 0
        for (let i = Math.round(.06 * sr); i < .45 * sr; i++) {
          const s = left[i] + right[i] + c * a - b
          b = a
          a = s
        }
        const energy = a * a + b * b - c * a * b
        if (energy > peak) { peak = energy; hz = f }
      }
      for (let f = 300; f <= 1100; f += 2) inspect(f)
      const coarse = hz
      for (let j = -110; j <= 110; j++) inspect(coarse + j / 100)
      return +hz.toFixed(2)
    })
  })
  await page.goto(new URL('../preview/index.html', import.meta.url).href)
  const button = name => page.getByRole('button', { name, exact: true })
  const series = actions => page.evaluate(list => window.soundProbe.series(list), actions)
  const quiet = () => page.evaluate(() => window.soundProbe.media.every(n => n.paused && !n.getAttribute('src')))
  const muted = '开启触点音效', enabled = '关闭触点音效'
  await button(muted).waitFor()
  assert.deepEqual(await page.evaluate(() => [window.soundProbe.sources.length, window.soundProbe.media.length]), [0, 0])
  await openMonth(page, '01')
  const all = []
  let pitches = [], recorded = []
  for (const [i, stage] of topics.entries()) {
    const code = monthCodes[i]
    const id = stage.id
    if (i) await page.keyboard.press('ArrowRight')
    await page.locator(`.book[data-period="2026-${code}"][data-topic="${id}"]`).waitFor()
    await page.locator('[data-crossing],[data-passage]').waitFor({ state: 'detached' })
    await button(stage.touch.label).waitFor()
    await button(muted).waitFor()
    const [silent] = await series(['touch'])
    assert.ok(silent.active && !silent.starts, code + ' 静音仅触发画面')
    assert.ok(await quiet(), code + ' 静音不加载录音')
    await button('跳过').click()
    await button(muted).click()
    await button(enabled).waitFor()
    assert.equal(await button('开启背景音乐').getAttribute('aria-pressed'), 'false')
    const sequence = id === 'one-more-floor' ? ['touch', 'touch', 'touch', ...Array.from({ length: 5 }, (_, index) => ({ index }))]
      : id === 'twelve-chimes' ? [...Array.from({ length: 12 }, (_, index) => ({ index, dish: true })), { index: 11, dish: true }]
      : ['touch', 'touch', 'touch']
    const group = await series(sequence)
    if (id === 'one-more-floor') {
      assert.equal(group[0].card, '3')
      assert.ok(!group[1].starts && !group[1].active, '剑牌第二次点击收起并止响')
      group.splice(1, 1)
      assert.deepEqual(group.slice(2).map(item => item.card), ['0','1','2','3','4'])
    } else if (id === 'auto-save') {
      assert.equal(new Set(group.map(item => item.caption)).size, 3)
    } else if (id === 'sunset-radio') {
      assert.deepEqual(group.map(item => item.channel), ['0','1','2'])
    } else if (id === 'twelve-chimes') {
      assert.deepEqual(group.map(item => item.dish), [...monthCodes, '12'])
    }
    for (const item of group) {
      assert.equal(item.starts, 1, code + ' 每次操作只启动一个合成缓冲')
      assert.ok(item.active && item.replay, code + ' 连点未同步重启动画')
      assert.ok(item.ms >= 0 && item.ms < 180, code + ' 启动延迟 ' + item.ms)
    }
    if (id === 'ink-rain') {
      await page.waitForFunction(() => window.soundProbe.requests.some(r => r.id === 'drop' && r.started != null), null, { timeout: 3950 })
      recorded = await page.evaluate(key => {
        const { requests, sources, media } = window.soundProbe
        const zero = sources[key].at
        if (media.slice(0, -3).some(n => !n.paused || n.getAttribute('src'))) throw Error('重播后旧刀声未释放')
        return requests.filter(r => r.at >= zero).map(r => [r.id, r.started === null ? null : Math.round(r.started - zero)])
      }, group.at(-1).key)
      assert.deepEqual(recorded.map(row => row[0]), ['draw', 'clash', 'drop'])
      const beat = stageBeats.duel
      const target = [beat.draw, beat.clash, beat.drop]
      const offset = [245, 3.79, 11.96]
      for (const [k, [, time]] of recorded.entries()) {
        assert.ok(time !== null && Math.abs(time + offset[k] - target[k]) <= 85, '十月实际录音启动偏差 ' + JSON.stringify(recorded))
      }
    }
    await button(enabled).click()
    await button(muted).waitFor()
    assert.ok(await quiet(), code + ' 关闭后残留录音')
    const checks = await page.evaluate(keys => window.soundProbe.measure(keys), group.map(item => item.key))
    for (const { first, peak, stopIn } of checks) {
      assert.ok(first >= 0 && first < 12 && peak >= .25 && peak <= .45, code + ' 数字输出起音或峰值异常')
      assert.ok(stopIn !== null && stopIn <= .0301, code + ' 上一声未在 30ms 内收住')
    }
    if (id === 'twelve-chimes') {
      pitches = await page.evaluate(keys => window.soundProbe.pitch(keys), group.map(item => item.key))
      const intervals = [0,2,4,5,7,9,11,12,14,16,17,19,19]
      for (const [k, semitones] of intervals.entries()) {
        const expected = 440 * 2 ** ((semitones - 4) / 12)
        assert.ok(Math.abs(1200 * Math.log2(pitches[k] / expected)) < .5, '盘沿音高错误 ' + JSON.stringify(pitches))
      }
    }
    all.push(...group)
    await button('跳过').click()
  }
  assert.deepEqual(await page.evaluate(() => window.soundProbe.faults), [])
  assert.deepEqual(errors, [])
  console.log(`12 月景音效通过 · ${all.length} 次有声触发 · 本机静音实测启动最长 ${Math.ceil(Math.max(...all.map(x => x.ms)))} ms`)
  console.log('盘沿十二声与重复零点 主峰 Hz', pitches.join(' / '))
  console.log('十月录音 playing 相对合成层启动 ms', JSON.stringify(recorded))
} finally {
  await browser.close()
}
