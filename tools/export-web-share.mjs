// 一键导出并构建 Cloudflare 网页分享版（web/dist/share）与自助工作台（web/dist/studio）的本机 CLI：
// 支持三种输入来源：
//   1. --demo（默认）：使用合成演示快照导出并构建
//   2. --from-share-json <file>：使用工作台下载或预生成的 share-report.v1.json 构建
//   3. --snapshot <file> / --manual <file>：对本机导出的 JSON 执行「先裁剪、后重聚合」脱敏投影并构建
// 注意：本脚本仅在本机生成静态构建目录与隐私审计摘要，绝不发起任何联网或部署动作。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALLOWED_PLATFORMS, validateShareReportV1 } from '../web/contracts/share-report.v1.ts'
import {
  assertNoPrivacyCanaries,
  verifiedPersonalShare,
  projectSyntheticDemoShare
} from '../web/projector/redact.ts'
import { buildWebSites } from '../web/scripts/build-web.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..')

function parseArgs(argv) {
  const opts = {
    demo: false,
    fromShareJson: undefined,
    snapshotPath: undefined,
    manualPath: undefined,
    year: undefined,
    badgeLabel: undefined,
    studioPath: '../studio/',
    shareHomePath: '../share/',
    outDir: join(repoRoot, 'web', 'dist'),
    saveJsonPath: undefined,
    months: undefined,
    platforms: undefined,
    excludedTitles: new Set(),
    includePlatformBreakdown: true,
    includeDuration: true,
    includeDays: true,
    includeUnlocks: true,
    includeShares: true,
    workersDev: false
  }

  const seen = new Set()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg !== '--exclude-title' && seen.has(arg)) throw new Error('同一选项重复出现，请核对公开范围。')
    seen.add(arg)
    if (!['--demo', '--no-duration', '--no-days', '--no-unlocks', '--no-shares', '--no-breakdown',
      '--workers-dev', '--help', '-h'].includes(arg) && (!argv[i + 1]?.trim() || argv[i + 1].startsWith('--'))) {
      throw new Error('导出选项缺少参数，请先核对命令。')
    }
    if (arg === '--demo') opts.demo = true
    else if (arg === '--from-share-json' && argv[i + 1]) opts.fromShareJson = resolve(argv[++i])
    else if (arg === '--snapshot' && argv[i + 1]) opts.snapshotPath = resolve(argv[++i])
    else if (arg === '--manual' && argv[i + 1]) opts.manualPath = resolve(argv[++i])
    else if (arg === '--year' && argv[i + 1]) opts.year = argv[++i]
    else if (arg === '--badge' && argv[i + 1]) opts.badgeLabel = argv[++i]
    else if (arg === '--studio-path' && argv[i + 1]) opts.studioPath = argv[++i]
    else if (arg === '--share-home-path' && argv[i + 1]) opts.shareHomePath = argv[++i]
    else if (arg === '--out-dir' && argv[i + 1]) opts.outDir = resolve(argv[++i])
    else if (arg === '--save-json' && argv[i + 1]) opts.saveJsonPath = resolve(argv[++i])
    else if (arg === '--months' && argv[i + 1]) {
      opts.months = new Set(argv[++i].split(',').map(s => s.trim()))
    } else if (arg === '--platforms' && argv[i + 1]) {
      opts.platforms = new Set(argv[++i].split(',').map(s => s.trim()))
    } else if (arg === '--exclude-title' && argv[i + 1]) {
      opts.excludedTitles.add(argv[++i])
    } else if (arg === '--no-duration') opts.includeDuration = false
    else if (arg === '--no-days') opts.includeDays = false
    else if (arg === '--no-unlocks') opts.includeUnlocks = false
    else if (arg === '--no-shares') opts.includeShares = false
    else if (arg === '--no-breakdown') opts.includePlatformBreakdown = false
    else if (arg === '--workers-dev') opts.workersDev = true
    else if (arg === '--help' || arg === '-h') {
      console.log([
        'Usage: node ./tools/export-web-share.mjs [options]',
        '  --demo                         导出合成演示年报并构建 share + studio（默认）',
        '  --from-share-json <path>       已裁剪的 share.v1，只重建站点。更改公开范围请从原报告重新导出',
        '  --snapshot <path>              指定平台快照 JSON 输入',
        '  --manual <path>                指定手填列表 JSON 输入',
        '  --year <YYYY>                  指定目标年份（默认 2026）',
        '  --months <2026-01,2026-02>     仅保留指定月份',
        '  --platforms <steam,psn>        仅保留指定平台，可选 steam、psn、xbox、nintendo',
        '  --no-breakdown                 不公开平台时长分布',
        '  --exclude-title <title>        裁剪隐藏特定游戏标题（可重复传入）',
        '  --badge <label>                右上角徽标文字（默认：年度分享 / 合成演示）',
        '  --studio-path <relpath|https>  分享页「生成我的报告」跳转路径（默认 ../studio/）',
        '  --share-home-path <relpath>    工作台返回分享页路径（默认 ../share/）',
        '  --no-duration                  不公开游玩时长与平台时长分布',
        '  --no-days                      不公开活跃天数',
        '  --no-unlocks                   不公开成就与奖杯计数',
        '  --no-shares                    不公开月度时间占比',
        '  --workers-dev                  允许分配免费 *.workers.dev 默认域名（未买独立域名时使用）',
        '  --out-dir <dir>                指定独立输出目录，预构建文件也将写到该目录下的 deploy/',
        '  --save-json <path>             另存为全新的脱敏 share-report.v1.json，不覆盖已有文件'
      ].join('\n'))
      process.exit(0)
    } else {
      throw new Error('未知导出选项，请使用 --help 核对命令。')
    }
  }
  if ([opts.demo, opts.fromShareJson, opts.snapshotPath || opts.manualPath].filter(Boolean).length > 1) {
    throw new Error('一次只能选择合成演示、已脱敏报告或原始档案中的一种输入。')
  }
  if (opts.fromShareJson && (opts.months || opts.platforms || opts.excludedTitles.size || !opts.includeDuration ||
      !opts.includeDays || !opts.includeUnlocks || !opts.includeShares || !opts.includePlatformBreakdown)) {
    throw new Error('已脱敏 JSON 无法按原始证据再次裁剪。请在桌面版或 Studio 重新选择公开范围并导出。')
  }
  if (opts.platforms && [...opts.platforms].some(p => !ALLOWED_PLATFORMS.has(p))) {
    throw new Error('平台范围无效，请使用 steam、psn、nintendo 或 xbox。')
  }
  if (opts.year && !/^(?!0000)\d{4}$/.test(opts.year)) throw new Error('导出年份无效。')
  if (opts.months && [...opts.months].some(m => !/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || m.slice(0, 4) !== (opts.year ?? '2026'))) {
    throw new Error('月份范围无效，请仅指定所选年份中的月份。')
  }
  return opts
}

