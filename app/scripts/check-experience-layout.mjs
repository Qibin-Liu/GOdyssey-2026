import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

// 月页使用 cover，试演使用等比画框。两种排法须独立验证。
export async function checkMonths({page,click,key,expect,ready,log,results}) {
  const sizes=[[960,600],[1280,720],[1600,900],[1920,1080],[1920,1200],[2560,1080],
    [690,410],[390,844],[3440,1440],[1280,1024],[1024,768],[320,568]]
  results.chapters=[]
  await key('ArrowLeft')
  await click('进入 08 月')
  for(const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    for(const mode of ['完整','简版','纯画面']) {
      await click(mode)
      for (const [month,direction] of [['08','ArrowLeft'],['09','ArrowRight']]) {
        await key(direction)
        await expect(month==='08'?'.book.ruins':'.book.field')
        await page.evaluate(async()=>{
          await document.fonts.ready
          await document.querySelector('.art img').decode()
        })
        await ready()
        const data=await page.evaluate(()=>{
          const target=document.querySelector('.echo-target')
          const r=target.getBoundingClientRect()
          const header=document.querySelector('header').getBoundingClientRect()
          const x=r.x+r.width/2,y=r.y+r.height/2
          const hit=(x,y)=>!!document.elementFromPoint(x,y)?.closest('.echo-target')
          return {reachable:!target.hidden&&hit(x,y)&&hit(x+.38*r.width,y),
            gap:Math.round(r.top-header.bottom),xOverflow:document.documentElement.scrollWidth-innerWidth,
            yOverflow:document.documentElement.scrollHeight-innerHeight}
        })
        const row={width,height,mode,month,...data}
        assert(data.reachable&&data.gap>=0&&!data.xOverflow&&(width<960||!data.yOverflow),JSON.stringify(row))
        results.chapters.push(row)
      }
      await key('ArrowLeft')
      if(mode==='纯画面') await key('Escape')
    }
  }
  log('月亮与风筝的 12 种窗口 × 3 档阅读 × 2 个章节共 '+results.chapters.length+' 个触点检查通过')
}

