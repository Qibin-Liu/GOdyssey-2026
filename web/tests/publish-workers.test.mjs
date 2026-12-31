import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { activeVersion, digest, existingSite, publish, restoreSite, verifySite } from '../scripts/publish-workers.mjs'
import worker, { SECURITY_HEADERS } from '../worker/media-range-worker.mjs'

const ids = ['11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222']
const state = (version_id, percentage = 100) => ({ deployments: [{ versions: [{ version_id, percentage }] }] })
const info = name => ({ name, subdomain: {
  enabled: true, previews_enabled: false, url: 'https://' + name + '.demo.workers.dev/'
} })

function mock({ mismatch = false, concurrent = false, badEdge = false, lag = false, unchanged = false } = {}) {
  const calls = []
  const live = { studio: 0, share: 0 }
  const run = (dir, args, read) => {
    const site = basename(dir)
    if (args[0] === 'deploy') {
      assert(!read)
      assert.deepEqual(args.slice(0, 2), ['deploy', '--prebuilt'])
      if (args.includes('--dry-run')) calls.push('dry-' + site)
      else {
        assert.equal(args.length, 2)
        calls.push('deploy-' + site)
        if (!unchanged) live[site]++
      }
      return
    }
    assert(read)
    const name = 'godyssey-2026-' + site
    if (args[1] === 'get') {
      assert.equal(args[2], name)
      const target = info(name)
      if (site === 'share' && mismatch) target.subdomain.enabled = false
      return target
    }
    assert.deepEqual(args, ['workers', 'deployments', 'list', '--worker', name, '--per-page', '1'])
    const version = ids[live[site]]
    if (concurrent) live[site]++
    return state(version)
  }
  const check = async (dir, base) => {
    const site = basename(dir)
    assert.equal(base, 'https://godyssey-2026-' + site + '.demo.workers.dev/')
    calls.push('check-' + site)
    if (badEdge || (lag && calls.filter(item => item === 'check-' + site).length === 1)) throw new Error('静态文件不符')
  }
  return { calls, execute: mode => publish('fixture', mode, run, check, async () => {}) }
}

test('预演不发账号请求，只读核验不部署。两站都通过预检才允许从 Studio 开始', async t => {
  t.mock.method(console, 'log', () => {})
  for (const [mode, sequence] of [
    ['--dry-run', ['dry-studio', 'dry-share']],
    ['--verify', ['check-studio', 'check-share']],
    ['--deploy', ['dry-studio', 'dry-share', 'deploy-studio', 'check-studio', 'deploy-share', 'check-share']]
  ]) {
    const m = mock()
    await m.execute(mode)
    assert.deepEqual(m.calls, sequence)
  }
  const lagged = mock({ lag: true })
  await lagged.execute('--deploy')
  assert.deepEqual(lagged.calls, ['dry-studio', 'dry-share', 'deploy-studio', 'check-studio', 'check-studio',
    'deploy-share', 'check-share', 'check-share'])
  const m = mock()
  await assert.rejects(m.execute('--force'))
  assert.deepEqual(m.calls, [])
})

test('目标、灰度、预览、子域或部署版本不符时拒绝更新，首站未验收时保留第二站', async t => {
  t.mock.method(console, 'log', () => {})
  assert.equal(activeVersion(state(ids[0]).deployments), ids[0])
  assert.throws(() => activeVersion(state(ids[0], 70)))
  assert.throws(() => activeVersion({ deployments: [] }))
  const share = info('godyssey-2026-share')
  assert.throws(() => existingSite('studio', share))
  assert.throws(() => existingSite('share', { ...share, subdomain: { ...share.subdomain, previews_enabled: true } }))
  assert.throws(() => existingSite('share', { ...share, subdomain: { ...share.subdomain, url: share.subdomain.url + '?q=1' } }))
  for (const option of ['mismatch', 'concurrent', 'badEdge', 'unchanged']) {
    const m = mock({ [option]: true })
    await assert.rejects(m.execute('--deploy'))
    assert.deepEqual(m.calls.filter(step => step.startsWith('deploy-')),
      ['mismatch', 'concurrent'].includes(option) ? [] : ['deploy-studio'])
  }
})

test('解包只接受清单和正确摘要，线上复核识别旧脚本、缺失响应头和不支持分段的媒体', async t => {
  const root = mkdtempSync(join(tmpdir(), 'godyssey-pack-check-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'payload'))
  const files = {}
  const prefix = 'v1/workers/default/'
  const put = (name, value) => {
    const bytes = Buffer.from(value)
    const hash = digest(bytes)
    writeFileSync(join(root, 'payload', hash), bytes)
    files[name] = hash
  }
  put('v1/config.json', '{}')
  put(prefix + 'worker.config.json', JSON.stringify({
    name: 'godyssey-2026-share', workersDev: true, previewUrls: false, env: { ASSETS: { type: 'assets' } }
  }))
  put(prefix + 'bundle/index.mjs', 'export default {}')
  const assets = prefix + 'assets/'
  put(assets + '_headers', ['/*', ...Object.entries(SECURITY_HEADERS).map(([k, v]) => '  ' + k + ': ' + v)].join('\n'))
  for (const path of ['index.html', 'app.js', 'app.css']) put(assets + path, path)
  for (const path of ['topic-annual-bgm.ogg', 'topic-annual-bgm.m4a', 'topic-ink-rain-motion.mp4',
    ...Array.from({ length: 93 }, (_, i) => i + '.webp')]) put(assets + 'media/' + path, path.repeat(32))
  const site = join(root, 'share')
  restoreSite(root, site, 'share', files)
  const bad = { ...files }
  delete bad[assets + 'media/0.webp']
  bad[assets + 'media/private.log'] = files['v1/config.json']
  assert.throws(() => restoreSite(root, join(root, 'unknown'), 'share', bad), /未知路径/)
  const base = 'https://share.example.invalid/'
  const fetcher = issue => (url, init) => {
    assert.equal(init.redirect, 'error')
    const path = url.pathname.slice(1) || 'index.html'
    const data = readFileSync(join(root, 'payload', files[assets + path]))
    if (issue === 'header') return new Response(data)
    return worker.fetch(new Request(url, issue === 'range' ? {} : init), { ASSETS: {
      fetch: async () => new Response(issue === 'script' && path === 'app.js' ? 'old' : data,
        { headers: { 'Content-Length': String(data.byteLength) } })
    } })
  }
  await verifySite(site, base, fetcher())
  for (const issue of ['header', 'script', 'range']) await assert.rejects(verifySite(site, base, fetcher(issue)))
  writeFileSync(join(root, 'payload', files[assets + 'app.js']), 'changed')
  assert.throws(() => restoreSite(root, join(root, 'changed'), 'share', files), /校验失败/)
})
