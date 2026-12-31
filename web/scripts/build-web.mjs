// 构建并严格白名单校验 Cloudflare 网页分享版（web/dist/share）与纯前端自助工作台（web/dist/studio）：
// - 所有正式图片、字体、视频与 Opus 音轨均与 manifests/assets.json 及 app/demo-art.json 逐字节对齐 SHA-256
// - 为 17 项正式 .ogg 音频确定性转码/缓存无元数据 +faststart AAC-LC (.m4a) 伴生文件，实现 iPhone/macOS Safari 全兼容
// - 强制编译期模块隔离、隐私金丝雀零命中校验、25 MiB 单文件上限检查，以及与 Worker 一致的严格 _headers CSP
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadReleaseTopicMedia } from '../../app/scripts/release-media.mjs'
import { validateShareReportV1 } from '../contracts/share-report.v1.ts'
import { assertNoPrivacyCanaries, projectSyntheticDemoShare } from '../projector/redact.ts'
import { SECURITY_HEADERS } from '../worker/media-range-worker.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const webDir = resolve(here, '..')
const repoRoot = resolve(webDir, '..')
const appDir = join(repoRoot, 'app')
const appRequire = createRequire(join(appDir, 'package.json'))
const { build } = appRequire('esbuild')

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

function loadVerifiedWebMedia() {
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
  const aacCacheDir = join(appDir, '.checks', 'web-aac-cache')
  let oggCount = 0

  for (const [mediaPath, data] of topics) {
    assert(!mediaFiles.has(mediaPath), `Duplicate media path: ${mediaPath}`)
    mediaFiles.set(mediaPath, data)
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

function writeCleanSiteDir(siteDir, files) {
  // Expected: index.html, app.js, app.css, _headers (4) + 36 demo-art + 43 formal topics + 17 .m4a twins = 100
  assert.equal(files.size, 100, `网页站点白名单文件数应为 100，实际为 ${files.size}`)
  assert(files.size <= 20_000, '超出 Cloudflare Workers Static Assets 20,000 文件数上限')
  for (const [name, buf] of files) {
    assert(buf.length > 0, `空文件 ${name}`)
    assert(buf.length <= 25 * 1024 * 1024, `单文件超过 Cloudflare 25 MiB 上限: ${name} (${buf.length} B)`)
  }

  if (existsSync(siteDir)) {
    rmSync(siteDir, { recursive: true, force: true })
  }
  mkdirSync(join(siteDir, 'media'), { recursive: true })
  for (const [name, data] of files) {
    writeFileSync(join(siteDir, name), data)
  }

  // 写后回读目录结构，确认不存在任何白名单外残留文件
  for (const entry of readdirSync(siteDir, { recursive: true, withFileTypes: true })) {
    const rel = (entry.parentPath + '/' + entry.name).replaceAll('\\', '/').slice(siteDir.replaceAll('\\', '/').length + 1)
    assert(
      entry.isDirectory() ? rel === 'media' : entry.isFile() && files.has(rel),
      `${siteDir} 中存在白名单外内容: ${rel}`
    )
  }
}

// 同步输出官方 Cloudflare Build Output Specification v1 (.cloudflare/output/v1/)，支持 `cf deploy --prebuilt` 零构建器开销直发
function writeCloudflareBuildOutputV1(deployDir, workerName, files, workersDev = false) {
  const cfOutRoot = join(deployDir, '.cloudflare', 'output')
  if (existsSync(cfOutRoot)) {
    rmSync(cfOutRoot, { recursive: true, force: true })
  }
  const v1Dir = join(cfOutRoot, 'v1')
  const workerDir = join(v1Dir, 'workers', 'default')
  const bundleDir = join(workerDir, 'bundle')
  const assetsDir = join(workerDir, 'assets')
  mkdirSync(bundleDir, { recursive: true })
  mkdirSync(join(assetsDir, 'media'), { recursive: true })

  const rootConfig = {
    producer: { name: 'godyssey-web-builder', version: '1.0.0' },
    buildContext: { isPreview: false }
  }
  writeFileSync(join(v1Dir, 'config.json'), JSON.stringify(rootConfig, null, 2) + '\n', 'utf8')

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
  writeFileSync(join(workerDir, 'worker.config.json'), JSON.stringify(workerConfig, null, 2) + '\n', 'utf8')

  const workerEntryBytes = readFileSync(join(webDir, 'worker', 'media-range-worker.mjs'))
  writeFileSync(join(bundleDir, 'index.mjs'), workerEntryBytes)

  for (const [name, data] of files) {
    writeFileSync(join(assetsDir, name), data)
  }
}

export async function buildWebSites(options = {}) {
  const target = options.target ?? 'all'
  const outRoot = resolve(options.outDir ?? join(webDir, 'dist'))
  const studioPath = options.studioPath ?? '../studio/'
  const shareHomePath = options.shareHomePath ?? '../share/'
  const { mediaFiles, bladeOpus, bladeAac } = loadVerifiedWebMedia()
  const headersBuf = buildHeadersFile()
  const indexHtmlBuf = readFileSync(join(appDir, 'src', 'index.html'))

  const baseCssPaths = [
    'src/app.css',
    'src/manual/manual.css',
    'src/experience/viewer.css',
    'src/experience/dial.css',
    'src/topics/stage.css',
    'src/topics/stage-fx.css',
    'src/topics/ambient.css',
    'src/topics/duel.css',
    'src/topics/midnight.css',
    'src/insights/insights.css'
  ].map(p => join(appDir, p))
  const webExtraCss = readFileSync(join(webDir, 'src', 'web.css'), 'utf8')

  const outputs = {}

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

    const shareCss = [...baseCssPaths.map(p => readFileSync(p, 'utf8')), webExtraCss].join('\n')
    const shareFiles = new Map(mediaFiles)
    shareFiles.set('index.html', indexHtmlBuf)
    shareFiles.set('app.css', Buffer.from(shareCss, 'utf8'))
    shareFiles.set('app.js', jsBuf)
    shareFiles.set('_headers', headersBuf)

    const shareDir = join(outRoot, 'share')
    writeCleanSiteDir(shareDir, shareFiles)
    writeCloudflareBuildOutputV1(join(webDir, 'deploy', 'share'), 'godyssey-2026-share', shareFiles, options.workersDev)
    const totalBytes = [...shareFiles.values()].reduce((s, b) => s + b.length, 0)
    outputs.share = { dir: shareDir, files: shareFiles.size, bytes: totalBytes }
    console.log(`web-share · ${shareDir} · ${shareFiles.size} 个文件 · ${(totalBytes / 1048576).toFixed(2)} MiB`)
  }

  if (target === 'all' || target === 'studio') {
    const studioBuild = await build({
      absWorkingDir: webDir,
      entryPoints: ['src/studio-entry.tsx'],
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
        __SHARE_HOME_PATH__: JSON.stringify(shareHomePath)
      },
      outfile: 'app.js',
      write: false,
      minify: true,
      metafile: true,
      charset: 'utf8'
    })

    const inputs = Object.keys(studioBuild.metafile.inputs).map(p => p.replaceAll('\\', '/'))
    assert(!inputs.some(p => p.endsWith('annual.synthetic.json') || p.endsWith('example.synthetic.json')),
      '朋友自助工作台严禁内置个人或合成整年快照 JSON')
    assert(!inputs.some(p => p.includes('/tests/') || p.includes('src/review/')), '工作台严禁打入测试或试演模块')
    assert(!inputs.some(p => /desktop-fixtures|assets_review|assets_raw|\.checks|profiles\/|@tauri-apps/.test(p)),
      '工作台检测到禁止依赖输入')

    const jsBuf = Buffer.from(studioBuild.outputFiles[0].contents)
    const jsText = jsBuf.toString('utf8')
    assert(!/__TAURI_INTERNALS__|__archiveHarness/.test(jsText), '工作台产物包含桌面私有内部符号')

    const studioCss = [
      ...baseCssPaths.map(p => readFileSync(p, 'utf8')),
      readFileSync(join(appDir, 'src/manual/archive.css'), 'utf8'),
      readFileSync(join(appDir, 'src/chronicle/chronicle.css'), 'utf8'),
      readFileSync(join(appDir, 'src/share/dialog.css'), 'utf8'),
      readFileSync(join(appDir, 'src/share/exports.css'), 'utf8'),
      webExtraCss
    ].join('\n')
    const studioFiles = new Map(mediaFiles)
    studioFiles.set('index.html', indexHtmlBuf)
    studioFiles.set('app.css', Buffer.from(studioCss, 'utf8'))
    studioFiles.set('app.js', jsBuf)
    studioFiles.set('_headers', headersBuf)

    const studioDir = join(outRoot, 'studio')
    writeCleanSiteDir(studioDir, studioFiles)
    writeCloudflareBuildOutputV1(join(webDir, 'deploy', 'studio'), 'godyssey-2026-studio', studioFiles, options.workersDev)
    const totalBytes = [...studioFiles.values()].reduce((s, b) => s + b.length, 0)
    outputs.studio = { dir: studioDir, files: studioFiles.size, bytes: totalBytes }
    console.log(`web-studio · ${studioDir} · ${studioFiles.size} 个文件 · ${(totalBytes / 1048576).toFixed(2)} MiB`)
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
  }

  const shareReport = shareJsonPath
    ? validateShareReportV1(JSON.parse(readFileSync(shareJsonPath, 'utf8')))
    : undefined
  await buildWebSites({ target, shareReport, studioPath, shareHomePath, outDir })
}
