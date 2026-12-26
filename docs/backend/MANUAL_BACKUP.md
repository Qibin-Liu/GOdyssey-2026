# 手动补录的本机备份与恢复

只处理一个档案的手填记录，不修改平台库或演示。备份包括标题、备注、状态、作品关联、重叠确认、最近一步撤销和请求摘要。**文件没有加密。请保存在本人控制的本机非同步目录。不要放入代码库、发行包、网盘、共享盘或聊天附件。**

## 应该用哪一种

| 情况 | 建议 |
| --- | --- |
| 刚刚误删 | 先使用手填功能的单步撤销。 |
| 误改后又操作了几次 | 立即停止修改，查看可用还原点。选择修改前的版本。 |
| 准备集中调整一批记录 | 用 `save` 固定一份还原点。后续自动备份不替换它。 |
| 担心整个目录丢失 | 用 `export` 在另一块本地磁盘保存独立副本，随后用 `preview` 核对。 |
| 主库损坏或丢失 | 先看 `status`。原档案标识仍在时可从通过校验的还原点恢复。 |
| 整个目录或档案标识已丢失 | 用之前导出的独立文件恢复到全新空目录，使用原档案别名。只有同目录自动备份时，无法保证整盘或整目录丢失后的恢复。 |

新版后端在每次手填成功提交后轮换两份自动备份，重新打开时补齐缺失的最新一份。两份代表近两次成功备份的版本，不按天保留。手动保存、导出和恢复均由用户发起。打开演示不访问个人目录。

## 首次记录时长未知

支持未知时长的版本会在首次保存这类日、月记录前，先在档案内的 `manual.before-v2` 目录保留一份升级前的独立文件。文件名形如 `r3.godyssey-backup`，数字表示当时的修订号。只浏览或只记录整数分钟不会触发这次升级。旧程序和旧维护工具无法读取升级后的手填库，撤销或恢复旧记录也不会把已升级的库降回旧版。

这份文件不会占用固定还原点，也不参加自动轮换。它可能含有备注和删除前的记录，**没有加密，不会自动清除**。升级中断后可能仍有已核验的旧副本。若只剩这份文件而档案标识已丢失，请保留原目录，使用新版工具按下方「从独立文件恢复」的步骤，在空白新目录核对并恢复。桌面还原点列表不列出独立文件。整盘丢失仍需依靠事先在另一块本地磁盘导出的备份。

## 在桌面程序里操作

打开新版普通 Windows 桌面程序，选择 **我的报告 → 备份与恢复**。在「管理记录」中也能打开。若手填列表暂时读不到，可以在读取失败页直接查看还原点。只读声画试演和普通浏览器预览没有个人备份权限。程序入口与界面示例见[桌面操作和验收记录](../frontend/manual-backup.md)。

1. 批量修改前选「保存固定还原点」。已有固定副本时会显示「更新固定还原点」，确认后替换原来那一份。要同时保留多个版本，另用下方本机工具导出到不同文件。
2. 需要恢复时，核对当前手填库和选中副本的修订号、记录条数及修改时间。自动副本 A、B 轮换使用，字母不能判断先后。**恢复替换整个档案的手填内容**，包括备注、作品关联及单步撤销历史。选择 0 条的副本会得到空列表。条数未知时不能当成 0 条。
3. 确认整库恢复后，检查新列表和待核对记录。恢复前主库可读且已成功保全时，选「回到恢复前」可以找回此前的内容。这与手填的「撤销上次手填」分开。主库丢失或损坏时，无法为本次恢复创建能回退到原内容的还原点。此时若仍有「恢复前副本」，它来自更早的操作，选择前务必核对修订号与时间。
4. 若状态提示版本已变，重新查看后再选择。标为不可用的副本不能恢复。自动副本不可用时，仍可选择通过核验的固定还原点。恢复结果不明确时先刷新状态并重读手填记录，避免连续确认。

旧版桌面程序没有此入口，旧版手填档案若尚无自动副本，可先用工具查看状态并导出。**本机维护工具不会常驻后台，也不会主动查找或备份个人档案。**

## Windows 本机工具

