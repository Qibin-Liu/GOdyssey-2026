// 构建并严格白名单校验 Cloudflare 网页分享版（web/dist/share）与纯前端自助工作台（web/dist/studio）：
// - 所有正式图片、字体、视频与 Opus 音轨均与 manifests/assets.json 及 app/demo-art.json 逐字节对齐 SHA-256
// - 为 17 项正式 .ogg 音频确定性转码/缓存无元数据 +faststart AAC-LC (.m4a) 伴生文件，实现 iPhone/macOS Safari 全兼容
// - 强制编译期模块隔离、隐私金丝雀零命中校验、25 MiB 单文件上限检查，以及与 Worker 一致的严格 _headers CSP
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadReleaseTopicMedia } from '../../app/scripts/release-media.mjs'
import { validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { isSitePath } from '../contracts/site-links.ts'
import { assertNoPrivacyCanaries, projectSyntheticDemoShare } from '../projector/redact.ts'
import { publishWebOutputs } from './site-output.mjs'
import { SECURITY_HEADERS } from '../worker/media-range-worker.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const webDir = resolve(here, '..')
const repoRoot = resolve(webDir, '..')
const appDir = join(repoRoot, 'app')
const appRequire = createRequire(join(appDir, 'package.json'))
const { build } = appRequire('esbuild')

// 保留共享界面的手填和文件解析，排除依赖桌面档案或本机日志的视图。
const browserHost = {
  name: 'browser-host',
  setup(builder) {
    const shared = new Set(['personal.tsx', 'platform-hub.tsx'].map(name => join(appDir, 'src', 'manual', name)))
    builder.onResolve({ filter: /^(?:\.\.\/diagnostics|\.\/(?:profile-tools|archive-view))\.tsx$/ }, args => {
      if (shared.has(args.importer)) return { path: join(webDir, 'src', 'studio-host.ts') }
    })
  }
}

function buildHeadersFile() {
  const lines = ['/*']
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    lines.push(`  ${key}: ${value}`)
  }
  lines.push('')
  return Buffer.from(lines.join('\n'), 'utf8')
}

function ensureAacCompanion(oggName, oggBytes, cacheDir) {
  const sha = createHash('sha256').update(oggBytes).digest('hex')
  const cachedPath = join(cacheDir, `${sha}.m4a`)
  if (existsSync(cachedPath)) {
    const cached = readFileSync(cachedPath)
    if (cached.length > 64) return cached
  }
  mkdirSync(cacheDir, { recursive: true })
  const tmpIn = join(cacheDir, `${sha}.in.ogg`)
  const tmpOut = join(cacheDir, `${sha}.tmp.m4a`)
  writeFileSync(tmpIn, oggBytes)
  const isShortSfx = oggName.includes('-sfx-draw.') || oggName.includes('-sfx-clash.') || oggName.includes('-sfx-drop.')
  const res = spawnSync(
    'ffmpeg',
    [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
      '-i', tmpIn,
      '-vn', '-map_metadata', '-1', '-map_chapters', '-1',
      '-c:a', 'aac',
      '-b:a', isShortSfx ? '192k' : '160k',
      '-ar', '48000',
      '-ac', '2',
      '-movflags', '+faststart',
      tmpOut
    ],
    { encoding: 'utf8', windowsHide: true }
  )
  rmSync(tmpIn, { force: true })
  if (res.status !== 0 || !existsSync(tmpOut)) {
    rmSync(tmpOut, { force: true })
    throw new Error(`ffmpeg failed to transcode Safari AAC companion for ${oggName}: ${res.stderr ?? 'unknown error'}`)
  }
  const m4aBytes = readFileSync(tmpOut)
  writeFileSync(cachedPath, m4aBytes)
  rmSync(tmpOut, { force: true })
  return m4aBytes
}

// 所有网页发行入口都从清单锁定的字节开始，不能扫描已有发布目录或读取玩家资料。
export function loadApprovedMedia() {
  const mediaFiles = new Map()
  const demoArt = JSON.parse(readFileSync(join(appDir, 'demo-art.json'), 'utf8'))
  for (const [name, entry] of Object.entries(demoArt)) {
    assert(/^[a-z0-9-]+\.(webp|woff2)$|^OFL\.txt$/.test(name), `Unexpected demo-art name: ${name}`)
    const data = readFileSync(join(appDir, 'demo-art', name))
    assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256, `SHA-256 mismatch on ${name}`)
    mediaFiles.set('media/' + name, data)
  }

  const topics = loadReleaseTopicMedia(repoRoot)
  assert.equal(topics.size, 43, '正式发行清单应包含 43 项已批准月景与原声资产')
  for (const [mediaPath, data] of topics) {
    assert(!mediaFiles.has(mediaPath), `Duplicate media path: ${mediaPath}`)
    mediaFiles.set(mediaPath, data)
  }
  return mediaFiles
}

