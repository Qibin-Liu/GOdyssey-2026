#requires -Version 7.5
<#
.SYNOPSIS
GOdyssey Windows x64 便携候选包一键组装与净机白名单自检脚本。

.DESCRIPTION
构建或接收已编译的 godyssey-demo.exe，在安全校验后的输出目录组装离线便携候选包：
- GOdyssey.exe（重命名自 godyssey-demo.exe，排除 .pdb 调试符号）
- WebView2Loader.dll（若源可执行文件同级存在则一并拷入）
- OFL.txt（来自 app/demo-art/OFL.txt）
- README-WINDOWS.txt（中文离线双击使用说明）
- GOdyssey-Data/（传入 -PortableDataFolder 时创建空目录，开箱启用便携模式）
- SHA256SUMS.txt（候选包全文件 SHA-256 校验清单）
并在组装末尾强制调用 check-release-bundle.ps1 执行 12/12 净机白名单体检。

.PARAMETER VerifyEmbedded
使用 Node.js 核对 EXE 内嵌的 82 个前端文件、正式媒体和对应版本的演示范围。
同步核对 x64 图形程序、导入表和 WebView2Loader.dll。正常构建自动执行。
使用 -SkipBuild 时需显式传入，并保留与程序对应的 app/dist。

.PARAMETER ZipPath
在指定的全新 .zip 路径生成空白便携包。逐项校验解压后的字节与 SHA-256，不覆盖已有文件。

