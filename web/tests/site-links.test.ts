import assert from 'node:assert/strict'
import test from 'node:test'
import { isSitePath, siteLink } from '../contracts/site-links.ts'

test('默认双站只在同一账户的两个正式 workers.dev 根地址间跳转', () => {
  const share = 'https://godyssey-2026-share.demo-1.workers.dev'
  const studio = 'https://godyssey-2026-studio.demo-1.workers.dev'
  assert.equal(siteLink('share', '../share/', studio), share + '/')
  assert.equal(siteLink('studio', '../studio/', share), studio + '/')
  for (const origin of ['https://report.example.org', 'https://preview-' + share.slice(8),
    share + '.example.org', 'https://godyssey-2026-share.example.org', studio]) {
    assert.equal(siteLink('studio', '../studio/', origin), '../studio/')
  }
  for (const configured of ['https://studio.example.org/', '/create/', './my-studio/', '../custom/']) {
    assert.equal(siteLink('studio', configured, share), configured)
  }
})

test('构建和两站入口拒绝协议相对地址、域名空段、带参数或片段的跳转', () => {
  for (const path of ['//example/', '///example/', 'https://a..b/', '../studio/?year=2026',
    'https://studio.example.org/#data', 'https://user@site.example/', '../studio/\n', false]) {
    assert.equal(isSitePath(path), false)
  }
})
