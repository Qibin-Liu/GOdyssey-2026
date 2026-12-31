// 只测压缩包边界。真实 HTML 与视频由 web/scripts/check-friends.mjs 另行验收。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sha256 } from './media.mjs'

const name = 'GOdyssey-2026-Friends-Test'
const html = 'GOdyssey-2026.html'
const movie = 'GOdyssey-2026-Demo.mp4'
const files = [html, movie, 'README.txt', 'SHA256SUMS.txt']

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'godyssey-合成 朋友版-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const checks = join(root, 'app', '.checks')
  const folder = join(checks, name)
  const zip = folder + '.zip'
  const stage = join(root, 'tools', 'stage-friends-release.ps1')
  const web = join(root, 'web', 'scripts')
  mkdirSync(join(root, 'tools'))
  mkdirSync(join(root, 'app'))
  mkdirSync(web, { recursive: true })
  copyFileSync(join(import.meta.dirname, '..', 'stage-friends-release.ps1'), stage)
  // 只允许临时脚本处理合成文件。即使目录里出现额外内容，也不能收进 ZIP。
  writeFileSync(join(web, 'prepare-friends.mjs'), [
    "import { writeFileSync } from 'node:fs'",
    "writeFileSync(process.argv[2], Buffer.alloc(2048, 1), { flag: 'wx' })",
    "writeFileSync(process.argv[2] + '.private.json', 'SYNTHETIC_ONLY', { flag: 'wx' })"
  ].join('\n'))
  writeFileSync(join(web, 'check-friends.mjs'), [
    "import { writeFileSync } from 'node:fs'",
    "import assert from 'node:assert/strict'",
    "assert.deepEqual(process.argv.slice(3, 5), ['--video', '--sample'])",
    "assert.equal(process.argv[6], '--memory')",
    "if (process.env.MOCK_CHECK === 'fail') process.exit(17)",
    "const n = process.env.MOCK_CHECK === 'empty' ? 0 : 4096",
    "writeFileSync(process.argv[5], Buffer.alloc(n, 2), { flag: 'wx' })"
  ].join('\n'))
  const shell = (args, extra) => {
    const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', ...args], {
      cwd: root, timeout: 30000, windowsHide: true, encoding: 'utf8',
      env: { ...process.env, PWDEBUG: '', MOCK_CHECK: '', ...extra }
    })
    assert.ifError(result.error)
    assert.equal(result.signal, null)
    return result
  }
  const run = (extra, target = name) => shell(['-File', stage, '-Name', target, '-Memory'], extra)
  return { root, checks, folder, zip, run, shell }
}

test('朋友版只收四个指定文件，逐个核对 ZIP、清单和输出指纹', t => {
  const { run, shell, folder, zip } = scratch(t)
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), sha256(readFileSync(zip)) + '  ' + name + '.zip')
  assert.equal(readFileSync(join(folder, html + '.private.json'), 'utf8'), 'SYNTHETIC_ONLY')
  const inspect = shell(['-Command', [
    "$ErrorActionPreference = 'Stop'",
    '$z = [IO.Compression.ZipFile]::OpenRead($env:SYNTHETIC_ZIP)',
    'try { foreach ($e in $z.Entries) { $s = $e.Open()',
    "try { [Convert]::ToHexStringLower([Security.Cryptography.SHA256]::HashData($s)) + '  ' + $e.FullName }",
    'finally { $s.Dispose() } } } finally { $z.Dispose() }'
  ].join('\n')], { SYNTHETIC_ZIP: zip })
  assert.equal(inspect.status, 0, inspect.stderr)
  const expected = files.map(file => sha256(readFileSync(join(folder, file))) + '  ' + file)
  assert.deepEqual(inspect.stdout.trim().split(/\r?\n/), expected)
  assert.equal(readFileSync(join(folder, 'SHA256SUMS.txt'), 'ascii'), expected.slice(0, 3).join('\n') + '\n')
})

test('朋友版不覆盖已有目录或压缩包，阻止越界名称和调试窗口', t => {
  const { run, checks, folder, zip } = scratch(t)
  mkdirSync(checks)
  for (const target of ['../other', name + '/child', name + '\\child']) {
    assert.notEqual(run({}, target).status, 0)
  }
  assert.notEqual(run({ PWDEBUG: '1' }).status, 0)
  assert.deepEqual(readdirSync(checks), [])
  writeFileSync(zip, 'first ZIP')
  assert.notEqual(run().status, 0)
  assert.equal(readFileSync(zip, 'utf8'), 'first ZIP')
  assert.equal(existsSync(folder), false)
  const second = name + '2'
  const existing = join(checks, second)
  mkdirSync(existing)
  writeFileSync(join(existing, 'important.json'), 'keep')
  assert.notEqual(run({}, second).status, 0)
  assert.deepEqual(readdirSync(existing), ['important.json'])
  assert.equal(readFileSync(join(existing, 'important.json'), 'utf8'), 'keep')
  assert.equal(existsSync(existing + '.zip'), false)
})

test('朋友版不向目录链接的目标写入文件', t => {
  const { run, checks, root } = scratch(t)
  const other = join(root, 'other')
  mkdirSync(other)
  symlinkSync(other, checks, process.platform === 'win32' ? 'junction' : 'dir')
  const result = run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /输出目录不能是链接/)
  assert.deepEqual(readdirSync(other), [])
})

test('浏览器验收失败或样片为空均不得留下可转发的 ZIP', t => {
  for (const reason of ['fail', 'empty']) {
    const { run, folder, zip } = scratch(t)
    assert.notEqual(run({ MOCK_CHECK: reason }).status, 0)
    assert(existsSync(join(folder, html)))
    assert.equal(existsSync(join(folder, 'release.tmp')), false)
    assert.equal(existsSync(zip), false)
  }
})
