import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { filePage } from '../scripts/browser-files.mjs'
import { siteLink } from '../src/offline-links.ts'
import { prepareBrowser } from '../scripts/prepare-browser.mjs'

test('浏览器离线包在同一目录内互跳，不接受自定义域名、查询、锚点或其他本机路径', () => {
  const file = 'file:///example%20book/'
  for (const [target, name] of [['share', 'index.html'], ['studio', 'studio.html']]) {
    const link = siteLink(target, '../' + target + '/')
    assert.equal(new URL(link, file + 'entry.html?private#draft').href, file + name)
    for (const path of ['../unexpected/', './', '../' + target + '/?name', '../' + target + '/#id',
      'file:///tmp/', '//example.com/', 'https://example.com/']) {
      assert.throws(() => siteLink(target, path), /离线版不接受/)
    }
  }
})

test('离线页按浏览器换行计算脚本和样式摘要，内嵌字体且不开放远端连接', () => {
  const files = new Map([
    ['app.js', Buffer.from('const title = "本机"\r\nvoid title')],
    ['app.css', Buffer.from('@font-face{\r\nsrc:url("./media/outfit.woff2")\r\n}')],
    ['media/outfit.woff2', Buffer.from('synthetic')]
  ])
  const body = filePage(files, 'GOdyssey · 离线工作台').toString('utf8')
  for (const tag of ['script', 'style']) {
    const content = body.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
    assert(!content.includes('\r'))
    const digest = createHash('sha256').update(content).digest('base64')
    assert(body.includes(tag + "-src 'sha256-" + digest + "'"))
  }
  for (const directive of ['default-src', 'object-src', 'connect-src', 'form-action', 'base-uri']) {
    assert(body.includes(directive + " 'none'"))
  }
  assert(body.includes("img-src 'self' file: data:; media-src 'self' file:; font-src data:;"))
  assert(body.includes('data:font/woff2;base64,c3ludGhldGlj'))
  assert.doesNotMatch(body, /unsafe-inline|unsafe-eval|https?:|<script src|<link/i)
  assert.throws(() => filePage(files, 'sample</title>'))
  files.set('app.js', Buffer.from('</sCriPt><iframe>'))
  assert.throws(() => filePage(files, 'GOdyssey'))
})

test('离线版在开始构建前拒绝现有目录和文件', async () => {
  for (const path of [import.meta.dirname, import.meta.filename]) {
    await assert.rejects(prepareBrowser(path), /输出目录已存在/)
  }
})

test('浏览器宿主不打开桌面面板，不保留诊断，解析仍异步完成或返回原错误', async () => {
  const host = await import('../src/studio-host.ts')
  assert.equal(host.JournalLink(), null)
  assert.equal(host.recordJournal({ event: 'xlsx', result: 'units' }), undefined)
  for (const view of [host.Incoming, host.ProfileTools, host.ArchiveCenter, host.ArchiveLink]) {
    assert.throws(() => view(), /请在桌面应用中操作/)
  }
  const order = []
  const result = host.instrument('file', () => order.push('parsed'))
  order.push('called')
  assert.equal(await result, 2)
  assert.deepEqual(order, ['called', 'parsed'])
  const error = new Error('synthetic')
  await assert.rejects(host.instrument('xlsx', () => { throw error }), e => e === error)
})
