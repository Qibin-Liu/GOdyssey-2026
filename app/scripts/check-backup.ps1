# 仅供 check-desktop.ps1 -Archive 在独立临时目录调用。无路径参数，不访问个人宿主。
function Get-ArchiveTestFolder {
    if (!$Archive -or $Manual -or $Experience -or (Split-Path -Leaf $exe) -ne 'isolated.exe') { throw 'Isolated host required.' }
    $base = (Resolve-Path -LiteralPath $run).Path
    if ((Split-Path -Parent $base) -ne $check -or (Split-Path -Leaf $base) -notmatch '^isolated-[a-f0-9]{32}$') {
        throw 'Unexpected test directory.'
    }
    $current = $base
    foreach ($part in @('isolated-test-data', 'profiles', 'p-local')) {
        $current = Join-Path $current $part
        $item = Get-Item -LiteralPath $current -Force
        if (!$item.PSIsContainer -or $item.Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint)) {
            throw 'Invalid test directory.'
        }
    }
    return $current
}

function Move-ArchiveTestFile([string] $file, [string] $key) {
    if (!$process.HasExited) { throw 'Close the isolated host first.' }
    if ($file -notin @('manual.sqlite3','manual.auto-a.sqlite3','manual.auto-b.sqlite3') -or $key -notmatch '^[a-z0-9-]+$') {
        throw 'Unexpected test file.'
    }
    $folder = Get-ArchiveTestFolder
    $from = Get-Item -LiteralPath (Join-Path $folder $file)
    $to = [System.IO.Path]::GetFullPath((Join-Path $run ($key + '.held')))
    if ($from.DirectoryName -ne $folder -or (Split-Path -Parent $to) -ne $run -or
        $from.Attributes.HasFlag([System.IO.FileAttributes]::ReparsePoint) -or (Test-Path -LiteralPath $to)) {
        throw 'Refused to leave the temporary test directory.'
    }
    Move-Item -LiteralPath $from.FullName -Destination $to
}

function New-InvalidArchiveTestFile([string] $file) {
    if (!$process.HasExited -or $file -notin @('manual.sqlite3','manual.auto-a.sqlite3')) { throw 'Bad synthetic target.' }
    $path = Join-Path (Get-ArchiveTestFolder) $file
    $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::CreateNew)
    try {
        $bytes = [System.Text.Encoding]::ASCII.GetBytes('deliberately-invalid-synthetic-sqlite')
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
}

function Assert-ArchiveDemo {
    Invoke-DemoButton '切回演示'
    Assert-AnnualOverview -extra @('我的报告') -absent @('纸月航行','自定义甲','恢复固定还原点','备份与恢复')
}

