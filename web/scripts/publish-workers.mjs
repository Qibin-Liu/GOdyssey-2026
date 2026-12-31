// 随合成双站包运行，唯一写入远端的入口是显式 --deploy。无需访问本机游戏档案。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

export const sites = ['studio', 'share']
export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const worker = 'v1/workers/default/'
const fixed = ['v1/config.json', ...['bundle/index.mjs', 'worker.config.json', 'assets/index.html',
  'assets/_headers', 'assets/app.js', 'assets/app.css'].map(p => worker + p)]
const media = /^assets\/media\/(?:OFL\.txt|[a-z0-9-]+\.(?:webp|woff2|mp4|m4a|ogg))$/
const nameFor = site => 'godyssey-2026-' + site
const output = dir => join(dir, '.cloudflare', 'output')
const asset = (dir, path) => readFileSync(join(output(dir), worker, 'assets', path))

// 双站共享的媒体在压缩包中仅保存一份。解包时只复制清单内的 103 个文件到每个新目录。
export function restoreSite(source, dir, site, files) {
  assert(lstatSync(join(source, 'payload')).isDirectory(), '发布材料目录无效。')
  const paths = Object.keys(files)
  assert(paths.length === 103 && fixed.every(k => paths.includes(k)), '预构建文件清单不完整。')
  for (const path of paths) {
    assert(fixed.includes(path) || (path.startsWith(worker) && media.test(path.slice(worker.length))),
      '预构建清单含未知路径。')
    const hash = files[path]
    assert(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash), '文件指纹格式异常。')
    const file = join(source, 'payload', hash)
    const stat = lstatSync(file)
    assert(stat.isFile() && stat.size > 0 && stat.size <= 25 * 1024 * 1024, '文件状态异常。')
    const bytes = readFileSync(file)
    assert(digest(bytes) === hash, '文件校验失败，请重新解压。')
    const dest = join(output(dir), path)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, bytes, { flag: 'wx' })
  }
  const cfg = JSON.parse(readFileSync(join(output(dir), worker, 'worker.config.json')))
  assert(cfg.name === nameFor(site) && cfg.workersDev === true && cfg.previewUrls === false, 'Worker 目标或入口不符。')
  assert.deepEqual(cfg.env, { ASSETS: { type: 'assets' } }, 'Worker 只能绑定静态文件。')
}

function cf(dir, args, read = false) {
  // 参数仅来自本脚本的固定命令与固定 Worker 名。实际身份由官方 cf 管理。
  const windows = process.platform === 'win32'
  const result = spawnSync(windows ? 'cmd.exe' : 'cf', windows ? ['/d', '/c', 'cf', ...args] : args, {
    cwd: dir, encoding: 'utf8', windowsHide: true, stdio: read ? 'pipe' : 'inherit',
    env: { ...process.env, CI: 'true', NO_COLOR: '1' }
  })
  if (result.error?.code === 'ENOENT') throw new Error('需要已安装的 Cloudflare cf 命令。')
  if (result.status !== 0) throw new Error(read
    ? '读取线上状态失败。请检查 cf auth whoami、目标账户、Workers 权限与网络。'
    : 'cf 未完成操作。请先查看上方输出与线上版本。')
  if (read) {
    const body = JSON.parse(result.stdout)
    return body.result ?? body
  }
}

export function activeVersion(list) {
  const versions = (list.deployments ?? list)[0]?.versions
  assert(versions?.length === 1 && versions[0].percentage === 100, '流量分配不明确或正在灰度发布，已停止。')
  const version = versions[0].version_id
  assert.match(version, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i, '无法确认线上版本号。')
  return version
}

