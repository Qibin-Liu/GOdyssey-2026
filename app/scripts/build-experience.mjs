import { build, transform } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, lstatSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import media from '../demo-art.json' with { type:'json' }
import { loadReleaseTopicMedia } from './release-media.mjs'
import { readReview,sha256 } from './review-media.mjs'

const native=process.argv[2]==='native'
assert(!process.argv[2] || native)
const out=native?'.checks/experience-native':'experience'
const { files, review, tracks, drawing }=readReview()
for(const [name,entry] of Object.entries(media)){
  assert(/^[a-z0-9-]+\.(webp|woff2)$|^OFL\.txt$/.test(name))
  const data=readFileSync('demo-art/'+name)
  assert.equal(sha256(data),entry.sha256)
  files.set('media/'+name,data)
}
for(const [mediaPath,data] of loadReleaseTopicMedia()){
  assert(!files.has(mediaPath),mediaPath)
  files.set(mediaPath,data)
}
const result=await build({
  entryPoints:[native?'src/review/desktop.ts':'src/review/browser.ts'], format:'iife', bundle:true,
  target:'chrome105',outfile:'app.js',write:false,minify:true,metafile:true,charset:'utf8'
})
const inputs=Object.keys(result.metafile.inputs)
assert.equal(inputs.some(s=>s.endsWith('example.synthetic.json')),!native)
assert(!inputs.some(s=>s.startsWith('src/manual/')), '声画试演不得加载个人报告模块')
assert(!inputs.some(s=>/tests\/|assets_review|assets_raw|\.checks|profiles\/|manual-backup-fixtures/.test(s)))
const scripts=result.outputFiles[0].contents
assert(!/manual_list|manual_apply|manual_backup|manual_restore|read_library|fixture-only/.test(Buffer.from(scripts).toString('utf8')))
files.set('app.js',scripts)
files.set('review/preview.js','const localReview = '+JSON.stringify(review)+';\n')
// file: 页面无法直接 fetch 本机文件。首次需要声音时才载入这五条固定的合成试演轨。
files.set('review/sound.js','globalThis.localSound = '+JSON.stringify(tracks)+';\n')
// 进入主稿再取无刃底图和纯绘制代码。浏览器和 WebView2 均不执行审阅页。
const actorModule=await transform(drawing,{format:'iife',target:'chrome105',minify:true,legalComments:'none'})
files.set('review/drawing.js',actorModule.code)
files.set('app.css',['src/app.css','src/manual/manual.css','src/experience/viewer.css','src/topics/stage.css','src/topics/stage-fx.css','src/topics/ambient.css','src/topics/midnight.css', 'src/insights/insights.css','src/review/review.css','src/experience/cinema.css']
  .map(p=>readFileSync(p,'utf8')).join('\n'))
let html=readFileSync('src/index.html','utf8').replace('离线演示','本机声画体验')
  .replace('<script src="./app.js"', '<script src="./review/preview.js" defer></script>\n    <script src="./app.js"')
if (!native) html=html.replace('<title>', `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; media-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'">\n    <title>`)
files.set('index.html',html)
mkdirSync(out,{recursive:true})
assert(lstatSync(out).isDirectory())
for (const dir of ['media','review']) {
  mkdirSync(out+'/'+dir,{recursive:true})
  assert(lstatSync(out+'/'+dir).isDirectory())
}
for (const entry of readdirSync(out,{recursive:true,withFileTypes:true})) {
  const path=(entry.parentPath+'/'+entry.name).replaceAll('\\','/').slice(out.length+1)
  assert(entry.isDirectory() ? ['media','review'].includes(path) : entry.isFile() && files.has(path),
    '试演目录有额外文件，停止写入')
}
for(const [name,bytes] of files) writeFileSync(out+'/'+name,bytes)
console.log('仅供本机体验 · '+out+'/index.html · '+files.size+' 个白名单文件 · '+review.taskId)