function Test-ArchiveFlow {
    if (Test-Path -LiteralPath (Join-Path $run 'isolated-test-data')) { throw 'Demo accessed the personal namespace.' }
    Invoke-DemoButton '打开 08 月 · 重返深蓝'
    Invoke-DemoButton '查看全部'
    Invoke-DemoButton '手动补录'
    Set-TestRecord
    Set-ManualField '备注（选填）' '虚构备注'
    Invoke-DemoButton '保存记录'
    [void](Find-DemoElement '管理记录' $true)
    Assert-DemoText @('2小时15分钟','纸月航行','备份与恢复') @('虚构备注')
    $folder = Get-ArchiveTestFolder
    $primary = Join-Path $folder 'manual.sqlite3'
    $saved = Join-Path $folder 'manual.saved.sqlite3'
    $previous = Join-Path $folder 'manual.before-restore.sqlite3'
    $preReturn = Join-Path $folder 'manual.before-return.sqlite3'
    $autoA = Join-Path $folder 'manual.auto-a.sqlite3'
    $autoB = Join-Path $folder 'manual.auto-b.sqlite3'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('自动副本已同步','1条记录','备份与恢复')
    Save-DemoWindow 'archive-manage'
    Invoke-DemoButton '备份与恢复'
    Assert-DemoText @('主库正常','修订1','1条','自动副本已同步','UTC','未加密') @('虚构备注','纸月航行')
    Invoke-DemoButton '保存固定还原点'
    Assert-DemoText @('保存固定还原点？','确认保存','取消')
    Invoke-DemoButton '确认保存'
    [void](Find-DemoElement '恢复固定还原点' $true)
    Assert-DemoText @('固定还原点已保存','自动副本已同步')
    $pin = Get-DemoFileDigest $saved
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '编辑'
    Set-ManualField '小时' '1'
    Set-ManualField '分钟' '30'
    Set-ManualField '备注（选填）' '临时新备注'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('1小时30分钟','自动副本已同步')
    if ($pin -ne (Get-DemoFileDigest $saved)) { throw 'Automatic rotation overwrote saved.' }
    Invoke-DemoButton '备份与恢复'
    Assert-DemoText @('修订2','修订1','固定还原点','自动副本A','自动副本B')
    Save-DemoWindow 'archive-points'
    Invoke-DemoButton '更新固定还原点'
    Assert-DemoText @('替换固定还原点？','确认替换','原固定还原点会被本次内容替换')
    Invoke-DemoButton '取消'
    if ($pin -ne (Get-DemoFileDigest $saved)) { throw 'Canceled pin changed saved.' }
    $before = Get-DemoFileDigest $primary
    Invoke-DemoButton '恢复固定还原点'
    Assert-DemoText @('恢复全部手填记录？','修订2','修订1','确认整库恢复','UTC','备注','平台数据与合成演示保持不变')
    Save-DemoWindow 'archive-confirm'
    Invoke-DemoButton '取消'
    Assert-DemoText @('可用还原点','修订2') @('确认整库恢复')
    if ($before -ne (Get-DemoFileDigest $primary) -or (Test-Path -LiteralPath $previous)) { throw 'Canceled restore changed primary.' }
    Write-Output 'PASS: 135 min pinned, edited to 90, two canceled confirmations left SQLite files unchanged.'

    # 确认页打开以后，加入一份同档案有效副本，让先前的状态版本过期。
    Invoke-DemoButton '恢复固定还原点'
    [System.IO.File]::Copy($saved, $preReturn, $false)
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('版本已变化','重新选择并确认','回退前副本','可用还原点') @('确认整库恢复')
    if ($before -ne (Get-DemoFileDigest $primary) -or (Test-Path -LiteralPath $previous)) { throw 'Replayed stale restore.' }
    Save-DemoWindow 'archive-stale'
    Invoke-DemoButton '恢复固定还原点'
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('已恢复全部手填记录','2小时15分钟','纸月航行') @('1小时30分钟','临时新备注','虚构备注')
    Invoke-DemoButton '管理记录'
    Invoke-DemoButton '编辑'
    $note = Find-DemoElement '备注（选填）' $false 'Edit'
    if ($note.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -ne '虚构备注') {
        throw 'Synthetic note did not follow the selected archive.'
    }
    Invoke-DemoButton '取消'
    Invoke-DemoButton '关闭'
    Assert-ArchiveDemo
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('纸月航行','2小时15分钟','1款游戏')
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '回到恢复前'
    Assert-DemoText @('确认回到恢复前','恢复前副本','修订2','回退前副本')
    Save-DemoWindow 'archive-return'
    Invoke-DemoButton '确认回到恢复前'
    Assert-DemoText @('已回到恢复前的手填记录','1小时30分钟') @('2小时15分钟')
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('1小时30分钟','撤销上次手填')
    Invoke-DemoButton '备份与恢复'
    Assert-DemoText @('修订4','回退前副本','恢复前副本','修订3','固定还原点')
    Save-DemoWindow 'archive-returned'
    Invoke-DemoButton '关闭'
    Write-Output 'PASS: stale restore rejected, 135 min and original note restored, restarted, returned to 90 min across another restart.'

    # 同一个隔离档案回放到修订 3。先收起更高版本，再在编辑期间把修订 4 放回自动槽。
    Close-TestHost
    Move-ArchiveTestFile 'manual.sqlite3' 'current-r4'
    Move-ArchiveTestFile 'manual.auto-a.sqlite3' 'held-a'
    Move-ArchiveTestFile 'manual.auto-b.sqlite3' 'held-b'
    [System.IO.File]::Copy($preReturn, $primary, $false)
    [System.IO.File]::Copy($preReturn, $autoA, $false)
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Assert-DemoText @('2小时15分钟')
    Invoke-DemoButton '管理记录'
    Invoke-DemoButton '编辑'
    Set-ManualField '分钟' '20'
    [System.IO.File]::Copy((Join-Path $run 'current-r4.held'), $autoB, $false)
    $behind = Get-DemoFileDigest $primary
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('主库版本待核对','已暂停补录','备份与恢复') @('纸月航行','重试同一操作','保存记录','管理记录')
    if ($behind -ne (Get-DemoFileDigest $primary)) { throw 'Stale live connection changed data.' }
    Save-DemoWindow 'archive-behind'
    Invoke-DemoButton '备份与恢复'
    Assert-DemoText @('主库版本待核对','修订3','修订4','自动副本B')
    Invoke-DemoButton '恢复自动副本 B'
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('已恢复全部手填记录','1小时30分钟') @('2小时20分钟')
    Write-Output 'PASS: live stale manual_apply withheld previous data and refused writes, newer automatic point restored.'

    Close-TestHost
    Move-ArchiveTestFile 'manual.auto-a.sqlite3' 'preserved-auto'
    New-InvalidArchiveTestFile 'manual.auto-a.sqlite3'
    $badCopy = Get-DemoFileDigest $autoA
    Restart-TestHost
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('部分副本无法使用','1小时30分钟')
    Invoke-DemoButton '编辑'
    Set-ManualField '分钟' '31'
    Invoke-DemoButton '保存记录'
    Assert-DemoText @('1小时31分钟')
    Invoke-DemoButton '备份与恢复'
    Assert-DemoText @('自动副本A未通过校验','主库正常') @('恢复自动副本A')
    if ($badCopy -ne (Get-DemoFileDigest $autoA)) { throw 'Damaged copy was overwritten.' }
    Write-Output 'PASS: one damaged automatic copy retained and unselectable, healthy primary still editable.'

    foreach ($fault in @('damaged','missing')) {
        Close-TestHost
        Move-ArchiveTestFile 'manual.sqlite3' ('preserved-' + $fault)
        $label = if ($fault -eq 'damaged') { '主库损坏' } else { '主库丢失' }
        if ($fault -eq 'damaged') { New-InvalidArchiveTestFile 'manual.sqlite3' }
        Restart-TestHost
        Invoke-DemoButton '我的报告'
        Assert-DemoText @($label,'备份与恢复','重新读取') @('纸月航行','管理记录','保存记录','手动补录','0条')
        Save-DemoWindow ('archive-' + $fault)
        Invoke-DemoButton '备份与恢复'
        Assert-DemoText @($label,'条数未知','固定还原点','UTC') @('纸月航行','虚构备注')
        Save-DemoWindow ('archive-' + $fault + '-points')
        Invoke-DemoButton '恢复固定还原点'
        Assert-DemoText @('条数未知','修订1','1条','无法创建可回退的当前副本')
        Invoke-DemoButton '确认整库恢复'
        Assert-DemoText @('已恢复全部手填记录','2小时15分钟','1款游戏')
        if ($fault -eq 'damaged' -and @(Get-ChildItem -LiteralPath $folder -File -Filter 'manual.damaged-*.sqlite3').Count -lt 1) {
            throw 'Missing quarantined damaged file.'
        }
        Assert-ArchiveDemo
        Write-Output "PASS: $fault primary, independent status with unknown count, saved point recovered, demo isolated."
    }
    Restart-TestHost '--fixture'
    Invoke-DemoButton '我的报告'
    [void](Find-DemoElement '管理记录 · 1 待核对' $true)
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '恢复固定还原点'
    Invoke-DemoButton '确认整库恢复'
    [void](Find-DemoElement '管理记录 · 1 待核对' $true)
    Assert-DemoText @('已恢复全部手填记录','1款游戏','3小时','1个来源') @('5小时15分钟',$annualDuration)
    Invoke-DemoButton '管理记录 · 1 待核对'
    Assert-DemoText @('待核对','已知3小时','Steam','2小时15分钟')
    Save-DemoWindow 'archive-platform-review'
    Invoke-DemoButton '关闭'
    Assert-ArchiveDemo
    Write-Output 'PASS: reloaded the isolated platform snapshot, overlap withheld, only 3 hours counted, full-year total remains demo-only.'

    # 特别验证零值。空库仍有修订，能固定和恢复。保存固定副本不能消耗撤销历史。
    Invoke-DemoButton '我的报告'
    Invoke-DemoButton '管理记录 · 1 待核对'
    Invoke-DemoButton '删除'
    Invoke-DemoButton '确认删除'
    Assert-DemoText @('0条记录','还没有手填记录') @('纸月航行')
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '更新固定还原点'
    Assert-DemoText @('当前为0条','确认替换','原固定还原点会被本次内容替换','原固定副本')
    Invoke-DemoButton '确认替换'
    Assert-DemoText @('固定还原点已保存','0条')
    if ($pin -eq (Get-DemoFileDigest $saved)) { throw 'Fixed point was not replaced.' }
    Invoke-DemoButton '关闭'
    Invoke-DemoButton '撤销上次手填'
    Assert-DemoText @('1条记录','2小时15分钟','待核对')
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '恢复固定还原点'
    Assert-DemoText @('所选副本为0条','恢复后手填列表将为空','确认整库恢复')
    Save-DemoWindow 'archive-empty-confirm'
    Invoke-DemoButton '确认整库恢复'
    Assert-DemoText @('已恢复全部手填记录','3小时','管理记录') @('待核对','5小时15分钟')
    Invoke-DemoButton '管理记录'
    Assert-DemoText @('0条记录','还没有手填记录')
    Invoke-DemoButton '备份与恢复'
    Invoke-DemoButton '回到恢复前'
    Invoke-DemoButton '确认回到恢复前'
    Invoke-DemoButton '管理记录 · 1 待核对'
    Assert-DemoText @('1条记录','2小时15分钟','待核对')
    Invoke-DemoButton '关闭'
    Assert-ArchiveDemo
    Write-Output 'PASS: replaced the saved point with 0 entries, undo remained available, restored empty, returned to pending review.'
}