function loadVerifiedWebMedia(aacCacheDir = join(appDir, '.checks', 'web-aac-cache')) {
  const mediaFiles = loadApprovedMedia()
  let oggCount = 0
  for (const [mediaPath, data] of [...mediaFiles]) {
    if (mediaPath.endsWith('.ogg')) {
      oggCount++
      const m4aPath = mediaPath.slice(0, -4) + '.m4a'
      const m4aBytes = ensureAacCompanion(mediaPath, data, aacCacheDir)
      mediaFiles.set(m4aPath, m4aBytes)
    }
  }
  assert.equal(oggCount, 17, '应恰好为 17 项 .ogg 音频生成一对一的 .m4a Safari 后备文件')

  const bladeOpus = ['draw', 'clash', 'drop'].map(name =>
    mediaFiles.get(`media/topic-ink-rain-sfx-${name}.ogg`)?.toString('base64') ?? ''
  )
  const bladeAac = ['draw', 'clash', 'drop'].map(name =>
    mediaFiles.get(`media/topic-ink-rain-sfx-${name}.m4a`)?.toString('base64') ?? ''
  )
  assert(bladeOpus.every(Boolean) && bladeAac.every(Boolean), '十月拼刀三段 Opus/AAC 短采样缺失')

  return { mediaFiles, bladeOpus, bladeAac }
}

function checkSiteFiles(files) {
  // Expected: index.html, app.js, app.css, _headers (4) + 36 demo-art + 43 formal topics + 17 .m4a twins = 100
  assert.equal(files.size, 100, `网页站点白名单文件数应为 100，实际为 ${files.size}`)
  assert(files.size <= 20_000, '超出 Cloudflare Workers Static Assets 20,000 文件数上限')
  for (const [name, buf] of files) {
    assert(buf.length > 0, `空文件 ${name}`)
    assert(buf.length <= 25 * 1024 * 1024, `单文件超过 Cloudflare 25 MiB 上限: ${name} (${buf.length} B)`)
  }
}

// Cloudflare Build Output Specification v1，预构建包与静态站只使用同一份已审定的文件。
function cloudflareBuildOutput(workerName, files, workersDev = false) {
  const rootConfig = {
    producer: { name: 'godyssey-web-builder', version: '1.0.0' },
    buildContext: { isPreview: false }
  }

  const workerConfig = {
    name: workerName,
    compatibilityDate: '2026-12-27',
    workersDev: Boolean(workersDev),
    previewUrls: false,
    observability: {
      enabled: true,
      traces: { enabled: true }
    },
    env: {
      ASSETS: { type: 'assets' }
    },
    assets: {
      htmlHandling: 'auto-trailing-slash',
      notFoundHandling: 'none',
      runWorkerFirst: ['/media/*.mp4', '/media/*.m4a', '/media/*.ogg']
    },
    manifest: {
      type: 'complete',
      mainModule: 'index.mjs',
      modules: {
        'index.mjs': { type: 'esm' }
      }
    }
  }
  const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n')
  const worker = 'v1/workers/default/'
  const contents = new Map([
    ['v1/config.json', json(rootConfig)],
    [worker + 'worker.config.json', json(workerConfig)],
    [worker + 'bundle/index.mjs', readFileSync(join(webDir, 'worker', 'media-range-worker.mjs'))]
  ])
  for (const [name, data] of files) contents.set(worker + 'assets/' + name, data)
  return contents
}

export async function buildWebSites(options = {}) {
  return compileSites(options)
}

// 双击版只用合成报告和空白工作台。没有接收用户报告、覆盖站点或发起部署的入口。
export async function buildOfflineBrowser(aacCacheDir) {
  const { fileResources, filePage } = await import('./browser-files.mjs')
  const { share, studio } = await compileSites({ aacCacheDir }, fileResources)
  const contents = new Map([
    ['index.html', filePage(share, 'GOdyssey · 合成年报')],
    ['studio.html', filePage(studio, 'GOdyssey · 离线工作台')]
  ])
  for (const [name, data] of share) {
    if (!name.startsWith('media/')) continue
    assert(data.equals(studio.get(name)), '双击版的两页必须共享同一份正式媒体')
    contents.set(name, data)
  }
  assert.equal(contents.size, 98)
  return contents
}

export function siteStyles(studio) {
  const sources = [
    'src/app.css',
    'src/manual/manual.css',
    'src/experience/viewer.css',
    'src/experience/dial.css',
    'src/topics/stage.css',
    'src/topics/stage-fx.css',
    'src/topics/ambient.css',
    'src/topics/duel.css',
    'src/topics/midnight.css',
    'src/insights/insights.css',
    'src/experience/cinema.css'
  ]
  if (studio) sources.push('src/manual/archive.css', 'src/chronicle/chronicle.css', 'src/chronicle/crest.css',
    'src/manual/memories.css', 'src/share/dialog.css', 'src/share/exports.css')
  return [...sources.map(p => readFileSync(join(appDir, p), 'utf8')),
    readFileSync(join(webDir, 'src', 'web.css'), 'utf8')].join('\n')
}

