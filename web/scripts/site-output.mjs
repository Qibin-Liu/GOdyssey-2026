// 只操作构建器明确列出的文件。静态站与 Cloudflare 预构建文件一起通过检查后，才替换旧版本。
import assert from 'node:assert/strict'
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync
} from 'node:fs'
import { dirname, join, posix, resolve } from 'node:path'

const stat = path => lstatSync(path, { throwIfNoEntry: false })

function checkParents(dir) {
  for (let at = resolve(dir); ; at = dirname(at)) {
    const entry = stat(at)
    assert(!entry || entry.isDirectory(), '网页输出目录及其上级不能是文件或链接。')
    if (dirname(at) === at) break
  }
}

function directories(files) {
  const dirs = new Set()
  for (const name of files.keys()) {
    assert(/^[a-zA-Z0-9._/-]+$/.test(name) && !name.split('/').some(p => !p || p === '.' || p === '..'),
      '网页构建路径不合法。')
    for (let d = posix.dirname(name); d !== '.'; d = posix.dirname(d)) dirs.add(d)
  }
  return [...dirs].sort()
}

// 未知文件、链接、额外目录、残缺的上次输出均原样保留，包括空子目录。
function inspect(dir, files, verifyBytes = false) {
  checkParents(dir)
  if (!stat(dir)) return 'absent'
  if (readdirSync(dir).length === 0 && !verifyBytes) return 'empty'
  const dirs = directories(files)
  let count = 0
  for (const relative of ['', ...dirs]) {
    const path = join(dir, relative)
    assert(stat(path)?.isDirectory(), '网页输出目录不完整或含链接，请选择全新目录。')
    for (const item of readdirSync(path, { withFileTypes: true })) {
      const name = posix.join(relative, item.name)
      const allowed = item.isDirectory() ? dirs.includes(name) : item.isFile() && files.has(name)
      assert(allowed, '网页输出目录含未知内容或链接，已停止替换。')
      if (item.isFile()) {
        count++
        if (verifyBytes) assert(readFileSync(join(dir, name)).equals(files.get(name)), '网页生成后字节核验失败。')
      }
    }
  }
  assert.equal(count, files.size, '网页输出目录缺少文件，请选择全新目录。')
  const prefix = files.has('v1/config.json') ? 'v1/workers/default/assets/' : ''
  const index = readFileSync(join(dir, prefix + 'index.html'), 'utf8')
  assert(index.includes('<title>GOdyssey</title>'), '现有目录不属于 GOdyssey。')
  if (prefix) {
    const config = JSON.parse(readFileSync(join(dir, 'v1/config.json'), 'utf8'))
    assert.equal(config.producer?.name, 'godyssey-web-builder', '现有预构建目录不属于 GOdyssey。')
  }
  return 'generated'
}

export function publishWebOutputs(outputs) {
  const plans = outputs.map(({ dir, files }) => ({ dir, files, state: inspect(dir, files) }))
  try {
    for (const plan of plans) {
      const { dir, files } = plan
      mkdirSync(dirname(dir), { recursive: true })
      plan.temp = mkdtempSync(join(dirname(dir), '.godyssey-web-'))
      plan.next = join(plan.temp, 'next')
      plan.old = join(plan.temp, 'previous')
      mkdirSync(plan.next)
      for (const child of directories(files)) mkdirSync(join(plan.next, child))
      for (const [name, data] of files) writeFileSync(join(plan.next, name), data, { flag: 'wx' })
      inspect(plan.next, files, true)
    }

    for (const plan of plans) {
      assert.equal(inspect(plan.dir, plan.files), plan.state, '构建期间网页目录已变化。')
      if (plan.state !== 'absent') renameSync(plan.dir, plan.old)
      renameSync(plan.next, plan.dir)
      plan.installed = true
    }
  } catch (error) {
    for (const plan of [...plans].reverse()) {
      if (!plan.temp) continue
      if (plan.installed) renameSync(plan.dir, plan.next)
      if (stat(plan.old)) renameSync(plan.old, plan.dir)
      // next 只包含本轮刚写出的内容。回退失败时保留 previous。
      rmSync(plan.next, { recursive: true, force: true })
      rmdirSync(plan.temp)
    }
    throw error
  }

  for (const { state, files, old, temp } of plans) {
    if (state === 'generated') {
      assert.equal(inspect(old, files), state)
      for (const name of files.keys()) unlinkSync(join(old, name))
      for (const child of directories(files).reverse()) rmdirSync(join(old, child))
    }
    if (state !== 'absent') rmdirSync(old)
    rmdirSync(temp)
  }
}
