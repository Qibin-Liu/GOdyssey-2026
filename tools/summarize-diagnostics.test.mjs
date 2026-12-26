import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const tool = fileURLToPath(new URL('./summarize-diagnostics.mjs', import.meta.url))
const header = '# GOdyssey resonance.1\nunix_ms\tevent\tresult\tcue\telapsed_ms\n'
const stamp = '1789012345678'
const run = (input, arg = '--stdin') => spawnSync(process.execPath, [tool, arg], {
  input, windowsHide:true, encoding:'utf8', timeout:5000
})

test('本地汇总兼容 PowerShell 换行，按目标帧核对交锋与落水，录音起点单列', () => {
  const body = [
    'xlsx\tDURATION_UNIT_REQUIRED\t-\t10', 'frame\tlocked\tink-rain\t1513',
    'track\tclash\tink-rain\t1496', 'frame\tsplash\tink-rain\t2541',
    'touch\tplay\tink-rain\t-', 'app\toverflow\t-\t-'
  ].map(x => stamp + '\t' + x + '\n').join('')
  const result = run((header + body + '\n').repeat(2).replaceAll('\n','\r\n'))
  assert.equal(result.status, 0)
  assert.match(result.stdout, /2 份 · 12 条 · 跳过 0 行/)
  assert.match(result.stdout, /locked ink-rain × 2.*\+13 ms/)
  assert.match(result.stdout, /splash ink-rain × 2.*\+1 ms/)
  assert.match(result.stdout, /track clash.*1496 ms/)
  assert.doesNotMatch(result.stdout, /track clash.*目标帧|1789012345678/)
  assert.match(result.stdout, /时长单位不确定/)
  assert.match(result.stdout, /事件计数可能不完整/)
})

test('不反射账号、原文、文件名、任意场景和扩展列，处理明确零值及异常耗时', () => {
  const rows = ['file\tok\t-\t0', 'file\tok\tsecret\t0', 'touch\tplay\tsecret\t5',
    'xlsx\tsecret.xlsx\t-\t3', 'platform_preview\tok\t-\t6\tsecret',
    'secret\tok\t-\t1','sfx\terror\tink-rain\t-1','app\tstart\t-\t3600001']
  const result = run(header + rows.map(row => stamp + '\t' + row).join('\n'))
  assert.equal(result.status, 0)
  assert.match(result.stdout, /1 条 · 跳过 7 行/)
  assert.match(result.stdout, /file ok × 1.*P95 0 ms/)
  assert.doesNotMatch(result.stdout + result.stderr, /secret|1789012345678/)
})

test('未知版本、过多文件、超长输入与显式路径参数均被拒绝，不显示原始值', () => {
  for (const input of ['', 'secret', header.repeat(5), header + 'secret'.repeat(23000),
    header + '# GOdyssey secret\n', header.replace('elapsed_ms','secret')]) {
    const result = run(input)
    assert.equal(result.status, 1)
    assert.equal(result.stdout,'')
    assert.doesNotMatch(result.stderr, /secret/)
  }
  const denied = run(header, 'secret.log')
  assert.equal(denied.status, 2)
  assert.doesNotMatch(denied.stderr, /secret/)
})
