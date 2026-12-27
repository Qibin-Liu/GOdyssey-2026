# 在 Windows PowerShell 5.1 执行。仅操作本脚本启动的独立演示窗口。
param([switch] $Manual, [switch] $Experience, [switch] $Archive, [switch] $Unknown, [switch] $Migration, [switch] $Platforms)
# 隔离的档案目录和 Hidden 启动参数均不能隔离桌面。先拒绝，再加载 UIA 或创建任何测试文件。
if ($env:GODYSSEY_NATIVE_TEST_SESSION -cnotin @('isolated', 'foreground')) {
    [Console]::Error.WriteLine('已阻止原生窗口测试。请改用无头检查 npm run test:ui 或 npm run test:manual。仅独立系统会话或明确获准的前台时段可声明 GODYSSEY_NATIVE_TEST_SESSION。')
    exit 2
}
if ($Migration -and $Unknown) { throw 'Select either -Migration or -Unknown.' }
if ($Migration) { $Unknown = $true }
if ($Unknown) { $Manual = $true }
if (@(@($Manual, $Experience, $Archive, $Platforms) | Where-Object { $_ }).Count -gt 1) { throw 'Use one mode per process' }
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DemoWindow {
  [StructLayout(LayoutKind.Sequential)]
  public struct Rect { public int left, top, right, bottom; }
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr win, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr win, out Rect rect);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][DemoWindow]::SetProcessDPIAware()

# npm 调用 Windows PowerShell 5.1 时不一定能发现 Get-FileHash 所在的模块。
function Get-DemoFileDigest([string] $path) {
    # 已打开的 SQLite 主库保留写句柄，摘要读取不应要求对方关闭该句柄。
    $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
        $hash = [System.Security.Cryptography.SHA256]::Create()
        try { return [System.BitConverter]::ToString($hash.ComputeHash($stream)) }
        finally { $hash.Dispose() }
    } finally { $stream.Dispose() }
}

$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$check = Join-Path $root '.checks'
$run = Join-Path $check ('isolated-' + [Guid]::NewGuid().ToString('N'))
$program = if ($Manual -or $Archive -or $Platforms) { 'examples\isolated.exe' } elseif ($Experience) { 'examples\experience.exe' } else { 'godyssey-demo.exe' }
$built = Join-Path $root ('src-tauri\target\debug\' + $program)
$source = $built
if ($Experience) {
    $source = Join-Path $root 'GOdyssey-Experience.exe'
    if ((Get-DemoFileDigest $built) -ne (Get-DemoFileDigest $source)) {
        throw 'Run npm run experience:desktop before checking the local entry point.'
    }
}
$exe = Join-Path $run (Split-Path -Leaf $source)
New-Item -ItemType Directory -Path $run | Out-Null
Copy-Item -LiteralPath $source -Destination $exe
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $check 'webview-test'
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--mute-audio --force-renderer-accessibility --disable-background-networking --disable-sync --disable-component-update'
if ($Archive -or $Unknown -or $Platforms) {
    # 只在离屏取证时使用软件合成，避免 PrintWindow 遗漏独立的 GPU 对话框图层。
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS += ' --disable-gpu --disable-backgrounding-occluded-windows'
}
$process = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden -WorkingDirectory $run

function Find-DemoElement([string] $label, [bool] $button = $false, [string] $kind = '') {
    $deadline = (Get-Date).AddSeconds(14)
    do {
        $process.Refresh()
        if ($process.HasExited) { throw "Host exited early ($($process.ExitCode))" }
        if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
            $nodes = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
                [System.Windows.Automation.Condition]::TrueCondition)
            foreach ($node in $nodes) {
                $info = $node.Current
                if ($info.Name.Trim() -eq $label -and (!$kind -or $info.ControlType.ProgrammaticName -eq "ControlType.$kind") -and (!$button -or ($info.IsEnabled -and $info.ControlType -eq [System.Windows.Automation.ControlType]::Button))) {
                    return $node
                }
            }
        }
        Start-Sleep -Milliseconds 250
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for '$label' in the isolated window."
}

