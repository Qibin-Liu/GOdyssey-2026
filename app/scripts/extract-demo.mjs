// 仅用于从本机审阅文件重建演示配图。不执行其中的脚本，构建和运行都不读取 HTML。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

function review(folder) {
  const html = readFileSync(`../assets_review/${folder}/index.html`, 'utf8')
  return JSON.parse(html.split('<script type="application/json" id="bundle">')[1].split('</script>')[0])
}

const annual = review('annual-overview-v3')
const monthly = review('monthly-v1')
mkdirSync('demo-art', { recursive: true })
const files = {}
function save(name, bytes, source) {
  writeFileSync('demo-art/' + name, bytes)
  files[name] = { source, sha256: createHash('sha256').update(bytes).digest('hex') }
}

function transcode(bundle, source, name, thumb = false) {
  const input = Buffer.from(bundle.images[source].split(',')[1], 'base64')
  const data = execFileSync('ffmpeg', [
    '-v', 'error', '-i', 'pipe:0', '-map_metadata', '-1', '-frames:v', '1',
    '-vf', thumb ? 'scale=320:-2:flags=lanczos' : 'scale=min(2048\\,iw):-2:flags=lanczos',
    '-c:v', 'libwebp', '-quality', thumb ? '80' : '89', '-f', 'webp', 'pipe:1'
  ], { input, maxBuffer: 4000000, windowsHide: true })
  save(name + '.webp', data, (bundle === annual ? 'annual-overview-v3/' : 'monthly-v1/') + source)
}

transcode(annual, 'horizon_hero.jpg', 'horizon')
transcode(annual, 'collector_hero.jpg', 'collector')
transcode(monthly, 'chapter08.jpg', 'ruins')
transcode(monthly, 'chapter09.jpg', 'field')
for (const [id, art] of Object.entries({
  tides: '08', sand: '07', harbor: '04', clouds: '05', moss: '02',
  garden: '03', frost: '01', sunken: '06', castle: '11', prairie: '09'
})) {
  transcode(monthly, `m${art}.jpg`, 'cover-' + id, true)
}
for (const [i, name] of ['outfit', 'bebas-neue'].entries()) {
  const font = annual.screens[i].split('data:font/woff2;base64,')[1].split(')')[0]
  save(name + '.woff2', Buffer.from(font, 'base64'), `annual-overview-v3/screens[${i}]`)
}
save('OFL.txt', annual.licenses.join('\n\n'), 'annual-overview-v3/licenses')
writeFileSync('demo-art.json', JSON.stringify(files, null, 2) + '\n')