.PARAMETER PersonalOnly
使用独立个人窗口，直接进入我的报告。只组装空白便携目录，不接收旧档案。
#>
[CmdletBinding()]
param(
    [string] $OutDir = 'app/.checks/release-win-x64',

    [switch] $PortableDataFolder,

    [switch] $PersonalOnly,

    [switch] $SkipBuild,

    [switch] $VerifyEmbedded,

    [string] $ExeSource,

    [string] $ZipPath,

    [switch] $Json
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$checkScript = Join-Path $PSScriptRoot 'check-release-bundle.ps1'
$oflSource = Join-Path $repoRoot 'app/demo-art/OFL.txt'

function Write-StageLog([string] $Message) {
    if (-not $Json) {
        Write-Output $Message
    }
}

function Fail-Stage([string] $Message, [int] $Code = 2) {
    [Console]::Error.WriteLine("ERROR: $Message")
    exit $Code
}

function Normalize-ComparableDir([string] $Path) {
    $full = [System.IO.Path]::GetFullPath($Path)
    $root = [System.IO.Path]::GetPathRoot($full)
    if ($full.Length -gt $root.Length) {
        return $full.TrimEnd([char]'\', [char]'/')
    }
    return $full
}

function Test-IsReparsePoint([System.IO.FileSystemInfo] $Item) {
    return ($Item.LinkType -in @('SymbolicLink', 'Junction')) -or (($Item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
}

function Test-IsSameOrDescendantPath([string] $Candidate, [string] $Base) {
    $normCandidate = Normalize-ComparableDir $Candidate
    $normBase = Normalize-ComparableDir $Base
    if ([string]::Equals($normCandidate, $normBase, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $true
    }
    $separator = [System.IO.Path]::DirectorySeparatorChar
    $prefix = if ($normBase.EndsWith($separator)) { $normBase } else { $normBase + $separator }
    return $normCandidate.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
}

function Get-FileSha256Lower([string] $Path) {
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

$packageNames = @('GOdyssey.exe','OFL.txt','README-WINDOWS.txt','SHA256SUMS.txt','WebView2Loader.dll')

function Assert-SafeOutputDirectory([string] $RawOutDir, [bool] $WasExplicit) {
    if ([string]::IsNullOrWhiteSpace($RawOutDir)) {
        Fail-Stage 'OutDir 不能为空。'
    }

    # 若原始入参直接为符号链接/目录联接（GetFullPath 不会解引用，但需先逐级核验）
    $resolved = if (-not $WasExplicit) {
        [System.IO.Path]::GetFullPath((Join-Path $repoRoot $RawOutDir))
    } elseif ([System.IO.Path]::IsPathFullyQualified($RawOutDir)) {
        [System.IO.Path]::GetFullPath($RawOutDir)
    } else {
        [System.IO.Path]::GetFullPath($RawOutDir, (Get-Location).ProviderPath)
    }

    $normOut = Normalize-ComparableDir $resolved
    $pathRoot = Normalize-ComparableDir ([System.IO.Path]::GetPathRoot($normOut))
    if ([string]::Equals($normOut, $pathRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        Fail-Stage "OutDir 禁止指向磁盘根目录: $normOut"
    }

    # 禁止指向仓库根或其祖先目录，并禁止与受保护源码/清单/素材目录树发生双向重叠
    if (Test-IsSameOrDescendantPath -Candidate $repoRoot -Base $normOut) {
        Fail-Stage "OutDir 禁止指向仓库根目录或其上级目录: $normOut"
    }

    $protectedSubtrees = @(
        '.git',
        'app/src',
        'app/src-tauri',
        'app/scripts',
        'app/tests',
        'app/demo-art',
        'app/node_modules',
        'web',
        'target',
        'backend',
        'manifests',
        'assets_raw',
        'assets_review',
        'docs',
        'public',
        'tools'
    )
    foreach ($relProtected in $protectedSubtrees) {
        $protectedFull = Join-Path $repoRoot ($relProtected.Replace('/', [System.IO.Path]::DirectorySeparatorChar))
        if (
            (Test-IsSameOrDescendantPath -Candidate $normOut -Base $protectedFull) -or
            (Test-IsSameOrDescendantPath -Candidate $protectedFull -Base $normOut)
        ) {
            Fail-Stage "OutDir 触及受保护目录 ($relProtected)，已拒绝清理或写入: $normOut"
        }
    }

    # 逐级检查所有已存在的祖先目录与目标自身，严禁穿越或删除符号链接/目录联接
    $cursor = $normOut
    $chain = [System.Collections.Generic.List[string]]::new()
    while (-not [string]::IsNullOrWhiteSpace($cursor)) {
        $chain.Add($cursor)
        $parent = Split-Path -Parent $cursor
        if ([string]::IsNullOrWhiteSpace($parent) -or [string]::Equals($parent, $cursor, [System.StringComparison]::OrdinalIgnoreCase)) {
            break
        }
        $cursor = $parent
    }
    $chain.Reverse()
    foreach ($node in $chain) {
        if ([IO.Path]::GetFileName($node) -ieq 'GOdyssey-Data') {
            Fail-Stage '输出目录不能指向玩家数据目录或其内部。'
        }
        if (Test-Path -LiteralPath $node) {
            $item = Get-Item -LiteralPath $node -Force
            if (Test-IsReparsePoint $item) {
                Fail-Stage "OutDir 路径链包含符号链接或目录联接，已拒绝操作: $node"
            }
            if ([string]::Equals((Normalize-ComparableDir $item.FullName), $normOut, [System.StringComparison]::OrdinalIgnoreCase) -and (-not $item.PSIsContainer)) {
                Fail-Stage "OutDir 已存在且不是目录: $normOut"
            }
        }
    }

    # 拒绝把已使用的个人副本当作待重建的空包，普通版和独立个人版都适用。
    if ($PersonalOnly -and (Test-Path -LiteralPath $normOut)) {
        Fail-Stage '独立个人版只能输出到全新目录。'
    }
    if (Test-Path -LiteralPath $normOut) {
        # 不按扩展名猜测文件能否删除。仅允许空目录或本工具生成、内容未变化的普通空包。
        $files = @{}
        foreach ($child in ([IO.DirectoryInfo]::new($normOut)).EnumerateFileSystemInfos()) {
            if (Test-IsReparsePoint $child) {
                Fail-Stage '输出目录内有链接或目录联接，已保留原件。'
            }
            if ($child -is [IO.DirectoryInfo] -and $child.Name -ceq 'GOdyssey-Data') {
                if ($child.GetFileSystemInfos().Length -ne 0) {
                    Fail-Stage '输出目录含非空的 GOdyssey-Data，已保留现有档案并停止组装。'
                }
                continue
            }
            if ($child -isnot [IO.FileInfo] -or $child.Name -cnotin $packageNames) {
                Fail-Stage "输出目录含未知文件、个人归档或备份 ($($child.Name))，已保留原目录。请指定新的空目录。"
            }
            $files[$child.Name] = $child
        }
        if ($files.Count) {
            foreach ($name in 'GOdyssey.exe','OFL.txt','README-WINDOWS.txt','SHA256SUMS.txt') {
                if (-not $files.ContainsKey($name)) { Fail-Stage '输出目录不是完整的空白发行包，已停止组装。' }
            }
            if ($files['SHA256SUMS.txt'].Length -gt 1024 -or $files['README-WINDOWS.txt'].Length -gt 65536) {
                Fail-Stage '输出目录内的说明或校验文件大小异常，已停止组装。'
            }
            $expected = foreach ($name in ($files.Keys | Sort-Object)) {
                if ($name -ne 'SHA256SUMS.txt') { "$(Get-FileSha256Lower $files[$name].FullName)  $name" }
            }
            $actual = [IO.File]::ReadAllText($files['SHA256SUMS.txt'].FullName)
            if ($actual -cne (($expected -join "`n") + "`n") -or
                -not [IO.File]::ReadAllText($files['README-WINDOWS.txt'].FullName).StartsWith('GOdyssey Windows 离线便携版使用说明')) {
                Fail-Stage '旧包校验不符或属于独立个人版，已保留原件。请指定全新目录。'
            }
        }
    }

    return $normOut
}

# 目录只来自刚组装的临时包。逐项写入和回读，压缩过程中即使目录多出文件也不会被收入。
function New-VerifiedPortableZip([string] $Path, [string] $Stage, [string] $Folder, $Entries) {
    if ($Folder -match '[/\\:<>|"?*]' -or $Folder.EndsWith('.') -or $Folder.EndsWith(' ')) {
        Fail-Stage '便携 ZIP 顶层目录名不能包含 Windows 不支持的字符。'
    }
    $data = Get-Item -LiteralPath (Join-Path $Stage 'GOdyssey-Data') -Force
    if ((Test-IsReparsePoint $data) -or -not $data.PSIsContainer -or $data.GetFileSystemInfos().Length) {
        Fail-Stage '便携包仅允许空白 GOdyssey-Data。'
    }
    $expected = @{}
    foreach ($entry in $Entries) {
        if ($entry.path -cnotin $packageNames -or $expected.ContainsKey($entry.path)) {
            Fail-Stage '组装文件清单与便携包白名单不一致。'
        }
        $expected[$entry.path] = $entry
    }
    foreach ($required in 'GOdyssey.exe','OFL.txt','README-WINDOWS.txt','SHA256SUMS.txt') {
        if (-not $expected.ContainsKey($required)) { Fail-Stage '便携包缺少必需的发行文件。' }
    }
    $prefix = $Folder + '/'
    $pending = $Path + '.' + [guid]::NewGuid().ToString('N') + '.part'
    $timestamp = [DateTimeOffset]::new((Get-Item -LiteralPath (Join-Path $Stage 'GOdyssey.exe')).LastWriteTimeUtc)
    # 只保留发行件构建时间。ZIP 内不包含开发机的路径、用户名或文件权限。
    $zip = [IO.Compression.ZipFile]::Open($pending, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $zip.CreateEntry($prefix + 'GOdyssey-Data/').LastWriteTime = $timestamp
        foreach ($name in ($expected.Keys | Sort-Object)) {
            $item = Get-Item -LiteralPath (Join-Path $Stage $name) -Force
            if ((Test-IsReparsePoint $item) -or $item.PSIsContainer) { throw '清单文件被替换，已停止压缩。' }
            $entry = $zip.CreateEntry($prefix + $name, [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = $timestamp
            $target = $entry.Open()
            try {
                $file = [IO.File]::OpenRead($item.FullName)
                try { $file.CopyTo($target) } finally { $file.Dispose() }
            } finally { $target.Dispose() }
        }
    } finally { $zip.Dispose() }

    $readback = [IO.Compression.ZipFile]::OpenRead($pending)
    try {
        $empty = $readback.GetEntry($prefix + 'GOdyssey-Data/')
        if ($null -eq $empty -or $empty.Length -ne 0 -or $readback.Entries.Count -ne ($expected.Count + 1)) {
            throw 'ZIP 目录或文件数量与白名单不符。'
        }
        foreach ($name in $expected.Keys) {
            $entry = $readback.GetEntry($prefix + $name)
            if ($null -eq $entry -or $entry.Length -ne $expected[$name].bytes) { throw 'ZIP 解压长度不符。' }
            $stream = $entry.Open()
            try { $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)) }
            finally { $stream.Dispose() }
            if ($hash -ine $expected[$name].sha256) { throw 'ZIP 解压后文件校验不符。' }
        }
    } finally { $readback.Dispose() }
    [IO.File]::Move($pending, $Path, $false)
    return [pscustomobject]@{
        path = $Path
        bytes = (Get-Item -LiteralPath $Path).Length
        sha256 = Get-FileSha256Lower -Path $Path
    }
}

function New-WindowsReadmeText {
    $explore = @(
        '   - 进入年度总览，用「数据完整度」按平台查看哪些月份有记录，选择缺月可直接补录。'
        '   - 在「生涯编年史」翻阅历年书架、比较年份、查看年度收藏和跨年作品轨迹。空白月份只表示缺少记录。'
        '   - 「私人回忆录」可写月记与年度心选。按 Ctrl + S 保存，在「手记目录」按年月与关键词查找。'
        '   - 在「作品关联」手动确认不同平台的同一作品。关联只用于生涯合看，不修改原始记录。'
        '   - 连续回顾可调每章时长，静置后收起工具栏。轻量模式使用缩略图，关闭动效、声音和视频。'
        '   - 「分享我的年度回顾」可排除作品、平台、月份或指标。先核对预览，再导出长图、离线网页、星盘纪念章或脱敏 JSON。'
        '   - 「我的三个瞬间」可从公开月份选一至三幕，保存竖版 PNG 或 30 秒离线静音回放。默认不公开精选作品名。'
        '   - 支持视频编码的设备可在「30 秒回放」点「生成 MP4」，核对后保存到本机。生成时可取消。'
        '   - 分享前请自行检查公开作品名与徽标文字。分享文件不含私人备注或手记，不能用于还原档案。'
        '   - 「档案工具 → 导入回执与迁移」可核对并撤回本次启动内最近一批导入。后续修改手填或手记、再导入、恢复和退出都会使旧回执失效。'
        '   - 换机请从「档案迁移」导出 GOdyssey.transfer。文件含私人数据，未加密。仅本人使用，不带 Key 或登录凭据。'
        '   - 新电脑先完整解压空白包，在第一次打开个人报告前将迁移文件复制到 GOdyssey-Data。核对后确认接收。已有档案不会被覆盖。'
        '   - 接收并核对记录后，把两端的迁移文件移到自己的安全目录。已有同名文件时会暂停导出。'
        '   - PSN 个人导出 Excel 可选「仅核对 Excel 表结构，不导入」，查看作品代号、区间时区与分版线索。'
    )
    if ($PersonalOnly) {
        return @(
            'GOdyssey · 我的报告'
            ''
            '双击 GOdyssey.exe 打开本机个人报告。这个版本没有演示入口。'
            '请保留程序旁的 GOdyssey-Data 目录。移动时先退出应用，整份文件夹一起移动。'
            '档案与还原点只在本机保存。不要把用过的文件夹发给别人。'
            ''
            '查看 Steam 记录'
            '在左上角切换年份或「生涯」。游戏库的累计时长只计入生涯。'
            '回顾可以确认玩过的月份。月卡上的百分比留在备注中，无法据此计算小时数。'
            '早于回顾的月份可能来自 Steam 成就的解锁日期。解锁日期本身不代表游玩时长。'
            '在「档案工具 → 管理记录」查看导入的 Steam Replay 月卡和原始标签。'
            ''
            '回顾与分享'
            $explore
            ''
            '以后补充回顾'
            '用 Chrome 或 Edge 打开本人简中回顾，展开各月「显示更多」，按 Ctrl+S 选择「网页，单个文件」。'
            '在「档案工具 → 平台与导入 → Steam → 免 Key 年度回顾」选择或拖入 .mhtml 文件。'
            '核对游戏名、月份和 AppID，再确认合并。已经存在的月卡会跳过。'
            '启动时不会主动连接 Steam。离线查看不需要登录或 API Key。'
            ''
            '备份与恢复'
            '「档案工具 → 备份与恢复」中的固定还原点覆盖所有年份的手填记录和回顾月卡。'
            '它不包含平台游戏库。保存新固定还原点会替换旧的固定还原点。'
            '完整备份请退出程序后复制整个 GOdyssey-Data 目录，并妥善保管。'
            ''
            '需要 Windows x64 和 Microsoft Edge WebView2 Runtime。'
            'SHA256SUMS.txt 仅校验程序、许可与说明。字体许可见 OFL.txt。'
            ''
        ) -join "`r`n"
    }
    return @(
        'GOdyssey Windows 离线便携版使用说明'
        '===================================='
        ''
        '1. 直接双击看演示（完全离线）'
        '   - 双击 GOdyssey.exe 即可直接进入内置游戏编年史合成演示，支持多维年度洞察总览、常驻胶片时间轴、12 个月 2K 画卷与连续回顾。'
        '   - 全年有 29 款游戏、594 小时、177 项已知解锁、276 个已知游玩日与 22 款跨月作品。用左右键、12 月趋势柱或底部常驻胶片选月。大窗中鼠标移到石门门心会逐渐看清月景，点一下即可进入。'
        '   - 总览与各月共用同一条底部胶片时间轴，点左下「总览」芯片或按 Esc 返回年度总览。进入章节后按 M 切换完整、简版和纯画面，右上角「画境」可切换当月画面。'
        '   - 点底部「年度足迹」可查看作品×12 月出勤点阵、时长分布并按作品回看月份；章节内点「查看全部」浏览当月全作品明细，或点「连续回顾」自动巡礼全年。'
        '   - 默认静音。右上角音符控制配乐，扬声器控制穿门、翻页和触点音效。切月时配乐会淡入淡出，切到后台会关闭两路声音。'
        '   - 每月都有画内触点。十月点「水下拼刀」看双刃相抵、红穗落水，再点可重播。若只见定格，请核对右上角动效开关和系统减少动效设置。'
        '   - 在十二月点盘沿小食看本月故事。敲十二点可重复放烟花，敲一点钟会看到呼应一月的海湾阳伞挞。'
        '   - 无需联网、无需绑定平台账号、无需配置开发者密钥，也无需安装 Node.js、Python 或任何开发工具。'
        ''
        '2. 创建和管理我的报告'
        '   点右上角「我的报告」进入本机个人档案，点「切回演示」返回。'
        '   - 首次使用可选「Steam 官方直连」「手动补录」或「平台与导入」。个人记录与合成演示分开。'
        '   - 按日或按月补录时可以勾选「时长未知」只记足迹。0 分钟表示明确为零。录入生涯累计须填写时长。'
        '   - 有记录后可点右上角「档案」打开档案工具面板，进入「手动补录」「管理记录」「平台与导入」「备份与恢复」或「撤销上次手填」。'
        '   - 平台资料先预览再确认写入。官网按钮会在系统浏览器打开，密码和二次验证只在官网填写。'
        '   - 点「用 Steam 登录」后在系统浏览器完成 Steam Guard，三分钟内回到程序核对身份。回跳失败也可填本人 SteamID。读库另需本人已有的官方 Key。'
        '   - 初次先选单作、填 AppID 或官方商店链接，再点「只读拉取并预览」。成就和全库另选，全库成就每批最多查 40 款。'
        '   - 只有累计时长时先看「游戏生涯」。再读同一作并勾选成就，有可信解锁日期的月份才会出现解锁记录。补实际游玩月份也可用回顾或手填。'
        '   - 免 Key 导入 Steam 回顾。用 Chrome 或 Edge 打开本人简中回顾，滚动到底、展开各月「显示更多」，按 Ctrl+S 保存为「网页，单个文件」。'
        '   - 在「平台与导入 → Steam → 免 Key 年度回顾」选择或拖入同一账号的 1 至 10 份 .mhtml 或 .mht。按 AppID 核对游戏和月份，缺名可点「从本机 Steam 补名」，也可自行补填后重新查重。'
        '   - 搜索和筛选仅影响预览。确认后合并整批新增足迹，已有、待补名、重叠和冲突项跳过。按月保存至 Steam Replay 手填记录，原始百分比留在备注，时长未知。'
        '   - 合并前留自动副本，之后会轮换。整批撤回请用「导入回执与迁移」，恢复手填副本会替换全部手填和回顾月卡。原始回顾请单独留在本机。'
        '   - 兼容 HTML 和 JSON 可单独预览，也可按回顾手填年份、截止日和已核实的月度总占比。'
        '   - PSN、Xbox 和 Nintendo 登录官网后请回程序导入或录入。官网不会把跨游戏记录传回程序。PSN Excel 只提取 Gameplay Online，表名带引号也可直接读取。时长单位不明可只记日期，年度卡单独保存。'
        '   - 在 PSN、Xbox 或 Switch / Switch 2 中点「粘贴官方记录」。只粘贴本人游戏名、统计标签、单位与日期，避开账号、订单和好友信息。'
        '   - 也可用 Windows 截图工具的“文本操作”先提取局部文字，留意系统截图保存与剪贴板同步设置。程序只接受文字，不接收图片。'
        '   - 先「识别并核对」，再「填到表单」。补齐缺少的作品名、设备或实际查看日，再点「生成内存预览」。已有草稿需二次确认才替换，Esc 可返回原表单。'
        '   - PSN 可分别核对单作和年度回顾。单作示例可分行填「游戏名称：钟楼花园」「主机：PS5」「游玩时间：39.0 小时」。回顾总数独立保留。'
        '   - Xbox 单作可分行填「Game: Paper Isles」「Time played: 1d 2h 30m」。成就可只填名称和解锁日期。累计不分摊到月份。'
        '   - Nintendo Store 有同日明细时选「同日多款」，选实际设备和日期。每行写「纸岛 | 45 分钟」，或作品名和时长各一行。未知时长用「仅日期」。填表后点「批量文本预览」。'
        '   - Switch 约数只保存原文，设备分不开时选「跨机合计或未分机」，不拆给两台。请不要让旧程序打开新版数据目录。'
        '   - 进入 Steam 直连页时会检查本机是否保存了新版 Key。复用和记住均由你主动选择，预览后保存的 Key 不随放弃预览撤销。清除前会再次询问。旧版凭据不自动迁移或清除。'
        '   - 平台导入只确认一次。若提示无法确认结果，先核对重读后的记录、来源和月份，避免重复写入。'
        '   - 「撤销上次手填」可能影响其他年份。在「备份与恢复」可保存固定还原点。撤回整库恢复时，核对恢复前副本的修订号与时间，再用「回到恢复前」。这些操作都只影响手填。'
        ''
        '3. 便携模式（GOdyssey-Data 随身目录）'
        '   - 使用前请完整解压到新的可写目录，保留 GOdyssey.exe 同级的普通文件夹 GOdyssey-Data。个人档案和还原点保存在其中。'
        '   - 如果缺少这个文件夹，程序将使用 %LOCALAPPDATA%\GOdyssey，可能读到这台电脑上已有的档案。换目录不会自动转移数据。'
        '   - 只看演示不会打开个人档案。首次进入「我的报告」时就可能建立空档案。数据目录为符号链接或目录联接点时只保留演示。'
        '   - 便携目录只隔离档案。新版 Steam Key 由本机当前 Windows 用户的凭据管理器保存，多份程序共用。不同玩家请各用独立空目录，不共享凭据。'
        ''
        '回顾与分享'
        $explore
        ''
        '4. 备份与数据安全提示'
        '   - 按 F8 或从「平台与导入 → 本地诊断」查看近期事件、暂停或清空日志。暂停后重启仍有效。清空日志不影响游戏记录或备份。'
        '   - 诊断默认开启。数据目录的 diagnostics 文件夹最多保留 4 份 128 KiB 的本地文本日志。含时间、操作或场景代号、结果码与耗时，不含账号、游戏名、路径或表格原文，不自动上传。'
        '   - 分享给朋友请直接发送原始 ZIP。使用过的程序目录可能含有个人档案与备份，请勿重新打包转发。'
        '   - 自动副本与固定还原点存放在主库旁，未加密。请妥善保管，定期在另一块安全的存储设备上备份整个数据目录。'
        ''
        '5. Windows 系统与 WebView2 运行时要求'
        '   - 支持 64 位 Windows 10 / Windows 11，依赖系统内置的官方 Microsoft Edge WebView2 Evergreen Runtime（常青版运行时）。'
        '   - 若精简版或离线旧版系统缺失 WebView2 Runtime，启动时不会弹窗抢占焦点，而会在程序同级目录（或数据目录）生成'
        '     GOdyssey-WebView2-缺失说明.txt 并安全退出（返回码 3）。安装微软官方 WebView2 常青版运行时后再次双击即可运行。'
        ''
        '6. 文件校验与字体许可'
        '   - SHA256SUMS.txt 记录随包文件的 SHA-256 摘要，可用于离线核验完整性。'
        '   - 内置字体遵循 SIL Open Font License 1.1，详见同目录 OFL.txt。'
        ''
    ) -join "`r`n"
}

$outFull = Assert-SafeOutputDirectory -RawOutDir $OutDir -WasExplicit $PSBoundParameters.ContainsKey('OutDir')

$zipFull = $null
$zipReport = $null
if ($PSBoundParameters.ContainsKey('ZipPath')) {
    if ([IO.Path]::GetExtension($ZipPath) -ine '.zip' -or [string]::IsNullOrWhiteSpace([IO.Path]::GetFileNameWithoutExtension($ZipPath))) {
        Fail-Stage 'ZipPath 必须是全新的 .zip 文件路径。'
    }
    $zipFull = [IO.Path]::GetFullPath($ZipPath, (Get-Location).ProviderPath)
    if ((Test-Path -LiteralPath $zipFull) -or (Test-IsSameOrDescendantPath -Candidate $zipFull -Base $outFull) -or
        -not (Test-Path -LiteralPath (Split-Path -Parent $zipFull) -PathType Container)) {
        Fail-Stage '请在候选目录外的已有目录中指定全新的 ZIP 文件名。'
    }
    $null = Assert-SafeOutputDirectory -RawOutDir $zipFull -WasExplicit $true
    $PortableDataFolder = $true
}

$targetName = if ($PersonalOnly) { 'godyssey-personal' } else { 'godyssey-demo' }
if ($PersonalOnly) {
    if (-not $PSBoundParameters.ContainsKey('OutDir')) {
        Fail-Stage '个人版请明确指定全新的输出目录。不要使用已存在的档案目录。'
    }
    $PortableDataFolder = $true
}

if (-not (Test-Path -LiteralPath $checkScript -PathType Leaf)) {
    Fail-Stage "缺少净机白名单体检脚本: $checkScript"
}
if (-not (Test-Path -LiteralPath $oflSource -PathType Leaf)) {
    Fail-Stage "缺少字体许可证文件: $oflSource"
}
$oflItem = Get-Item -LiteralPath $oflSource -Force
if (Test-IsReparsePoint $oflItem) {
    Fail-Stage "字体许可证文件不能是符号链接: $oflSource"
}

if (-not $SkipBuild) {
    $appDir = Join-Path $repoRoot 'app'
    $cargoManifest = Join-Path $repoRoot 'app/src-tauri/Cargo.toml'
    Write-StageLog '[1/4] 构建桌面前端资源 (npm run build)...'
    Push-Location -LiteralPath $appDir
    try {
        if ($Json) {
            $npmOut = & npm run build 2>&1
            if ($LASTEXITCODE -ne 0) {
                [Console]::Error.WriteLine(($npmOut | Out-String))
                Fail-Stage "npm run build 失败 (exit $LASTEXITCODE)" 1
            }
        } else {
            & npm run build
            if ($LASTEXITCODE -ne 0) {
                Fail-Stage "npm run build 失败 (exit $LASTEXITCODE)" 1
            }
        }
    } finally {
        Pop-Location
    }

    Write-StageLog '[2/4] 编译 Rust Release 宿主 (cargo build --release --offline --locked -j 2)...'
    $buildArgs = @('build', '--release', '--offline', '--locked', '--manifest-path', $cargoManifest, '-j', '2', '--bin', $targetName)
    if ($PersonalOnly) { $buildArgs += @('--features', 'personal-only') }
    Push-Location -LiteralPath $repoRoot
    try {
        if ($Json) {
            $cargoOut = & cargo @buildArgs 2>&1
            if ($LASTEXITCODE -ne 0) {
                [Console]::Error.WriteLine(($cargoOut | Out-String))
                Fail-Stage "cargo build --release 失败 (exit $LASTEXITCODE)" 1
            }
        } else {
            & cargo @buildArgs
            if ($LASTEXITCODE -ne 0) {
                Fail-Stage "cargo build --release 失败 (exit $LASTEXITCODE)" 1
            }
        }
    } finally {
        Pop-Location
    }
} else {
    Write-StageLog '[1/4] 已跳过编译 (-SkipBuild)。'
}

$resolvedExe = if ([string]::IsNullOrWhiteSpace($ExeSource)) {
    Join-Path $repoRoot "app/src-tauri/target/release/$targetName.exe"
} elseif ([System.IO.Path]::IsPathFullyQualified($ExeSource)) {
    [System.IO.Path]::GetFullPath($ExeSource)
} else {
    [System.IO.Path]::GetFullPath($ExeSource, (Get-Location).ProviderPath)
}

if (-not (Test-Path -LiteralPath $resolvedExe -PathType Leaf)) {
    Fail-Stage "未找到输入可执行文件: $resolvedExe"
}
$exeItem = Get-Item -LiteralPath $resolvedExe -Force
if (Test-IsReparsePoint $exeItem) {
    Fail-Stage "输入可执行文件不能是符号链接或重解析点: $resolvedExe"
}
if ($exeItem.Extension -ine '.exe') {
    Fail-Stage "输入可执行文件扩展名必须为 .exe（严禁拷入 .pdb 或其他中间产物）: $resolvedExe"
}
if (($exeItem.Name -ieq 'godyssey-personal.exe') -ne [bool]$PersonalOnly) {
    Fail-Stage '独立个人入口 godyssey-personal.exe 需要与 -PersonalOnly 一起使用。'
}

$destination = $outFull
if (Test-IsSameOrDescendantPath -Candidate $resolvedExe -Base $destination) {
    Fail-Stage '可执行文件来源不能位于输出目录内。'
}
$embedded = $null
if (-not $SkipBuild -or $VerifyEmbedded) {
    $verifier = Join-Path $repoRoot 'app/scripts/release-executable.mjs'
    $result = & node $verifier $targetName $resolvedExe
    if ($LASTEXITCODE -ne 0) { Fail-Stage '程序内嵌内容与本次构建或所选版本不符，已停止组装。' 1 }
    $embedded = $result | ConvertFrom-Json -ErrorAction Stop
    if ($embedded.frontendFiles -ne 82 -or $embedded.annualDemo -ne (-not $PersonalOnly)) {
        Fail-Stage '程序内嵌内容核对结果不符。' 1
    }
    Write-StageLog "已验证 $targetName 内嵌的 82 个前端文件和演示范围。"
} else {
    Write-StageLog '仅检查目录和文件内容。正式组装请加 -VerifyEmbedded，核对内嵌前端、架构和 WebView2 加载器。'
}
# 先组装和体检，再替换上一份通过验证的空包。旧包检查失败、拷贝失败或体检失败时均保留原目录。
Write-StageLog "[3/4] 组装候选便携文件 -> $destination"
$parentDir = Split-Path -Parent $destination
$token = [guid]::NewGuid().ToString('N')
$outFull = Join-Path $parentDir ".godyssey-stage-$token"
$null = New-Item -ItemType Directory -Path $outFull

# 1) 拷入 GOdyssey.exe（重命名自 godyssey-demo.exe，不拷任何 .pdb 调试符号）
$destExe = Join-Path $outFull 'GOdyssey.exe'
[System.IO.File]::Copy($exeItem.FullName, $destExe, $false)

# 2) 若源 EXE 同级存在 WebView2Loader.dll，验证非符号链接后一并拷入
$sourceDir = Split-Path -Parent $exeItem.FullName
$loaderCandidate = Join-Path $sourceDir 'WebView2Loader.dll'
$copiedLoader = $false
if (Test-Path -LiteralPath $loaderCandidate -PathType Leaf) {
    $loaderItem = Get-Item -LiteralPath $loaderCandidate -Force
    if (Test-IsReparsePoint $loaderItem) {
        Fail-Stage "WebView2Loader.dll 不能是符号链接: $loaderCandidate"
    }
    [System.IO.File]::Copy($loaderItem.FullName, (Join-Path $outFull 'WebView2Loader.dll'), $false)
    $copiedLoader = $true
}

# 3) 拷入字体许可证 OFL.txt
[System.IO.File]::Copy($oflItem.FullName, (Join-Path $outFull 'OFL.txt'), $false)

# 4) 生成中文离线双击说明 README-WINDOWS.txt（UTF-8 无 BOM）
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
$readmePath = Join-Path $outFull 'README-WINDOWS.txt'
[System.IO.File]::WriteAllText($readmePath, (New-WindowsReadmeText), $utf8NoBom)

# 5) 可选创建空 GOdyssey-Data 便携目录
if ($PortableDataFolder) {
    $null = New-Item -ItemType Directory -Path (Join-Path $outFull 'GOdyssey-Data') -Force
}

# 6) 生成全文件 SHA256SUMS.txt（按相对路径字典序稳定输出）
$stagedFiles = @(
    Get-ChildItem -LiteralPath $outFull -Recurse -File -Force |
        ForEach-Object {
            [pscustomobject]@{
                FullName = $_.FullName
                RelPath  = [System.IO.Path]::GetRelativePath($outFull, $_.FullName).Replace('\', '/')
                Bytes    = [int64]$_.Length
            }
        } |
        Sort-Object -Property RelPath
)

$sumLines = [System.Collections.Generic.List[string]]::new()
$fileEntries = [System.Collections.Generic.List[object]]::new()
foreach ($f in $stagedFiles) {
    $digest = Get-FileSha256Lower -Path $f.FullName
    if ($embedded -and $f.RelPath -eq 'GOdyssey.exe' -and $digest -ne $embedded.sha256) {
        Fail-Stage '组装过程中的程序与内嵌核对时不同，已停止替换。' 1
    }
    $sumLines.Add("$digest  $($f.RelPath)")
    $fileEntries.Add([pscustomobject]@{
        path   = $f.RelPath
        bytes  = $f.Bytes
        sha256 = $digest
    })
}
$sumsPath = Join-Path $outFull 'SHA256SUMS.txt'
[System.IO.File]::WriteAllText($sumsPath, (($sumLines -join "`n") + "`n"), $utf8NoBom)
$sumsInfo = Get-Item -LiteralPath $sumsPath -Force
$fileEntries.Add([pscustomobject]@{
    path   = 'SHA256SUMS.txt'
    bytes  = [int64]$sumsInfo.Length
    sha256 = (Get-FileSha256Lower -Path $sumsPath)
})

# 7) 强制串联 check-release-bundle.ps1 执行 12/12 净机白名单体检
Write-StageLog '[4/4] 执行净机白名单体检 (check-release-bundle.ps1)...'
$global:LASTEXITCODE = 0
$rawCheckOutput = & $checkScript -BundleDir $outFull -Json -VerifyWindowsRuntime:($null -ne $embedded)
$checkExit = $LASTEXITCODE
$rawJsonText = ($rawCheckOutput -join "`n").Trim()
if ([string]::IsNullOrWhiteSpace($rawJsonText)) {
    Fail-Stage "check-release-bundle.ps1 未返回有效 JSON 报告 (exit $checkExit)" 1
}
$bundleReport = $rawJsonText | ConvertFrom-Json -ErrorAction Stop

$totalCheckCount = @($bundleReport.checks).Count
$passed = (
    ($checkExit -eq 0) -and
    ($bundleReport.status -eq 'PASS') -and
    ([int]$bundleReport.failedChecks -eq 0) -and
    ($totalCheckCount -eq 12) -and
    ([int]$bundleReport.passedChecks -eq 12)
)

if ($passed) {
    # 构建耗时可能较长。写入前重新核对目录链和原包，防止期间出现玩家文件。
    $null = Assert-SafeOutputDirectory -RawOutDir $destination -WasExplicit $true
    $previous = Join-Path $parentDir ".godyssey-previous-$token"
    $replace = Test-Path -LiteralPath $destination
    if ($replace) { [IO.Directory]::Move($destination, $previous) }
    try {
        [IO.Directory]::Move($outFull, $destination)
    } catch {
        if ($replace -and -not (Test-Path -LiteralPath $destination)) {
            [IO.Directory]::Move($previous, $destination)
        }
        throw
    }
    $outFull = $destination
    if ($replace) {
        # 只清理核对过的发行文件。不递归清空外部传入的目录或未知文件。
        $null = Assert-SafeOutputDirectory -RawOutDir $previous -WasExplicit $true
        foreach ($name in $packageNames) { [IO.File]::Delete((Join-Path $previous $name)) }
        $emptyData = Join-Path $previous 'GOdyssey-Data'
        if ([IO.Directory]::Exists($emptyData)) { [IO.Directory]::Delete($emptyData, $false) }
        [IO.Directory]::Delete($previous, $false)
    }
}

if ($passed -and $zipFull) {
    $null = Assert-SafeOutputDirectory -RawOutDir $zipFull -WasExplicit $true
    $zipReport = New-VerifiedPortableZip -Path $zipFull -Stage $outFull -Folder ([IO.Path]::GetFileName($outFull)) -Entries $fileEntries
}

$summary = [pscustomobject]@{
    schemaVersion      = 1
    passed             = [bool]$passed
    status             = if ($passed) { 'PASS' } else { 'FAIL' }
    outDir             = $outFull
    portableDataFolder = [bool]$PortableDataFolder
    webview2LoaderDll  = [bool]$copiedLoader
    files              = $fileEntries.ToArray()
    bundleCheck        = $bundleReport
    embedded           = $embedded
    zip                = $zipReport
}

if ($Json) {
    $summary | ConvertTo-Json -Depth 8
} else {
    Write-Output "候选包目录: $outFull"
    if ($zipReport) { Write-Output "ZIP $($zipReport.path) · SHA-256 $($zipReport.sha256)" }
    Write-Output ("已组装文件: {0} 个 | 便携目录 GOdyssey-Data: {1} | WebView2Loader.dll: {2}" -f `
        $fileEntries.Count, $PortableDataFolder.IsPresent, $copiedLoader)
    Write-Output ("净机白名单体检: {0} ({1}/{2} passed, {3} failed)" -f `
        $bundleReport.status, $bundleReport.passedChecks, $totalCheckCount, $bundleReport.failedChecks)
    if (-not $passed) {
        foreach ($c in @($bundleReport.checks | Where-Object { $_.status -ne 'PASS' })) {
            [Console]::Error.WriteLine(("  [FAIL] {0}: {1}" -f $c.id, $c.detail))
            foreach ($finding in @($c.findings | Select-Object -First 10)) {
                [Console]::Error.WriteLine("         - $finding")
            }
        }
    }
}

if (-not $passed) {
    exit 1
}
exit 0
