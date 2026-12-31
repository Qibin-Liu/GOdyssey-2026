// 从合成数据全新构建，打包给已经登录 cf 的发布机使用。绝不从已有的个人分享目录收集文件。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildWebSites } from './build-web.mjs'
import { digest, sites } from './publish-workers.mjs'

assert(process.argv.length === 3 && !process.argv[2].startsWith('-'),
  '请指定新的输出目录，例如 node web/scripts/prepare-workers.mjs app/.checks/GOdyssey-Cloudflare')
const target = resolve(process.argv[2])
assert(!existsSync(target), '输出目录已存在，请另选目录。')
const checks = resolve(import.meta.dirname, '../../app/.checks')
mkdirSync(checks, { recursive: true })
const temp = mkdtempSync(join(checks, 'cf-build-'))
const run = (file, ...args) => execFileSync(process.execPath, [file, ...args], { windowsHide: true, stdio: 'inherit' })
try {
  // 正式上传包从已核对的 OGG 重建后备音轨，不接受其他构建留下的缓存文件。
  await buildWebSites({ outDir: temp, workersDev: true, aacCacheDir: join(temp, 'aac') })
  run(join(import.meta.dirname, 'check-web-sites.mjs'), '--out-dir', temp)
  mkdirSync(target)
  const payload = join(target, 'payload')
  mkdirSync(payload)
  const manifest = {}
  for (const site of sites) {
    const root = join(temp, 'deploy', site, '.cloudflare/output')
    const entries = {}
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue
      assert(entry.isFile(), '只允许普通文件。')
      const file = join(entry.parentPath, entry.name)
      const bytes = readFileSync(file)
      const hash = digest(bytes)
      if (!existsSync(join(payload, hash))) writeFileSync(join(payload, hash), bytes, { flag: 'wx' })
      entries[file.slice(root.length + 1).replaceAll('\\', '/')] = hash
    }
    manifest[site] = Object.fromEntries(Object.entries(entries).sort())
  }
  writeFileSync(join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  copyFileSync(join(import.meta.dirname, 'publish-workers.mjs'), join(target, 'publish-workers.mjs'))
  writeFileSync(join(target, 'Publish.cmd'), [
    '@echo off',
    'pushd "%~dp0" || exit /b 1',
    'node publish-workers.mjs --deploy',
    'set "result=%ERRORLEVEL%"',
    'popd',
    'pause',
    'exit /b %result%', ''
  ].join('\r\n'), { flag: 'wx' })
  writeFileSync(join(target, 'README.txt'), [
    'GOdyssey 2026 · Cloudflare 双站发布包（仅供维护者使用）',
    '',
    '只包含合成分享演示与空白 Studio 的部署产物和本机发布入口。无需原始档案、源码、FFmpeg 或 npm install。',
    '在已有 Node.js 22.19+ 和 Cloudflare 官方 cf 的电脑上完整解压，先用 cf auth whoami 核对账户。',
    '若需要授权，请在本机用 cf auth login 登录。不要把令牌发给任何人。',
    '',
    'Windows 双击 Publish.cmd 即按下列第二条命令执行。也可以在本目录打开终端运行。',
    '  node publish-workers.mjs             只检查文件和预演，不上线',
    '  node publish-workers.mjs --deploy    更新现有 Studio，验收后再更新分享站',
    '  node publish-workers.mjs --verify    只核对线上版本、页面、隐私响应头和媒体分段',
    '',
    '仅适用于已公开 workers.dev、已关闭版本预览的这两个 Worker。遇到分流或站点状态不符会停止。',
    '请保留命令输出中的更新前版本号。两个 Worker 分别部署，若中途失败，先核对已更新的站点。',
    '需要回退时在 Cloudflare 控制台的 Workers & Pages 中选择相应 Worker，在 Deployments 中恢复原版本。',
    '不要把整个目录当作网站上传。只有 cf 读取的预构建文件会发布。', ''
  ].join('\r\n'), { flag: 'wx' })
  run(join(target, 'publish-workers.mjs'), '--dry-run')
  console.log('双站合成发布包已生成并通过预演，未更新线上版本。')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
