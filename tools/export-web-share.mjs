// 一键导出并构建 Cloudflare 网页分享版（web/dist/share）与自助工作台（web/dist/studio）的本机 CLI：
// 支持三种输入来源：
//   1. --demo（默认）：使用合成演示快照导出并构建
//   2. --from-share-json <file>：使用工作台下载或预生成的 share-report.v1.json 构建
//   3. --snapshot <file> / --manual <file>：对本机导出的 JSON 执行「先裁剪、后重聚合」脱敏投影并构建
// 注意：本脚本仅在本机生成静态构建目录与隐私审计摘要，绝不发起任何联网或部署动作。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateShareReportV1 } from '../web/contracts/share-report.v1.ts'
import {
  assertNoPrivacyCanaries,
  projectShareReport,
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
    year: '2026',
    badgeLabel: undefined,
    studioPath: '../studio/',
    shareHomePath: '../share/',
    outDir: join(repoRoot, 'web', 'dist'),
    saveJsonPath: undefined,
    months: undefined,
    excludedTitles: new Set(),
    includeDuration: true,
    includeDays: true,
    includeUnlocks: true,
    includeShares: true,
    workersDev: false
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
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
      opts.months = new Set(argv[++i].split(',').map(s => s.trim()).filter(Boolean))
    } else if (arg === '--exclude-title' && argv[i + 1]) {
      opts.excludedTitles.add(argv[++i])
    } else if (arg === '--no-duration') opts.includeDuration = false
    else if (arg === '--no-days') opts.includeDays = false
    else if (arg === '--no-unlocks') opts.includeUnlocks = false
    else if (arg === '--no-shares') opts.includeShares = false
    else if (arg === '--workers-dev') opts.workersDev = true
    else if (arg === '--help' || arg === '-h') {
      console.log([
        'Usage: node ./tools/export-web-share.mjs [options]',
        '  --demo                         导出合成演示年报并构建 share + studio（默认）',
        '  --from-share-json <path>       从已导出的 share-report.v1.json 构建 share + studio',
        '  --snapshot <path>              指定平台快照 JSON 输入',
        '  --manual <path>                指定手填列表 JSON 输入',
        '  --year <YYYY>                  指定目标年份（默认 2026）',
        '  --months <2026-01,2026-02>     仅保留指定月份',
        '  --exclude-title <title>        裁剪隐藏特定游戏标题（可重复传入）',
        '  --badge <label>                右上角徽标文字（默认：年度分享 / 合成演示）',
        '  --studio-path <relpath|https>  分享页「生成我的报告」跳转路径（默认 ../studio/）',
        '  --share-home-path <relpath>    工作台返回分享页路径（默认 ../share/）',
        '  --no-duration                  不公开游玩时长与平台时长分布',
        '  --no-days                      不公开活跃天数',
        '  --no-unlocks                   不公开成就与奖杯计数',
        '  --no-shares                    不公开月度时间占比',
        '  --workers-dev                  允许分配免费 *.workers.dev 默认域名（未买独立域名时使用）',
        '  --save-json <path>             额外保存生成的脱敏 share-report.v1.json'
      ].join('\n'))
      process.exit(0)
    } else {
      throw new Error(`未知参数: ${arg}`)
    }
  }
  return opts
}

const opts = parseArgs(process.argv.slice(2))
const customCanaries = []
let report

if (opts.fromShareJson) {
  const parsed = JSON.parse(readFileSync(opts.fromShareJson, 'utf8'))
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
  for (const title of opts.excludedTitles) {
    if (title.trim().length >= 2) customCanaries.push(title.trim())
  }
  report = projectShareReport(
    { list, snapshot, mode: 'personal' },
    {
      year: opts.year,
      badgeLabel: opts.badgeLabel ?? `${opts.year} 年度分享`,
      studioPath: opts.studioPath,
      includedMonths: opts.months,
      excludedTitles: opts.excludedTitles.size > 0 ? opts.excludedTitles : undefined,
      includeDuration: opts.includeDuration,
      includeDays: opts.includeDays,
      includeUnlocks: opts.includeUnlocks,
      includeShares: opts.includeShares
    }
  )
} else {
  const fixture = JSON.parse(
    readFileSync(join(repoRoot, 'docs', 'contracts', 'annual.synthetic.json'), 'utf8')
  )
  for (const title of opts.excludedTitles) {
    if (title.trim().length >= 2) customCanaries.push(title.trim())
  }
  report = projectSyntheticDemoShare(fixture, {
    year: opts.year,
    badgeLabel: opts.badgeLabel ?? '合成演示',
    studioPath: opts.studioPath,
    includedMonths: opts.months,
    excludedTitles: opts.excludedTitles.size > 0 ? opts.excludedTitles : undefined,
    includeDuration: opts.includeDuration,
    includeDays: opts.includeDays,
    includeUnlocks: opts.includeUnlocks,
    includeShares: opts.includeShares
  })
}

const serialized = JSON.stringify(report, null, 2) + '\n'
assertNoPrivacyCanaries(serialized, customCanaries)

if (opts.saveJsonPath) {
  mkdirSync(dirname(opts.saveJsonPath), { recursive: true })
  writeFileSync(opts.saveJsonPath, serialized, 'utf8')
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
