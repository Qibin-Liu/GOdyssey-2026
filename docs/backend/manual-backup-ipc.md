# 手填备份的桌面协议与验证

本机操作见[手填备份与恢复](MANUAL_BACKUP.md)。后端的 [`DesktopHost::install`](../../backend/desktop/src/lib.rs) 统一注册下列命令。M1 只扩展了[手填分钟的取值](manual-ipc.md)，三个备份命令、固定槽位和状态结构均不变。自动备份随手填库打开或成功提交触发，不依赖新增的页面权限。

## 给桌面宿主与前端

以下三个命令复用随包 `main` 页面的来源检查、后台线程和档案切换保护。前端已在[普通桌面权限清单](../../app/src-tauri/permissions/reports.toml)和[桌面调用入口](../../app/src/desktop.tsx)接入。[声画试演权限](../../app/src-tauri/permissions/showcase.toml)仅允许 `read_demo`。禁止开放通用文件读写、SQL、原始目录或独立文件导入命令。

| 调用 | 含义 |
| --- | --- |
| `invoke("manual_backup_status", {})` | 读取手填库与还原点的元数据。即使主库丢失、损坏而 `manual_list` 已经失败，仍可尝试此调用。 |
| `invoke("manual_backup", { expectedVersion: state.version })` | 用当前可验证的主库更新 `saved`。先向用户说明会替换之前主动保留的版本。 |
| `invoke("manual_restore", { expectedVersion: state.version, slot: point.slot, confirm: true })` | 只允许用户明确确认的整库还原。先展示目标记录数、选中槽位的修改时间和条数。取消时不调用。 |

三个命令均返回完整的 `ArchiveStatus`。顶层参数严格校验。这里的 `version` 只用于备份操作，不能与手填列表版本、备份文件预览版本或修订号互换。

```ts
type Slot = "autoA" | "autoB" | "saved" | "beforeRestore" | "beforeReturn"
type ArchiveStatus = {
  version: string,
  primary: "empty" | "ready" | "missing" | "damaged" | "behind",
  automatic: "empty" | "current" | "outdated" | "recoverable" | "unavailable",
  revision: string | null,
  entries: number | null,
  points: Array<{
    slot: Slot, revision: string, entries: number, canUndo: boolean, modifiedAt: string
  }>,
  unusable: Slot[]
}
```

- `points` 只包含已经过校验的副本，不保证按时间排列。修订号是整数的十进制字符串。时间为文件修改时刻的 UTC 字符串，条数包含备查和待核对项。不要渲染不存在的条数为零。未初始化时不创建手填主库。
- 状态查询只显示元数据。出现 `behind` 时禁止继续提交或覆盖备份，应让用户比较已核验的还原点。发现 `unusable` 时保留相应文件，不能将它列作可选恢复来源。
- 即使手填页已经打开，发现新放回的有效副本修订更高，或与主库同修订但内容不同，`manual_list` 和基于旧状态的 `manual_apply` 也会停止。遇到 `unavailable` 时应撤下旧列表并允许独立查询 `manual_backup_status`。单个副本损坏时只要主库仍健康，就不必关闭手填功能。
- 成功恢复后清空旧表单、确认令牌、手填列表和派生结果，取消或忽略迟到响应。重新调用 `manual_list`，再按需要读取 `read_library`。宿主只配置手填功能时，惰性打开的个人平台缓存会在恢复后撤下并随下次 `manual_list` 重新加载。若平台证据变化，需要核对的手填项会返回 `review`。
- 错误使用原有 `{code, field?}` 形式。`versionConflict` 需重新查询状态并再次确认。`notFound` 表示选中的还原点已不可用。`unavailable` 包含档案身份不明、格式不兼容、被其他操作占用或无法保全当前数据等情况。不得自动清空、删除、降级到演示或静默替换主库。
- 自动备份失败不会撤销一次已经成功的手填提交。若界面需要展示副本健康度，应查询 `manual_backup_status`，不要从 `manual_apply` 成功推断自动副本已更新。
- `manual_backup_status` 和 `manual_backup` 不包含文件路径、档案标识、备注或原始记录。手填备份状态与平台库的 `library_status.backup` 各自独立。

## 前端联调样本

[11 种合成状态](manual-backup-fixtures.json)的顶层键仅用于选场景，例如读取 `fixtures.afterDelete` 即得到一份完整的命令响应。[命令层测试](../../backend/desktop/tests/manual/backup.rs)在隔离的临时档案中实际执行保存、删除、恢复、回退和故障演练。测试只将档案专属的 `version` 和文件修改时间 `modifiedAt` 替换为固定示例值，其余字段逐项比对。样本仅供开发测试，不装入应用。实际操作用当前档案最新查询得到的版本，不能拿示例值发起写入。