function Invoke-DemoButton([string] $label) {
    $element = Find-DemoElement $label $true
    $pattern = $null
    if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
    } elseif ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) {
        $pattern.Toggle()
    } elseif ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        $pattern.Expand()
    } else {
        $supported = $element.GetSupportedPatterns() | ForEach-Object { $_.ProgrammaticName }
        throw "No UI Automation action for $label ($supported)"
    }
    Start-Sleep -Milliseconds 400
}

function Assert-DemoText([string[]] $expected, [string[]] $absent = @()) {
    # 真实磁盘提交、后端刷新和 UIA 树更新可能超过一次按钮等待时间。
    # 只读等待目标页，不重发写入。要求所有预期文本出现在同一个快照。
    $deadline = (Get-Date).AddSeconds(8)
    do {
        $process.Refresh()
        if ($process.HasExited) { throw 'Host exited before text verification' }
        $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        $nodes = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        $content = ($nodes | ForEach-Object { $_.Current.Name }) -join ''
        $content = $content -replace '\s+', ''
        $missing = @($expected | Where-Object { !$content.Contains($_) })
        if ($missing.Count -eq 0) { break }
        Start-Sleep -Milliseconds 120
    } while ((Get-Date) -lt $deadline)
    if ($missing.Count) { throw ('Missing expected text: ' + ($missing -join ', ')) }
    foreach ($term in $absent) { if ($content.Contains($term)) { throw "Unexpected test text: $term" } }
}

# 普通版从一月进入 12 章。独立声画试演保留 8、9 月和 127 小时的基准。
$annualDuration = '594小时'
function Assert-AnnualOverview([string[]] $extra = @(), [string[]] $absent = @()) {
    $months = 1..12 | ForEach-Object { '打开{0:00}月·' -f $_ }
    Assert-DemoText (@('全年', '29款', '已知解锁', '177项', '276天', '22款', '年度足迹', $annualDuration) + $months + $extra) (@('8月、9月小计') + $absent)
}

function Save-DemoWindow([string] $name) {
    if ($Archive -or $Unknown -or $Platforms) { Start-Sleep -Milliseconds 620 }
    $rect = New-Object DemoWindow+Rect
    $handle = $process.MainWindowHandle
    if (![DemoWindow]::GetClientRect($handle, [ref]$rect)) { throw 'No client area' }
    $bitmap = [System.Drawing.Bitmap]::new($rect.right, $rect.bottom)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $dc = $graphics.GetHdc()
    try {
        if ($Archive -or $Unknown -or $Platforms) {
            [void][DemoWindow]::PrintWindow($handle, $dc, 3)
            Start-Sleep -Milliseconds 240
        }
        $ok = [DemoWindow]::PrintWindow($handle, $dc, 3)
    }
    finally { $graphics.ReleaseHdc($dc); $graphics.Dispose() }
    try {
        if (!$ok) { throw 'PrintWindow failed' }
        $bitmap.Save((Join-Path $check ($name + '.png')), [System.Drawing.Imaging.ImageFormat]::Png)
    } finally { $bitmap.Dispose() }
}

function Set-ManualField([string] $label, [string] $text) {
    $field = Find-DemoElement $label $false 'Edit'
    $value = $field.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $value.SetValue($text)
    Start-Sleep -Milliseconds 120
}

function Close-TestHost {
    if (!$process.HasExited) {
        [void]$process.CloseMainWindow()
        if (!$process.WaitForExit(5000)) { $process.Kill(); [void]$process.WaitForExit(5000) }
    }
}

function Restart-TestHost([string] $fixture = '') {
    Close-TestHost
    if ($fixture) {
        $seed = Start-Process -FilePath $exe -ArgumentList $fixture -WindowStyle Hidden -WorkingDirectory $run -Wait -PassThru
        if ($seed.ExitCode -ne 0) { throw 'Test fixture failed' }
    }
    $script:process = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden -WorkingDirectory $run
    [void](Find-DemoElement '我的报告' $true)
    Assert-AnnualOverview -absent @('纸月航行','自定义甲')
}

function Remove-IsolatedRun {
    $target = (Resolve-Path -LiteralPath $run).Path
    if ((Split-Path -Parent $target) -ne $check -or (Split-Path -Leaf $target) -notmatch '^isolated-[a-f0-9]{32}$' -or
        (Get-Item -LiteralPath $target).Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected test directory.'
    }
    # WebView2 和系统扫描可能短暂持有退出程序的文件句柄。只重试本轮目录的清理。
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        try {
            if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop }
            return
        } catch {
            if ($attempt -eq 29) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
}

