// 只构建一个合成数据审片页。正式构建器和正式入口保持原样。
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import media from '../demo-art.json' with { type: 'json' }
import { loadReleaseTopicMedia } from './release-media.mjs'

process.chdir(import.meta.dirname + '/..')

const out = '.checks/gate-art'
const dir = 'src/review/gate'
const result = await build({
  absWorkingDir: process.cwd(),
  entryPoints: ['src/preview.tsx'], format: 'iife', bundle: true, target: 'chrome111',
  jsx: 'automatic', jsxImportSource: 'preact',
  outfile: 'app.js', write: false, minify: true, metafile: true, charset: 'utf8',
  plugins: [{
    name: 'review-only-gate',
    setup(ctx) {
      ctx.onResolve({ filter: /^\.\/book\.tsx$/ }, args =>
        args.importer === resolve('src/app.tsx') ? { path: resolve(dir, 'book.tsx') } : undefined)
      ctx.onResolve({ filter: /^\.\/threshold\.ts$/ }, args =>
        args.importer === resolve('src/experience/viewer.tsx') ? { path: resolve(dir, 'passage.ts') } : undefined)
    }
  }]
})
const inputs = Object.keys(result.metafile.inputs)
for (const expected of ['book.tsx', 'passage.ts']) assert(inputs.includes(dir + '/' + expected))
assert(inputs.some(name => name.endsWith('/annual.synthetic.json')))
assert(!inputs.some(name => /src\/(manual|desktop)|tests\/|assets_raw|profiles\/|@tauri-apps/.test(name)))
const files = loadReleaseTopicMedia()
for (const [file, item] of Object.entries(media)) {
  assert(/^[a-z0-9-]+\.(webp|woff2)$|^OFL\.txt$/.test(file))
  const bytes = readFileSync('demo-art/' + file)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256)
  files.set('media/' + file, bytes)
}
const sheets = ['src/app.css', 'src/manual/manual.css', 'src/experience/viewer.css', 'src/experience/dial.css',
  'src/topics/stage.css', 'src/topics/stage-fx.css', 'src/topics/ambient.css', 'src/topics/midnight.css', 'src/insights/insights.css', dir + '/gate.css']
files.set('app.css', sheets.map(s => readFileSync(s, 'utf8')).join('\n'))
files.set('app.js', result.outputFiles[0].contents)
files.set('index.html', readFileSync('src/index.html'))
for (const path of ['.checks', out, out + '/media']) {
  if (existsSync(path)) assert(lstatSync(path).isDirectory())
  else mkdirSync(path)
}
for (const [file, bytes] of files) {
  const path = out + '/' + file
  if (existsSync(path)) assert(lstatSync(path).isFile() && lstatSync(path).nlink === 1)
  writeFileSync(path, bytes)
}
console.log('离线美术对比 · ' + out + '/index.html · ' + files.size + ' 文件')
