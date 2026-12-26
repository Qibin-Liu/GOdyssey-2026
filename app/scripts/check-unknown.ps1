# 只由 check-desktop.ps1 -Unknown 启动，使用复制到空白临时目录的隔离宿主。
function Set-UnknownTime([bool] $checked) {
    $box = Find-DemoElement '时长未知' $false 'CheckBox'
    $pattern = $box.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    $on = [System.Windows.Automation.ToggleState]::On
    if (($pattern.Current.ToggleState -eq $on) -eq $checked) { throw 'Unexpected initial duration state.' }
    $pattern.Toggle()
    Start-Sleep -Milliseconds 350
    if (($pattern.Current.ToggleState -eq $on) -ne $checked) { throw 'Duration state not changed.' }
}

function Assert-UnknownHost {
    if (!$Unknown -or !$Manual -or $Archive -or $Experience -or (Split-Path -Leaf $exe) -ne 'isolated.exe') {
        throw 'Isolated host required.'
    }
    $base = (Resolve-Path -LiteralPath $run).Path
    if ((Split-Path -Parent $base) -ne $check -or (Split-Path -Leaf $base) -notmatch '^isolated-[a-f0-9]{32}$') {
        throw 'Unexpected test directory.'
    }
    if (Test-Path -LiteralPath (Join-Path $base 'isolated-test-data')) { throw 'Demo opened personal data.' }
}

# 仅读取本次临时档案里 SQLite 文件头的 user_version（偏移 60，大端序）。
function Assert-ManualFormat([string] $file, [int] $version) {
    $stream = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
    try {
        $stream.Position = 60
        foreach ($byte in @(0, 0, 0, $version)) {
            if ($stream.ReadByte() -ne $byte) { throw "Expected SQLite format v$version." }
        }
    } finally { $stream.Dispose() }
}

function Test-MigrationFlow {
    Assert-UnknownHost
    Invoke-DemoButton '打开 08 月 · 重返深蓝'
    Invoke-DemoButton '查看全部'
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('纸月航行','2小时15分钟')
    Invoke-DemoButton '管理记录'
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '保存固定还原点'
    Invoke-DemoButton '确认保存'
    [void](Find-DemoElement '恢复固定还原点' $true)
    $folder = Join-Path $run 'isolated-test-data\profiles\p-local'
    $main = Join-Path $folder 'manual.sqlite3'
    $pin = Join-Path $folder 'manual.saved.sqlite3'
    $original = Join-Path $folder 'manual.before-v2\r1.godyssey-backup'
    Assert-ManualFormat $main 1
    Assert-ManualFormat $pin 1
    $digest = Get-DemoFileDigest $pin
    if (Test-Path -LiteralPath $original) { throw 'Integer write triggered early upgrade.' }
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '编辑'
    Set-UnknownTime $true
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('仅记足迹','自动副本已同步') @('0分钟','2小时15分钟')
    Assert-ManualFormat $main 2
    Assert-ManualFormat $original 1
    $before = Get-DemoFileDigest $original
    Invoke-DemoButton '编辑'
    Set-UnknownTime $false
    Set-ManualField '小时' '1'
    Set-ManualField '分钟' '30'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('1小时30分钟','自动副本已同步') @('仅记足迹')
    Write-Output 'PASS: pinned 135 minutes in v1, preserved original before upgrade, recorded unknown and then 90 minutes in v2.'

    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '恢复固定还原点'
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('已恢复全部手填记录','2小时15分钟') @('1小时30分钟')
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('纸月航行','2小时15分钟') @('1小时30分钟')
    Assert-ManualFormat $main 2
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '回到恢复前'
    Invoke-DemoButton '确认回到恢复前'
    Assert-DemoText @('已回到恢复前的手填记录','1小时30分钟') @('2小时15分钟')
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('1小时30分钟','撤销上次手填') @('2小时15分钟')
    Invoke-DemoButton '撤销上次手填'
    Assert-DemoText @('已撤销上次手填操作','本月足迹') @('小时','分钟')
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('1条记录','2026-08','仅记足迹') @('小时','分钟')
    Write-Output 'PASS: v1 content restored into v2, returned to 90, undo restored unknown, persisted across three restarts.'

    Restart-TestHost '--fixture'
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '管理记录 · 1 待核对'
    Assert-DemoText @('仅记足迹','已知3小时','与平台记录可能重叠')
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '恢复固定还原点'
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('已恢复全部手填记录','3小时','1个来源','1待核对') @('5小时15分钟')
    Invoke-DemoButton '管理记录 · 1 待核对'
    Assert-DemoText @('2小时15分钟','已知3小时','待核对') @('仅记足迹')
    Assert-ManualFormat $main 2
    if (($digest -ne (Get-DemoFileDigest $pin)) -or ($before -ne (Get-DemoFileDigest $original))) {
        throw 'Restore changed a protected original.'
    }
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '切回演示'
    Assert-AnnualOverview -absent @('纸月航行','自定义甲','待核对')
    Write-Output 'PASS: platform conflict recomputed after restore, both original copies unchanged, demo isolated.'
}

