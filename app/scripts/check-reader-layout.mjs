import { visitFixture } from './quiet-edge.mjs'
import assert from 'node:assert/strict'
import { checkSelection, filmFrame } from './check-annual.mjs'
import { readerClick } from './check-reader-actions.mjs'

const fixed = [
  '.reader-header', '.reader-actions', '.reader-rail', '.overview-chip', '.rail-prev', '.rail-next', '.frames',
  ...['mode', 'topic', 'detail', 'tour', 'primary'].map(name => '[data-slot="' + name + '"]')
]

// 由 check-ui 的静默页面运行。在每次操作之间也采帧，避免漏掉只出现一帧的位移或卸载。
export async function checkReaderLayout(page) {
  let largest = 0
  for (const [width, height] of [[960,600], [1280,720], [1600,900], [1920,1080], [2560,1080], [390,844]]) {
    await page.setViewportSize({ width, height })
    await visitFixture(page, new URL('../preview/index.html', import.meta.url).href)
    await page.locator('.gi-year').waitFor()
    await page.evaluate(() => document.fonts.ready)
    const trace = await page.evaluateHandle(selectors => {
      const nodes = selectors.map(s => document.querySelector(s))
      const baseline = nodes.map(n => n.getBoundingClientRect())
      const failures = new Set()
      let max = 0, frame
      const sample = () => {
        selectors.forEach((selector, i) => {
          const node = document.querySelector(selector)
          if (!node || !nodes[i].isConnected || nodes[i] !== node) {
            failures.add(selector + ' 节点被替换')
            return
          }
          const rect = node.getBoundingClientRect()
          if (!rect.width || !rect.height) failures.add(selector + ' 无尺寸')
          for (const prop of ['x', 'y', 'width', 'height']) {
            const delta = Math.abs(rect[prop] - baseline[i][prop])
            max = Math.max(max, delta)
            if (delta > .5) failures.add(selector + '.' + prop + ' 偏移 ' + delta)
          }
        })
        if (document.documentElement.scrollWidth !== innerWidth || document.documentElement.scrollHeight !== innerHeight)
          failures.add('页面溢出')
        return { max, errors: [...failures] }
      }
      const tick = () => { sample(); frame = requestAnimationFrame(tick) }
      tick()
      return { sample, stop: () => cancelAnimationFrame(frame) }
    }, fixed)
    const check = async step => {
      const { max, errors } = await trace.evaluate(async monitor => {
        await new Promise(requestAnimationFrame)
        return monitor.sample()
      })
      assert.deepEqual(errors, [], width + ' ' + step + ' ' + errors.join(', '))
      largest = Math.max(largest, max)
    }
    try {
      await check('年度总览')
      const rows = await page.locator('.gi-platforms tbody tr').evaluateAll(rows =>
        Object.fromEntries(rows.map(row => [row.dataset.platform, [...row.cells].slice(2).map(c => c.textContent.replace(/\s/g, ''))])))
      assert.deepEqual(rows, { steam: ['9款','76项'], psn: ['7款','65项'], nintendo: ['7款',''], xbox: ['6款','36项'] })
      assert.match(await page.locator('.gi-peaks').innerText(), /主力季 Q3\s*186h 27m/)
      if (width >= 960) {
        const safe = await page.evaluate(() => {
          const copy = document.querySelector('.year-copy').getBoundingClientRect()
          const body = document.querySelector('.reader-body')
          const door = document.querySelector('.portal-entry').getBoundingClientRect()
          const seals = [...document.querySelectorAll('.sun-dial .seal-light')].map(el => el.getBoundingClientRect())
          // 刻印最左列位于母版 x=731，图形向左延伸约 18 个单位。
          const ringLeft = new DOMPoint(713, 278).matrixTransform(document.querySelector('.sun-dial').getScreenCTM()).x
          return { clearance: Math.min(door.left, ringLeft, ...seals.map(s => s.left)) - copy.right,
            scroll: body.scrollHeight - body.clientHeight }
        })
        assert.ok(safe.clearance > 0 && safe.scroll === 0, width + ' ' + JSON.stringify(safe))
      }
      const firstFrame = await filmFrame(page, '07').evaluateHandle(node => ({
        selected: new Promise(resolve => {
          const timeout = setTimeout(() => resolve(false), 3000)
          node.addEventListener('pointermove', () => requestAnimationFrame(() => {
            clearTimeout(timeout)
            resolve(node.getAttribute('aria-current') === 'true' && document.querySelector('.sun-dial')?.dataset.seal === '7')
          }), { once: true })
        })
      }))
      await filmFrame(page, '07').hover()
      assert.ok(await firstFrame.evaluate(state => state.selected), '总览悬停后的首帧必须同步日晷和胶片')
      await firstFrame.dispose()
      await checkSelection(page, '07')
      const bars = page.locator('.gi-bars button')
      assert.equal(await bars.nth(6).getAttribute('aria-current'), 'true')
      await bars.nth(7).hover()
      await checkSelection(page, '08')
      assert.equal(await page.locator('.sun-dial').getAttribute('data-seal'), '8')
      await bars.nth(7).click()
      await page.locator('.chapter[data-period="2026-08"]').waitFor()
      await check('进月')
      assert.equal(await page.locator('.gi-contributions li').count(), 3)
      assert.ok(await page.locator('.gi-contributions li').evaluateAll(works => works.every(work => {
        const image = work.querySelector('img')
        const share = parseFloat(work.querySelector('b').textContent)
        const bar = parseFloat(work.querySelector('.gi-track i').style.width)
        return !!image?.src && share > 0 && Math.abs(share - bar) <= .005
      })), '八月三款封面、百分比与进度条须一致')
      assert.match(await page.locator('.gi-position').innerText(), /全年时长第 1 · 占全年 14\.5%.*Q3/)
      assert.equal(await page.getByRole('button', { name: '查看全部', exact: true }).count(), 1)
      await filmFrame(page, '09').hover()
      await page.locator('.frames [data-preview]').waitFor()
      assert.equal(await page.locator('.reader-actions .selected b').textContent(), '09 月')
      assert.equal(await filmFrame(page, '08').getAttribute('aria-current'), 'true')
      assert.equal(await page.locator('.chapter').getAttribute('data-period'), '2026-08')
      await page.mouse.move(2, 2)
      await page.locator('.frames [data-preview]').waitFor({ state: 'detached' })
      assert.equal(await page.locator('.reader-actions .selected b').textContent(), '08 月')
      await filmFrame(page, '09').click()
      await page.locator('.chapter[data-period="2026-09"]').waitFor()
      await check('切月')
      for (const mode of ['简版', '完整']) {
        await readerClick(page, mode)
        await page.locator(mode === '简版' ? '[data-view=short]' : '[data-view=full]').waitFor()
        assert.equal(await page.locator('.games,.gi-contributions').count(), mode === '简版' ? 0 : 1)
        await check(mode)
      }
      await readerClick(page, '月度主题')
      await readerClick(page, '03 月 · 再贪一层')
      await page.locator('[data-topic=one-more-floor]').waitFor()
      await check('换主题')
      await readerClick(page, '年度总览')
      await checkSelection(page, '09')
      await check('返回总览')
      await filmFrame(page, '03').click()
      await page.locator('.chapter[data-period="2026-03"] .gi-contributions').waitFor()
      await check('三月底牌')
      assert.ok(await page.locator('.chapter-copy').evaluate(el => {
        const last = el.querySelector('.gi-contributions li:last-child .gi-track').getBoundingClientRect()
        const art = document.querySelector('.topic-image').getBoundingClientRect()
        return el.scrollHeight === el.clientHeight && last.bottom <= el.getBoundingClientRect().bottom + .5 &&
          (innerWidth <= 900 || last.bottom <= art.top + art.height * .69)
      }), width + ' 三月的第三条贡献条须完整可见并避开底牌')
      await readerClick(page, '年度总览')
      await checkSelection(page, '03')
      await check('三月返回总览')
    } finally {
      await trace.evaluate(monitor => monitor.stop())
      await trace.dispose()
    }
  }
  console.log('6 组视口，12 个固定槽位和 DOM 恒等通过，最大位移 ' + largest + 'px')
}
