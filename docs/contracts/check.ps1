#requires -Version 7.5
# 仅检查相邻的合成样本。无需安装模块、联网或读取玩家数据。
$ErrorActionPreference = 'Stop'
$schema = Join-Path $PSScriptRoot 'library_snapshot.v2.schema.json'
$json = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'example.synthetic.json') -Encoding UTF8 -Raw
if (-not (Test-Json -Json $json -SchemaFile $schema)) { throw '样本不符合快照契约' }
$sample = ConvertFrom-Json -InputObject $json -DateKind String
if ($sample.mode -ne 'synthetic') { throw '仅接受合成样本' }
$games = $sample.sources.games
foreach ($ref in @($games.play.window) + @($games.unlocks.window) + @($sample.sources.completePlayWindows)) {
    if ($ref -notin $sample.windows.PSObject.Properties.Name) { throw "未定义的时间窗 $ref" }
}
foreach ($key in 'aug', 'sep') {
    $expected = if ($key -eq 'aug') { 9, 86, '潮汐之外', 38 } else { 6, 41, '长风原野', 19 }
    if ($sample.windows.$key.coverage -ne 'complete') { throw "月份覆盖不完整 $key" }
    $rows = foreach ($source in $sample.sources) {
        if ($key -notin $source.completePlayWindows) { throw "时长覆盖不完整 $key" }
        foreach ($game in $source.games) {
            $play = @($game.play | Where-Object { $_.window -eq $key -and $_.seconds -gt 0 })
            if ($play.Count -gt 1) { throw "重复的月时长 $($game.id)" }
            if ($play.Count) { [pscustomobject]@{ Title = $game.title; Hours = $play[0].seconds / 3600 } }
        }
    }
    $total = ($rows | Measure-Object -Property Hours -Sum).Sum
    $top = ($rows | Sort-Object -Property Hours -Descending)[0]
    if ($rows.Count -ne $expected[0] -or $total -ne $expected[1] -or
        $top.Title -ne $expected[2] -or $top.Hours -ne $expected[3]) { throw "月度汇总不符 $key" }
    Write-Output "$key $($rows.Count) 款，合计 $total 小时，《$($top.Title)》$($top.Hours) 小时"
}
$tides = $games | Where-Object id -EQ 'tides'
$dates = ($tides.play | Where-Object window -EQ 'returnDates').activeDates
if ($sample.windows.returnDates.coverage -ne 'complete' -or $dates.Count -ne 2 -or
    $dates[0] -ne '2026-05-06' -or $dates[1] -ne '2026-08-08' -or
    ([datetime]$dates[1] - [datetime]$dates[0]).Days -ne 94) { throw '重返间隔不符' }
$events = ($tides.unlocks | Where-Object window -EQ 'aug').events
$zone = [TimeZoneInfo]::FindSystemTimeZoneById($sample.reportZone)
if (($events.id | Sort-Object -Unique).Count -ne 16 -or $events.Count -ne 16) { throw '解锁数量不符' }
foreach ($event in $events) {
    $day = [TimeZoneInfo]::ConvertTime([datetimeoffset]$event.at, $zone).ToString('yyyy-MM-dd')
    if ($day -lt $dates[1] -or $day -ge $sample.windows.aug.until) { throw '解锁日期越界' }
}
$prairie = $games | Where-Object id -EQ 'prairie'
$days = ($prairie.play | Where-Object window -EQ 'sep').activeDates | Sort-Object -Unique
if ($prairie.firstPlayedOn -ne '2026-09-03' -or $days[0] -ne $prairie.firstPlayedOn -or
    $days.Count -ne 12 -or $days[-1] -ge $sample.windows.sep.until) { throw '首玩或活跃天数不符' }
Write-Output '样本通过。重返相隔 94 天，八月主角解锁 16 项。九月主角 9 月 3 日首玩，共 12 天。'
