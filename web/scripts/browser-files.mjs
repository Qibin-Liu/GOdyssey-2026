// 浏览器双击版只接收本轮构建时的内存产物。与 Worker 预构建目录和个人分享文件分开。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { topicMedia } from '../../app/src/media.ts'

const web = resolve(import.meta.dirname, '..')
const app = resolve(web, '../app')
const hash = content => "'sha256-" + createHash('sha256').update(content).digest('base64') + "'"

function selectedArt(media) {
  // file: 下相邻的图片也可能属于不透明源。只给需要导出画布的模块内嵌经过核对的月景与缩略图。
  const images = []
  for (const [key, url] of topicMedia) {
    if (!/\.(background|thumbnail)$/.test(key)) continue
    assert(/^\.\/media\/topic-[a-z0-9-]+\.webp$/.test(url))
    const data = media.get(url.slice(2))
    assert(data?.length, '缺少精选月景 ' + key)
    images.push([key, 'data:image/webp;base64,' + data.toString('base64')])
  }
  assert.equal(images.length, 24)
  return images
}

export function fileResources(media) {
  const entries = new Set(['studio', 'share'].map(name => join(web, 'src', name + '-entry.tsx')))
  return {
    name: 'offline-browser',
    setup(build) {
      // 仅改两页的导航。校验 share.v1 的模块仍使用原始契约。
      build.onResolve({ filter: /^\.\.\/contracts\/site-links\.ts$/ }, args => {
        if (entries.has(args.importer)) return { path: join(web, 'src', 'offline-links.ts') }
      })
      build.onResolve({ filter: /^\.\.\/media\.ts$/ }, args => {
        if (args.importer === join(app, 'src', 'share', 'moment-art.ts')) {
          return { path: 'moment-images', namespace: 'offline-browser' }
        }
      })
      build.onLoad({ filter: /^moment-images$/, namespace: 'offline-browser' }, () => ({
        contents: 'export const topicMedia = new Map(' + JSON.stringify(selectedArt(media)) + ')'
      }))
    }
  }
}

export function filePage(files, title) {
  const js = files.get('app.js').toString('utf8').replace(/\r\n?/g, '\n')
  const css = files.get('app.css').toString('utf8').replace(/\r\n?/g, '\n')
    .replace(/url\("\.\/media\/([a-z0-9-]+\.woff2)"\)/g, (_, name) =>
      'url("data:font/woff2;base64,' + files.get('media/' + name).toString('base64') + '")')
  assert(!/<\/script/i.test(js) && !/<\/style|@import|\.woff2/i.test(css))
  assert(/^[\u4e00-\u9fff a-zA-Z0-9·]+$/.test(title))
  const policy = ["default-src 'none'", 'script-src ' + hash(js), 'style-src ' + hash(css),
    "img-src 'self' file: data:", "media-src 'self' file:", "font-src data:", "connect-src 'none'",
    "object-src 'none'", "form-action 'none'", "base-uri 'none'"].join('; ')
  return Buffer.from([
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">',
    '<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,noarchive,nosnippet">',
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>',
    '<style>' + css + '</style></head><body>',
    '<div id="app"><p role="status">请完整解压后在浏览器中打开，保留同级 media 文件夹。</p></div>',
    '<script>' + js + '</script></body></html>'
  ].join('\n'))
}
