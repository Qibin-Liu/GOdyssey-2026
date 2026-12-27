import assert from 'node:assert/strict'
import { readerClick } from './check-reader-actions.mjs'
import { filmFrame, openMonth } from './check-annual.mjs'

const sizes = [[960,600],[1280,720],[1600,900],[1920,1080],[1920,1200],[2560,1080],
  [690,410],[390,844],[3440,1440],[1280,1024],[1024,768],[320,568]]

// 选择同一个有触点的场景，分别验证两个不同报告的全屏、分栏和窄窗按钮。
export async function checkMonths({page,click,key,expect,ready,log,results}) {
  results.chapters=[]
  await openMonth(page, '08')
  for (const code of ['08','09']) {
    await filmFrame(page, code).click()
    await click('月度主题')
    await click('11 月 · 日落调频')
    await expect('[data-topic="sunset-radio"]')
  }
  // 每轮从九月回到八月，再进入九月，避免将八月当成第一页。
  for(const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    for(const mode of ['完整','简版','纯画面']) {
      await readerClick(page, mode)
      await expect('[data-view=' + ({ 完整: 'full', 简版: 'short', 纯画面: 'raw' })[mode] + ']')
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
          const h=rect('header'),copy=rect('.chapter-copy'),actions=rect('.reader-actions'),foot=rect('.footprints'),art=rect('.topic-image')
          const overlap=(a,b)=>a.width>0&&a.height>0&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top
          const x=r.x+r.width/2,y=r.y+r.height/2
          const hit=(x,y)=>document.elementFromPoint(x,y)?.closest('button')===button
          return {reachable:hit(x,y)&&hit(x+.35*r.width,y),position:button.parentElement.dataset.position,
            geometry:[h,copy,actions,foot,art,r].map(a=>[a.left,a.top,a.right,a.bottom].map(v=>Math.round(v))),
            collision:[h,copy,actions,foot].some(b=>overlap(b,r)||overlap(b,art)),gap:r.top-h.bottom,
            drift:Math.hypot(art.x+art.width*.801-x,art.y+art.height*.877-y),
            xOverflow:document.documentElement.scrollWidth-innerWidth,yOverflow:document.documentElement.scrollHeight-innerHeight}
        })
        const row={width,height,mode,month,...data}
        assert(data.reachable&&!data.collision&&!data.xOverflow&&(width<960||!data.yOverflow),JSON.stringify(row))
        if(data.position==='anchor') assert(data.drift<1,JSON.stringify(row))
        if(mode!=='纯画面'&&width<=900) assert.equal(data.position,'separate')
        results.chapters.push(row)
      }
      if(mode==='纯画面') {
        await key('Escape')
        await expect('[data-view=short]')
      }
    }
  }
  assert.equal(results.chapters.length,72)
  await page.setViewportSize({width:1280,height:720})
  for (const code of ['08','09']) {
    await filmFrame(page, code).click()
    await click('月度主题')
    await click('恢复本月默认')
  }
  await click('年度总览')
  log('换台触点和窄窗独立按钮通过 '+results.chapters.length+' 个布局检查，覆盖 12 种窗口、3 种阅读状态、2 个月份')
}

// 两份不同长度的正文，逐景验证每一种尺寸和阅读状态。保持原有换台锚点的专项断言。
export async function checkAllStages(page, topics) {
  let count = 0
  const button = name => page.getByRole('button', { name, exact: true })
  for (const code of ['08', '09']) {
    await openMonth(page, code)
    for (const topic of topics) {
      await button('月度主题').click()
      await page.locator('[data-choice="' + topic.id + '"]').click()
      await page.locator('.book[data-topic="' + topic.id + '"]').waitFor()
      for (const mode of ['full', 'short', 'raw']) {
        await page.locator('.book[data-view="' + mode + '"]').waitFor()
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height })
          const result = await page.evaluate(async () => {
            await document.fonts.ready
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            const book = document.querySelector('.book')
            const bounds = s => book.querySelector(s).getBoundingClientRect()
            const copy = bounds('.chapter-copy')
            const image = bounds('.topic-image')
            const control = bounds('.stage-touch > button')
            const actions = bounds('.reader-actions')
            const header = bounds('.reader-header')
            const rail = bounds('.reader-rail')
            const visible = a => a.width && a.height
            const intersect = (a,b) => visible(a) && visible(b) &&
              a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
            const blocked = [header, actions, rail].some(rect => intersect(rect, copy) || intersect(rect, control))
            const stacked = innerWidth <= 900
            const split = book.dataset.layout === 'split'
            const cards = book.dataset.topic === 'one-more-floor' && !stacked && image.left < copy.right
            const problems = []
            if (blocked || intersect(copy, control)) problems.push('文字、操作或固定栏相交')
            if (visible(copy) && (split || stacked) && intersect(image,copy)) problems.push('分栏图文相交')
            if (visible(copy) && cards && copy.bottom > image.top + image.height * .69 + 1) problems.push('底牌上沿')
            if (visible(actions) && image.bottom > actions.top + 1) problems.push('画面越过操作栏')
            if (document.documentElement.scrollWidth !== innerWidth || document.documentElement.scrollHeight !== innerHeight)
              problems.push('页面溢出')
            for (const node of book.querySelectorAll('.chapter-copy,.gi-month,.reader-body')) {
              if (node.scrollWidth > node.clientWidth + 1) problems.push(node.className + ' 横向溢出')
            }
            const center = document.elementFromPoint(control.x + control.width / 2, control.y + control.height / 2)
            if (!center?.closest('.stage-touch > button')) problems.push('触点不可达')
            return problems.length ? { problems, copy, image, control, actions } : null
          })
          assert.equal(result, null, JSON.stringify({ code, topic: topic.id, mode, width, height, result }))
          count++
        }
        await page.keyboard.press('m')
      }
      await page.locator('.book[data-view=full]').waitFor()
    }
    await page.setViewportSize({ width: 1280, height: 720 })
    await button('年度总览').click()
  }
  assert.equal(count, 12 * 72)
  console.log('十二个画境逐一通过 72 组布局，共 ' + count + ' 次正文、底牌、触点和固定栏检查')
}