function Set-TestRecord {
    Set-ManualField '游戏名' '纸月航行'
    Set-ManualField '设备' 'PC'
    Set-ManualField '自定义来源' '自定义甲'
    Set-ManualField '小时' '2'
    Set-ManualField '分钟' '15'
}

function Test-ManualFlow {
    if ((Test-Path -LiteralPath (Join-Path $run 'isolated-test-data'))) { throw 'Demo touched manual root' }
    Invoke-DemoButton '打开 08 月 · 重返深蓝'
    Invoke-DemoButton '查看全部'
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Set-ManualField '游玩天数（选填）' '3'
    Set-ManualField '游戏状态（选填）' '通关'
    Save-DemoWindow 'native-entry'
    Invoke-DemoButton '保存记录'
    [void](Find-DemoElement '档案工具' $true)
    Assert-DemoText @('纸月航行','2小时15分钟','已证实游玩1款') @('潮汐之外')
    Save-DemoWindow 'native-created'
    Write-Output 'PASS: created a synthetic 135-minute entry in WebView2'
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    [void](Find-DemoElement '进入 08 月' $true)
    Assert-DemoText @('纸月航行','2小时15分钟')
    Invoke-DemoButton '档案工具'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('2026-08','自定义甲','通关','3天')
    Invoke-DemoButton '编辑'
    Set-ManualField '小时' '1'
    Set-ManualField '分钟' '30'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('1小时30分钟')
    Invoke-DemoButton '删除'
    Invoke-DemoButton '确认删除'
    Assert-DemoText @('0条记录') @('纸月航行')
    Invoke-DemoButton '撤销上次手填'
    Assert-DemoText @('1条记录','1小时30分钟','纸月航行')
    Save-DemoWindow 'native-restored'
    Write-Output 'PASS: restart, edit to 90 minutes, delete, undo'
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Invoke-DemoButton '保存记录'
    [void](Find-DemoElement '仅留作备查' $true)
    Save-DemoWindow 'native-conflict'
    Invoke-DemoButton '仅留作备查'
    Assert-DemoText @('2条记录','仅备查')
    Invoke-DemoButton '关闭'
    Assert-DemoText @('1小时30分钟','已证实游玩1款') @('3小时45分钟')
    Invoke-DemoButton '切回演示'
    Assert-AnnualOverview -absent @('纸月航行','自定义甲')
    Write-Output 'PASS: overlap, reference-only, demo isolation'
    Restart-TestHost '--fixture'
    Invoke-DemoButton '我的报告'
    [void](Find-DemoElement '档案工具' $true)
    Assert-DemoText @('已证实游玩1款','3小时','平台1个') @('4小时30分钟')
    Invoke-DemoButton '档案工具'
    Assert-DemoText @('1待核对')
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('与平台记录可能重叠','Steam','已知3小时')
    Invoke-DemoButton '核对'
    Invoke-DemoButton '关联平台作品'
    Invoke-DemoButton '保存记录'
    [void](Find-DemoElement '确认时长互不重叠' $true)
    Assert-DemoText @('1小时30分钟','已知3小时','自定义甲')
    Save-DemoWindow 'native-link-confirm'
    Invoke-DemoButton '确认时长互不重叠'
    Invoke-DemoButton '关闭'
    Assert-DemoText @('已证实游玩1款','4小时30分钟','来源2个')
    Invoke-DemoButton '进入 08 月'
    Assert-DemoText @('纸月航行','含手填','4小时30分钟')
    Invoke-DemoButton '简版'
    Assert-DemoText @('本月已记录1款','4小时30分钟','纸月航行') @('潮汐之外',$annualDuration)
    Invoke-DemoButton '月度主题'
    Invoke-DemoButton '11 月 · 日落调频'
    Invoke-DemoButton '纯画面'
    [void](Find-DemoElement '换台' $true)
    Assert-DemoText @('退出纯画面') @('纸月航行','自定义甲')
    Invoke-DemoButton '换台'
    Invoke-DemoButton '跳过'
    Invoke-DemoButton '退出纯画面'
    Invoke-DemoButton '月度主题'
    Invoke-DemoButton '恢复本月默认'
    Invoke-DemoButton '完整'
    Invoke-DemoButton '年度总览'
    Invoke-DemoButton '连续回顾'
    Invoke-DemoButton '暂停回顾'
    Assert-DemoText @('纸月航行','4小时30分钟','1/1') @($annualDuration,'潮汐之外')
    Save-DemoWindow 'native-reader'
    Invoke-DemoButton '结束连续回顾'
    Invoke-DemoButton '完整'
    Start-Sleep -Milliseconds 400
    Save-DemoWindow 'native-linked'
    Invoke-DemoButton '查看全部'
    Assert-DemoText @('1款','2个来源','平台·Steam','手填·自定义甲·PC','3小时','1小时30分钟')
    Save-DemoWindow 'native-sources'
    Invoke-DemoButton '关闭'
    Write-Output 'PASS: confirmed link, one work, two sources, 270 minutes'
    Restart-TestHost '--refresh'
    Invoke-DemoButton '我的报告'
    [void](Find-DemoElement '档案工具' $true)
    Assert-DemoText @('已证实游玩1款','4小时','平台1个') @('5小时30分钟')
    Invoke-DemoButton '档案工具'
    Assert-DemoText @('1待核对')
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('1小时30分钟','待核对','已知4小时','仅备查')
    Save-DemoWindow 'native-refresh'
    Invoke-DemoButton '核对'
    Invoke-DemoButton '保存记录'
    Invoke-DemoButton '确认时长互不重叠'
    Invoke-DemoButton '关闭'
    Assert-DemoText @('已证实游玩1款','5小时30分钟','来源2个')
    Invoke-DemoButton '切回演示'
    Assert-AnnualOverview -absent @('纸月航行','自定义甲')
    Write-Output 'PASS: refresh held previous 90 minutes for review, confirmed to 330 minutes, demo isolated'
}

