import assert from 'node:assert/strict'
import { openMonth } from './check-annual.mjs'

// 选择同一个有触点的场景，分别验证两个不同报告的全屏、分栏和窄窗按钮。
export async function checkMonths({page,click,key,expect,ready,log,results}) {
  const sizes=[[960,600],[1280,720],[1600,900],[1920,1080],[1920,1200],[2560,1080],
    [690,410],[390,844],[3440,1440],[1280,1024],[1024,768],[320,568]]
  results.chapters=[]
  await openMonth(page, '08')
  for(const label of ['08 月','09 月']) {
    await click(label)
    await click('月度主题')
    await click('11 月 · 日落调频')
    await expect('[data-topic="sunset-radio"]')
  }
  // 每轮从九月回到八月，再进入九月，避免将八月当成第一页。
  for(const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    for(const mode of ['完整','简版','纯画面']) {
      await click(mode)
      for (const [month,direction] of [['08','ArrowLeft'],['09','ArrowRight']]) {
        await key(direction)
        await expect('[data-topic="sunset-radio"][data-period="2026-'+month+'"]')
        await page.evaluate(()=>document.fonts.ready)
        await ready()
        await page.locator('.stage-touch > button').scrollIntoViewIfNeeded()
        const data=await page.evaluate(()=>{
          const button=document.querySelector('.stage-touch > button')
          const r=button.getBoundingClientRect()
          const rect=selector=>document.querySelector(selector).getBoundingClientRect()
          const h=rect('header'),copy=rect('.chapter-copy'),foot=rect('.footprints'),art=rect('.topic-image')
          const overlap=(a,b)=>a.width>0&&a.height>0&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top
          const x=r.x+r.width/2,y=r.y+r.height/2
          const hit=(x,y)=>document.elementFromPoint(x,y)?.closest('button')===button
          return {reachable:hit(x,y)&&hit(x+.35*r.width,y),position:button.parentElement.dataset.position,
            geometry:[h,copy,foot,art,r].map(a=>[a.left,a.top,a.right,a.bottom].map(v=>Math.round(v))),
            collision:[h,copy,foot].some(b=>overlap(b,r)||overlap(b,art)),gap:r.top-h.bottom,
            drift:Math.hypot(art.x+art.width*.801-x,art.y+art.height*.877-y),
            xOverflow:document.documentElement.scrollWidth-innerWidth,yOverflow:document.documentElement.scrollHeight-innerHeight}
        })
        const row={width,height,mode,month,...data}
        assert(data.reachable&&!data.collision&&!data.xOverflow&&(width<960||!data.yOverflow),JSON.stringify(row))
        if(data.position==='anchor') assert(data.drift<1,JSON.stringify(row))
        if(mode!=='纯画面'&&width<=900) assert.equal(data.position,'separate')
        results.chapters.push(row)
      }
      if(mode==='纯画面') await key('Escape')
    }
  }
  assert.equal(results.chapters.length,72)
  await page.setViewportSize({width:1280,height:720})
  for (const label of ['08 月','09 月']) {
    await click(label)
    await click('月度主题')
    await click('恢复本月默认')
  }
  await click('年度总览')
  log('换台触点和窄窗独立按钮通过 '+results.chapters.length+' 个布局检查，覆盖 12 种窗口、3 种阅读状态、2 个月份')
}
