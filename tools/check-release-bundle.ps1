#requires -Version 7.5
<#
.SYNOPSIS
GOdyssey Windows 候选包净机白名单体检工具（离线只读）。

.DESCRIPTION
针对任意待发行的 Windows 构建候选目录执行离线体检，拦截：
- .sqlite3* / 数据库与本机手填备份残留
- profiles/ 玩家档案目录与本机维护/体验工具残留
- .env* / 私钥证书 / 凭据文件
- 疑似密钥、令牌、Cookie 与私钥文本（输出自动脱敏）
- 未拉取的 Git LFS 指针文件（version https://git-lfs.github.com/spec/v1）
- assets_raw/、assets_review/、.checks/ 目录残留
- src/review/ 审阅模块、试演资源与测试夹具残留
- 非白名单扩展名及开发/构建/调试残留（.git、node_modules、target、*.pdb、*.log 等）
- 独立 manifests/assets.json 清单结构与资产哈希不一致
- 媒体体积超过 150 MiB 软预算或候选包总体积超限

.PARAMETER VerifyWindowsRuntime
在净机白名单检查中核对 x64 图形程序和所需的 WebView2Loader.dll，只读文件，不运行 EXE。

.EXAMPLE
pwsh -NoProfile -File ./tools/check-release-bundle.ps1 -BundleDir ./dist-candidate -VerifyWindowsRuntime

.EXAMPLE
pwsh -NoProfile -File ./tools/check-release-bundle.ps1 ./dist-candidate -MaxMediaBytes 157286400 -MaxTotalBytes 262144000 -Json
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string] $BundleDir,

    [ValidateRange(1, 10737418240)]
    [int64] $MaxMediaBytes = 157286400, # 150 MiB

    [ValidateRange(1, 10737418240)]
    [int64] $MaxTotalBytes = 262144000, # 250 MiB

    [switch] $Json,

    [string] $ReportPath,

    [switch] $VerifyWindowsRuntime
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$LfsPointerHeader = 'version https://git-lfs.github.com/spec/v1'
$SqliteHeaderBytes = [System.Text.Encoding]::ASCII.GetBytes("SQLite format 3`0")

# Windows 净机发行白名单扩展名（不含开发源码、调试符号、压缩包及原片格式）
$AllowedExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]@(
        '.exe', '.dll', '.msi', '.ico',
        '.html', '.js', '.css', '.json', '.svg', '.woff2',
        '.webp', '.mp4', '.ogg', '.txt'
    ),
    [System.StringComparer]::OrdinalIgnoreCase
)

$AllowedExtensionlessNames = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]@('LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES'),
    [System.StringComparer]::OrdinalIgnoreCase
)

$MediaExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]@('.webp', '.mp4', '.ogg', '.webm', '.mp3', '.wav', '.flac', '.opus', '.png', '.jpg', '.jpeg'),
    [System.StringComparer]::OrdinalIgnoreCase
)

$TextScanExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]@(
        '.js', '.mjs', '.cjs', '.ts', '.tsx', '.html', '.htm', '.css', '.json',
        '.txt', '.md', '.xml', '.toml', '.yaml', '.yml', '.ini', '.cfg', '.conf',
        '.svg', '.env', '.ps1', '.sh', '.bat', '.cmd', '.py', '.rs'
    ),
    [System.StringComparer]::OrdinalIgnoreCase
)

$BinaryScanExtensions = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]@('.exe', '.dll'),
    [System.StringComparer]::OrdinalIgnoreCase
)

$ForbiddenDevDirNames = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]@('.git', 'node_modules', 'target', '.vscode', '.idea', 'tools', 'tests', '__pycache__'),
    [System.StringComparer]::OrdinalIgnoreCase
)

