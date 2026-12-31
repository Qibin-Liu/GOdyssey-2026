// 可转发的单文件应用。构建入口不接受外部报告、工作台工程、媒体目录或自定义脚本。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { projectSyntheticDemoShare, assertNoPrivacyCanaries } from '../projector/redact.ts'
import { validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { siteStyles, studioScript } from './build-web.mjs'
import { compactMedia } from './friends-media.mjs'

const root = resolve(import.meta.dirname, '../..')
const sourceMedia = join(root, 'app/src/media.ts')
const embedded = join(root, 'web/src/friends-media.ts')
const hash = (bytes, encoding) => createHash('sha256').update(bytes).digest(encoding)
const friendPlugin = {
  name: 'friends-media',
  setup(builder) {
    builder.onResolve({ filter: /\/media\.ts$/ }, args => {
      if (args.importer !== embedded && resolve(args.resolveDir, args.path) === sourceMedia) return { path: embedded }
    })
  }
}

export function friendsPage(script, styles, media, license) {
  const js = script.replace(/\r\n?/g, '\n')
  const css = styles.replace(/\r\n?/g, '\n')
  assert(!/<\/script/i.test(js) && !/<\/style|@import|\.woff2/i.test(css), '不能将外部资源或未转义标签写进页面。')
  assert(!/[<>]/.test(media))
  const policy = [
    "default-src 'none'", "script-src 'sha256-" + hash(js, 'base64') + "'",
    "style-src 'sha256-" + hash(css, 'base64') + "'", 'img-src data:', 'media-src data:', 'font-src data:',
    "connect-src 'none'", "base-uri 'none'", "object-src 'none'", "form-action 'none'"
  ].join('; ')
  return Buffer.from([
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">',
    '<title>GOdyssey · 2026 游戏年鉴</title>',
    '<style>' + css + '</style></head><body>',
    '<div id="app"><main class="failure" role="status"><h1>GOdyssey · 2026 游戏年鉴</h1>',
    '<p>正在打开虚构玩家的十二个月。</p><p>若一直停在这里，请先下载完整的 HTML 文件，再用桌面 Chrome 或 Edge 打开。聊天窗口的文件预览可能不支持交互。</p></main></div>',
    '<template id="font-license">' + license.replaceAll('&', '&amp;').replaceAll('<', '&lt;') + '</template>',
    '<script type="application/json" id="media-pack">' + media + '</script>',
    '<script>' + js + '</script></body></html>'
  ].join('\n'))
}

export async function buildFriends() {
  const fixture = JSON.parse(readFileSync(join(root, 'docs/contracts/annual.synthetic.json')))
  const report = validateShareReportV1(projectSyntheticDemoShare(fixture))
  assert(report.annual && report.months.length === 12 && report.badgeLabel === '合成演示' && !report.studioPath)
  const demo = JSON.stringify(report)
  assertNoPrivacyCanaries(demo)
  const media = compactMedia()
  const payload = Object.create(null)
  for (const [name, { data, mime }] of media) {
    if (mime.startsWith('image/') || mime.startsWith('audio/') || mime.startsWith('video/')) {
      payload[name] = 'data:' + mime + ';base64,' + data.toString('base64')
    }
  }
  assert.equal(Object.keys(payload).length, 76)
  const bladeAac = ['draw', 'clash', 'drop'].map(k => media.get('./media/topic-ink-rain-sfx-' + k + '.ogg').data.toString('base64'))
  const script = await studioScript({ friends: true, plugins: [friendPlugin], bladeOpus: [], bladeAac,
    define: { __FRIENDS_DEMO__: demo } })
  const font = media.get('./media/outfit.woff2').data.toString('base64')
  const css = siteStyles(true).replace('url("./media/outfit.woff2")', 'url("data:font/woff2;base64,' + font + '")')
  const file = friendsPage(script.toString('utf8'), css, JSON.stringify(payload),
    media.get('./media/OFL.txt').data.toString('utf8'))
  assert(file.length < 20 * 1024 * 1024, '转发文件超出 20 MiB，请检查内嵌资源。')
  return file
}

export async function prepareFriends(destination) {
  assert(destination.endsWith('.html') && !existsSync(destination), '请指定尚不存在的 .html 输出文件。')
  const file = await buildFriends()
  writeFileSync(destination, file, { flag: 'wx' })
  assert(readFileSync(destination).equals(file))
  console.log('朋友版生成并回读完成，共 ' + file.length + ' 字节。SHA-256 ' + hash(file, 'hex'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert(process.argv.length === 3 && process.argv[2] && !process.argv[2].startsWith('-'),
    '用法 node web/scripts/prepare-friends.mjs 新文件.html')
  await prepareFriends(resolve(process.argv[2]))
}