| 场景 | 界面需要区分的情况 |
| --- | --- |
| `uninitialized`、`initialized` | 未建主库时条数未知。打开过但尚未填写的库为 0 条，修订号为 `"0"`。 |
| `saved`、`afterDelete` | 固定副本与自动副本并存。删除最后一条后当前确实是 0 条，仍有可选还原点。 |
| `restored`、`returned` | 恢复后可选 `beforeRestore` 回到恢复前的内容。回退后可用 `beforeReturn` 查看回退前的条数。每次切换都需要重新确认。 |
| `missing`、`damaged`、`behind` | 即使手填列表读取失败，也应保留查看还原点的入口。禁止把失效列表显示为当前记录。主库落后时可展示其条数并提示核对。 |
| `outdated`、`bothAutosUnusable` | 自动副本落后或不可用时，仍按 `points` 显示通过校验的还原点。`unusable` 里的槽位不可选。 |

`canUndo` 描述副本内手填操作的撤销状态，不控制该还原点是否可选。若无法保全当前主库，后端会拒绝恢复，界面应提示保留原件并重新查询。执行 `cargo test --frozen -p godyssey-desktop --test ipc -- manual::backup::documented_backup` 可单独检查样本。

在项目根目录执行 `node --test app/tests/archive.test.ts` 可复核[前端对同一份样本的消费](../../app/tests/archive.test.ts)。本机 Node 24 下 7 项通过。另对 11 个场景分别模拟固定备份、5 个可选位置、5 个过期选择，共 121 组。43 组生成预期的专用命令参数，78 组在发送前拒绝。这项检查在内存中截获调用，不接触桌面档案。普通桌面版的权限共 7 条，试演版只保留读取演示的 1 条。独立维护工具和测试样本不随包。

## 手填库版本与升级

手填 SQLite 的 `PRAGMA user_version` 与平台 JSON 快照版本、手填修订号、IPC 的 `version` 相互独立。新建库仍从 v1 开始。两版共用表结构，已知分钟的 JSON、旧请求摘要与原确认保留。主库、五种还原点、独立文件及撤销内容统一检查归属、格式、校验值和字段约束。v1 只接受原整数。v2 还允许按日、按月显式填 `minutes: null`，并将库版本纳入内容校验。两版都拒绝缺键。未知格式的主库禁止写入，未知格式的槽位单列为不可用。

1. 只读、整数写入、拒绝的请求和旧请求重放都不会升级。首次写入未知值时，后端先在 `BEGIN IMMEDIATE` 内校验版本、回执和冲突，获取备份发布锁后复核未修改的主库，保留一份独立 v1 副本。自动轮换仍在普通提交后进行。
2. 受信任的后端只在当前档案的 `manual.before-v2/r<修订号>.godyssey-backup` 写入升级前副本。该文件不参加轮换，不占固定槽位，不在 `points` 中。校验完成且落盘后再核对已发布的副本。重试仅复用归属、格式、修订和内容匹配的文件，无法保全时拒绝升级。不能向 WebView 暴露文件名、路径参数或通用导入权限。
3. 库版本、记录、撤销、修订、请求摘要和校验值一次提交。异常退出可能留下一份原版副本。未提交的升级由 SQLite 回滚，提交后中断可按原请求重试。若标识已丢失、仅剩升级前的目录，禁止就地重建。可用配套工具预览独立文件并恢复到空白新档案。
4. 恢复取主库、所有有效还原点和所选副本中的最高已知格式，在暂存库内升级。仅有 v1 历史时继续使用 v1。恢复旧内容或撤销不会把现有 v2 降回 v1。跨版恢复不就地修改所选 v1 文件。若选中自动槽且另一槽保留唯一更新内容，本次可返回 `outdated`。下次打开或提交仍按通常的自动轮换规则处理。要长期保留某版，请先固定或另行导出。
5. 恢复后重读列表，按当前平台快照重新计算待核对状态。仅有累计数字时不与未知分钟作数值比较，后来补填需重新核对。成功请求的回执随可读原库合入，旧请求重试不会重做变更或吃掉一次撤销。旧程序和旧版独立工具不能读取 v2。

## 恢复与存储保证

[手填备份模块](../../backend/src/store/manual/archive/mod.rs)使用本机 SQLite 备份 API 生成同目录临时副本，校验后刷盘并原子替换。保留 `manual.auto-a.sqlite3`、`manual.auto-b.sqlite3`、`manual.saved.sqlite3`、`manual.before-restore.sqlite3` 和按需生成的 `manual.before-return.sqlite3`。同一修订的相同内容不重复轮换。平台库与 JSON 快照不参与手填恢复。

[校验](../../backend/src/store/manual/archive/inspect.rs)包括库版本、已知表结构、档案别名与实例、SQLite 页面、记录内容、撤销及回执校验和。未知版本、不同实例、缺少归属标识时不得猜测归属。异常退出残留的临时文件不作为还原点。主库和备份不做加密。校验和不证明外部文件来源可信。