# 文本疑似密钥规则（匹配后仅报告规则名与路径，严禁打印明文密钥）
$SecretPatterns = @(
    @{ Name = 'PRIVATE_KEY_BLOCK'; Pattern = '-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----' }
    @{ Name = 'GOOGLE_API_KEY'; Pattern = '\bAIza[0-9A-Za-z_-]{35}\b' }
    @{ Name = 'SK_API_KEY'; Pattern = '\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b' }
    @{ Name = 'GITHUB_TOKEN'; Pattern = '\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b' }
    @{ Name = 'AWS_ACCESS_KEY'; Pattern = '\b(?:AKIA|ASIA)[0-9A-Z]{16}\b' }
    @{ Name = 'STEAM_WEB_API_KEY'; Pattern = '(?i)\b(?:STEAM_API_KEY|STEAM_WEB_API_KEY|steamApiKey|steam_api_key|webApiKey|web_api_key)\b\s*[:=]\s*["'']?[0-9A-Fa-f]{32}["'']?' }
    @{ Name = 'PLATFORM_SESSION_CREDENTIAL'; Pattern = '(?i)\b(?:PSN_NPSSO|NPSSO|steamLoginSecure|steamRememberLogin)\b\s*[:=]\s*["'']?[A-Za-z0-9._%+-]{16,}["'']?' }
    @{ Name = 'GENERIC_SECRET_ASSIGNMENT'; Pattern = '(?i)\b(?:GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|API_SECRET|CLIENT_SECRET|ACCESS_TOKEN|REFRESH_TOKEN|BEARER_TOKEN|PRIVATE_KEY|SECRET_KEY|API_KEY)\b\s*[:=]\s*["'']?[A-Za-z0-9/+_.-]{16,}["'']?' }
    @{ Name = 'AUTH_BEARER_LITERAL'; Pattern = '(?i)\bAuthorization\s*:\s*Bearer\s+[A-Za-z0-9._-]{20,}' }
)

$BinarySecretMarkers = @(
    '-----BEGIN PRIVATE KEY-----',
    '-----BEGIN RSA PRIVATE KEY-----',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'AIzaSy',
    'ghp_',
    'github_pat_',
    'sk-proj-',
    'sk-ant-'
)

# 审阅模块与测试夹具残留标记（与 app/scripts/check-outputs.mjs 对齐）
$ReviewContentMarkers = @(
    'src/review/',
    'src\review\',
    'review/preview.js',
    'review/sound.js',
    'review/drawing.js',
    'localReview',
    'inkDrawing',
    'ink-rain.hero.v',
    '墨雨试演',
    'B-plate.webp',
    'rain-loop.mp4',
    'fixture-only',
    'isolated-test-data',
    'backup-fixture-only',
    '__archiveHarness',
    '__steamSample',
    '__newDevice',
    'SYNTHETIC_PRIVATE_',
    '合成手记 · 月台旁的萤火',
    'manual-backup-fixtures.json'
)

$RawReviewPathContentMarkers = @(
    'assets_raw/',
    'assets_raw\',
    'assets_review/',
    'assets_review\'
)

function Format-MiB([int64] $Bytes) {
    return ('{0:N2} MiB' -f ($Bytes / 1048576.0))
}

function Test-BinaryLatin1ContainsMarker([string] $Latin1Haystack, [string] $Marker) {
    $utf8Needle = [System.Text.Encoding]::Latin1.GetString([System.Text.Encoding]::UTF8.GetBytes($Marker))
    if ($Latin1Haystack.IndexOf($utf8Needle, [System.StringComparison]::Ordinal) -ge 0) { return $true }
    $utf16Needle = [System.Text.Encoding]::Latin1.GetString([System.Text.Encoding]::Unicode.GetBytes($Marker))
    if ($Latin1Haystack.IndexOf($utf16Needle, [System.StringComparison]::Ordinal) -ge 0) { return $true }
    return $false
}

function Test-StartsWithBytes([byte[]] $Buffer, [byte[]] $Prefix) {
    if ($Buffer.Length -lt $Prefix.Length) { return $false }
    for ($i = 0; $i -lt $Prefix.Length; $i++) {
        if ($Buffer[$i] -ne $Prefix[$i]) { return $false }
    }
    return $true
}

function Read-FilePrefix([string] $Path, [int] $MaxBytes) {
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $len = [int][Math]::Min($stream.Length, [int64]$MaxBytes)
        $buf = [byte[]]::new($len)
        $read = 0
        while ($read -lt $len) {
            $n = $stream.Read($buf, $read, $len - $read)
            if ($n -le 0) { break }
            $read += $n
        }
        if ($read -lt $len) {
            $trimmed = [byte[]]::new($read)
            [Array]::Copy($buf, $trimmed, $read)
            return $trimmed
        }
        return $buf
    } finally {
        $stream.Dispose()
    }
}

function Test-IsLfsPointer([byte[]] $PrefixBytes, [int64] $FileSize) {
    if ($FileSize -eq 0 -or $FileSize -gt 4096) { return $false }
    $offset = 0
    if ($PrefixBytes.Length -ge 3 -and $PrefixBytes[0] -eq 0xEF -and $PrefixBytes[1] -eq 0xBB -and $PrefixBytes[2] -eq 0xBF) {
        $offset = 3
    }
    $text = [System.Text.Encoding]::UTF8.GetString($PrefixBytes, $offset, $PrefixBytes.Length - $offset)
    $firstLine = ($text -split "\r?\n", 2)[0]
    return $firstLine -eq $LfsPointerHeader
}