function Test-ExperienceFlow {
    [void](Find-DemoElement '墨雨试演' $true)
    Assert-DemoText @('8月、9月小计','127小时','10款') @('我的报告','纸月航行')
    $window = [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,'本次开启动效')
    $reduced = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$condition)
    if ($null -ne $reduced) { Invoke-DemoButton '本次开启动效' }
    Save-DemoWindow 'experience-win-annual'
    Invoke-DemoButton '连续回顾'
    Invoke-DemoButton '暂停回顾'
    Assert-DemoText @('重返深蓝','本月记录','86小时')
    Invoke-DemoButton '下一章'
    Assert-DemoText @('风起原野','41小时') @('解锁','成就')
    Invoke-DemoButton '结束连续回顾'
    Invoke-DemoButton '完整'
    Assert-DemoText @('长风原野','19小时','12天') @('解锁','成就')
    Invoke-DemoButton '纯画面'
    Invoke-DemoButton '退出纯画面'
    Invoke-DemoButton '年度总览'
    [void](Find-DemoElement '进入 09 月' $true)
    Invoke-DemoButton '墨雨试演'
    [void](Find-DemoElement '按住倒月' $true)
    Assert-DemoText @('比雨快一刀','水先拔刀','不计入报告') @('127小时','我的报告')
    # UIA 比 WebView2 合成线程更早报告文档就绪，等首张视频帧再截图。
    Start-Sleep -Milliseconds 1250
    Save-DemoWindow 'experience-win-ink'
    Invoke-DemoButton '声画试演'
    [void](Find-DemoElement '停止播放' $true)
    Invoke-DemoButton '播放拼刀'
    [void](Find-DemoElement '一刀定格，松手让红穗落水。')
    Start-Sleep -Milliseconds 460
    Save-DemoWindow 'experience-win-cross'
    [void](Find-DemoElement '水面又静了下来。')
    [void](Find-DemoElement '按住倒月 1.5 秒，松手看红穗落水。')
    Invoke-DemoButton '按住倒月'
    Invoke-DemoButton '静音'
    Invoke-DemoButton '取消静音'
    Invoke-DemoButton '只听雨'
    [void](Find-DemoElement '停止雨声' $true)
    Invoke-DemoButton '停止雨声'
    Invoke-DemoButton '观刃'
    Assert-DemoText @('水中双锋')
    Invoke-DemoButton '播放拼刀'
    [void](Find-DemoElement '一刀定格，松手让红穗落水。')
    Start-Sleep -Milliseconds 460
    Save-DemoWindow 'experience-win-detail'
    Invoke-DemoButton '停止动作'
    Invoke-DemoButton '收起观刃'
    Invoke-DemoButton '檐间一线'
    Invoke-DemoButton '预览工具'
    Assert-DemoText @('还原参数','文案压力测试','底栏余量','试排画幅','试放图片')
    Start-Sleep -Milliseconds 700
    Save-DemoWindow 'experience-win-tools'
    Invoke-DemoButton '收起预览工具'
    Invoke-DemoButton '年度总览'
    [void](Find-DemoElement '进入 09 月' $true)
    Assert-DemoText @('8月、9月小计','127小时') @('比雨快一刀','我的报告')
    Write-Output 'PASS: WebView2 read_demo, tour, modes, exhibit, single lock and landing, Web Audio, inspector, restored September'
}

