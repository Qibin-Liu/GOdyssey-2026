// 合成档案、合成宿主，静音断网。在普通手填入口测试，不接触任何本机玩家目录。
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { launchQuiet, isFixtureAsset, visitFixture } from './quiet-edge.mjs'
import { readerClick } from './check-reader-actions.mjs'
import { auditDocumentAccessibility } from './a11y-dom-auditor.mjs'

function host(incoming) {
  const entry = (id, title, date, source, device, minutes, counting = 'include') => ({
    id, title, source, workId: 'work-' + id, device, precision: 'month', date, minutes, counting,
    includeLifetime: counting === 'include', conflicts: []
  })
  let rows = [
    entry('1', '山海邮局', '2025-08', 'Steam', 'PC', 1),
    entry('2', '山海邮局', '2026-02', 'PSN', 'PS5', 63),
    entry('3', '青色之门', '2026-03', '任天堂', 'Switch 2', 0),
    entry('4', '帆船公寓', '2026-03', 'PSN', 'PS5', null),
    entry('5', '待核对的桥', '2026-02', 'Xbox', 'Series X', 80, 'review'),
    entry('6', '手边的琴', '2026-07', 'Steam', 'PC', 2, 'reference'),
    entry('7', '手边的小院', '2026-08', 'Steam', 'PC', 580)
  ]
  let notes = { pages: [], links: [], revision: 'a' }
  const summary = {
    createdAt: '2026-12-31T00:00:00Z', version: 'c'.repeat(64), bytes: 144567, entries: 7,
    sources: 0, games: 0, points: 2, pages: 0, links: 0
  }
  let last = {
    token: 'b'.repeat(64),
    receipt: {
      platform: 'steam', channelLabel: 'Steam · 本人导入', newGames: 1, updatedGames: 1,
      addedPeriods: 3, updatedPeriods: 1, addedUnlocks: 0, updatedUnlocks: 0, addedShares: 0, addedEntries: 0,
      changedCards: null, overlapHints: 1,
      changes: [
        { title: '山海邮局', added: false, month: null, beforeSeconds: 0, afterSeconds: 60 },
        { title: '手边的小院', added: true, month: null, beforeSeconds: null, afterSeconds: 34800 }
      ]
    }
  }
  const events = window.__profileEvents = []
  window.__archiveHarness = {
    async list() {
      if (incoming) throw { code: 'transferPending' }
      return {
        version: 'manual', entries: rows, canUndo: false,
        works: rows.map(r => ({ id: r.workId, title: r.title, platformGames: [] }))
      }
    },
    async library() { return { status: { state: 'empty', failures: [] }, snapshot: null } },
    async apply() { throw new Error('不得写入游玩数据') },
    notebook: {
      async read() { return structuredClone(notes) },
      async save(expected, content) {
        if (window.failNextNote) {
          window.failNextNote = false
          throw { code: 'versionConflict' }
        }
        if (expected !== notes.revision) throw { code: 'versionConflict' }
        notes = { ...structuredClone(content), revision: expected + 'a' }
        last = null
        return structuredClone(notes)
      }
    },
    profile: {
      async inspect() { events.push('inspect'); return summary },
      async receive(token) {
        if (token !== summary.version || !incoming) throw { code: 'versionConflict' }
        events.push('receive')
        incoming = false
        return summary
      },
      async export(version) {
        if (version !== 'manual') throw { code: 'versionConflict' }
        if (events.includes('export')) throw { code: 'transferExists' }
        events.push('export')
        return { ...summary, entries: rows.length, pages: notes.pages.length, links: notes.links.length }
      },
      async last() { return last },
      async undo(token) {
        if (token !== last?.token) throw { code: 'versionConflict' }
        events.push('undo')
        last = null
        rows = rows.filter(e => e.id !== '7')
      }
    }
  }
}