function Get-FileSha256Hex([string] $Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $hash = $sha.ComputeHash($stream)
        return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
    } finally {
        $stream.Dispose()
        $sha.Dispose()
    }
}

# 使用 PowerShell 自带的 PE 读取器，不启动程序也不加载 DLL。静态链接不要求旁置 DLL。
function Test-ImportsWebViewLoader([string] $Exe) {
    $stream = [System.IO.File]::OpenRead($Exe)
    try {
        $pe = [System.Reflection.PortableExecutable.PEReader]::new($stream)
        try {
            $h = $pe.PEHeaders
            if ($h.IsDll -or $h.CoffHeader.Machine -ne 'Amd64' -or $h.PEHeader.Magic -ne 'PE32Plus' -or
                $h.PEHeader.Subsystem -ne 'WindowsGui' -or $h.PEHeader.ImportTableDirectory.Size -eq 0) {
                throw 'Invalid Windows x64 application'
            }
            $required = $false
            # 普通导入项长 20 字节，名称 RVA 在第 12 字节。延迟加载使用 32 字节项，第 4 字节。
            foreach ($delay in @($false, $true)) {
                $table = if ($delay) { $h.PEHeader.DelayImportTableDirectory } else { $h.PEHeader.ImportTableDirectory }
                if ($table.Size -eq 0) { continue }
                $size = if ($delay) { 32 } else { 20 }
                $nameOffset = if ($delay) { 4 } else { 12 }
                $block = $pe.GetSectionData($table.RelativeVirtualAddress)
                $reader = $block.GetReader(0, $table.Size)
                for ($at = 0; ; $at += $size) {
                    if ($at + $size -gt $reader.Length -or $at -gt 4096 * $size) { throw 'Invalid import table' }
                    $reader.Offset = $at + $nameOffset
                    $rva = $reader.ReadInt32()
                    if ($rva -eq 0) {
                        $reader.Offset = $at
                        if ((-not $delay -and $at -eq 0) -or ($reader.ReadBytes($size) -ne 0).Count -ne 0) { throw 'Invalid import terminator' }
                        break
                    }
                    if ($delay) {
                        $reader.Offset = $at
                        if ($reader.ReadInt32() -ne 1) { throw 'Invalid delay import format' }
                    }
                    $name = $pe.GetSectionData($rva).GetReader()
                    $bytes = $name.ReadBytes([Math]::Min(260, $name.RemainingBytes))
                    $end = [Array]::IndexOf($bytes, [byte]0)
                    if ($end -lt 1) { throw 'Invalid import name' }
                    if ([Text.Encoding]::ASCII.GetString($bytes, 0, $end) -ieq 'WebView2Loader.dll') {
                        $required = $true
                    }
                }
            }
            return $required
        } finally { $pe.Dispose() }
    } finally { $stream.Dispose() }
}

function Add-CheckResult {
    param(
        [System.Collections.Generic.List[object]] $List,
        [string] $Id,
        [string] $Title,
        [bool] $Passed,
        [string] $Detail,
        [string[]] $Findings = @()
    )
    $List.Add([pscustomobject]@{
        id       = $Id
        title    = $Title
        status   = if ($Passed) { 'PASS' } else { 'FAIL' }
        detail   = $Detail
        findings = @($Findings | Select-Object -Unique)
    })
}

# 1) 验证候选包根目录本身存在且不是符号链接/目录联接
if (-not (Test-Path -LiteralPath $BundleDir)) {
    [Console]::Error.WriteLine("ERROR: 候选包目录不存在: $BundleDir")
    exit 2
}