const opts = parseArgs(process.argv.slice(2))
const customCanaries = []
const selection = {
  year: opts.year ?? '2026',
  studioPath: opts.studioPath,
  includedMonths: opts.months,
  includedPlatforms: opts.platforms,
  excludedTitles: opts.excludedTitles.size > 0 ? opts.excludedTitles : undefined,
  includeDuration: opts.includeDuration,
  includeDays: opts.includeDays,
  includeUnlocks: opts.includeUnlocks,
  includeShares: opts.includeShares,
  includePlatformBreakdown: opts.includePlatformBreakdown
}
for (const title of opts.excludedTitles) {
  if (title.trim().length >= 2) customCanaries.push(title.trim())
}
let report

if (opts.fromShareJson) {
  const parsed = JSON.parse(readFileSync(opts.fromShareJson, 'utf8'))
  if (opts.year && opts.year !== parsed.year) throw new Error('选定年份与已脱敏报告不符。')
  report = validateShareReportV1({
    ...parsed,
    ...(opts.badgeLabel ? { badgeLabel: opts.badgeLabel } : {}),
    ...(opts.studioPath ? { studioPath: opts.studioPath } : {})
  })
} else if (opts.snapshotPath || opts.manualPath) {
  const snapshot = opts.snapshotPath
    ? JSON.parse(readFileSync(opts.snapshotPath, 'utf8'))
    : undefined
  const list = opts.manualPath
    ? JSON.parse(readFileSync(opts.manualPath, 'utf8'))
    : undefined
  for (const e of list?.entries ?? []) {
    if (e.note && e.note.trim().length >= 4) customCanaries.push(e.note.trim())
  }
  report = verifiedPersonalShare({ list, snapshot }, {
    ...selection, badgeLabel: opts.badgeLabel ?? `${selection.year} 年度分享`
  })
} else {
  const fixture = JSON.parse(
    readFileSync(join(repoRoot, 'docs', 'contracts', 'annual.synthetic.json'), 'utf8')
  )
  report = projectSyntheticDemoShare(fixture, {
    ...selection, badgeLabel: opts.badgeLabel ?? '合成演示'
  })
}

const serialized = JSON.stringify(report, null, 2) + '\n'
assertNoPrivacyCanaries(serialized, customCanaries)

if (opts.saveJsonPath) {
  mkdirSync(dirname(opts.saveJsonPath), { recursive: true })
  writeFileSync(opts.saveJsonPath, serialized, { encoding: 'utf8', flag: 'wx' })
  console.log(`saved share.v1 json · ${opts.saveJsonPath}`)
}

const built = await buildWebSites({
  target: 'all',
  outDir: opts.outDir,
  shareReport: report,
  studioPath: opts.studioPath,
  shareHomePath: opts.shareHomePath,
  workersDev: opts.workersDev,
  customCanaries
})

console.log(
  `导出完成 · ${report.year} 年 (${report.months.length} 个月, ${report.footprintCount} 款作品) · ` +
  `share=${built.share?.files ?? 0} files, studio=${built.studio?.files ?? 0} files · 隐私金丝雀审计 PASS`
)