process.chdir(import.meta.dirname + '/..')
const browser = await launchQuiet(chromium, {
  headless: true, chromiumSandbox: true, channel: 'msedge',
  args: ['--mute-audio', '--disable-background-networking', '--no-first-run']
})
const faults = []
try {
  for (const width of [1440, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 640 : 900 }, reducedMotion: 'reduce',
      hasTouch: width === 320, offline: true, serviceWorkers: 'block'
    })
    page.setDefaultTimeout(7500)
    page.on('pageerror', e => faults.push(e.message))
    page.on('request', req => { if (!isFixtureAsset(req.url())) faults.push('外部请求') })
    await page.addInitScript(host, true)
    await visitFixture(page, new URL('../.checks/manual/index.html#backup-fixture-only', import.meta.url).href)
    const button = name => page.getByRole('button', { name, exact: true })
    const click = name => button(name).click()
    const tool = async name => {
      await readerClick(page, '档案工具')
      await page.getByRole('dialog', { name: '档案工具' }).getByRole('button', { name, exact: true }).click()
    }
    const esc = () => page.keyboard.press('Escape')
    const events = () => page.evaluate(() => window.__profileEvents)
    const visible = value => page.getByText(value).first().waitFor()
    async function focused(control) {
      assert(await control.evaluate(element => {
        const rect = element.getBoundingClientRect()
        const bounds = element.closest('dialog')?.getBoundingClientRect()
        return element === document.activeElement && rect.top >= (bounds?.top ?? 0) &&
          rect.bottom <= (bounds?.bottom ?? innerHeight)
      }), '焦点未落到可见的安全操作或反馈上')
    }
    async function sample(key) {
      await page.evaluate(() => document.fonts.ready)
      const state = await page.evaluate(auditDocumentAccessibility, {})
      assert(state.ok, key + ' ' + JSON.stringify(state.issues))
      const clipped = await page.locator('dialog[open],dialog[open] .sheet, .move-in, dialog[open] fieldset')
        .evaluateAll(nodes => nodes.filter(el => el.clientWidth && (el.scrollWidth > el.clientWidth + 2 ||
          el.getBoundingClientRect().right > innerWidth + 1)).map(e => e.className || e.localName))
      assert.deepEqual(clipped, [], key + ' 出现横向截断 ' + clipped)
      if (process.argv.includes('--samples')) {
        mkdirSync('.checks/memories', { recursive: true })
        await page.screenshot({ path: '.checks/memories/' + key + '-' + width + '.png', animations: 'disabled' })
      }
    }
    await readerClick(page, '我的报告')
    await button('核对迁移文件').waitFor()
    assert.deepEqual(await events(), [])
    await click('核对迁移文件')
    await button('确认接收档案').waitFor()
    await sample('incoming')
    assert(await button('确认接收档案').evaluate(b => b.getBoundingClientRect().bottom <= innerHeight))
    await focused(button('取消'))
    await page.keyboard.press('Enter')
    await focused(button('核对迁移文件'))
    assert.deepEqual(await events(), ['inspect'])
    await click('核对迁移文件')
    await click('确认接收档案')
    await page.locator('.personal .reader-body').waitFor()
    assert.deepEqual(await events(), ['inspect', 'inspect', 'receive'])
    await tool('导入回执与迁移')
    await page.locator('.move-summary summary').click()
    await visible('更新 · 生涯 0 分钟 → 1 分钟')
    await sample('receipt')
    await click('撤回上次导入')
    await focused(button('取消'))
    await esc()
    await focused(button('撤回上次导入'))
    assert.equal((await events()).includes('undo'), false)
    await click('撤回上次导入')
    await click('确认整批撤回')
    await visible(/已撤回最近一批/)
    assert.equal((await events()).filter(x => x === 'undo').length, 1)
    await readerClick(page, '数据完整度')
    await page.getByRole('button', { name: /^核对 2026-02/ }).click()
    assert.equal(await page.getByLabel('记录月份筛选').inputValue(), '2026-02')
    assert.equal(await page.getByLabel('记录状态').inputValue(), 'review')
    assert.match(await page.locator('.entry-list').innerText(), /待核对的桥/)
    assert.equal(await page.locator('.entry-list li').count(), 1)
    await sample('filter')
    await click('清除筛选')
    assert.equal(await page.locator('.entry-list > li').count(), 6)
    await page.getByLabel('搜索记录').fill('SWITCH')
    await visible('符合 1 条')
    assert.match(await page.locator('.entry-list').innerText(), /青色之门/)
    await page.getByLabel('搜索记录').fill('')
    await page.getByLabel('记录状态').selectOption('time')
    assert.equal(await page.locator('.entry-list > li').count(), 1)
    assert.match(await page.locator('.entry-list').innerText(), /帆船公寓/)
    await esc()
    await tool('私人回忆录')
    const text = page.locator('.memory-text textarea')
    const search = page.getByLabel('搜索私人手记')
    await click('手记目录')
    await visible(/还没有保存的手记/)
    await click('手记与心选')
    await page.getByLabel('手记年份').selectOption('2026')
    await page.getByLabel('手记月份').selectOption('2026')
    await text.fill('SYNTHETIC_PRIVATE_LETTER')
    await page.getByLabel('我的年度游戏').fill('山海邮局')
    await page.getByLabel('最喜欢的角色').fill('SYNTHETIC_PRIVATE_CHARACTER')
    await sample('notebook')
    assert(await page.locator('.memories .close').evaluate(button => {
      const rect = button.getBoundingClientRect()
      const dialog = button.closest('dialog').getBoundingClientRect()
      return rect.top >= dialog.top && rect.bottom <= dialog.bottom && rect.height >= 44
    }), '手记换行或滚动后应始终可以关闭')
    await esc()
    await focused(button('继续编辑'))
    await click('继续编辑')
    await focused(text)
    assert.equal(await text.inputValue(), 'SYNTHETIC_PRIVATE_LETTER')
    await click('手记目录')
    await page.evaluate(() => { window.failNextNote = true })
    await click('保存并继续')
    await focused(page.getByRole('alert').filter({ hasText: '草稿仍保留' }))
    assert.equal(await text.inputValue(), 'SYNTHETIC_PRIVATE_LETTER')
    assert.equal(await search.count(), 0)
    await click('手记目录')
    await click('保存并继续')
    await focused(search)
    await search.fill('private_character ２０２６')
    await visible(/找到 1 页/)
    await click('打开 2026 年 全年心选')
    await focused(button('手记与心选'))
    assert.equal(await text.inputValue(), 'SYNTHETIC_PRIVATE_LETTER')
    assert(await button('保存手记').isDisabled())
    await text.fill('那年春天，港口的灯第一次亮到天明。')
    await text.press('Control+s')
    await visible('已存到当前页面。离开前记得下载私人工程。')
    assert(await button('保存手记').isDisabled())
    await visible(/已写 1 页/)
    assert.equal(await text.inputValue(), '那年春天，港口的灯第一次亮到天明。')
    await page.getByLabel('手记月份').selectOption('2026-02')
    await text.fill('那场雪，把远处的钟楼也染白了。')
    await page.getByLabel('手记年份').selectOption('2025')
    await click('放弃修改')
    assert.equal(await text.inputValue(), '')
    await page.getByLabel('手记年份').selectOption('2026')
    assert.equal(await page.getByLabel('我的年度游戏').inputValue(), '山海邮局')
    await page.getByLabel('手记月份').selectOption('2026-03')
    await text.fill('三月的海面。')
    await click('保存手记')
    await visible(/已写 2 页/)
    await click('手记目录')
    await focused(search)
    assert.equal(await search.inputValue(), '')
    await sample('directory')
    await search.fill('未写的七月')
    await visible(/没找到匹配的手记/)
    assert.equal(await page.locator('.memory-directory li').count(), 0)
    await search.fill('春天')
    assert.equal(await button('打开 2026 年 全年心选').count(), 1)
    await search.fill('2026  海面')
    assert.equal(await page.locator('.memory-directory li').count(), 1)
    await click('打开 2026 年 3 月手记')
    assert.equal(await text.inputValue(), '三月的海面。')
    await click('删除本页')
    await click('继续编辑')
    assert.equal(await text.inputValue(), '三月的海面。')
    await click('删除本页')
    await click('确认删除本页')
    await visible(/已写 1 页/)
    await click('手记目录')
    assert.equal(await page.locator('.memory-directory li').count(), 1)
    await click('作品关联')
    await click('选入核对')
    await button('确认关联').waitFor()
    await sample('links')
    await click('确认关联')
    await visible(/已写 1 页 · 1 组关联/)
    await click('查看生涯编年史')
    await visible(/已按确认的关联合看/)
    await click('作品关联')
    await click('解除关联')
    await click('确认解除')
    await visible(/已写 1 页 · 0 组关联/)
    await esc()
    await tool('分享我的年度回顾')
    await page.locator('dialog[open] .pub-content').waitFor()
    assert.doesNotMatch(await page.locator('dialog[open]').innerText(), /SYNTHETIC_PRIVATE|港口的灯|三月的海面/)
    await esc()
    await tool('导入回执与迁移')
    await visible(/没有可撤回的导入/)
    await click('档案迁移')
    await click('导出迁移文件')
    await focused(button('取消'))
    await page.keyboard.press('Enter')
    await focused(button('导出迁移文件'))
    assert.equal((await events()).includes('export'), false)
    await click('导出迁移文件')
    await click('确认导出私人档案')
    await visible('迁移文件已核对')
    await focused(page.getByRole('heading', { name: '迁移文件已核对' }))
    assert(await page.getByText('可以复制了。', { exact: false }).evaluate(el =>
      el.getBoundingClientRect().bottom <= el.closest('dialog').getBoundingClientRect().bottom))
    await sample('export')
    await esc()
    await tool('导入回执与迁移')
    await click('档案迁移')
    await click('导出迁移文件')
    await click('确认导出私人档案')
    await visible(/已有 GOdyssey.transfer/)
    await focused(page.getByRole('alert').filter({ hasText: '已有 GOdyssey.transfer' }))
    await esc()
    if (width === 320) {
      await button('添加记录').click()
      await page.getByRole('dialog', { name: '手动补录' }).waitFor()
      await esc()
      // 只向同一空白合成宿主增写 12 个虚构月，检查目录分页和跨年返回。
      await page.evaluate(async () => {
        const host = window.__archiveHarness.notebook
        const { revision, pages, links } = await host.read()
        for (let i = 1; i <= 12; i++) pages.push({
          period: '2025-' + String(i).padStart(2, '0'), text: '虚构的信 · ' + i + ' ' + '🌙'.repeat(80),
          game: '', completion: '', character: '', regret: ''
        })
        await host.save(revision, { pages, links })
      })
      await tool('私人回忆录')
      await click('手记目录')
      await visible(/找到 13 页/)
      assert.equal(await page.locator('.memory-directory li').count(), 12)
      await click('下一页')
      await focused(search)
      assert.equal(await page.locator('.memory-directory li').count(), 1)
      assert(await button('下一页').isDisabled())
      await search.fill('2025年1月')
      await click('打开 2025 年 1 月手记')
      assert.match(await text.inputValue(), /^虚构的信 · 1 /)
      await text.fill('更新过的一月')
      await page.getByLabel('手记年份').selectOption('2026')
      await click('保存并继续')
      assert.equal(await text.inputValue(), '那年春天，港口的灯第一次亮到天明。')
      await click('手记目录')
      await search.fill('更新过的')
      await click('打开 2025 年 1 月手记')
      assert.equal(await text.inputValue(), '更新过的一月')
      await esc()
    }
    await page.close()
  }
  assert.deepEqual(faults, [])
  console.log('私人手记、目录搜索、快捷保存、作品关联、按月待办、快记、迁移和撤回通过，含双重确认、错误保护和窄屏无障碍。')
} finally { await browser.close() }
