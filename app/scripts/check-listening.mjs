// 仅使用离线只读演示。分析器在页面内读取应用自己的数字输出，浏览器始终禁用外放。
import { launchQuiet, visitFixture, isFixtureAsset } from './quiet-edge.mjs'
import { strict as assert } from 'node:assert'
import { chromium } from 'playwright-core'
import { topics } from '../src/topics.ts'
import { filmFrame } from './check-annual.mjs'
import { installDuelMeter } from './duel-meter.mjs'

delete process.env.PWDEBUG
const browser = await launchQuiet(chromium, {
  channel: 'msedge', headless: true, chromiumSandbox: true,
  args: ['--mute-audio','--disable-background-networking','--no-first-run']
})
try {
  const page = await browser.newPage({ offline:true, reducedMotion:'no-preference', viewport:{width:1280,height:720} })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (!isFixtureAsset(r.url())) errors.push('网络请求') })
  page.setDefaultTimeout(6500)
  await page.addInitScript(installDuelMeter)
  await page.addInitScript(() => {
    const outputs = new Set()
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (node, ...args) {
      if (node === this.context.destination) {
        const analyser = this.context.createAnalyser()
        connect.call(this,analyser)
        outputs.add(analyser)
      }
      return connect.call(this,node,...args)
    }
    window.peak = () => {
      const pcm = new Float32Array(2048)
      let max = 0
      for (const meter of outputs) {
        if (meter.context.state !== 'running') continue
        meter.getFloatTimeDomainData(pcm)
        for (const sample of pcm) max = Math.max(max, Math.abs(sample))
      }
      return max
    }
    window.liveContexts = () => new Set([...outputs].map(x => x.context).filter(ctx => ctx.state === 'running')).size
    window.tracks = []
    const base = window.Audio
    window.Audio = class extends base {
      constructor() { super(); window.tracks.push(this) }
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      if (window.failTrack && this.src.endsWith(window.failTrack)) return Promise.reject(Error('合成拒播'))
      return play.apply(this,args)
    }
  })
  await visitFixture(page, new URL('../preview/index.html',import.meta.url).href)
  const btn = name => page.getByRole('button',{name,exact:true})
  const press = name => btn(name).click()
  const motionDone = () => page.locator('[data-crossing],[data-passage]').waitFor({state:'detached'})
  const jump = async i => {
    const code = String(i).padStart(2,'0')
    await page.keyboard.press('Escape')
    await filmFrame(page,code).click()
    await page.locator('[data-period="2026-' + code + '"]').waitFor()
    await motionDone()
  }
  await btn('开启背景音乐').waitFor()
  assert.deepEqual(await page.evaluate(() => [window.liveContexts(),window.tracks.length]),[0,0])
  await press('开启背景音乐')
  await page.waitForFunction(() => window.tracks.some(n =>
    n.src.endsWith('/topic-annual-bgm.ogg') && n.loop && !n.paused && n.currentTime > .15 && n.volume > 0))
  assert.equal(await btn('开启触点音效').getAttribute('aria-pressed'),'false')
  await press('开启触点音效')
  await filmFrame(page,'12').hover()
  await page.locator('.portal-entry').click()
  await page.locator('.midnight').waitFor()
  await motionDone()
  assert.equal(await page.locator('.score-switch').getAttribute('data-score'),'twelve-chimes')
  assert.equal(await page.locator('.stage-dishes button').count(),12)
  assert.equal(await page.locator('.stage-caption').count(),0)
  const facts = await page.locator('.chapter-copy').textContent()
  await press('01 月 · 海湾阳伞挞')
  await page.locator('[data-chime="01"]').waitFor()
  assert.doesNotMatch(await page.locator('.stage-caption').textContent(), /雪线来电|听筒|定稿/)
  await press('12 月 · 星树姜饼')
  assert.equal(await page.locator('.chime-fire').count(),12)
  const firstStrike = await page.locator('[data-chime="12"]').elementHandle()
  const wick = await page.locator('.candle-wick').first().elementHandle()
  await press('12 月 · 星树姜饼')
  assert.equal(await firstStrike.evaluate(el => el.isConnected),false, '重复敲十二点必须重放烟花')
  assert.equal(await wick.evaluate(el => el.isConnected),true, '重放时烛火必须连续')
  assert.equal(await page.locator('.chime-fire').count(),12)
  await press('01 月 · 海湾阳伞挞')
  assert.equal(await page.locator('.chime-fire').count(),0)
  await press('切至 01 月画境')
  await page.locator('[data-ambient="arcadia-open"]').waitFor()
  assert.equal(await page.locator('.score-switch').getAttribute('data-score'),'arcadia-open')
  assert.equal(await page.locator('.chapter-copy').textContent(),facts)
  assert.equal(await page.locator('.book').getAttribute('data-period'),'2026-12')
  await press('月度主题')
  await press('恢复本月默认')
  await page.locator('.midnight').waitFor()
  await press('关闭背景音乐')
  assert.equal(await btn('关闭触点音效').getAttribute('aria-pressed'),'true')
  await page.waitForFunction(() => window.tracks.every(n => n.paused))
  await motionDone()
  await jump(10)
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return video?.muted && video.loop && video.currentTime > .12 && video.videoWidth === 1920
  })
  assert.equal(await page.evaluate(() => window.duelMeter.clips.length), 0)
  await press('开启背景音乐')
  await page.waitForFunction(() => window.tracks.filter(n =>
    /\/topic-ink-rain-(?:bgm|sfx-rain)\.ogg$/.test(n.src) && n.loop && !n.paused && n.currentTime > .15 && n.volume > 0).length === 2)
  await press('水下拼刀')
  const reflection = page.locator('.duel-canvas[data-plate=ready]')
  await reflection.waitFor()
  await page.locator('.duel-canvas[data-phase=locked]').waitFor()
  assert.deepEqual(await page.evaluate(() => window.duelMeter.inspect().map(row=>row[0])),['draw','clash','drop'])
  await page.locator('.duel-canvas[data-phase=splash]').waitFor()
  assert(await page.evaluate(() => window.duelMeter.clips.every(c => c.ctx.currentTime >= c.when - .055)))
  assert.equal(await page.locator('.water-cut').count(),1)
  await press('跳过')
  await press('关闭触点音效')
  assert.equal(await btn('关闭背景音乐').getAttribute('aria-pressed'),'true')
  await press('减少动效')
  assert.equal(await page.locator('video').count(),0)
  await press('水下拼刀')
  assert.deepEqual(await page.locator('.duel-canvas[data-phase=still]').evaluate(el =>
    [getComputedStyle(el).opacity,el.getAnimations({subtree:true}).length]),['1',0])
  await press('跳过')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() =>
    window.tracks.some(n => n.src.endsWith('/topic-ink-rain-bgm.ogg') && n.loop && !n.paused && n.volume > 0) &&
    window.tracks.some(n => n.src.endsWith('/topic-sunset-radio-bgm.ogg') && n.loop && !n.paused && n.volume > 0))
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() =>
    window.tracks.every(n => !/\/topic-ink-rain-(?:bgm|sfx-rain)\.ogg$/.test(n.src) || n.paused) &&
    window.tracks.some(n => n.src.endsWith('/topic-twelve-chimes-bgm.ogg') && n.loop && !n.paused && n.currentTime > .15 && n.volume > 0))
  await press('开启触点音效')
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{value:true,configurable:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await btn('开启背景音乐').waitFor()
  await btn('开启触点音效').waitFor()
  await page.waitForFunction(() => !window.liveContexts() && window.tracks.every(n => n.paused))
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
    window.failTrack = 'bgm.ogg'
  })
  await jump(10)
  assert.equal(await btn('开启背景音乐').getAttribute('aria-pressed'),'false')
  await press('开启背景音乐')
  await btn('音乐未能播放，点此重试').waitFor()
  await page.waitForFunction(() => window.tracks.every(n => n.paused))
  await page.evaluate(() => { window.failTrack = '' })
  await press('开启动效')
  await press('减少动效')
  await page.keyboard.press('Escape')
  await btn('开启背景音乐').waitFor()
  await press('开启动效')
  for (const [i,stage] of topics.entries()) {
    if (stage.id === 'twelve-chimes') continue
    const code = String(i+1).padStart(2,'0')
    await filmFrame(page,code).click()
    const ambient = page.locator('[data-ambient="' + stage.id + '"]')
    await ambient.waitFor()
    assert(await ambient.evaluate(el => el.getAnimations({subtree:true}).length > 1), stage.id)
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors,[])
  console.log('声画通过 · 静音启动、实际数字输出、独立开关、十月 5 轨与视频、十二月直点、换景、交叉淡化、后台释放、拒播及 11 幅环境动画')
} finally { await browser.close() }