export async function studioScript({ bladeOpus, bladeAac, plugins = [], define, offline = false, friends = false }) {
  const studioBuild = await build({
    absWorkingDir: webDir,
    plugins: [browserHost, ...plugins],
    entryPoints: [friends ? 'src/friends-entry.tsx' : 'src/studio-entry.tsx'],
    format: 'iife',
    bundle: true,
    target: ['chrome105', 'safari16'],
    jsx: 'automatic',
    jsxImportSource: 'preact',
    nodePaths: [join(appDir, 'node_modules')],
    define: {
      __READ_ONLY_WEB__: 'false',
      __DUEL_OPUS__: JSON.stringify(bladeOpus),
      __DUEL_AAC__: JSON.stringify(bladeAac),
      ...define
    },
    outfile: 'app.js',
    write: false,
    minify: true,
    metafile: true,
    charset: 'utf8'
  })

  const inputs = Object.keys(studioBuild.metafile.inputs).map(p => p.replaceAll('\\', '/'))
  assert.equal(inputs.some(p => p.endsWith('src/offline-links.ts')), offline)
  assert.equal(inputs.includes('offline-browser:moment-images'), offline)
  assert.equal(inputs.some(p => p.endsWith('src/friends-media.ts')), friends)
  assert(inputs.some(p => p.endsWith('src/studio-host.ts')))
  assert(!inputs.some(p => /app\/src\/(?:desktop|diagnostics|local-journal|manual\/(?:profile|profile-tools|archive-view))\.tsx?$/.test(p)),
    '浏览器工作台不允许依赖桌面日志、备份或换机模块')
  assert(!inputs.some(p => p.endsWith('annual.synthetic.json') || p.endsWith('example.synthetic.json')),
    '朋友自助工作台严禁内置个人或合成整年快照 JSON')
  assert(!inputs.some(p => p.includes('/tests/') || p.includes('src/review/')), '工作台严禁打入测试或试演模块')
  assert(!inputs.some(p => /desktop-fixtures|assets_review|assets_raw|\.checks|profiles\/|@tauri-apps/.test(p)),
    '工作台检测到禁止依赖输入')

  const jsBuf = Buffer.from(studioBuild.outputFiles[0].contents)
  const jsText = jsBuf.toString('utf8')
  assert(!/__TAURI_INTERNALS__|__archiveHarness|__GO_LOCAL_DIAGNOSTICS__|GOdyssey-Data|private_profile|private_notebook|manual_apply|platform_steam_key/.test(jsText),
    '工作台产物包含桌面专用标记')
  return jsBuf
}

