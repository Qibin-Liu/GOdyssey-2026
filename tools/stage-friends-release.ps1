#requires -Version 7.5
# 从正式资产和内置合成数据制作可转发的 ZIP。只读取本轮生成且通过断网验收的两个成品。
[CmdletBinding()]
param(
    [ValidatePattern('\AGOdyssey-2026-Friends(?:-[A-Za-z0-9]{1,20})?\z')]
    [string] $Name = 'GOdyssey-2026-Friends',
    [switch] $Memory
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$root = Split-Path -Parent $PSScriptRoot
$checks = Join-Path $root 'app/.checks'
$null = [IO.Directory]::CreateDirectory($checks)
if ((Get-Item -Force -LiteralPath $checks).LinkType) { throw '输出目录不能是链接。' }
if ($env:PWDEBUG) { throw '请退出调试模式后再进行静默验收。' }
$folder = Join-Path $checks $Name
$zip = $folder + '.zip'
if ((Test-Path -LiteralPath $folder) -or (Test-Path -LiteralPath $zip)) {
    throw '目标文件夹或 ZIP 已存在。请另选全新发行名，已有文件会保留。'
}
$null = New-Item -ItemType Directory -Path $folder
$html = 'GOdyssey-2026.html'
$movie = 'GOdyssey-2026-Demo.mp4'
$page = Join-Path $folder $html
$clip = Join-Path $folder $movie
$testArgs = @($page, '--video', '--sample', $clip)
if ($Memory) { $testArgs += '--memory' }
Push-Location $root
try {
    node web/scripts/prepare-friends.mjs $page
    node web/scripts/check-friends.mjs @testArgs
} finally { Pop-Location }

$guide = @(
    'GOdyssey 2026 · 游戏年鉴'
    ''
    '先看 30 秒'
    "直接播放 $movie 。视频静音，画面来自工作台里的虚构示例。"
    ''
    '翻看十二个月'
    "请先解压，再用新版桌面 Chrome 或 Edge 打开 $html 。无需安装、登录或联网。"
    '首页是虚构玩家的一年。点击月份进入，按 Esc 返回。音符按钮控制配乐，默认静音。'
    '聊天窗口可能只能预览文件。若设备限制本机网页，请改用视频或其他设备，不用放宽浏览器设置。'
    ''
    '做自己的年报'
    '1. 点「生成我的报告」。可以手动补录一款游戏，或通过「平台与导入」导入本机文件。'
    '2. 只想试一下，可以先点「载入虚构示例」，再点「导出脱敏分享」。'
    '3. 先在「范围与年鉴」核对公开内容，再到「精选瞬间」选一至三个月。精选默认不显示作品名。'
    '4. 保存竖图，或点「30 秒回放」。支持的设备可点「生成 MP4」→「保存 MP4」。勾选「精简动效」能减小视频。'
    '5. 若没有视频选项，可保存单文件 HTML 回放。发送前请打开成品，确认只含想公开的内容。'
    ''
    '把进度留给自己'
    '本页不自动保存。离开前点「保存工程」→「下载私人工程」，以后从「打开工程」继续。'
    '私人工程未经加密，可能包含日期、备注和手记。请单独保管，切勿公开。'
    '分享应用请发原始 ZIP 或原始 HTML。展示个人报告请只发核对过的公开导出文件。'
    '字体许可内嵌于网页。SHA256SUMS.txt 可用于检查包内文件。'
    ''
) -join [Environment]::NewLine

function Get-FriendsHash([byte[]]$Bytes) {
    [Convert]::ToHexStringLower([Security.Cryptography.SHA256]::HashData($Bytes))
}
$items = [ordered]@{}
foreach ($file in $html, $movie) {
    $source = Get-Item -LiteralPath (Join-Path $folder $file)
    if ($source.LinkType -or $source.PSIsContainer -or $source.Length -lt 1024 -or $source.Length -gt 25MB) {
        throw '输出文件不符合发行条件。'
    }
    $items[$file] = [IO.File]::ReadAllBytes($source.FullName)
}
$items['README.txt'] = [Text.Encoding]::UTF8.GetBytes([char]0xfeff + $guide)
$lines = foreach ($file in $items.Keys) { (Get-FriendsHash $items[$file]) + '  ' + $file }
$items['SHA256SUMS.txt'] = [Text.Encoding]::ASCII.GetBytes(($lines -join [char]10) + [char]10)
foreach ($file in 'README.txt','SHA256SUMS.txt') {
    $stream = [IO.File]::Open((Join-Path $folder $file), [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    try { $stream.Write($items[$file]) } finally { $stream.Dispose() }
}

# 只打包明列的四个文件，临时包回读通过后才移到最终路径。
$staged = Join-Path $folder 'release.tmp'
$pack = [IO.Compression.ZipFile]::Open($staged, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $items.Keys) {
        $entry = $pack.CreateEntry($file)
        $entry.LastWriteTime = [DateTimeOffset]::new(2026, 12, 31, 0, 0, 0, [TimeSpan]::Zero)
        $stream = $entry.Open()
        try { $stream.Write($items[$file]) } finally { $stream.Dispose() }
    }
} finally { $pack.Dispose() }
$pack = [IO.Compression.ZipFile]::OpenRead($staged)
try {
    if ($pack.Entries.Count -ne $items.Count) { throw 'ZIP 文件数不符。' }
    foreach ($file in $items.Keys) {
        $entry = $pack.GetEntry($file)
        if (!$entry -or $entry.Length -ne $items[$file].Length) { throw "ZIP 缺少文件或长度不符 $file" }
        $stream = $entry.Open()
        try { $digest = [Convert]::ToHexStringLower([Security.Cryptography.SHA256]::HashData($stream)) }
        finally { $stream.Dispose() }
        if ($digest -ne (Get-FriendsHash $items[$file])) { throw "ZIP 校验失败 $file" }
    }
} finally { $pack.Dispose() }
[IO.File]::Move($staged, $zip)
$sum = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Output ($sum + '  ' + $Name + '.zip')
