#requires -Version 7.5
# 在本机使用合成数据。无原生窗口、无用户浏览器、无安装或联网回退。
[CmdletBinding()]
param([switch] $UI, [switch] $Backend, [switch] $ReleaseUI, [switch] $Journey, [switch] $Movie)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($Movie -and -not ($UI -or $ReleaseUI)) { throw '-Movie 需要同时选择 -UI 或 -ReleaseUI。' }
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'app'

function Invoke-QuietBrowserChecks {
    # 独立构建目录防止并行开发者的 dist、preview 和测试结果被覆盖。
    $checks = Join-Path $app '.checks'
    $null = [IO.Directory]::CreateDirectory($checks)
    if ((Get-Item -LiteralPath $checks -Force).LinkType) { throw '测试目录不能是链接。' }
    $work = Join-Path $checks ('quiet-' + [guid]::NewGuid().ToString('N'))
    $scratch = Join-Path $work 'app'
    $suites = @()
    if ($UI) { $suites += 'ui', 'portal', 'manual', 'monthly', 'backup', 'topics', 'listening', 'sound-response', 'platforms', 'chronicle', 'memories', 'moments', 'almanac', 'cinema', 'connect', 'a11y' }
    if ($Journey) { $suites += 'journey' }
    if ($ReleaseUI) { $suites += 'release-ui' }
    $saved = @{}
    $null = New-Item -ItemType Directory -Path $work
    try {
        foreach ($key in 'PWDEBUG', 'BROWSER_CHANNEL', 'GODYSSEY_NATIVE_TEST_SESSION') {
            $saved[$key] = [Environment]::GetEnvironmentVariable($key)
            [Environment]::SetEnvironmentVariable($key, $null)
        }
        # 布局矩阵复用 topics 已打开的离线页面，不单独启动浏览器。
        $files = @('app/tsconfig.json','app/package.json','app/demo-art.json','app/scripts/build.mjs',
            'web/contracts/share-report.v1.ts','web/contracts/site-links.ts','web/projector/redact.ts',
            'app/scripts/release-media.mjs','app/scripts/check-topic-layout.mjs',
            'app/scripts/quiet-edge.mjs','app/scripts/check-reader-layout.mjs','app/scripts/check-reader-actions.mjs',
            'app/scripts/check-annual.mjs','app/scripts/check-share-downloads.mjs','app/scripts/duel-meter.mjs','docs/contracts/annual.synthetic.json',
            'app/scripts/a11y-dom-auditor.mjs','app/scripts/a11y-dom-auditor.d.mts','manifests/assets.json',
            'docs/contracts/example.synthetic.json','docs/backend/manual-backup-fixtures.json',
            'docs/platforms/fixtures/adversarial-evidence-vectors.synthetic.json')
        if ($UI -or $Movie) { $files += 'app/scripts/check-movie.mjs' }
        if ($UI) {
            # 精选回放在浏览器工作台和桌面共用公开投影。只带走所需的源码和静态策略。
            $files += 'web/worker/media-range-worker.mjs', 'web/src/web.css'
            $files += Get-ChildItem -LiteralPath (Join-Path $root 'web/src') -Filter 'studio-*.ts' -File |
                ForEach-Object { [IO.Path]::GetRelativePath($root, $_.FullName) }
        }
        if ($Journey) {
            # 独立的开发测试例程，自建和销毁临时档案，只允许合成 IPC。不要复制应用或个人档案。
            $driver = 'target/debug/examples/synthetic_journey'
            if ($IsWindows) { $driver += '.exe' }
            $built = @(cargo build --frozen --quiet --jobs 2 -p godyssey-desktop --example synthetic_journey --message-format=json-render-diagnostics |
                ConvertFrom-Json | Where-Object { $_.reason -eq 'compiler-artifact' -and $_.target.name -eq 'synthetic_journey' -and $_.executable })
            # Cargo 通常会为带散列的产物创建硬链接。只复制该次构建明确返回的可执行文件。
            if ($built.Count -ne 1) { throw '合成驱动构建结果不唯一。' }
            $artifact = Get-Item -LiteralPath $built[0].executable
            if ($artifact.FullName -ne [IO.Path]::GetFullPath((Join-Path $root $driver)) -or
                ($artifact.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '合成驱动输出路径异常。' }
            $copy = Join-Path $work $driver
            $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $copy))
            [IO.File]::Copy($artifact.FullName, $copy)
        }
        if ($Journey -or $ReleaseUI -or $UI) { $files += 'app/src-tauri/tauri.conf.json' }
        if ($ReleaseUI) {
            # 只复制刚构建的主程序用于比对，不启动它，也不访问同目录下任何数据。Cargo 发行产物同样为 deps/ 硬链接，仅禁止重解析点。
            $relExe = 'app/src-tauri/target/release/godyssey-demo.exe'
            $exeItem = Get-Item -LiteralPath (Join-Path $root $relExe) -Force
            if ($exeItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '发行可执行文件不能是重解析点。' }
            $exeDest = Join-Path $work $relExe
            $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $exeDest))
            [IO.File]::Copy($exeItem.FullName, $exeDest)
            $files += 'app/scripts/check-outputs.mjs','app/scripts/release-executable.mjs',
                'app/src-tauri/gen/schemas/acl-manifests.json', 'app/src-tauri/review/tauri.conf.json'
        }
        foreach ($suite in $suites) { $files += "app/scripts/check-$suite.mjs" }
        foreach ($dir in 'app/src','app/tests','app/demo-art') {
            $files += Get-ChildItem -LiteralPath (Join-Path $root $dir) -Recurse -File |
                Where-Object { $_.Extension -in '.ts','.tsx','.html','.css','.woff2','.webp' -or $_.Name -eq 'OFL.txt' } |
                ForEach-Object { [IO.Path]::GetRelativePath($root, $_.FullName) }
        }
        # 只复制正式媒体清单内已核对的图像与音视频。
        $files += node --input-type=module --eval '
            import { readReleaseTopicManifest } from "./app/scripts/release-media.mjs"
            for (const entry of readReleaseTopicManifest(process.cwd())) console.log(entry.src)
        '
        foreach ($relative in $files) {
            $source = Get-Item -LiteralPath (Join-Path $root $relative)
            if ($source.LinkType) { throw '测试输入不能是链接。' }
            $target = Join-Path $work $relative
            $null = [IO.Directory]::CreateDirectory((Split-Path -Parent $target))
            [IO.File]::Copy($source.FullName, $target)
        }
        Push-Location -LiteralPath $scratch
        try {
            node scripts/build.mjs desktop
            if ($UI) { foreach ($kind in 'preview','manual-test') { node scripts/build.mjs $kind } }
            if ($ReleaseUI) {
                if (-not $UI) { node scripts/build.mjs preview }
                node scripts/check-outputs.mjs --release
            }
            foreach ($suite in $suites) {
                $script = "scripts/check-$suite.mjs"
                $body = Get-Content -LiteralPath $script -Raw
                if ($body -notmatch 'headless\s*:\s*true' -or $body -notmatch 'offline\s*:\s*true' -or
                    $body -notmatch '--mute-audio' -or $body -match 'launchPersistentContext|\.pause\(') {
                    throw "$script 未满足无头、断网、静音及临时配置要求，停止检查。"
                }
                if ($Movie -and $suite -in 'moments','release-ui') { node $script --video }
                else { node $script }
            }
        } finally { Pop-Location }
    } finally {
        foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
        $target = Get-Item -LiteralPath $work -Force
        if ($target.Parent.FullName -ne $checks -or $target.Name -notmatch '^quiet-[a-f0-9]{32}$' -or
            $target.LinkType -or (Get-Item -LiteralPath $checks -Force).LinkType) {
            throw '临时目录发生变化，已停止清理。'
        }
        Remove-Item -LiteralPath $target.FullName -Force -Recurse
    }
}

Push-Location -LiteralPath $root
try {
    & ./docs/contracts/check.ps1
    node ./tools/generate-annual.mjs
    node --test docs/platforms/check.synthetic.mjs
    node --test tools/summarize-diagnostics.test.mjs
    node --test tools/asset-pipeline/verify-psn-xlsx-local.test.mjs
    Push-Location -LiteralPath $app
    try {
        node node_modules/typescript/bin/tsc --noEmit
        node --test --test-concurrency=2 'tests/*.test.ts'
    } finally { Pop-Location }
    if ($Backend) { cargo test --workspace --frozen --quiet --jobs 2 -- --test-threads=2 }
    if ($UI -or $ReleaseUI -or $Journey) { Invoke-QuietBrowserChecks }
    Write-Output "后台检查通过。无头界面 $($UI.IsPresent)，Rust $($Backend.IsPresent)，合成档案联调 $($Journey.IsPresent)，发行版前端 $($ReleaseUI.IsPresent)。未启动原生窗口。"
} finally { Pop-Location }
