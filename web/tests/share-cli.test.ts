import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { example, sample } from '../../app/tests/manual-data.ts'
import { validateShareReportV1 } from '../contracts/share-report.v1.ts'

const executable = resolve(import.meta.dirname, '../../tools/export-web-share.mjs')

function sandbox(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'godyssey-share-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const out = join(dir, 'web')
  const run = (...args: string[]) => spawnSync(process.execPath, [executable, '--out-dir', out, ...args], {
    cwd: dir, windowsHide: true, encoding: 'utf8', timeout: 90_000
  })
  return { dir, out, run }
}

test('已有脱敏报告不能忽略隐藏选项、混合其他来源或选错年份，写入前即停止', t => {
  const { dir, out, run } = sandbox(t)
  const input = join(dir, 'redacted.json')
  writeFileSync(input, '{"year":"2024"}')
  for (const flags of [
    ['--exclude-title', '内部名称不应回显'], ['--months', '2024-01'], ['--no-days'], ['--no-duration'],
    ['--no-shares'], ['--no-unlocks'], ['--no-breakdown'], ['--platforms', 'steam']
  ]) {
    const result = run('--from-share-json', input, ...flags)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /重新选择公开范围/)
    assert.doesNotMatch(result.stderr, /内部名称不应回显/)
  }
  for (const flags of [
    ['--demo', '--manual', input], ['--from-share-json', input, '--snapshot', input],
    ['--from-share-json', input, '--year', '2026'], ['--platforms', 'steam,pSN'], ['--months', '2026-07,2025-12'],
    ['--platforms', '--no-duration'], ['--months', '2026-01', '--months', '2026-02'],
    ['--share-home-path', '../share/?private=1']
  ]) {
    const result = run(...flags)
    assert.notEqual(result.status, 0)
    assert.doesNotMatch(result.stderr, /private=1/)
  }
  assert(!existsSync(out))
})

test('命令行按平台裁剪，静态站和预构建包都隔离到指定目录，整批拒绝覆盖未知文件', t => {
  const { dir, out, run } = sandbox(t)
  const input = join(dir, 'manual.json')
  const save = join(dir, 'public.json')
  const data = sample([
    example({ title: '夜行小镇', source: 'Steam', note: '不能外传的备注' }),
    example({ id: 'e2', workId: 'w2', title: '隐藏港口', source: 'Xbox', minutes: 99 })
  ])
  writeFileSync(input, JSON.stringify(data))
  const result = run('--manual', input, '--platforms', 'steam', '--no-days', '--no-breakdown', '--save-json', save)
  assert.equal(result.status, 0, result.stderr)
  const report = validateShareReportV1(JSON.parse(readFileSync(save, 'utf8')))
  assert.equal(report.duration.kind !== 'unknown' && report.duration.seconds, 5400)
  assert.deepEqual(report.breakdown, [])
  assert.deepEqual(report.months.flatMap(m => m.games.map(g => g.title)), ['夜行小镇'])
  assert.doesNotMatch(JSON.stringify(report), /隐藏港口|不能外传的备注|xbox/)
  const workerDir = (target: string) => join(out, 'deploy', target, '.cloudflare/output/v1/workers/default')
  const scripts = ['share', 'studio'].flatMap(target => {
    const site = join(out, target, 'app.js')
    const published = join(workerDir(target), 'assets', 'app.js')
    assert(readFileSync(site).equals(readFileSync(published)))
    return [site, published]
  })
  const again = run('--from-share-json', save, '--badge', '选月分享')
  assert.equal(again.status, 0, again.stderr)
  assert.match(readFileSync(scripts[0], 'utf8'), /选月分享/)
  const copies = scripts.map(path => readFileSync(path))
  const unknown = join(workerDir('studio'), 'notes.tmp')
  writeFileSync(unknown, '保留')
  const blocked = run('--from-share-json', save, '--badge', '这次不能写入')
  assert.notEqual(blocked.status, 0)
  assert.match(blocked.stderr, /未知内容/)
  assert.equal(readFileSync(unknown, 'utf8'), '保留')
  scripts.forEach((path, i) => assert(readFileSync(path).equals(copies[i])))
  assert.deepEqual(readdirSync(out).sort(), ['deploy', 'share', 'studio'])
  assert.notEqual(run('--manual', input, '--save-json', input).status, 0)
  assert.equal(readFileSync(input, 'utf8'), JSON.stringify(data))
})

test('自定义站点输出目录遇到链接时保留原内容', t => {
  const { dir, out, run } = sandbox(t)
  const other = join(dir, 'other')
  mkdirSync(other)
  mkdirSync(out)
  symlinkSync(other, join(out, 'studio'), process.platform === 'win32' ? 'junction' : 'dir')
  const result = run('--demo')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /目录及其上级不能是文件或链接/)
  assert.deepEqual(readdirSync(other), [])
  assert.deepEqual(readdirSync(out), ['studio'])
})
