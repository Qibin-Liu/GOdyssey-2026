import assert from 'node:assert/strict'

// 普通版的独立验收基线。十月独立试演仍用原双月样本。
export const annualTime = /\b594\s*小时/
const annualGames = /\b29\s*款/
export const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))

export async function checkOverview(page) {
  const summary = await page.locator('.overview .year-copy').innerText()
  assert.match(summary, /全年/)
  assert.match(summary, annualTime)
  assert.match(summary, annualGames)
  assert.match(summary, /\b177\s*项/)
  assert.doesNotMatch(summary, /8\s*月、9\s*月小计/)
  const year = page.locator('.gi-year')
  const metrics = await year.locator('.gi-kpis > div').evaluateAll(items =>
    items.map(item => item.textContent.replace(/\s/g, '')))
  for (const expected of [/已证实游玩29款/, /已知解锁.*177项/, /已知游玩日276天/, /跨月相伴22款/]) {
    assert.ok(metrics.some(m => expected.test(m)), metrics.join(' / '))
  }
  assert.equal(await year.locator('.gi-bars button').count(), 12)
  assert.match(await year.locator('.gi-peaks').innerText(), /8 月最高\s*86h/)
  const platforms = await year.locator('.gi-platforms tbody tr').evaluateAll(rows =>
    Object.fromEntries(rows.map(row => [row.cells[0].textContent.trim(),
      row.querySelector('.gi-platform-time').firstChild.textContent.trim()])))
  assert.deepEqual(platforms, { Steam: '219h', PSN: '140h', Switch: '118h', Xbox: '117h' })
  assert.equal(await year.locator('.gi-platforms thead th').count(), 4)
  const labels = await page.locator('.frames button').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('aria-label')?.match(/^打开 (\d{2}) 月 · .+/)?.[1]))
  assert.deepEqual(labels, months, '总览胶片按自然月顺序排列，全年无缺月或重复')
}

export function filmFrame(page, code) {
  return page.locator('.frames').getByRole('button', { name: new RegExp('^打开 ' + code + ' 月 · ') })
}

export async function openMonth(page, code) {
  await filmFrame(page, code).click()
  await page.locator(`.chapter[data-period="2026-${code}"]`).waitFor()
}

// 由年度游戏反查章节。以合成样本的游戏、时长和已知解锁交叉核对 77 个游戏-月份组合。
export async function visitFromIndex(page, game, code, shot) {
  await page.getByRole('button', { name: '年度足迹', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '年度足迹', exact: true })
  await panel.waitFor()
  const rows = await panel.locator('.year-list > li').evaluateAll(nodes => nodes.map(node => ({
    title: node.querySelector('.year-heading strong').textContent,
    time: node.querySelector('.year-heading span').textContent,
    unlocks: Number(node.querySelector('small').textContent.match(/解锁\s*(\d+)\s*项/)?.[1] ?? 0),
    visits: [...node.querySelectorAll('.visits button')].map(el => el.textContent.trim()),
  })))
  assert.equal(await panel.locator('.gi-matrix tbody tr').count(), 29)
  assert.equal(await panel.locator('.gi-matrix button').count(), 77)
  assert.equal(await panel.locator('.gi-calendar rect').count(), 276)
  assert.equal(await panel.locator('.gi-quarters > div').count(), 4)
  assert.ok(await panel.locator('.gi-ladder').isVisible())
  assert.equal(rows.length, 29)
  assert.equal(new Set(rows.map(row => row.title)).size, 29)
  assert.equal(rows.reduce((sum, row) => sum + row.unlocks, 0), 177)
  assert.equal(rows.flatMap(row => row.visits).length, 77)
  for (const row of rows) {
    assert.ok(row.visits.length > 0)
    assert.deepEqual(row.visits, months.map(code => code + ' 月').filter(label => row.visits.includes(label)), row.title)
  }
  assert.equal(rows[0].title, '纸牌高塔')
  assert.match(rows[0].time, /73\s*小时\s*10\s*分钟/)
  assert.deepEqual(rows.find(row => row.title === '潮汐之外').visits, ['05 月', '08 月'])
  const platinum = panel.locator('.year-list > li').filter({ hasText: '获得白金奖杯' })
  assert.deepEqual(await platinum.locator('strong').allTextContents(), ['夜雨断桥'])
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '年度足迹不可横向溢出')
  await shot('year-index-' + page.viewportSize().width)
  await panel.getByRole('button', { name: new RegExp('^' + game + '，回看 ' + code + ' 月，') }).click()
  await panel.waitFor({ state: 'hidden' })
  await page.locator(`.chapter[data-period="2026-${code}"]`).waitFor()
  assert.equal(await page.locator('.chapter-copy .identity strong').textContent(), '《' + game + '》')
}

// 不让测试替产品滚动。由键盘选中或从月页返回后，当前胶片的中心必须在可见横向范围内。
export async function checkSelection(page, code) {
  await page.getByRole('button', { name: '进入 ' + code + ' 月', exact: true }).waitFor()
  const current = page.locator('.frames button[aria-current="true"]')
  assert.equal(await current.count(), 1)
  assert.equal(await filmFrame(page, code).getAttribute('aria-current'), 'true')
  await page.waitForFunction(() => {
    const frame = document.querySelector('.frames button[aria-current="true"]')
    if (!frame) return false
    const rect = frame.getBoundingClientRect()
    const strip = frame.closest('.frames').getBoundingClientRect()
    const x = rect.x + rect.width / 2
    return rect.width > 0 && x > Math.max(strip.left, 0) && x < Math.min(strip.right, innerWidth)
  })
}
