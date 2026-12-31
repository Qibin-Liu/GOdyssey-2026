// 读取未经压缩的 Tauri 可执行文件。只返回与本次 dist 完全相同的资源，绝不启动 EXE。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import media from '../demo-art.json' with { type: 'json' }
import { assertNoReviewMedia, readReleaseTopicManifest, verifyReleaseTopicBytes } from './release-media.mjs'

const root = resolve(import.meta.dirname, '../..')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function renderedHTML(bytes) {
  // Tauri 会按 HTML 规范序列化入口，统一 doctype、空属性和末尾换行。
  const html = bytes.toString('utf8').replaceAll('\r\n', '\n')
    .replace(/^<!doctype html>\n<html lang="zh-CN">\n  <head>/, '<!DOCTYPE html><html lang="zh-CN"><head>')
    .replace(' defer></script>', ' defer=""></script>')
    .replace(/<\/body>\n<\/html>\n$/, '\n\n</body></html>')
  return Buffer.from(html)
}

export function readReleaseExecutable(path, personalOnly = false) {
  assert(lstatSync(path).isFile(), '发行程序应为普通文件')
  const exe = readFileSync(path)
  assertNoReviewMedia(exe, 'Release EXE')
  const annual = readFileSync(join(root, 'docs/contracts/annual.synthetic.json'))
  const exhibition = readFileSync(join(root, 'docs/contracts/example.synthetic.json'))
  assert(!exe.includes(exhibition), '发行程序误打入双月演示')
  assert.equal(exe.includes(annual), !personalOnly, personalOnly ? '个人版误打入全年演示' : '普通版缺少本次全年演示')
  const demo = personalOnly ? null : JSON.parse(annual.toString('utf8'))
  if (demo) assert.equal(demo.mode, 'synthetic')

  const topics = new Map(readReleaseTopicManifest(root).map(entry => [entry.mediaPath, entry]))
  const names = ['index.html', 'app.js', 'app.css', ...Object.keys(media).map(k => 'media/' + k), ...topics.keys()]
  const files = new Map()
  for (const name of names) {
    const bytes = readFileSync(join(root, 'app/dist', name))
    if (topics.has(name)) verifyReleaseTopicBytes(topics.get(name), bytes)
    else if (name.startsWith('media/')) assert.equal(digest(bytes), media[name.slice(6)].sha256, name)
    assert(exe.includes('/' + name), '缺少本地资源键 ' + name)
    const expected = name === 'index.html' ? renderedHTML(bytes) : bytes
    const at = exe.indexOf(expected)
    assert(at >= 0, 'Release 缺少本次构建内容或版本不匹配，请先重建桌面程序。文件 ' + name)
    files.set('/' + name, exe.subarray(at, at + expected.length))
  }
  assert.equal(files.size, 82)
  return { files, demo, sha256: digest(exe) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, file] = process.argv.slice(2)
  assert(['godyssey-personal', 'godyssey-demo'].includes(kind) && file && process.argv.length === 4)
  const { files, demo, sha256 } = readReleaseExecutable(file, kind === 'godyssey-personal')
  console.log(JSON.stringify({ sha256, frontendFiles: files.size, annualDemo: demo !== null }))
}