function Test-PlatformsFlow {
    if (Test-Path -LiteralPath (Join-Path $run 'isolated-test-data')) { throw 'Demo touched personal profile root' }
    Assert-AnnualOverview
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '平台与导入'
    Assert-DemoText @('平台与导入','Steam','PSN','Xbox','Switch/Switch2','未接入')

    # 1. 默认 Steam Replay 页签：预览 -> 放弃预览（核验零落盘） -> 再次预览并确认写入本机档案
    Set-ManualField '回顾年份（改年会清空本页手填）' '2026'
    Set-ManualField '回顾实际统计截止日（含当日）' '2026-12-14'
    Set-ManualField '月度时间占比（每行如 2026-08: 1%，不带百分号的 1 代表 100%）' "2026-08: 60%`n2026-12: 40%"
    Invoke-DemoButton '生成内存预览'
    Assert-DemoText @('核对平台预览差异','占比2条','与现有手填无时长冲突')
    Invoke-DemoButton '放弃预览'
    Assert-DemoText @('平台与导入','未接入')
    $profileDir = Join-Path $run 'isolated-test-data\profiles\p-local'
    if ((Test-Path -LiteralPath (Join-Path $profileDir 'library.sqlite3')) -or
        (Test-Path -LiteralPath (Join-Path $profileDir 'library_snapshot.json'))) {
        throw 'Canceled platform preview wrote platform files to disk.'
    }
    Invoke-DemoButton '生成内存预览'
    Invoke-DemoButton '确认写入本机档案'
    Assert-DemoText @('Steam','已写入本机档案','来源1个')
    if (!(Test-Path -LiteralPath (Join-Path $profileDir 'library_snapshot.json'))) {
        throw 'Expected library_snapshot.json after confirming Steam Replay apply.'
    }
    Write-Output 'PASS: WebView2 Steam Replay preview, cancel zero-write verified, confirmed apply'

    Invoke-DemoButton '档案工具'
    # 2. Switch / Switch 2 页签：填入合成作品与活动日 -> 验证按契约隐藏且不写入系统成就 -> 确认写入本机档案
    Invoke-DemoButton '平台与导入'
    Assert-DemoText @('0款·2项占比')
    Invoke-DemoButton 'Switch / Switch 2'
    Set-ManualField '游戏名称' 'Clockwork Orchard'
    Set-ManualField '主机显示的约数（可单独保存为本机卡片，不计入总时长）' '至少 50 小时'
    Set-ManualField '实际游玩日期（逗号分隔 YYYY-MM-DD）' '2026-09-03'
    Invoke-DemoButton '生成内存预览'
    Assert-DemoText @('核对平台预览差异','Nintendo来源按契约隐藏且不写入系统成就','ClockworkOrchard','至少50小时','未折算为精确秒数')
    Invoke-DemoButton '确认写入本机档案'
    Assert-DemoText @('Switch/Switch2','已写入本机档案','已记录3个月','已证实游玩1款','来源2个','ClockworkOrchard') @($annualDuration,'解锁','成就')
    Write-Output 'PASS: WebView2 Switch / Switch 2 activity preview, zero-unlock contract verified, confirmed apply'

    # 3. 在同一 $run 目录冷重启 isolated.exe，验证平台快照持久化可读与全年演示隔离
    if (!$process.HasExited) {
        $process.Kill()
        [void]$process.WaitForExit(5000)
    }
    $script:process = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden -WorkingDirectory $run
    [void](Find-DemoElement '我的报告' $true)
    Assert-AnnualOverview -absent @('ClockworkOrchard','已写入本机档案')
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('已记录3个月','已证实游玩1款','来源2个','ClockworkOrchard') @($annualDuration,'潮汐之外','解锁','成就')
    Invoke-DemoButton '档案工具'
    Invoke-DemoButton '平台与导入'
    Assert-DemoText @('0款·2项占比','1款')
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '切回演示'
    [void](Find-DemoElement '进入 01 月' $true)
    Assert-AnnualOverview -absent @('ClockworkOrchard','已写入本机档案','已记录3个月')
    Save-DemoWindow 'desktop-platforms'
    Write-Output 'PASS: cold restart in same isolated directory preserved platform snapshot, full year demo completely isolated'
}