[恢复逻辑](../../backend/src/store/manual/archive/write.rs)先取得独占锁，重新核对已展示的版本，暂存并检查选定副本，保全当前可读原库或隔离损坏原件，随后切换主库。恢复产生新修订，并尽可能保留原主库已确认的请求摘要。旧窗口的未完成请求不能按旧版本写入。恢复本身不登录、不同步、不改平台事实。损坏原件保留在本机，不自动清除。

[独立文件](../../backend/src/store/manual/archive/portable.rs)仅由受信任的本机工具操作。要求绝对路径、固定后缀、目录不经过符号链接或联接点。禁止 UNC 路径、覆盖已存在的导出文件、导出到当前档案内部。已有档案必须匹配实例与别名。新目标不可含其他个人历史。目录是否由同步软件管理需由操作者确认。

旧版应用可能只持有档案写锁。仅配置手填的桌面宿主及独立工具在恢复前也会取得此锁。显式绑定平台库时沿用宿主已有的锁。若主文件已经丢失，残留的手填或平台日志会阻止将目录当作空档案接纳另一份实例。恢复失败后须重新查看状态，避免把一次应答丢失误判为恢复未执行。

## 复核

在项目根目录运行。测试使用临时合成档案，不使用现有个人目录。

```powershell
./backend/verify.ps1
./backend/verify.ps1 -Release
cargo test --frozen -p godyssey-core --lib -- manual::tests::backups
cargo test --frozen -p godyssey-core --lib -- manual::tests::unknown
cargo test --frozen -p godyssey-core --lib -- restored_footprint
cargo test --frozen -p godyssey-desktop --test ipc -- manual::backup
cargo build --frozen --release -p godyssey-core --example manual_backup
cargo test --frozen --release -p godyssey-core --example manual_backup -- --include-ignored
cargo test --frozen --release -p godyssey-core --lib -- --ignored --test-threads=1 --nocapture
```

[数据层回归](../../backend/src/store/manual/tests/backups.rs)覆盖自动轮换、独立固定还原点、恢复后回退、备份失败重试、跨目录独立文件、错误归属、数值损坏、旧库落后、未知格式、替换前后进程中断和 Windows 占用。[桌面命令回归](../../backend/desktop/tests/manual/backup.rs)覆盖来源、权限参数、未绑定、恢复确认、防重放、主库完全丢失和平台重新核对。[命令行回归](../../backend/examples/manual_backup.rs)复制普通 EXE 到隔离目录实际调用，检查导入导出、旧宿主占用与输出脱敏。

### M1 交接

2026-12-24 在 Windows 本机运行上述复核。调试版与优化版各通过 186 项常规测试、2 项文档测试、2 项独立工具测试及共享 v2 样本和 Schema 检查。另行通过两组[规模回归](../../backend/README.md#在项目根目录复核)与一次 NTFS 联接点实测。状态样本生成器未运行。

[升级专项](../../backend/src/store/manual/tests/unknown.rs)在临时目录以固定的合成实例和修订重建 v1，对照 `9610a03` 整数实现产生的原始校验值和列表版本。17 项用例包括空值与 0、旧批准和回执、跨版撤销、并发首次写入、事务失败、进程中断、版本头异常、还原点与独立文件双向恢复。[恢复后的证据核对](../../backend/src/store/manual/tests/evidence.rs)使用虚构的本机快照。可运行 `./backend/verify.ps1 -Junction` 在 Windows 临时目录验证联接点保护。

前端联调使用[新旧请求与回包](manual-ipc.md)。用一条整数月记录设固定点，改为未知时长，再补填 90 分钟。恢复固定点并重开应显示原整数，回到恢复前应显示 90 分钟，再单步撤销应显示未知。重新读取平台证据并检查待核对状态。仅当 M2 表单和 E2 各时长消费端均兼容时，才在同一个桌面版本启用。后端命令测试使用 Tauri 模拟运行时，真实桌面交互由前端和主工程在隔离档案中复核。

### 历史验证

2026-12-23 在 Windows 本机首轮复核，调试版与优化版各通过 121 个常规测试、2 个文档测试和 2 个工具测试。常规测试包含 13 个备份数据层和 4 个备份命令专项用例。另行通过两组规模回归。优化版两次实测中，4,383 条合成日记录的首次重开含自动备份用时 66–129 毫秒，列表读取均为 23 毫秒，修改一条并发布自动副本 111–184 毫秒。数据层计时受本机磁盘和并发负载影响。新增状态样本和目录检查后的复核见[离线验收记录](OFFLINE_EVIDENCE.md)。

另用下方的独立 EXE 在 PowerShell 里演练了带空格的中文路径。导出两条合成记录，恢复到新目录后得到两条。原目录回退到一条，再从 `beforeRestore` 回到两条。独立文件的字节未变化。未确认恢复、旧版本确认、重名导出以及独占状态下的查看和恢复都被拒绝，主库字节和版本保持不变。

普通工具的构建产物位于 Cargo 目标目录的 `release/examples/manual_backup.exe`。项目内另放的 `backend/local-tools/manual_backup.exe` 仅用于本机维护，独立于桌面发行物。重新构建源码不会自动替换这份独立副本。
