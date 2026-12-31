// 从当前代码和合成夹具生成浏览器双击版。只接受新的输出目录，不扫描现有分享站或玩家目录。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildOfflineBrowser } from './build-web.mjs'

const readme = [
  'GOdyssey 2026 · 离线浏览器版',
  '',
  '请先完整解压到一个新文件夹，再用新版桌面 Chrome 或 Edge 打开 index.html。手机上的压缩包预览器可能无法运行。',
  '从合成年报按左右键选月，点门心进入，按 Esc 返回。默认静音，轻量模式使用缩略图并关闭声音与动效。',
  '点「生成我的报告」打开空白工作台，或直接打开 studio.html。保留同级 media 文件夹。',
  '',
  '工作台支持手动记录、离线导入、私人回忆录与分享导出。不需要服务器、登录或安装插件。',
  '点「导出脱敏分享」核对公开范围。在「30 秒回放」可保存 HTML，支持视频编码时也能生成 MP4。精选默认隐藏作品名。',
  '页面不自动保存。离开前点「保存工程 → 下载私人工程」，确认下载后将文件单独存放。下次用「打开工程」继续。',
  '私人工程含未加密的日期、备注和手记，不能公开。请勿把个人资料放进本文件夹或再打包给别人。',
  '只发脱敏分享文件或原始空白 ZIP。浏览器版本不能打开桌面版的 GOdyssey.transfer。',
  '',
  '若浏览器策略禁止运行本地文件，请换用受支持的设备。不要放宽浏览器安全设置。',
  '字体许可见 media/OFL.txt。SHA256SUMS.txt 列出本包文件的校验值。',
  ''
].join('\r\n')

export async function browserKit() {
  const cache = mkdtempSync(join(tmpdir(), 'godyssey-browser-aac-'))
  try {
    const files = await buildOfflineBrowser(cache)
    files.set('README.txt', Buffer.from('\ufeff' + readme))
    const hashes = [...files.keys()].sort().map(name => {
      assert(/^(?:index\.html|studio\.html|README\.txt|media\/(?:OFL\.txt|[a-z0-9-]+\.(?:woff2|webp|ogg|m4a|mp4)))$/.test(name))
      return createHash('sha256').update(files.get(name)).digest('hex') + '  ' + name
    })
    files.set('SHA256SUMS.txt', Buffer.from(hashes.join('\n') + '\n'))
    return files
  } finally {
    rmSync(cache, { recursive: true, force: true })
  }
}

export async function prepareBrowser(target) {
  assert(!existsSync(target), '输出目录已存在，请另选一个全新目录。')
  const files = await browserKit()
  mkdirSync(target)
  mkdirSync(join(target, 'media'))
  for (const [name, bytes] of files) {
    const path = join(target, name)
    writeFileSync(path, bytes, { flag: 'wx' })
    assert(lstatSync(path).isFile() && readFileSync(path).equals(bytes), '离线文件保存后内容不一致')
  }
  console.log('已生成离线浏览器版，共 ' + files.size + ' 个文件。完整解压后打开 index.html 或 studio.html。')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert(process.argv.length === 3 && process.argv[2] && !process.argv[2].startsWith('-'),
    '请指定新的输出目录，例如 node web/scripts/prepare-browser.mjs app/.checks/GOdyssey-Browser')
  await prepareBrowser(resolve(process.argv[2]))
}