$rootItem = Get-Item -LiteralPath $BundleDir -Force
if (-not $rootItem.PSIsContainer) {
    [Console]::Error.WriteLine("ERROR: 目标路径不是目录: $BundleDir")
    exit 2
}
if ($rootItem.LinkType -or (($rootItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) {
    [Console]::Error.WriteLine("ERROR: 候选包根目录不能是符号链接或目录联接。")
    exit 2
}

$rootFull = $rootItem.FullName

# 2) 安全深度优先遍历（遇符号链接/目录联接立即拦截，不追踪越界目录）
$allFiles = [System.Collections.Generic.List[object]]::new()
$allDirs = [System.Collections.Generic.List[string]]::new()
$symlinkFindings = [System.Collections.Generic.List[string]]::new()

$dirStack = [System.Collections.Generic.Stack[System.IO.DirectoryInfo]]::new()
$dirStack.Push([System.IO.DirectoryInfo]::new($rootFull))

while ($dirStack.Count -gt 0) {
    $currentDir = $dirStack.Pop()
    foreach ($entry in $currentDir.EnumerateFileSystemInfos()) {
        $rel = [System.IO.Path]::GetRelativePath($rootFull, $entry.FullName).Replace('\', '/')
        $isReparse = (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) -or [bool]$entry.LinkType
        if ($isReparse) {
            $symlinkFindings.Add($rel)
            continue
        }
        if ($entry -is [System.IO.DirectoryInfo]) {
            $allDirs.Add($rel)
            $dirStack.Push($entry)
        } elseif ($entry -is [System.IO.FileInfo]) {
            $allFiles.Add([pscustomobject]@{
                FullName  = $entry.FullName
                RelPath   = $rel
                Name      = $entry.Name
                Extension = $entry.Extension
                Length    = [int64]$entry.Length
                Segments  = @($rel.Split('/'))
            })
        }
    }
}

# 分类收集违规项
$sqliteFindings = [System.Collections.Generic.List[string]]::new()
$profileFindings = [System.Collections.Generic.List[string]]::new()
$envKeyFileFindings = [System.Collections.Generic.List[string]]::new()
$secretTextFindings = [System.Collections.Generic.List[string]]::new()
$lfsPointerFindings = [System.Collections.Generic.List[string]]::new()
$rawReviewDirFindings = [System.Collections.Generic.List[string]]::new()
$reviewModuleFindings = [System.Collections.Generic.List[string]]::new()
$whitelistFindings = [System.Collections.Generic.List[string]]::new()
$manifestFindings = [System.Collections.Generic.List[string]]::new()

[int64] $totalBytes = 0
[int64] $mediaBytes = 0

# 先检查目录名本身（即使空目录也拦截）
foreach ($dirRel in $allDirs) {
    $segments = $dirRel.Split('/')
    foreach ($seg in $segments) {
        if ($seg -imatch '^profiles$|^user-data$|^local-tools$') {
            $profileFindings.Add("$dirRel/")
        }
        if ($seg -imatch '^assets_raw$|^assets_review$|^\.checks$|^pipeline-check$') {
            $rawReviewDirFindings.Add("$dirRel/")
        }
        if ($ForbiddenDevDirNames.Contains($seg)) {
            $whitelistFindings.Add("禁止的开发/版本库目录: $dirRel/")
        }
    }
    if ($dirRel -imatch '(^|/)src/review(/|$)') {
        $reviewModuleFindings.Add("$dirRel/")
    }
}

# 逐文件检测
$manifestCandidates = [System.Collections.Generic.List[object]]::new()

foreach ($file in $allFiles) {
    $rel = $file.RelPath
    $name = $file.Name
    $ext = $file.Extension
    $len = $file.Length
    $segments = $file.Segments

    $totalBytes += $len
    if ($ext -and $MediaExtensions.Contains($ext)) {
        $mediaBytes += $len
    }

    # --- 规则 2: .sqlite3* / 数据库与本机手填备份 ---
    $isSqliteByName = (
        $name -imatch '\.sqlite3(?:$|[-.].*)' -or
        $name -imatch '\.sqlite(?:$|[-.].*)' -or
        $name -imatch '\.db(?:$|-(?:wal|shm|journal)$|\.bak$)' -or
        $name -imatch '\.godyssey-backup(?:$|[-.].*)' -or
        $name -imatch '^\.godyssey-.*\.part(?:$|[-.].*)'
    )
    if ($isSqliteByName) {
        $sqliteFindings.Add($rel)
    }

    # --- 规则 3: profiles/ 与本机维护/体验工具残留 ---
    $inProfileDir = $false
    foreach ($seg in $segments[0..([Math]::Max(0, $segments.Length - 2))]) {
        if ($seg -imatch '^profiles$|^user-data$|^local-tools$') {
            $inProfileDir = $true
            break
        }
    }
    if ($inProfileDir -or $name -imatch '^(?:manual_backup\.exe|GOdyssey-Experience\.exe|manual-backup-fixtures\.json|desktop-fixtures\.json|player-snapshot\.json)$') {
        $profileFindings.Add($rel)
    }

    # --- 规则 4: .env* 与私钥/凭据文件 ---
    $isEnvOrKeyFile = (
        $name -imatch '^\.env(?:\..+)?$' -or
        $name -imatch '\.(?:pem|key|p12|pfx|jks|kdbx|ppk|asc|gpg|npmrc|netrc|pypirc)$' -or
        $name -imatch '^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)(?:\..+)?$' -or
        $name -imatch '^(?:credentials|secrets?|tokens?|auth|cookies?)\.(?:json|ya?ml|toml|txt|ini|cfg)$'
    )
    if ($isEnvOrKeyFile) {
        $envKeyFileFindings.Add($rel)
    }

    # --- 规则 7: assets_raw/、assets_review/、.checks/ 目录残留 ---
    foreach ($seg in $segments) {
        if ($seg -imatch '^assets_raw$|^assets_review$|^\.checks$|^pipeline-check$') {
            $rawReviewDirFindings.Add($rel)
            break
        }
    }

    # --- 规则 8: src/review/ 与审阅模块文件残留 ---
    if (
        $rel -imatch '(^|/)src/review(/|$)' -or
        $rel -imatch '(^|/)review/(?:preview|sound|drawing)\.js$' -or
        $name -imatch '^(?:ink-rain\.review\.json|candidates\.json|review-media\.mjs|build-experience\.mjs|stage-experience\.mjs)$'
    ) {
        $reviewModuleFindings.Add($rel)
    }

    # --- 规则 9: 白名单扩展名与开发目录 ---
    $hasForbiddenDevDir = $false
    foreach ($seg in $segments) {
        if ($ForbiddenDevDirNames.Contains($seg)) {
            $hasForbiddenDevDir = $true
            break
        }
    }
    if ($hasForbiddenDevDir) {
        $whitelistFindings.Add("开发目录文件: $rel")
    } elseif ($ext) {
        if (-not $AllowedExtensions.Contains($ext)) {
            $whitelistFindings.Add("非白名单扩展名 ($ext): $rel")
        }
    } else {
        if (-not $AllowedExtensionlessNames.Contains($name)) {
            $whitelistFindings.Add("非白名单无扩展名文件: $rel")
        }
    }

    # 读取文件前缀用于 SQLite 魔数、Git LFS 指针与文本识别
    $prefix = Read-FilePrefix -Path $file.FullName -MaxBytes 1024
    if (-not $isSqliteByName -and (Test-StartsWithBytes -Buffer $prefix -Prefix $SqliteHeaderBytes)) {
        $sqliteFindings.Add("$rel (SQLite 魔数头)")
    }
    if (Test-IsLfsPointer -PrefixBytes $prefix -FileSize $len) {
        $lfsPointerFindings.Add($rel)
    }

    # 识别待核验的独立 manifests/assets.json
    if ($rel -imatch '^(?:(?:resources/)?manifests/assets\.json|assets\.json)$') {
        $manifestCandidates.Add($file)
    }

    # --- 规则 5 / 7 / 8 内容扫描（文本文件 + 可执行文件）---
    $looksText = $false
    if ($TextScanExtensions.Contains($ext) -or $isEnvOrKeyFile) {
        $looksText = $true
    } elseif (-not $BinaryScanExtensions.Contains($ext) -and -not $MediaExtensions.Contains($ext) -and $len -gt 0 -and $len -le 2097152) {
        $hasNul = $false
        foreach ($b in $prefix) {
            if ($b -eq 0) { $hasNul = $true; break }
        }
        $looksText = -not $hasNul
    }

    if ($looksText -and $len -le 20971520) {
        $content = [System.IO.File]::ReadAllText($file.FullName, [System.Text.Encoding]::UTF8)

        foreach ($rule in $SecretPatterns) {
            if ([regex]::IsMatch($content, $rule.Pattern)) {
                $secretTextFindings.Add("$rel (rule: $($rule.Name))")
            }
        }
        foreach ($marker in $ReviewContentMarkers) {
            if ($content.IndexOf($marker, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                $reviewModuleFindings.Add("$rel (marker: $marker)")
            }
        }
        foreach ($marker in $RawReviewPathContentMarkers) {
            if ($content.IndexOf($marker, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                $rawReviewDirFindings.Add("$rel (content: $marker)")
            }
        }
    } elseif ($BinaryScanExtensions.Contains($ext) -and $len -le 104857600) {
        $binBytes = [System.IO.File]::ReadAllBytes($file.FullName)
        $binLatin1 = [System.Text.Encoding]::Latin1.GetString($binBytes)
        foreach ($marker in $BinarySecretMarkers) {
            if (Test-BinaryLatin1ContainsMarker -Latin1Haystack $binLatin1 -Marker $marker) {
                $secretTextFindings.Add("$rel (binary-secret: $marker)")
            }
        }
        foreach ($marker in $ReviewContentMarkers) {
            if (Test-BinaryLatin1ContainsMarker -Latin1Haystack $binLatin1 -Marker $marker) {
                $reviewModuleFindings.Add("$rel (binary-marker: $marker)")
            }
        }
        foreach ($marker in $RawReviewPathContentMarkers) {
            if (Test-BinaryLatin1ContainsMarker -Latin1Haystack $binLatin1 -Marker $marker) {
                $rawReviewDirFindings.Add("$rel (binary-content: $marker)")
            }
        }
        if (Test-BinaryLatin1ContainsMarker -Latin1Haystack $binLatin1 -Marker $LfsPointerHeader) {
            $lfsPointerFindings.Add("$rel (embedded LFS pointer text)")
        }
    }
}

if ($VerifyWindowsRuntime) {
    $programs = @($allFiles | Where-Object { $_.RelPath -ieq 'GOdyssey.exe' })
    $loaders = @($allFiles | Where-Object { $_.RelPath -ieq 'WebView2Loader.dll' })
    if ($programs.Count -ne 1 -or $loaders.Count -gt 1) {
        $whitelistFindings.Add('根目录必须有一个 GOdyssey.exe，至多一个 WebView2Loader.dll')
    } else {
        try {
            $required = Test-ImportsWebViewLoader $programs[0].FullName
            if ($required -and $loaders.Count -eq 0) {
                $whitelistFindings.Add('GOdyssey.exe 需要同目录的 WebView2Loader.dll')
            }
            # 与 app/src-tauri/Cargo.lock 中 webview2-com-sys 0.39.1 的 x64 文件同步更新。
            if ($loaders.Count -and (Get-FileSha256Hex $loaders[0].FullName) -ne '86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5') {
                $whitelistFindings.Add('WebView2Loader.dll 与已核对的 x64 依赖不一致')
            }
        } catch {
            $whitelistFindings.Add('无法核对 Windows x64 图形程序的 PE 头、导入表或 WebView2 加载器')
        }
    }
}

# --- 规则 10: 独立 manifests/assets.json 清单与文件哈希一致性核验 ---
$manifestDetail = '未包含独立 manifests/assets.json（跳过外部清单哈希核验）'
if ($manifestCandidates.Count -gt 0) {
    $verifiedAssets = 0
    foreach ($mf in $manifestCandidates) {
        try {
            $rawJson = [System.IO.File]::ReadAllText($mf.FullName, [System.Text.Encoding]::UTF8).TrimStart([char]0xFEFF)
            $parsed = ConvertFrom-Json -InputObject $rawJson -ErrorAction Stop
        } catch {
            $manifestFindings.Add("$($mf.RelPath): JSON 解析失败")
            continue
        }
        if ($parsed.schemaVersion -ne 1 -or $parsed.scope -ne 'release' -or $null -eq $parsed.assets) {
            $manifestFindings.Add("$($mf.RelPath): 非法 release 清单结构")
            continue
        }
        if ($parsed.PSObject.Properties['releaseEligible'] -and $parsed.releaseEligible -eq $false) {
            $manifestFindings.Add("$($mf.RelPath): releaseEligible 为 false，禁止发行")
        }
        $baseDir = if ($mf.RelPath -imatch '^resources/') { Join-Path $rootFull 'resources' } else { $rootFull }
        foreach ($asset in @($parsed.assets)) {
            $id = [string]$asset.id
            $src = [string]$asset.src
            if ($id -notmatch '^theme\.[a-z0-9-]+\.(background|thumbnail|plate|loop|bgm|sfx\.[a-z0-9-]+)$' -or $id -match '^theme\.2026\.') {
                $manifestFindings.Add("$($mf.RelPath): 非稳定资产 ID ($id)")
            }
            if ([string]::IsNullOrWhiteSpace($src) -or $src -match '(^|/)\.\.(/|$)|^[A-Za-z]:|^/|\\|assets_review|assets_raw') {
                $manifestFindings.Add("$($mf.RelPath): 非法资产路径 ($src)")
                continue
            }
            $assetFull = Join-Path $baseDir ($src.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
            if (-not (Test-Path -LiteralPath $assetFull -PathType Leaf)) {
                $manifestFindings.Add("$($mf.RelPath): 缺失清单引用的文件 ($src)")
                continue
            }
            $assetInfo = Get-Item -LiteralPath $assetFull -Force
            if ($assetInfo.LinkType -or (($assetInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) {
                $manifestFindings.Add("$($mf.RelPath): 清单引用不能是符号链接 ($src)")
                continue
            }
            if ($asset.PSObject.Properties['bytes'] -and [int64]$assetInfo.Length -ne [int64]$asset.bytes) {
                $manifestFindings.Add("$($mf.RelPath): 字节长度不匹配 ($src)")
                continue
            }
            if ($asset.PSObject.Properties['sha256']) {
                $actualSha = Get-FileSha256Hex -Path $assetFull
                if ($actualSha -ne ([string]$asset.sha256).ToLowerInvariant()) {
                    $manifestFindings.Add("$($mf.RelPath): SHA-256 不匹配 ($src)")
                    continue
                }
            }
            $verifiedAssets += 1
        }
    }
    if ($manifestFindings.Count -eq 0) {
        $manifestDetail = "已核验 $($manifestCandidates.Count) 份正式清单、$verifiedAssets 项资产哈希一致"
    } else {
        $manifestDetail = "发现 $($manifestFindings.Count) 项清单或哈希异常"
    }
}

# 汇总 12 项 PASS/FAIL 检查清单
$checks = [System.Collections.Generic.List[object]]::new()

$nonEmptyOk = ($allFiles.Count -gt 0) -and ($symlinkFindings.Count -eq 0)
$nonEmptyDetail = if ($symlinkFindings.Count -gt 0) {
    "发现 $($symlinkFindings.Count) 处符号链接/目录联接"
} elseif ($allFiles.Count -eq 0) {
    '候选包目录为空，无任何文件'
} else {
    "共扫描 $($allFiles.Count) 个常规文件，无符号链接"
}
Add-CheckResult -List $checks -Id 'BUNDLE_NON_EMPTY' -Title '候选包非空且无符号链接' -Passed $nonEmptyOk -Detail $nonEmptyDetail -Findings $symlinkFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_SQLITE_OR_BACKUP' -Title '拦截 .sqlite3* 及数据库/备份文件' `
    -Passed ($sqliteFindings.Count -eq 0) `
    -Detail $(if ($sqliteFindings.Count -eq 0) { '未发现数据库或备份文件' } else { "拦截到 $($sqliteFindings.Count) 项" }) `
    -Findings $sqliteFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_PLAYER_PROFILES' -Title '拦截 profiles/ 玩家档案与本机工具残留' `
    -Passed ($profileFindings.Count -eq 0) `
    -Detail $(if ($profileFindings.Count -eq 0) { '未发现玩家档案或本机维护工具' } else { "拦截到 $($profileFindings.Count) 项" }) `
    -Findings $profileFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_ENV_OR_KEY_FILES' -Title '拦截 .env* 及私钥/凭据文件' `
    -Passed ($envKeyFileFindings.Count -eq 0) `
    -Detail $(if ($envKeyFileFindings.Count -eq 0) { '未发现环境配置或凭据文件' } else { "拦截到 $($envKeyFileFindings.Count) 项" }) `
    -Findings $envKeyFileFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_SUSPECTED_SECRETS' -Title '拦截疑似密钥、令牌与私钥文本' `
    -Passed ($secretTextFindings.Count -eq 0) `
    -Detail $(if ($secretTextFindings.Count -eq 0) { '未发现疑似密钥或敏感凭据文本' } else { "拦截到 $($secretTextFindings.Count) 处疑似密钥（已脱敏）" }) `
    -Findings $secretTextFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_GIT_LFS_POINTERS' -Title '拦截未拉取的 Git LFS 指针文件' `
    -Passed ($lfsPointerFindings.Count -eq 0) `
    -Detail $(if ($lfsPointerFindings.Count -eq 0) { '未发现 Git LFS 指针占位文件' } else { "拦截到 $($lfsPointerFindings.Count) 个未拉取 LFS 指针" }) `
    -Findings $lfsPointerFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_RAW_OR_REVIEW_DIRS' -Title '拦截 assets_raw/、assets_review/ 与 .checks/ 残留' `
    -Passed ($rawReviewDirFindings.Count -eq 0) `
    -Detail $(if ($rawReviewDirFindings.Count -eq 0) { '未发现原片或审阅目录残留' } else { "拦截到 $($rawReviewDirFindings.Count) 项" }) `
    -Findings $rawReviewDirFindings.ToArray()

Add-CheckResult -List $checks -Id 'NO_REVIEW_MODULES' -Title '拦截 src/review/ 审阅模块与测试夹具残留' `
    -Passed ($reviewModuleFindings.Count -eq 0) `
    -Detail $(if ($reviewModuleFindings.Count -eq 0) { '未发现审阅模块或测试夹具残留' } else { "拦截到 $($reviewModuleFindings.Count) 项" }) `
    -Findings $reviewModuleFindings.ToArray()

$whitelistDetail = if ($whitelistFindings.Count -gt 0) {
    "拦截到 $($whitelistFindings.Count) 项发行文件问题"
} elseif ($VerifyWindowsRuntime) {
    '发行白名单、x64 图形程序与 WebView2 加载器核对通过'
} else {
    '全部文件位于净机发行白名单内'
}
Add-CheckResult -List $checks -Id 'WHITELIST_CLEANLINESS' -Title 'Windows 净机发行白名单检查' `
    -Passed ($whitelistFindings.Count -eq 0) `
    -Detail $whitelistDetail `
    -Findings $whitelistFindings.ToArray()

Add-CheckResult -List $checks -Id 'RELEASE_MANIFEST_INTEGRITY' -Title '正式资产清单结构与哈希自洽' `
    -Passed ($manifestFindings.Count -eq 0) `
    -Detail $manifestDetail `
    -Findings $manifestFindings.ToArray()

$mediaBudgetOk = $mediaBytes -le $MaxMediaBytes
Add-CheckResult -List $checks -Id 'MEDIA_BUDGET' -Title '媒体体积预算检查（默认 150 MiB）' `
    -Passed $mediaBudgetOk `
    -Detail ("实际 $(Format-MiB $mediaBytes) ($mediaBytes B) / 上限 $(Format-MiB $MaxMediaBytes) ($MaxMediaBytes B)") `
    -Findings $(if ($mediaBudgetOk) { @() } else { @("媒体超预算 $($mediaBytes - $MaxMediaBytes) 字节") })

$totalBudgetOk = $totalBytes -le $MaxTotalBytes
Add-CheckResult -List $checks -Id 'TOTAL_BUDGET' -Title '候选包总体积预算检查' `
    -Passed $totalBudgetOk `
    -Detail ("实际 $(Format-MiB $totalBytes) ($totalBytes B) / 上限 $(Format-MiB $MaxTotalBytes) ($MaxTotalBytes B)") `
    -Findings $(if ($totalBudgetOk) { @() } else { @("总包体超预算 $($totalBytes - $MaxTotalBytes) 字节") })

$passedCount = @($checks | Where-Object { $_.status -eq 'PASS' }).Count
$failedCount = @($checks | Where-Object { $_.status -eq 'FAIL' }).Count
$overallStatus = if ($failedCount -eq 0) { 'PASS' } else { 'FAIL' }

$report = [pscustomobject]@{
    schemaVersion = 1
    status        = $overallStatus
    fileCount     = $allFiles.Count
    mediaBytes    = $mediaBytes
    maxMediaBytes = $MaxMediaBytes
    totalBytes    = $totalBytes
    maxTotalBytes = $MaxTotalBytes
    passedChecks  = $passedCount
    failedChecks  = $failedCount
    checks        = $checks.ToArray()
}

if ($ReportPath) {
    $reportAbs = [System.IO.Path]::GetFullPath($ReportPath)
    if ($reportAbs.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        [Console]::Error.WriteLine('ERROR: ReportPath 不能位于被检查的候选包目录内部。')
        exit 2
    }
    $reportParent = Split-Path -Parent $reportAbs
    if ($reportParent) { $null = [System.IO.Directory]::CreateDirectory($reportParent) }
    $jsonOut = $report | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($reportAbs, $jsonOut + "`n", [System.Text.UTF8Encoding]::new($false))
}

if ($Json) {
    $report | ConvertTo-Json -Depth 6
} else {
    Write-Output "=== GOdyssey Windows 候选包净机白名单体检 ==="
    Write-Output ("文件总数: {0} | 媒体体积: {1} / {2} | 总体积: {3} / {4}" -f `
        $allFiles.Count, (Format-MiB $mediaBytes), (Format-MiB $MaxMediaBytes), (Format-MiB $totalBytes), (Format-MiB $MaxTotalBytes))
    Write-Output ''
    foreach ($c in $checks) {
        Write-Output ("[{0}] {1} - {2}: {3}" -f $c.status, $c.id, $c.title, $c.detail)
        if ($c.findings.Count -gt 0) {
            $preview = @($c.findings | Select-Object -First 20)
            foreach ($f in $preview) {
                Write-Output "       - $f"
            }
            if ($c.findings.Count -gt 20) {
                Write-Output ("       - ... 其余 {0} 项省略" -f ($c.findings.Count - 20))
            }
        }
    }
    Write-Output ''
    Write-Output ("RESULT: {0} ({1}/{2} passed, {3} failed)" -f $overallStatus, $passedCount, $checks.Count, $failedCount)
}

if ($overallStatus -ne 'PASS') {
    exit 1
}
exit 0