try {
    if ($Experience) { [void](Find-DemoElement '进入 08 月' $true) }
    else { [void](Find-DemoElement '进入 01 月' $true) }
    if ($Archive) {
        . (Join-Path $PSScriptRoot 'check-backup.ps1')
        Test-ArchiveFlow
        return
    }
    if ($Unknown) {
        . (Join-Path $PSScriptRoot 'check-unknown.ps1')
        if ($Migration) { Test-MigrationFlow } else { Test-UnknownFlow }
        return
    }
    if ($Manual) { Test-ManualFlow; return }
    if ($Experience) { Test-ExperienceFlow; return }
    if ($Platforms) { Test-PlatformsFlow; return }
    Start-Sleep -Milliseconds 650
    Assert-AnnualOverview
    Save-DemoWindow 'desktop-A1'
    Invoke-DemoButton '进入 01 月'
    Assert-DemoText @('环星假日','时长贡献')
    Invoke-DemoButton '打开 12 月 · 终于满座'
    Assert-DemoText @('小镇团圆饭','时长贡献')
    Invoke-DemoButton '年度总览'
    [void](Find-DemoElement '进入 12 月' $true)
    Invoke-DemoButton '打开 08 月 · 重返深蓝'
    [void](Find-DemoElement '重返深蓝')
    Assert-DemoText @('潮汐之外', '38小时', '16项成就', '时隔94天', '86小时')
    Save-DemoWindow 'desktop-08'
    Invoke-DemoButton '月度主题'
    Invoke-DemoButton '03 月 · 再贪一层'
    Assert-DemoText @('潮汐之外', '38小时', '16项成就', '时隔94天', '86小时')
    Invoke-DemoButton '月度主题'
    Invoke-DemoButton '恢复本月默认'
    Invoke-DemoButton '打开 09 月 · 风起原野'
    [void](Find-DemoElement '风起原野')
    Assert-DemoText @('长风原野', '19小时', '12天', '9月3日', '41小时') @('成就', '解锁')
    Save-DemoWindow 'desktop-09'
    Invoke-DemoButton '年度总览'
    [void](Find-DemoElement '进入 09 月' $true)
    Assert-AnnualOverview -extra @('长风原野')
    Save-DemoWindow 'desktop-overview-return'
    Write-Output 'PASS: isolated EXE, WebView2, 12 chapters, January, December, August, September, preserved selection.'
} catch {
    $testFailed = $true
    Write-Warning ("Test step failed at line {0}: {1}" -f $_.InvocationInfo.ScriptLineNumber, $_.Exception.Message)
    if ($Archive -and !$process.HasExited) { Save-DemoWindow 'archive-diagnostic' }
    if ($Manual -and !$process.HasExited) { Save-DemoWindow 'native-diagnostic' }
    if ($Experience -and !$process.HasExited) { Save-DemoWindow 'experience-diagnostic' }
    if ($Platforms -and !$process.HasExited) { Save-DemoWindow 'platforms-diagnostic' }
    throw
} finally {
    Close-TestHost
    try { Remove-IsolatedRun } catch {
        if (!$testFailed) { throw }
        Write-Warning 'The failed test directory is still in use.'
    }
}