async function compileSites(options, fileResources) {
  const target = options.target ?? 'all'
  assert(['share', 'studio', 'all'].includes(target), '网页构建目标无效。')
  const standard = join(webDir, 'dist')
  const outRoot = resolve(options.outDir ?? standard)
  const deployRoot = outRoot === standard ? join(webDir, 'deploy') : join(outRoot, 'deploy')
  assert(outRoot !== webDir, '自定义输出不能覆盖默认部署目录。')
  const studioPath = options.studioPath ?? '../studio/'
  const shareHomePath = options.shareHomePath ?? '../share/'
  for (const link of [studioPath, shareHomePath]) {
    assert(isSitePath(link),
      '双站跳转只接受不带查询参数及锚点的相对路径或 HTTPS 地址。')
  }
  const { mediaFiles, bladeOpus, bladeAac } = loadVerifiedWebMedia(options.aacCacheDir)
  const headersBuf = buildHeadersFile()
  const indexHtmlBuf = readFileSync(join(appDir, 'src', 'index.html'))

  const outputs = {}
  const prepared = []
  function prepareSite(name, files) {
    checkSiteFiles(files)
    if (fileResources) {
      outputs[name] = files
      return
    }
    const dir = join(outRoot, name)
    const bytes = [...files.values()].reduce((sum, data) => sum + data.length, 0)
    outputs[name] = { dir, files: files.size, bytes }
    prepared.push({ dir, files }, {
      dir: join(deployRoot, name, '.cloudflare', 'output'),
      files: cloudflareBuildOutput('godyssey-2026-' + name, files, options.workersDev)
    })
  }

  if (target === 'all' || target === 'share') {
    const syntheticFixture = JSON.parse(
      readFileSync(join(repoRoot, 'docs', 'contracts', 'annual.synthetic.json'), 'utf8')
    )
    const rawReport = options.shareReport ?? projectSyntheticDemoShare(syntheticFixture, {
      badgeLabel: '合成演示',
      studioPath
    })
    const checkedReport = validateShareReportV1({
      ...rawReport,
      ...(rawReport.studioPath !== undefined ? { studioPath: rawReport.studioPath } : (studioPath ? { studioPath } : {}))
    })
    const reportJson = JSON.stringify(checkedReport)
    assertNoPrivacyCanaries(reportJson, options.customCanaries)

    const shareBuild = await build({
      absWorkingDir: webDir,
      plugins: fileResources ? [fileResources(mediaFiles)] : [],
      entryPoints: ['src/share-entry.tsx'],
      format: 'iife',
      bundle: true,
      target: ['chrome105', 'safari16'],
      jsx: 'automatic',
      jsxImportSource: 'preact',
      nodePaths: [join(appDir, 'node_modules')],
      define: {
        __READ_ONLY_WEB__: 'true',
        __DUEL_OPUS__: JSON.stringify(bladeOpus),
        __DUEL_AAC__: JSON.stringify(bladeAac),
        __SHARE_REPORT_V1__: reportJson
      },
      outfile: 'app.js',
      write: false,
      minify: true,
      metafile: true,
      charset: 'utf8'
    })

    const inputs = Object.keys(shareBuild.metafile.inputs).map(p => p.replaceAll('\\', '/'))
    assert.equal(inputs.some(p => p.endsWith('src/offline-links.ts')), !!fileResources)
    assert(!inputs.some(p => p.includes('app/src/manual/')), '分享站严禁打入个人档案与导入模块')
    assert(!inputs.some(p => p.includes('studio-client') || p.includes('studio-entry')), '分享站严禁打入工作台模块')
    assert(!inputs.some(p => p.includes('/tests/') || p.includes('src/review/')), '分享站严禁打入测试或试演模块')
    assert(!inputs.some(p => /desktop-fixtures|assets_review|assets_raw|\.checks|profiles\/|@tauri-apps/.test(p)),
      '分享站检测到禁止依赖输入')

    const jsBuf = Buffer.from(shareBuild.outputFiles[0].contents)
    const jsText = jsBuf.toString('utf8')
    assert(
      !/__TAURI_INTERNALS__|local_diagnostics|__GO_LOCAL_DIAGNOSTICS__|manual_apply|platform_apply|platform_preview|manual_restore|__archiveHarness/.test(jsText),
      '分享站产物包含桌面 IPC 或测试钩子'
    )
    assertNoPrivacyCanaries(jsText, options.customCanaries)

    const shareCss = siteStyles(false)
    const shareFiles = new Map(mediaFiles)
    shareFiles.set('index.html', indexHtmlBuf)
    shareFiles.set('app.css', Buffer.from(shareCss, 'utf8'))
    shareFiles.set('app.js', jsBuf)
    shareFiles.set('_headers', headersBuf)

    prepareSite('share', shareFiles)
  }

  if (target === 'all' || target === 'studio') {
    const jsBuf = await studioScript({
      bladeOpus, bladeAac, offline: !!fileResources,
      plugins: fileResources ? [fileResources(mediaFiles)] : [],
      define: { __SHARE_HOME_PATH__: JSON.stringify(shareHomePath) }
    })
    const studioCss = siteStyles(true)
    const studioFiles = new Map(mediaFiles)
    studioFiles.set('index.html', indexHtmlBuf)
    studioFiles.set('app.css', Buffer.from(studioCss, 'utf8'))
    studioFiles.set('app.js', jsBuf)
    studioFiles.set('_headers', headersBuf)

    prepareSite('studio', studioFiles)
  }

  if (fileResources) return outputs
  publishWebOutputs(prepared)
  for (const [name, { dir, files, bytes }] of Object.entries(outputs)) {
    console.log(`web-${name} · ${dir} · ${files} 个文件 · ${(bytes / 1048576).toFixed(2)} MiB`)
  }
  return outputs
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  let target = 'all'
  let shareJsonPath
  let studioPath
  let shareHomePath
  let outDir

  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--target' && args[i + 1]) target = args[++i]
    else if (a === '--share-json' && args[i + 1]) shareJsonPath = resolve(args[++i])
    else if (a === '--studio-path' && args[i + 1]) studioPath = args[++i]
    else if (a === '--share-home-path' && args[i + 1]) shareHomePath = args[++i]
    else if (a === '--out-dir' && args[i + 1]) outDir = resolve(args[++i])
    else throw new Error('未知或不完整的网页构建选项。')
  }

  const shareReport = shareJsonPath
    ? validateShareReportV1(JSON.parse(readFileSync(shareJsonPath, 'utf8')))
    : undefined
  await buildWebSites({ target, shareReport, studioPath, shareHomePath, outDir })
}