export async function checkLayout({page,click,key,button,expect,ready,shot,review,results,log}) {
  const sizes=[[960,600],[1280,720],[1600,900],[1920,1080],[1920,1200],[2560,1080],[691,401],[690,410],[390,844]]
  async function inspect(item, mode, label) {
    await expect('.ink-stage[data-mode='+mode+'][data-art='+item.key+']')
    await ready()
    const moon=page.locator('.ink-target')
    assert.equal(await moon.count(),1,label)
    await moon.scrollIntoViewIfNeeded()
    const data=await page.evaluate(([u,v])=>{
      const el=selector=>document.querySelector(selector)
      const box=selector=>el(selector).getBoundingClientRect()
      const stage=box('.ink-stage'), button=box('.ink-target'), art=box('.ink-image')
      const scale=stage.width/el('.ink-stage').clientWidth
      const top=box('.ink-top'), bottom=box('.ink-bottom'), text=box('.ink-copy')
      const x=button.x+button.width/2, y=button.y+button.height/2, radius=button.width/2
      const hit=(dx,dy)=>!!document.elementFromPoint(x+dx*radius,y+dy*radius)?.closest('.ink-target')
      return {
        center:hit(0,0), ring:hit(.8,0), corner:hit(.85,.85),
        error:Math.max(Math.abs(x-art.x-u*art.width),Math.abs(y-art.y-v*art.height))/scale,
        clearance:((bottom.height?bottom.y:stage.bottom)-button.bottom)/scale,
        header:(button.top-top.bottom)/scale,
        copy:!text.width || text.right<=button.left || text.x>=button.right ||
          text.bottom<=button.top || text.y>=button.bottom,
        overflow:el('.ink-stage').scrollWidth-el('.ink-stage').clientWidth,
        circle:Math.abs(button.width-button.height)<.1,
        ports:[Math.round(stage.width/scale),Math.round(stage.height/scale)],
        drawn:Math.round(art.width/scale),diameter:button.width/scale
      }
    },item.anchors.moon)
    assert(data.center&&data.ring&&!data.corner&&data.circle&&data.diameter>=43.9&&data.error<.25&&
      data.clearance>7.7&&data.header>7.7&&data.copy&&data.overflow===0,label+' '+JSON.stringify(data))
    results.checks.push({label,mode,key:item.key,...data})
    return data
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  await expect('[data-motion=off]')
  await click('本次开启动效')
  await expect('.ink-art[data-loop=on]')
  await button('播放拼刀').waitFor()
  await click('减少动效')
  await expect('.ink-stage[data-motion=off]')
  for(const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    const label=width+'×'+height
    for(const [i,scene] of review.scenes.entries()){
      await key(String(i+1))
      await inspect(scene,'full',label)
      if(scene.key==='B'&&width===390) await shot('10-narrow')
      for (const mode of ['short','raw']){
        await key('m')
        await inspect(scene,mode,label)
      }
      await key('m')
    }
    await key('d')
    await inspect(review.scenes[1],'detail',label)
    if(width===390) await shot('11-narrow-detail')
    await key('d')
  }
  log('真实窗口 '+sizes.length+' 档，三幅构图 × 三档阅读及观刃共 '+results.checks.length+' 页通过圆心、圆内、圆外和投影检查')
  await page.setViewportSize({width:1280,height:720})
  await click('预览工具')
  await expect('.guides')
  const screens=page.getByLabel('试排画幅')
  for(const [name,w,h] of [['compact',960,600],['laptop',1280,720],['wide',1920,1080],['tall',1920,1200],['cinema',2560,1080]]){
    await screens.selectOption(name)
    await ready()
    const data=await inspect(review.scenes[1],'full',name)
    assert.deepEqual(data.ports,[w,h])
    const native=results.checks.find(c=>c.label===w+'×'+h && c.mode==='full' && c.key==='B')
    assert(Math.abs(native.drawn-data.drawn)<=1)
    assert(Math.abs(native.clearance-data.clearance)<=1)
    if(name==='cinema') await shot('12-ultrawide')
  }
  await click('在图上选触点')
  await key('Escape')
  assert.equal(await page.locator('.anchor-picker').count(),0)
  await click('在图上选触点')
  const frame=await page.locator('.anchor-picker').boundingBox()
  await page.mouse.click(frame.x+frame.width*.62,frame.y+frame.height*.55)
  const u=Number(await page.getByRole('slider',{name:'触点横坐标'}).inputValue())
  const v=Number(await page.getByRole('slider',{name:'触点纵坐标'}).inputValue())
  assert(Math.abs(u-.62)<.003&&Math.abs(v-.55)<.005)
  await inspect({key:'B',anchors:{moon:[u,v]}},'full','缩放试排点选')
  await click('还原参数')
  await screens.selectOption('live')
  const copy=page.getByLabel('文案压力测试')
  await copy.selectOption('long')
  await inspect(review.scenes[1],'full','长文案')
  await shot('13-guides')
  await copy.selectOption('unknown')
  assert.equal(await page.locator('.dummy').count(),0)
  await copy.selectOption('zero')
  assert.match(await page.locator('.dummy').innerText(),/0 分钟\s*·\s*0 项成就/)
  await click('还原参数')
  const input=page.locator('input[type=file]')
  await input.setInputFiles({name:'demo-only.webp',mimeType:'image/webp',buffer:readFileSync('demo-art/field.webp')})
  await expect('[data-art=custom]')
  await button('测试触点').waitFor()
  const url=await page.locator('.ink-still').getAttribute('src')
  assert.match(url,/^blob:/)
  assert.doesNotMatch(await page.locator('body').innerText(),/demo-only/)
  assert.equal(await input.inputValue(),'')
  await page.getByRole('slider',{name:'触点横坐标'}).press('Home')
  await page.getByRole('slider',{name:'触点纵坐标'}).press('End')
  await input.setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('not a png')})
  await page.getByRole('alert').waitFor()
  assert.equal(await page.locator('.ink-still').getAttribute('src'),url)
  await click('移除临时图片')
  await inspect(review.scenes[1],'full','复位')
  assert.equal(await page.getByRole('alert').count(),0)
  await click('收起预览工具')
  await click('年度总览')
  await button('进入 09 月').waitFor()
  assert.equal(await page.locator('video,.ink-stage').count(),0)
  log('五个等比试排尺寸与同尺寸窗口一致，长标题、缺失、零值、临时图、损坏图和复位通过')
}