维护工具与正式应用分开存放，没有默认扫描目录。直接运行或带 `--help` 只显示帮助。请选用配套的新版 `manual_backup.exe`。M1 没有替换 `backend\local-tools\manual_backup.exe`，旧副本只能处理原版手填库。[开发复核](manual-backup-ipc.md#复核)会在 Cargo 构建目录生成新版工具。以下命令供用户在 PowerShell 中按需执行。示例中的别名对应当前桌面宿主，若实际使用其他档案，请先改成相应值。

### 1. 查看状态

先退出 GOdyssey。根目录应指向包含 `profiles` 的目录。不要把 `profiles\p-local` 本身当成根目录。

```powershell
$tool = Read-Host '请输入与当前桌面版本配套的 manual_backup.exe 完整路径'
$root = Join-Path -Path $env:LOCALAPPDATA -ChildPath 'GOdyssey'
$alias = 'local'
$state = & $tool $root $alias status | ConvertFrom-Json
$state | Select-Object primary, automatic, revision, entries, unusable
$state.points | Format-Table slot, revision, entries, canUndo, modifiedAt
```

`primary` 表示手填主库。未初始化为 `empty`，正常为 `ready`，丢失为 `missing`，损坏为 `damaged`，落后于有效副本或同版内容不符为 `behind`。`entries` 为当前手填记录总数，包含备查和待核对项。无法核对主库时条数为空。不要把空值当成零。时间为文件最后修改的 UTC 时间，不能作为游玩日期。

`automatic` 为 `current` 表示有副本与当前库一致，`outdated` 表示只保留较早的版本，`recoverable` 表示主库异常但有可核对的自动副本，`unavailable` 表示当前无可用自动副本，`empty` 表示尚无历史。只可选择 `points` 中列出的版本。`unusable` 中的文件不会被自动覆盖。

### 2. 固定一个还原点或导出独立文件

`save` 会用当前内容替换上次明确保存的 `saved` 还原点。若需要保留多个版本，请使用不同文件名导出。每次执行维护操作前先核对所选档案及记录数。

```powershell
$state = & $tool $root $alias save $state.version | ConvertFrom-Json
$state.points | Format-Table slot, revision, entries, modifiedAt
```

独立文件要求已存在的本地目录和全新的文件名，后缀必须是 `.godyssey-backup`。文件路径由操作者指定，网页无法传入。选择档案目录以外的非同步目录，避免映射盘或云同步文件夹。若导出异常中断，目标目录可能留有 `.godyssey-*.part` 临时文件。临时文件也可能含有个人信息，不能用于恢复。

```powershell
$file = Read-Host '请输入完整的新文件路径，后缀为 .godyssey-backup'
& $tool $root $alias export $file $state.version
& $tool $root $alias preview $file
```

### 3. 从固定槽位恢复

恢复是整库替换。先检查版本、条数和保存时间。不要根据 A、B 的字母顺序猜测新旧。下例只有输入与列表相同的槽位名并再次确认才会执行。恢复前可先导出当前主库。

```powershell
$state = & $tool $root $alias status | ConvertFrom-Json
$state.points | Format-Table slot, revision, entries, modifiedAt
$slot = Read-Host '输入要还原的 slot，直接回车取消'
if ($slot -and $slot -cin $state.points.slot -and (Read-Host '确认整库恢复请输入 RESTORE') -ceq 'RESTORE') {
    & $tool $root $alias restore $slot $state.version --confirm
}
```

| 槽位 | 内容 |
| --- | --- |
| `autoA`、`autoB` | 两个自动轮换位置，选择时查看各自修订号与条数。 |
| `saved` | 用户最近一次主动固定的还原点。 |
| `beforeRestore` | 上一次成功保全的恢复前手填库。可用它撤回一次整库恢复。 |
| `beforeReturn` | 选择 `beforeRestore` 时另行保全的原库，避免提前覆盖选中的副本。 |

损坏的原库会以 `manual.damaged-*.sqlite3` 保留在同一个档案目录内，仍须作为个人资料妥善保管。若只有主库丢失，恢复时无需先新建记录。恢复会生成新修订，原来的单步撤销随备份内容保留。重新打开应用后，手填记录会按当前平台证据重新核对。

### 4. 从独立文件恢复

将 `$root` 设置为原档案根目录或真正空白的新根目录，别名必须与备份一致。先预览，再用预览结果中的专用版本确认。不同实例的同名档案不能互相覆盖。新目标可以没有个人目录，但不得已经存在另一份手填库或平台历史。

```powershell
$file = Read-Host '请输入已保存的 .godyssey-backup 文件完整路径'
$preview = & $tool $root $alias preview $file | ConvertFrom-Json
$preview | Select-Object primary, currentEntries, backupRevision, backupEntries, canUndo
if ($preview.version -and (Read-Host '核对完目标和备份后，确认恢复请输入 RESTORE') -ceq 'RESTORE') {
    & $tool $root $alias recover $file $preview.version --confirm
}
```

### 遇到错误

- `versionConflict` 表示目标、备份或状态已经变化。重新查看并核对，不能直接复用旧确认。
- `unavailable` 表示当前无法安全处理。先关闭应用及占用文件的程序，检查磁盘空间和档案目录。若仍失败，保留原件。不要手动删除数据库日志、实例标识或损坏的文件。
- `invalidInput` 表示参数不合法、缺少明确确认或导出文件已存在。`notFound` 表示所选槽位没有可用还原点。
- 工具成功退出码为 0，失败为 2。状态和错误不显示标题、备注或内部档案标识。备份校验用于发现意外损坏，仅使用本人可信的本机文件。

开发复核及命令接入说明见[后端备份协议和验证](manual-backup-ipc.md)。
