// 在静音且断网的独立 Edge 中操作实际 file: 入口。所有副本、截图均限于 app/.checks。
import { launchQuiet } from './quiet-edge.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readReview } from './review-media.mjs'
import { checkLayout,checkMonths } from './check-experience-layout.mjs'

const out=resolve('.checks/experience')
mkdirSync(out,{recursive:true})
const scratch=new Set()
const source=resolve('experience')
const {review}=readReview()
const browser=await launchQuiet(chromium, {channel:process.env.BROWSER_CHANNEL||'msedge',headless:true,chromiumSandbox:true,
  args:['--mute-audio','--disable-background-networking','--no-first-run']})
const errors=[], network=[], eventLog=[]
const results={browser:browser.version(),summary:[],checks:[]}
const log=message=>{results.summary.push(message);console.log(message)}
async function open(dir=source, reduce=false, hasTouch=false) {
  const page=await browser.newPage({viewport:{width:1280,height:720},offline:true,hasTouch,
    reducedMotion:reduce?'reduce':'no-preference'})
  page.setDefaultTimeout(6000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{
    const url=new URL(r.url())
    if(!['file:','blob:','data:'].includes(url.protocol)) network.push(url.protocol)
    if(url.protocol==='file:') eventLog.push(url.pathname.split('/').at(-1))
  })
  page.on('console',msg=>{
    if(msg.type()==='error' && dir===source) errors.push(msg.text().slice(0,100))
  })
  // 记录浏览器实际收到的音源调度。不替换解码、时钟、声音生成和播放。
  await page.addInitScript(()=>{
    window.__starts=[]
    const play=AudioBufferSourceNode.prototype.start,stop=AudioBufferSourceNode.prototype.stop
    const active=new WeakMap()
    AudioBufferSourceNode.prototype.start=function(...args){
      const now=this.context.currentTime
      const voice={duration:this.buffer.duration,when:args[0]-now,start:args[0],loop:this.loop,rate:this.playbackRate.value}
      active.set(this,voice)
      window.__starts.push(voice)
      return play.apply(this,args)
    }
    AudioBufferSourceNode.prototype.stop=function(at){
      const voice=active.get(this)
      if(voice) voice.stop=at
      return stop.call(this,at)
    }
  })
  const button=name=>page.getByRole('button',{name,exact:true})
  const click=name=>button(name).click()
  const key=value=>page.keyboard.press(value)
  // 交锋画面只保持几百毫秒。在每个动画帧检查，避免轮询退避跨过整段动作。
  const expect=selector=>page.waitForFunction(s=>!!document.querySelector(s),selector,{polling:'raf'})
  const shot=async name=>{
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:resolve(out,name+'.png'),fullPage:true})
  }
  const text=()=>page.locator('body').innerText()
  const ready=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  const starts=()=>page.evaluate(()=>window.__starts)
  await page.goto(pathToFileURL(resolve(dir,'index.html')).href)
  await expect('.overview.horizon')
  await ready()
  return {page,button,click,key,expect,shot,text,ready,starts,out,results,review,log}
}
const noPassage=page=>page.locator('[data-passage]').waitFor({state:'detached'})
async function chapters({page,button,click,key,expect,shot,text,starts}) {
  assert.equal(await page.locator('.frames button').count(),2)
  assert.match(await text(),/8 月、9 月小计/)
  assert.match(await text(),/127\s*小时/)
  assert.doesNotMatch(await text(),/10 月|我的报告|手动补录/)
  assert.equal((await starts()).length,0)
  await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity)
    .map(a=>a.finished.catch(()=>{}))))
  await shot('01-annual')
  await key('ArrowRight')
  await click('进入 09 月')
  await expect('[data-passage=enter]')
  await noPassage(page)
  await expect('.chapter[data-topic=autumn-rise]')
  assert.match(await text(),/19\s*小时/)
  assert.match(await text(),/12\s*天/)
  assert.doesNotMatch(await text(),/成就|解锁/)
  await click('月度主题')
  await click('11 月 · 日落调频')
  await button('换台').focus()
  await key('Space')
  await expect('.stage-touch[data-active]')
  await shot('02-radio')
  await click('跳过')
  await click('月度主题')
  await click('恢复本月默认')
  await key('ArrowLeft')
  await expect('[data-passage=backward]')
  await noPassage(page)
  assert.match(await text(),/38\s*小时/)
  assert.match(await text(),/16\s*项成就/)
  await shot('03-towers')
  assert.equal((await starts()).length,0)
  await key('m')
  await expect('.chapter[data-view=short]')
  assert.equal(await page.locator('.games,.gi-contributions').count(),0)
  await click('纯画面')
  await expect('.book[data-view=raw]')
  await noPassage(page)
  await page.mouse.move(5,5)
  await expect('.book[data-idle=true]')
  await shot('04-raw')
  await page.mouse.move(100,250)
  await key('Escape')
  await expect('.chapter[data-view=short]')
  for(let i=0;i<10;i++){await key('ArrowRight');await key('ArrowLeft')}
  await expect('.chapter[data-topic=five-towers]')
  assert(await page.locator('[data-passage]').count()<=1)
  await key('Escape')
  await expect('[data-passage=return]')
  await noPassage(page)
  await expect('.overview.horizon')
  await button('进入 08 月').waitFor()
  log('双月总览、八九月事实、20 次快速换章、换台、静音、三模式、空闲隐藏与转场通过')
}
async function continuous({page,click,button,key,expect,shot,text}) {
  await click('连续回顾')
  await expect('.chapter[data-topic=five-towers][data-view=short]')
  await page.waitForFunction(()=>document.querySelector('progress')?.value>.035)
  await click('暂停回顾')
  const progress=()=>page.locator('progress').evaluate(n=>n.value)
  const held=await progress()
  await page.waitForTimeout(400)
  assert.equal(await progress(),held)
  await shot('05-tour')
  await click('继续回顾')
  await click('合成演示')
  await page.locator('dialog[open]').waitFor()
  await page.waitForTimeout(300)
  await key('Escape')
  await click('继续回顾')
  await page.locator('.chapter[data-topic=autumn-rise]').waitFor({timeout:14000})
  await page.locator('.end-note').waitFor({timeout:14000})
  assert.match(await text(),/127\s*小时/)
  assert.match(await text(),/8 月、9 月/)
  await shot('06-end')
  await click('再看一次')
  await expect('.chapter[data-topic=five-towers]')
  await click('下一章')
  await click('结束连续回顾')
  await key('Escape')
  await button('进入 09 月').waitFor()
  log('连续回顾实时时钟、暂停、弹层中断、两章自动翻页、重播与保留选月通过')
}
async function ink({page,button,click,key,expect,shot,starts}) {
  await click('墨雨试演')
  await expect('.ink-stage[data-art=B][data-sound=off]')
  await expect('.ink-art[data-loop=on]')
  await expect('.ink-art[data-rig=ready]')
  await button('播放拼刀').waitFor()
  const action=await page.evaluate(()=>{
    const actor=globalThis.inkDrawing.create()
    const pair=at=>[actor.skeleton(at,0),actor.skeleton(at,1)]
    const contact=actor.cross(1.48)
    return {
      contacts:actor.contacts,hold:actor.autoHold,
      intersects:contact.s>0&&contact.s<1&&contact.t>0&&contact.t<1,
      point:[(contact.x+1430)/2720,(contact.y+810)/1530],
      locked:JSON.stringify(pair(1.48))===JSON.stringify(pair(4.18))&&
        JSON.stringify(pair(4.18))===JSON.stringify(pair(15))
    }
  })
  assert.deepEqual(action.contacts,[1.48])
  assert.equal(action.hold,4.18)
  assert(action.locked&&action.intersects,JSON.stringify(action))
  assert(Math.abs(action.point[0]-.730568)<.000001 && Math.abs(action.point[1]-.779935)<.000001)
  results.duel=action
  assert(!eventLog.includes('sound.js'))
  await shot('07-ink')
  const loop=await page.locator('.ink-loop').evaluate(async video=>{
    const {duration,muted,loop}=video
    video.currentTime=duration-.25
    const wrapped=await new Promise(resolve=>{
      const timer=setInterval(()=>{
        if(video.currentTime<1.5 && video.currentTime>0) {clearInterval(timer);resolve(true)}
      },40)
      setTimeout(()=>{clearInterval(timer);resolve(false)},3000)
    })
    return {duration,muted,loop,wrapped}
  })
  assert(loop.loop&&loop.muted&&loop.wrapped&&Math.abs(loop.duration-8)<.05,JSON.stringify(loop))
  await click('播放拼刀')
  await expect('[data-phase=locked]')
  await expect('[data-duel=plate]')
  await page.waitForTimeout(2100)
  assert.equal(await page.locator('.ink-target').getAttribute('data-phase'),'locked')
  await expect('[data-phase=splash]')
  await expect('[data-phase=idle]')
  assert(!eventLog.includes('sound.js'))
  await click('声画试演')
  await expect('[data-sound=mix]')
  assert.equal(eventLog.filter(file=>file==='sound.js').length,1)
  const pair=(await starts()).filter(s=>s.loop)
  assert.equal(pair.length,2)
  assert.equal(Math.round((pair[1].start-pair[0].start)*1000),680)
  const moon=button('按住倒月')
  await moon.focus()
  const before=(await starts()).length
  await page.keyboard.down('Space')
  await expect('[data-duel=plate]')
  await expect('[data-phase=locked]')
  await shot('08-cross')
  await page.waitForTimeout(750)
  assert.equal(await moon.getAttribute('data-phase'),'locked')
  await page.keyboard.up('Space')
  await expect('[data-phase=splash]')
  const strikes=(await starts()).slice(before)
  assert.equal(strikes.length,3)
  assert.equal(review.taskId, 'ink-rain.hero.' + (process.env.INK_RAIN_EDITION || 'v07'))
  assert(Math.abs(strikes[0].rate-review.mix.draw.rate)<1e-5)
  assert(Math.abs(strikes[1].rate-review.mix.clash.rate)<1e-5)
  assert(Math.abs(strikes[2].rate-review.mix.drop.rate)<1e-5)
  results.soundMs=strikes.map(item=>Math.round(item.when*1000))
  for(const [i,n] of [20,1500,490].entries())assert(Math.abs(results.soundMs[i]-n)<=15,JSON.stringify(strikes))
  await expect('[data-phase=idle]')
  await expect('.ink-art[data-loop=on]')
  await click('观刃')
  await expect('[data-mode=detail]')
  const box=await moon.boundingBox()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.down()
  await page.mouse.move(30,35)
  await expect('[data-phase=locked]')
  await shot('09-detail')
  await page.mouse.up()
  await expect('[data-phase=fall]')
  await key('Escape')
  await expect('[data-phase=idle]')
  await expect('[data-mode=detail]')
  await click('收起观刃')
  await moon.focus()
  const early=(await starts()).length
  await page.keyboard.down('Space')
  await page.waitForTimeout(190)
  await page.keyboard.up('Space')
  const suppressed=(await starts()).slice(early)
  assert.equal(suppressed.length,3)
  assert(suppressed[1].stop<suppressed[1].start)
  await key('Escape')
  await expect('[data-phase=idle]')
  const aborted=(await starts()).length
  await page.keyboard.down('Enter')
  await key('Escape')
  await page.keyboard.up('Enter')
  await expect('[data-phase=idle]')
  const interrupted=(await starts()).slice(aborted)
  assert.equal(interrupted.length,2)
  assert(interrupted[1].stop<interrupted[1].start)
  await click('播放拼刀')
  await expect('[data-phase=draw]')
  await click('停止动作')
  await expect('[data-phase=idle]')
  await page.waitForTimeout(200)
  assert.equal((await starts()).length,aborted+4)
  await moon.focus()
  await page.keyboard.down('Space')
  await key('Tab')
  await page.keyboard.up('Space')
  await expect('[data-phase=idle]')
  await click('静音')
  await button('取消静音').waitFor()
  await key('s')
  await button('静音').waitFor()
  await click('只听雨')
  const solo=(await starts()).length
  await moon.click()
  assert.equal((await starts()).length,solo)
  await key('r')
  await expect('[data-sound=mix]')
  await click('停止播放')
  await expect('[data-sound=off]')
  await key('t')
  await expect('[data-motion=off]')
  assert.equal(await page.locator('.ink-loop,.ink-image canvas').count(),0)
  await moon.focus()
  await page.keyboard.down('Enter')
  await expect('[data-phase=draw]')
  await page.keyboard.up('Enter')
  await expect('[data-phase=idle]')
  await key('t')
  await expect('.ink-art[data-loop=on]')
  log('8 秒视频回环、五轨延迟载入、1500 ms 单次拼刀、人物定格、早松取消、观刃、失焦、静音、单雨及无动效通过')
}
// 通过 Edge 输入队列产生触摸事件，让浏览器自行完成命中、指针捕获和滚动判断。
async function touches(){
  const {page,button,expect,ready}=await open(source,false,true)
  const input=await page.context().newCDPSession(page)
  const touch=(type,x,y)=>input.send('Input.dispatchTouchEvent',{
    type,touchPoints:x===undefined?[]:[{x:Math.round(x),y:Math.round(y),id:0}]
  })
  const swipe=async(dx,dy=0)=>{
    await touch('touchStart',720,320)
    for(let n=1;n<=4;n++)await touch('touchMove',720+dx*n/4,320+dy*n/4)
    await touch('touchEnd')
    await ready()
  }
  const drag=async label=>{
    const box=await button(label).boundingBox()
    await touch('touchStart',box.x+box.width/2,box.y+box.height/2)
    await touch('touchMove',box.x-155,box.y)
  }
  await button('进入 08 月').tap()
  await expect('.chapter[data-topic=five-towers]')
  await noPassage(page)
  await button('月度主题').tap()
  await button('11 月 · 日落调频').tap()
  await noPassage(page)
  await drag('换台')
  await touch('touchEnd')
  await ready()
  await expect('[data-topic="sunset-radio"][data-period="2026-08"]')
  await button('月度主题').tap()
  await button('恢复本月默认').tap()
  await noPassage(page)
  await swipe(-20,120)
  await expect('.chapter[data-topic=five-towers]')
  await swipe(-190)
  await expect('.chapter[data-topic=autumn-rise]')
  await noPassage(page)
  await swipe(170)
  await expect('.chapter[data-topic=five-towers]')
  await noPassage(page)
  await button('年度总览').tap()
  await expect('.overview.horizon')
  await noPassage(page)
  await button('墨雨试演').tap()
  await expect('.ink-art[data-rig=ready]')
  await expect('.ink-target:enabled')
  await drag('按住倒月')
  await expect('[data-phase=locked]')
  await touch('touchCancel')
  await expect('.ink-stage[data-art=B] [data-phase=idle]')
  await swipe(-170)
  await expect('.ink-stage[data-art=C]')
  await swipe(170)
  await expect('.ink-stage[data-art=B]')
  await expect('.ink-target:enabled')
  await button('预览工具').tap()
  await expect('.guides')
  await swipe(-170)
  await expect('.ink-stage[data-art=B]')
  await page.close()
  log('Edge 模拟触摸通过月页和试演双向翻页、纵向避让、按住移出、取消与工具内防误翻')
}
function without(names){
  const dir=mkdtempSync(resolve(out,'missing-'))
  scratch.add(dir)
  for(const sub of (names.includes('preview.js')?['','media']:['','media','review'])){
    mkdirSync(resolve(dir,sub),{recursive:true})
    for(const item of readdirSync(resolve(source,sub),{withFileTypes:true})){
      if(item.isFile()&&!names.includes(item.name))copyFileSync(resolve(source,sub,item.name),resolve(dir,sub,item.name))
    }
  }
  return dir
}
async function failover() {
  const run=await open(without(['rain-loop.mp4','sound.js','drawing.js','C.webp']))
  const {page,click,expect,text,button}=run
  await click('墨雨试演')
  await page.locator('.ink-loop').waitFor({state:'detached'})
  await expect('.ink-art[data-rig=fallback]')
  assert(await page.locator('.ink-still').evaluate(img=>img.naturalWidth>0))
  await click('声画试演')
  await page.getByText(/未能播放声音/).waitFor()
  await button('按住倒月').focus()
  await page.keyboard.down('Space')
  await expect('[data-duel=light]')
  await expect('[data-phase=locked]')
  await page.keyboard.up('Space')
  await click('檐间一线')
  await expect('.media-fallback')
  assert.match(await text(),/画面暂不可用/)
  await click('拱下三步')
  await expect('.ink-stage[data-art=A] .ink-target')
  await click('年度总览')
  await expect('.overview')
  await page.close()
  const blank=without(['preview.js'])
  const off=await open(blank)
  assert.equal(await off.button('墨雨试演').count(),0)
  await off.click('进入 08 月')
  await off.expect('.chapter[data-topic=five-towers]')
  await off.page.close()
  for(const patch of [{gate:{...review.gate,status:'failed'}},{releaseEligible:true},
      {scenes:[null,null,null]},{cues:{contacts:[]}}]) {
    mkdirSync(resolve(blank,'review'),{recursive:true})
    writeFileSync(resolve(blank,'review/preview.js'),'const localReview='+JSON.stringify({...review,...patch}))
    const invalid=await open(blank)
    assert.equal(await invalid.button('墨雨试演').count(),0)
    await invalid.page.close()
  }
  log('独立副本缺失视频、声音、底图、静帧或清单时保留可用页面。审阅失败、越界或残缺清单关闭试演入口')
}
try {
  const run=await open()
  await chapters(run)
  await continuous(run)
  await ink(run)
  await checkLayout(run)
  await checkMonths(run)
  await run.page.close()
  await touches()
  await failover()
  assert.deepEqual(network,[])
  assert.deepEqual(errors,[])
  log('外部请求 0，未捕获错误 0')
  writeFileSync(resolve(out,'results.json'),JSON.stringify(results,null,2))
}finally{
  await browser.close()
  // 只回收本轮创建且真实路径仍在验收目录内的缺件副本。
  for(const dir of scratch){
    assert(realpathSync(dir)===dir && dirname(dir)===out && /^missing-[A-Za-z0-9]{6}$/.test(basename(dir)))
    rmSync(dir,{recursive:true,maxRetries:3})
  }
}
