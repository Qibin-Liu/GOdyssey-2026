import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import media from '../demo-art.json' with { type: 'json' }
import { loadReleaseTopicMedia } from './release-media.mjs'

const kind = process.argv[2]
assert(['desktop', 'preview', 'manual-test'].includes(kind))
const testing = kind === 'manual-test'
const dir = testing ? '.checks/manual' : kind === 'desktop' ? 'dist' : 'preview'
const files = new Map()
for (const [name, entry] of Object.entries(media)) {
  assert(/^[a-z0-9-]+\.(webp|woff2)$|^OFL\.txt$/.test(name))
  const data = readFileSync('demo-art/' + name)
  assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, name)
  files.set('media/' + name, data)
}
const topics = loadReleaseTopicMedia()
for (const [mediaPath, data] of topics) {
  assert(!files.has(mediaPath), mediaPath)
  files.set(mediaPath, data)
}
// 只用上方已逐字节校验的三个短音效。内存解码不需要放宽 CSP，也适用于 file: 预览。
const bladeOpus = ['draw', 'clash', 'drop'].map(name =>
  topics.get('media/topic-ink-rain-sfx-' + name + '.ogg')?.toString('base64') ?? '')
const result = await build({
  entryPoints: [testing ? 'tests/manual-preview.tsx' : `src/${kind}.tsx`], format: 'iife', bundle: true, target: 'chrome105',
  define: { __READ_ONLY_WEB__: JSON.stringify(kind === 'preview'), __DUEL_OPUS__: JSON.stringify(bladeOpus) },
  outfile: 'app.js', write: false, minify: true, metafile: true, charset: 'utf8'
})
const inputs = Object.keys(result.metafile.inputs)
assert.equal(inputs.some(name => name.endsWith('annual.synthetic.json')), kind !== 'desktop', '桌面前端禁止内置快照副本')
assert(!inputs.some(name => name.endsWith('example.synthetic.json')), '双月基准只能用于独立声画试演与单测')
assert.equal(inputs.some(name => name.startsWith('tests/')), testing, '隔离测试入口不得打入桌面或正式浏览器预览')
assert.equal(inputs.some(name => name.startsWith('src/manual/')), kind !== 'preview', '只读预览不得加载个人报告模块')
assert(!inputs.some(name => name.endsWith('manual-backup-fixtures.json')), '还原点样例不得进入应用')
assert(!inputs.some(name => /desktop-fixtures|assets_review|assets_raw|\.checks|profiles\//.test(name)))
assert(!inputs.some(name => name.startsWith('src/review/')), '候选体验模块不得进入普通构建')
files.set('app.js', result.outputFiles[0].contents)
const styles = ['src/app.css', 'src/manual/manual.css', 'src/experience/viewer.css', 'src/experience/dial.css',
  'src/topics/stage.css', 'src/topics/stage-fx.css', 'src/topics/ambient.css', 'src/topics/duel.css', 'src/topics/midnight.css', 'src/insights/insights.css', 'src/experience/cinema.css']
if (kind !== 'preview') styles.push('src/manual/archive.css', 'src/manual/memories.css', 'src/chronicle/chronicle.css', 'src/chronicle/crest.css', 'src/share/dialog.css', 'src/share/exports.css')
files.set('app.css', styles.map(path => readFileSync(path, 'utf8')).join('\n'))
files.set('index.html', readFileSync('src/index.html'))
// 3 个入口文件、36 个演示文件（含 29 幅专属游戏封面）、24 幅月景、13 首正式原声、1 张拼刀底板与 5 项十月音视频。
assert.equal(files.size, topics.size === 0 ? 39 : 82, '前端白名单数量不符')
mkdirSync(dir + '/media', { recursive: true })
for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  const path = (entry.parentPath + '/' + entry.name).replaceAll('\\', '/').slice(dir.length + 1)
  assert(entry.isDirectory() ? path === 'media' : entry.isFile() && files.has(path),
    `${dir} 中有白名单之外的内容 ${path}，已停止构建`)
}
for (const [name, data] of files) writeFileSync(dir + '/' + name, data)
console.log(`${kind} · ${dir}/index.html · ${files.size} 个文件`)
