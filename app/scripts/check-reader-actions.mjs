// 按同一条用户路径打开收纳入口。已在弹窗或首次引导里的按钮直接操作。
const tools = new Set(['手动补录', '管理记录', '平台与导入', '备份与恢复', '撤销上次手填', 'PSN 年度卡', 'Switch 约数卡',
  '数据完整度', '生涯编年史', '私人回忆录', '导入回执与迁移', '分享我的年度回顾'])
const menus = new Map([
  ...['完整', '简版', '纯画面'].map(label => [label, '观赏']),
  ...['减少动效', '开启动效', '轻量模式', '开启触点音效', '关闭触点音效'].map(label => [label, '声画']),
  ...['我的报告', '合成演示', '切回演示', '档案工具', '备份与恢复'].map(label => [label, '更多'])
])

export async function readerClick(page, name, scope = page) {
  const button = label => page.getByRole('button', { name: label, exact: true })
  if (scope !== page) return scope.getByRole('button', { name, exact: true }).click()
  if (tools.has(name)) {
    await page.locator('.personal .reader-body, .archive-rescue button, .personal dialog[open]').first().waitFor()
    if (!await button(name).isVisible() && await page.locator('.archive-trigger').count()) {
      await readerClick(page, '档案工具')
      return page.getByRole('dialog', { name: '档案工具' }).getByRole('button', { name, exact: true }).click()
    }
  }
  const menu = menus.get(name)
  if (menu && page.viewportSize()?.width < 960) {
    await page.locator('.reader-header[data-compact]').waitFor()
    if (!await button(name).isVisible()) {
      // 窄窗个人档案把「观赏」让给「添加」，三种模式仍可从「更多」切换。
      const quick = menu === '观赏' && await button('添加记录').isVisible()
      await button(quick ? '更多' : menu).click()
    }
  }
  await button(name).click()
}
