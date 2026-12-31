# 静默验证 Cloudflare 网页分享版（web/dist/share）与自助工作台（web/dist/studio）全链路：
# 1. TypeScript 严格类型检查（web/tsconfig.json）
# 2. 脱敏投影器、反差额推理、Worker 206 Range 与纯内存工作台单元测试
# 3. cloudflare.config.ts 生产安全基线校验（零 wrangler.* 文件、workersDev: false、previewUrls: false、Observability 开启）
# 4. 构建双站点静态产物并运行无头静音 Edge 双站离线端到端验收
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

Push-Location $repoRoot
try {
  Write-Host '[1/5] Checking Cloudflare cf configuration invariants...'
  $wranglerFiles = Get-ChildItem -Path $repoRoot -Recurse -File -Include 'wrangler.toml','wrangler.json','wrangler.jsonc' -ErrorAction SilentlyContinue
  if ($wranglerFiles) {
    throw "Detected forbidden Wrangler config files in cf-managed project: $($wranglerFiles.FullName -join ', ')"
  }
  foreach ($cfgPath in @(
    (Join-Path $repoRoot 'web/deploy/share/cloudflare.config.ts'),
    (Join-Path $repoRoot 'web/deploy/studio/cloudflare.config.ts')
  )) {
    if (-not (Test-Path -LiteralPath $cfgPath)) {
      throw "Missing Cloudflare config: $cfgPath"
    }
    $cfgText = Get-Content -LiteralPath $cfgPath -Raw
    foreach ($needle in @("from 'cf/config'", 'workersDev: false', 'previewUrls: false', 'enabled: true', 'traces:')) {
      if (-not $cfgText.Contains($needle)) {
        throw "Cloudflare config $cfgPath missing required setting: $needle"
      }
    }
  }

  Write-Host '[2/5] Running web TypeScript strict type-check...'
  & node (Join-Path $repoRoot 'app/node_modules/typescript/bin/tsc') -p (Join-Path $repoRoot 'web/tsconfig.json') --noEmit
  if ($LASTEXITCODE -ne 0) { throw 'web tsc --noEmit failed' }

  Write-Host '[3/5] Running web privacy projector, Worker Range & Studio unit tests...'
  & node --test --test-concurrency=1 'web/tests/*.test.ts' 'web/tests/*.test.mjs'
  if ($LASTEXITCODE -ne 0) { throw 'web unit tests failed' }

  Write-Host '[4/5] Building web/dist/share and web/dist/studio (--demo)...'
  & node (Join-Path $repoRoot 'tools/export-web-share.mjs') --demo
  if ($LASTEXITCODE -ne 0) { throw 'export-web-share.mjs --demo failed' }

  Write-Host '[5/5] Running headless silent Edge dual-site offline verification...'
  & node (Join-Path $repoRoot 'web/scripts/check-web-sites.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'check-web-sites.mjs failed' }

  if (Get-Command cf -ErrorAction SilentlyContinue) {
    Write-Host '[Bonus] Verifying cf deploy --prebuilt --dry-run on studio & share...'
    foreach ($sub in @('web/deploy/studio', 'web/deploy/share')) {
      Push-Location (Join-Path $repoRoot $sub)
      try {
        & cf deploy --prebuilt --dry-run
        if ($LASTEXITCODE -ne 0) { throw "cf deploy --prebuilt --dry-run failed in $sub" }
      } finally {
        Pop-Location
      }
    }
  }

  Write-Host 'Cloudflare web dual-site silent verification PASSED.'
} finally {
  Pop-Location
}