function Test-UnknownFlow {
    Assert-UnknownHost
    $absent = @('小时','分钟','环星假日','潮汐之外','月度主角')
    Invoke-DemoButton '打开 08 月 · 重返深蓝'
    Invoke-DemoButton '查看全部'
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Set-UnknownTime $true
    Set-ManualField '游玩天数（选填）' '0'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('本月游玩天数须为1到31的整数') @('小时','分钟')
    Set-ManualField '游玩天数（选填）' ''
    Save-DemoWindow 'unknown-form'
    Invoke-DemoButton '保存记录'
    [void](Find-DemoElement '进入 08 月' $true)
    Assert-DemoText @('已证实游玩1款','1款游戏','1个来源','本月足迹') $absent
    Invoke-DemoButton '进入 08 月'
    Assert-DemoText @('纸月航行','仅记足迹','已证实游玩1款') $absent
    Save-DemoWindow 'unknown-month'
    Invoke-DemoButton '查看全部'
    Assert-DemoText @('手填·自定义甲·PC','已记录1款') $absent
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '年度总览'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('2026-08','仅记足迹','自动副本已同步') $absent
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '保存固定还原点'
    Invoke-DemoButton '确认保存'
    [void](Find-DemoElement '恢复固定还原点' $true)
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '编辑'
    Set-UnknownTime $false
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('请填写时长或选择')
    Set-ManualField '小时' '1'
    Set-ManualField '分钟' '30'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('1小时30分钟','自动副本已同步') @('仅记足迹')
    Save-DemoWindow 'unknown-edited'
    Write-Output 'PASS: month-only trace, blank day count, pinned archive, edited to 90 minutes.'
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('1小时30分钟','纸月航行','已知时长小计')
    Invoke-DemoButton '撤销上次手填'
    Assert-DemoText @('已撤销上次手填操作','本月足迹','已证实游玩1款') $absent
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('1条记录','2026-08','仅记足迹','纸月航行') $absent
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Set-UnknownTime $true
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('核对重叠记录','仅记足迹','确认记录互不重复','仅留作备查') @('0分钟','2小时15分钟')
    Save-DemoWindow 'unknown-overlap'
    Invoke-DemoButton '返回修改'
    Set-UnknownTime $false
    Set-ManualField '小时' '0'
    Set-ManualField '分钟' '0'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('核对重叠记录','0分钟','仅记足迹')
    Invoke-DemoButton '仅留作备查'
    Assert-DemoText @('2条记录','仅备查','0分钟','仅记足迹')
    Write-Output 'PASS: persisted 90 minutes, undo, second restart, duplicate review, zero as reference.'
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '恢复固定还原点'
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('已恢复全部手填记录','已证实游玩1款','本月足迹') $absent
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('1条记录','仅记足迹') $absent
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '回到恢复前'
    Invoke-DemoButton '确认回到恢复前'
    Assert-DemoText @('已回到恢复前的手填记录','本月足迹') $absent
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('2条记录','仅备查','0分钟','仅记足迹')
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '切回演示'
    Assert-AnnualOverview -absent @('纸月航行','自定义甲','仅记足迹')
    Invoke-DemoButton '打开 08 月 · 重返深蓝'
    Invoke-DemoButton '09 月'
    Assert-DemoText @('长风原野','12天','19小时') @('纸月航行','成就','解锁')
    Invoke-DemoButton '查看全部'
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Set-ManualField '游戏名' '九月的空信封'
    Invoke-DemoButton '保存记录'
    Invoke-DemoButton '进入 09 月'
    Assert-DemoText @('九月的空信封','已知时长小计2小时15分钟') @('纸月航行','长风原野',$annualDuration)
    Invoke-DemoButton '08 月'
    Assert-DemoText @('纸月航行','仅记足迹','已证实游玩1款') ($absent + @('九月的空信封'))
    Save-DemoWindow 'unknown-switch'
    Invoke-DemoButton '09 月'
    Assert-DemoText @('九月的空信封','2小时15分钟') @('纸月航行','仅记足迹')
    Invoke-DemoButton '切回演示'
    Assert-AnnualOverview -absent @('纸月航行','自定义甲','九月的空信封')
    Write-Output 'PASS: restored trace-only SQLite, restarted, returned to pre-restore records, switched personal months, isolated demo.'
}