export function existingSite(site, info) {
  const name = nameFor(site)
  assert(info.name === name && info.subdomain?.enabled === true && info.subdomain.previews_enabled === false,
    '只更新已有且已开放 workers.dev、关闭预览地址的对应 Worker。')
  const root = String(info.subdomain.url ?? '').replace(/^https:\/\//, '').replace(/\/$/, '')
  const match = /^godyssey-2026-(share|studio)\.([a-z0-9-]+)\.workers\.dev$/.exec(root)
  assert(match && match[1] === site, '未能核对现有 workers.dev 地址。')
  return { base: 'https://' + root + '/', account: match[2] }
}

export async function verifySite(dir, base, request = fetch) {
  const policies = asset(dir, '_headers').toString().trim().split(/\r?\n/).slice(1).map(line => line.trim().split(': '))
  for (const file of ['index.html', 'app.js', 'app.css', 'media/topic-annual-bgm.ogg',
    'media/topic-annual-bgm.m4a', 'media/topic-ink-rain-motion.mp4']) {
    const partial = file.startsWith('media/')
    const res = await request(new URL(file === 'index.html' ? '' : file, base), {
      redirect: 'error', signal: AbortSignal.timeout(20_000), headers: partial ? { Range: 'bytes=0-63' } : {}
    })
    assert.equal(res.status, partial ? 206 : 200, file + ' 状态码不符。')
    for (const [header, value] of policies) {
      const actual = res.headers.get(header) ?? ''
      // 边缘可能调整列表顺序或添加额外的缓存限制。
      const matches = ['Cache-Control', 'X-Robots-Tag', 'Permissions-Policy'].includes(header)
        ? value.split(/,\s*/).every(item => actual.toLowerCase().split(/,\s*/).includes(item))
        : actual.replace(/;$/, '') === value
      assert(matches, file + ' 响应头不符 ' + header)
    }
    const bytes = asset(dir, file)
    if (partial) assert.equal(res.headers.get('Content-Range'), 'bytes 0-63/' + bytes.length)
    assert(Buffer.from(await res.arrayBuffer()).equals(partial ? bytes.subarray(0, 64) : bytes), file + ' 内容与本次发布不符。')
  }
}

// 发布后配置与静态文件可能分批到达。仅重试只读验收，绝不自动重复部署。
async function confirmRelease(check, pause) {
  for (const ms of [0, 1000, 2500, 5000]) {
    if (ms) await pause(ms)
    try {
      return await check()
    } catch (err) {
      if (ms === 5000) throw err
    }
  }
}

export async function publish(root, mode, run = cf, verify = verifySite, pause = delay) {
  assert(['--dry-run', '--deploy', '--verify'].includes(mode), '支持 --dry-run、--deploy 或 --verify。')
  const targets = sites.map(site => ({ site, name: nameFor(site), dir: join(root, site) }))
  const current = t => activeVersion(run(t.dir, ['workers', 'deployments', 'list', '--worker', t.name, '--per-page', '1'], true))
  if (mode !== '--verify') {
    for (const t of targets) run(t.dir, ['deploy', '--prebuilt', '--dry-run'])
    if (mode === '--dry-run') return
  }
  // 两站先全部确认，再按 Studio → 分享站的顺序更新。不能用 --force 覆盖中途发生的更改。
  for (const t of targets) {
    const info = run(t.dir, ['workers', 'get', t.name], true)
    Object.assign(t, existingSite(t.site, info))
    t.version = current(t)
    console.log(t.name, '当前版本', t.version)
  }
  assert(targets[0].account === targets[1].account, '两个 Worker 不属于同一个子域。')
  for (const t of targets) {
    if (mode === '--deploy') {
      assert(current(t) === t.version, '线上版本发生变化，已停止。')
      run(t.dir, ['deploy', '--prebuilt'])
      const next = await confirmRelease(() => {
        const id = current(t)
        assert(id !== t.version, '尚未确认新版本接收流量，请使用 --verify 复核。')
        return id
      }, pause)
      console.log(t.name, '新版本', next)
      await confirmRelease(() => verify(t.dir, t.base), pause)
      assert(current(t) === next, '验收期间线上版本发生变化，已停止。')
    } else {
      await verify(t.dir, t.base)
    }
    console.log(t.base, '首页、脚本、样式、隐私响应头与三种媒体分段均已核对。')
  }
}

async function main(args) {
  assert(args.length <= 1, '一次只能指定一种操作。')
  const src = import.meta.dirname
  const manifest = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'))
  const root = mkdtempSync(join(tmpdir(), 'godyssey-cf-'))
  try {
    for (const site of sites) restoreSite(src, join(root, site), site, manifest[site])
    await publish(root, args[0] ?? '--dry-run')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exitCode = 1 })
}
