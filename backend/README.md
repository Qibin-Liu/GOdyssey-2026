# GOdyssey 离线快照核心

M1 的 A0 至 A2 使用独立 Rust 库 `godyssey-core`。库内嵌[主工程 v2 Schema](../docs/contracts/library_snapshot.v2.schema.json)、IANA 时区数据和 SQLite。快照发布时间与报告时区由调用方提供，运行时无需网络。[桌面读取层](desktop/README.md)单独封装 Tauri 2 命令和[共享合成样本](../docs/contracts/example.synthetic.json)。B1 已验证模拟来源的交接逻辑，尚未接入任何真实平台。

P0 [手动补录](../docs/backend/manual-ipc.md)可独立使用，不要求平台账号。手填明细保存在本机独立数据库。演示只读，平台 v2 快照格式保持不变。

手填数据提供[本机自动备份、独立文件和恢复工具](../docs/backend/MANUAL_BACKUP.md)。查看[桌面命令和验证方法](../docs/backend/manual-backup-ipc.md)了解宿主接入方式。

## 在项目根目录复核

开发机首次准备依赖可运行 `cargo fetch --locked --target x86_64-pc-windows-msvc`。缓存齐全后，在 PowerShell 7.5 或更高版本执行[离线复核](verify.ps1)。脚本使用 `--frozen`，缺少依赖时直接停止。默认最多使用 4 个构建任务，可用 `-Jobs` 调整。

```powershell
./backend/verify.ps1
./backend/verify.ps1 -Release
```

两次分别覆盖调试版和优化版，包括主工程样本检查、整个工作区的测试和文档示例、Rust 文档构建，以及对示例输出的独立 Schema 检查。仅运行核心用 `cargo test --frozen`，同时验证桌面接口用 `cargo test --workspace --frozen`。执行 `cargo run --frozen --quiet --example synthetic` 可将 v2 合成 JSON 输出到标准输出，不写入个人目录。

允许在开发机临时目录创建 NTFS 联接点时，可加 `-Junction` 运行独立的[路径重定向实测](tests/redirected_directory.rs)。这项测试会在同一个空临时目录内创建并清理联接点。默认测试仍检查路径语法、普通文件冒充目录、相对上级目录和建档边界。

只跑手填专项用 `cargo test --workspace --frozen -- manual::`。下列可选规模回归在临时目录构造 12 年、2,000 款合成游戏、6,000 组游玩事实和 24,000 次解锁，核对首次发布、两次重开以及单款标题更新，输出文件大小和本机耗时。

```powershell
cargo test --frozen --release -p godyssey-core --lib -- --ignored --exact store::tests::volume::offline_library --nocapture
```

[连续手填回归](src/store/manual/tests/volume.rs)在一个测试事务里预置同一作品 12 年的 4,383 条合成日记录，单独测量重开、列表和单条编辑。它还检查 2024 年 2 月的月记录只与 29 条日记录相交。

```powershell
cargo test --frozen --release -p godyssey-core --lib -- --ignored --exact store::manual::tests::volume::recurring_daily_entries --nocapture
```

## P0 本机手填档案

桌面宿主应优先使用 [`DesktopHost`](desktop/README.md) 配置目录并注册命令。[手填模块](src/store/manual/mod.rs)的 `ManualStore::open_local` 持有档案写锁。无平台历史时只创建手填库，发现已有平台库时同时返回对应的 `ProfileStore`，由宿主保留并读取确认版。已有平台宿主可调用 `ManualStore::open` 打开同一目标，`list` 与 `apply` 必须使用同档案当前确认的个人快照。演示快照会被拒绝。

- `manual.sqlite3` 与 `manual.id` 位于 `profiles/p-<别名>`。保管时连同整个档案处理。手填库包含表单文本、用户确认、上次可撤销的内容和请求摘要。平台恢复副本不包含手填内容，不能用于恢复丢失的手填库。数据库未加密，不可发布或交给外部工具。
- [手填备份模块](src/store/manual/archive/mod.rs)在成功提交后自动轮换两份本机副本。打开档案时检查并补做上次未完成的备份。有需要时用 `ManualArchive::save` 固定一份独立的还原点，或由受信任的本机工具导出到另一块本地磁盘。恢复前必须重新核对目标与选中副本，不能自动替换原库。恢复后旧手填版本失效，重新读取时按当前平台证据核对。主库、全部还原点和导出文件均可能含有备注与删除前的内容。
- `BEGIN IMMEDIATE` 中核对当前版本和请求摘要，变更、撤销、版本、回执与完整性校验值一并提交。读取与提交前会检查有效还原点。即使在打开后才放回较新副本或同修订内容不同的副本，旧表单也不能写入。不可用副本保留原件，不阻止健康主库正常提交。成功的请求重放只读取最新状态。中断后重试使用原请求，页面不得自行重复构造新记录。
- 手填库、平台库和独立备份工具在访问目录前共用[路径检查](src/store/files.rs)。已打开的档案也会在后续操作中核对实例标识。外部移走或替换标识时，停止读写并保留文件。该检查不监视文件系统，不能识别所有由同步软件管理的目录。
- 手填库从 v1 开始。已知分钟的旧记录、撤销、请求和确认保留原序列化。首次保存日、月的 `minutes: null` 前，后端会[保全旧库](../docs/backend/manual-backup-ipc.md#手填库版本与升级)，再在同一事务写入 v2 和此次变更。库版本独立于平台快照。使用新版宿主和配套维护工具，待手填表单和所有时长消费端兼容后再启用。
- 日、月可以记录时长未知的足迹，累计只接受非负整数分钟。仅显式关联的作品合并款数，同名只提示。日月交叉、同来源累计和平台重叠由[核对逻辑](src/store/manual/overlap.rs)逐次判定。新证据使旧确认失效时，相关手填项保留为待核对。消费侧先检查 `counting`、`includeLifetime` 与 `minutes !== null`，再计算相应时长。已知 0 保留，禁止用备注或自述状态推断成就或时长。
- [数据层用例](src/store/manual/tests.rs)、[事务和中断用例](src/store/manual/tests/storage.rs)、[桌面命令用例](desktop/tests/manual/mod.rs)及[平台交叉用例](desktop/tests/manual/platform.rs)只使用临时目录和合成内容。

## 调用边界

1. 从字节读取时调用 `validate_v2(bytes, expected)`。宿主显式指定 `Mode::Synthetic` 或 `Mode::Personal`。先查结构及模式，再核对引用、日历和覆盖。错误通过 `DataError.path` 定位到 JSON Pointer 或解析行列，不回显字段值。
2. 发布时调用 `build_v2(&view, at)`。传入同一修订的 `ReadView` 和 UTC 发布时间，写出前再次校验。只有 `CheckedV2` 提供快照写入方法。`view()` 返回只读事实，`write_to(writer)` 可写入内存或已打开的文件。
3. 读取宿主已打开的 v2 字节流时可调用 [`read_v2(reader, expected, max_bytes, cancelled)`](src/input.rs)。宿主指定大小上限，最多额外读一个字节来检测超限。分块检查取消，读完再走相同的 v2 校验。只接受数据，不解析路径、执行脚本或加载外部资源。此入口不会提交或发布档案。
4. A2 的 [`ProfileStore`](src/store/mod.rs) 负责个人档案存取和发布，随包演示直接走只读校验。当前库不处理平台登录、凭据或网络同步。

日期按来源窗口的时区和左闭右开边界校验。事件保留原始 UTC 时间，归月时由消费侧使用 `reportZone`。占比保留分子、分母和窗口引用。当前校验要求两个窗口使用同一时区且分母覆盖分子。声明完整时长的窗口若记录了正占比，必须有对应来源或游戏的正时长。来源遗漏了未提供的游戏或记录时，单靠快照无法发现，完整性仍需由后续适配器证明。

## A2 档案与同步

宿主传入受信的本机应用数据根目录和独立的本地别名。不要接收 WebView 指定的路径。别名限 1 至 64 个小写英文字母、数字、下划线或连字符。每个档案使用 `profiles/p-<别名>`，持有独占写锁直到 `ProfileStore` 释放。真实应用建议将根目录放在 `%LOCALAPPDATA%\GOdyssey`。测试只用临时目录。

| 操作 | 调用约定 |
| --- | --- |
| 启动 | `ProfileStore::open(root, alias)` 后调用 `load()`。没有成功记录时 `snapshot` 为空。若有旧快照可用但补发失败，返回旧快照与 `pending_error`。无可用旧版且补发失败则返回错误。 |
| 开始刷新 | `begin(at)` 取得当前档案和修订绑定的 `Refresh`。宿主按来源调用 `cursor(id)` 读取上次已提交游标。重新打开档案或提交其他刷新后须重新开始。 |
| 暂存 | 页已收全且来源状态为 `ok` 才调用 `accept(&checked, id, next_cursor)`。游标为 `None` 表示该来源无需续传。拒绝、缺页、超时、限流、取消用 `failed(id, reason)`。单个来源校验出错时可记录 `InvalidData` 并继续其他来源。 |
| 提交 | `commit(refresh)` 在一个 SQLite 事务内保存事实、窗口、成功时间和游标。失败来源保留上次事实，首次失败只在 `failures()` 中出现。全部失败不产生新修订。 |
| 发布 | 再调用 `load()` 发布并取得可用快照。只需严格检查发布是否成功时用 `publish()`。仅需最后确认版时用 `latest()`。通过 `revisions()` 比较已提交和已发布修订，修订号不会写入 v2 JSON。 |

同一窗口 ID 必须保留同一套来源、日历和覆盖定义。合并按来源、游戏、窗口和事件的稳定键进行。`completePlayWindows` 只授权替换所列范围的时长，不能连带删除日期、解锁或其他窗口。重复日期取并集，缺失字段不冲掉已有游玩和解锁证据。正式连接器仍须核实账号归属、分页是否完结和覆盖范围。

[完整覆盖检查](src/coverage.rs)同时比较同来源、同一日历中的不同窗口。若增量中出现旧月报漏掉的游戏，保留证据并撤回失去依据的旧声明。若新提交的完整声明与保留的明细矛盾，则拒绝这一来源的变更，保留原游标。时长不因比较过程发生分摊或改写。详见[跨窗口与分页验收](../docs/backend/OFFLINE_EVIDENCE.md)。

### 中断时保留哪一版

`library.sqlite3` 保存分来源的归一化事实和最近确认的 JSON。发布器在同目录写临时文件、刷盘并重读校验，保留上次确认内容到 `library_snapshot.previous.json`，再替换 `library_snapshot.json`，最后在数据库中确认发布。快照文件不含游标、失败原文、账号标识或档案路径。

| 中断位置 | 重开后调用 `load()` 的结果 |
| --- | --- |
| 数据库提交前 | 整批回滚，事实、失败状态及游标均保留旧值。 |
| 提交后、文件替换前 | 先前的确认版仍可读，按已提交事实补发。 |
| 替换后、发布确认前 | 比对新文件，内容相同时只补确认，保留原备份。 |
| 当前文件丢失、损坏或被另一档案的合法 JSON 替换 | 用当前档案的数据库事实重建，不导入误放文件。 |

### 本机数据库副本

每次成功发布后，仓库用 SQLite 备份 API 在同一档案目录生成 `library.recovery.sqlite3`。暂存副本经过只读校验与刷盘，再替换原副本。相同发布和相同失败状态不重写。副本包含事实、上次确认版、失败状态和游标，按个人数据保管。稳态多占约一份数据库空间，更新时还需一份暂存空间。副本与主库共用磁盘，磁盘整体丢失时不能恢复。

平台主库从版本 1 或 2 在事务内迁移至 3，保留修订、游标、事实和确认版，兼容只读的旧版 v2 副本。档案目录的 `profile.id` 是 16 字节随机实例标识，用于区分不同安装中的同名档案，不能单独调换或删除。这个文件和数据库版本均不进入 v2 快照。除别名、模式、实例、SQLite 页面、修订及重建内容外，主库分别核对事实、同步状态和确认版的校验和。对仍能解析的数值漂移也能报错。校验和用于发现意外损坏，不提供文件签名或加密保护。

| `backup_state()` | 含义 |
| --- | --- |
| `Empty` | 成功加载空库，无可备份的发布。 |
| `Pending` | 刚打开主库或已提交新的变更，等待调用 `load()`。 |
| `Current` | 副本与本次确认内容、来源游标和失败状态一致。 |
| `Unavailable` | 无法确认或更新副本，主库和已发布快照仍可用。下次加载重试，不覆盖无法验证的已有副本。 |
| `ReadOnly` | 主库缺失、清空或明确损坏，仅可读取已验证副本。 |

只读恢复时，`load()` 返回副本的确认版和 `pending_error = Some(StoreError::ReadOnlyRecovery)`，副本可能早于最后一次发布。无法验证副本时返回 `RecoveryUnavailable`。不从普通 JSON 或遗留临时文件导入事实。未知库版本、档案不符、占用或主库落后于有效副本时保留文件并返回错误。

由宿主明确决定修复时调用 `restore_primary()`，成功后重新 `load()`。修复前保留可读取的原库为 `library.damaged-*.sqlite3`，内容不同的当前 JSON 另存为 `library.unverified-*.json`。残留 SQLite 日志或已重新出现的健康主库会阻止替换。这些留存文件需要一并保护，禁止加入发行包。页面没有修复命令。

## B1 离线来源验证

个人版的 [Steam 离线预览](../docs/backend/STEAM_PREVIEW.md)单独接收内存中的两种回包，用只读候选核对手填重叠。它没有登录、取数或提交入口。普通构建不启用 `personal-preview`，测试样本仅在单元测试中编入。

[`ProfileStore::collect`](src/store/connector.rs) 接受宿主判定的访问状态。不可用、已过期和拒绝状态没有读取器。只有 `Access::Granted` 携带 `Connector`，读取器只接收当前来源别名、模式、旧游标和取消信号。读取前和返回后都检查取消。

多来源操作推荐每轮创建 `SyncRound::default()`，通过 `cancel_handle()` 取得可跨线程传递的句柄，再调用 `run(&mut store, at, sources)`。输入为一组 `(来源别名, Access)`。先拒绝空计划和重复来源，再顺序收集，最后统一提交。单个来源返回 `Failure::Cancelled` 时其他来源仍可成功。整轮调用 `cancel()` 返回真时丢弃所有暂存数据，包括已成功来源的游标、失败状态和事实。开始提交后取消返回假。读取器需主动检查取消信号，阻塞中的系统调用不会被强行终止。

读取器对完整分页返回校验过的 `CompleteBatch`，缺页返回 `Failure::Incomplete`。`RoundOutcome::Committed` 表示本轮结果已提交，可能只有失败状态变化。宿主仍要调用 `load()` 或桌面宿主的 `reload()` 更新可见快照，并通过 `failures()` 查询各来源结果。真实平台权限、导出格式、各平台输入上限及选取流程留待用户确认后验证。

有稳定批次、页数、页序且一款游戏不会拆到多页的输入可使用 [`store::pages::read_pages`](src/store/pages.rs)。它只拼装内存中的单来源 v2 数据。页数与字节预算由宿主提供。每页及最终结果分别校验，临时页令牌不会作为游标自动落库。[分页回归](src/store/tests/paginated.rs)验证失败、取消、重试和最终发布。已有 `Connector` 和桌面 IPC 不需要更改。

### 补充历史游玩证据

[`Refresh::supplement_play(&checked, source_id)`](src/store/history.rs) 接收已校验的单来源 v2 分期时长、日期和占比。首次补入可建立本机来源，后续补入沿用同一账号的本地别名。与 `accept` 分开使用，补入不会推进同步游标、清除失败原因或刷新 `lastSuccessAt`。

返回 `HistoryChange::Staged` 时由宿主提交并重新加载。`Unchanged` 表示已有相同证据，仅有该结果时可直接丢弃本轮。遇到 `StoreError::ConflictingHistory` 应保留旧事实并核对差异。详见[支持范围与验收](../docs/backend/OFFLINE_EVIDENCE.md#历史补充与常规同步)。仅有 Rust 数据层入口，未增加桌面导入命令、实际文件解析或登录能力。

## 交接测试

- [快照往返](tests/roundtrip.rs)验证两个月的游戏集合、分平台秒数、主角、标签、日期和解锁。重排和重复发布保持结果一致。日期证据不完整时撤销重返判断，缺失首玩字段时不从观测补写。样本仅有两个完整月，不生成全年或生涯总数。
- [校验与边界](tests/validation.rs)覆盖最小内存输入、非法字段、模式混用、重复键、跨年、占比、零与缺失，以及 Nintendo 禁止成就字段等情况。
- [有界读取](tests/input.rs)覆盖恰好达到上限、超限、中途取消、截断、脚本和外部引用输入，以及系统错误脱敏。
- [仓库与恢复](src/store/tests.rs)在内存和磁盘 SQLite 上运行同组断言，用子进程验证中断与写锁，用页数限制触发 `SQLITE_FULL`。Windows 用例以文件共享模式阻止替换。[增量合并](src/store/tests/incremental.rs)覆盖分行日期、重复同步和历史字段保留。
- [数据库副本](src/store/tests/recovery.rs)覆盖主库损坏、丢失、同名异档、旧库迁移、游标损坏、回退冲突与修复后再发布。子进程另在新快照确认、备用库尚未替换时中断，验证不会使用未完成的副本。
- [模拟连接器](src/store/tests/connectors.rs)只读取临时目录中由测试写入的 v2 合成文件，用假响应验证缺页、过期、拒绝、取消和无效输入。这里没有 Steam 导出解析器，也不访问 Steam 登录页面。
- [桌面命令](desktop/tests/ipc.rs)覆盖四个合成来源完整发布与重开、演示隔离、未绑定、首次失败、旧版保留、只读恢复、窗口与参数限制。真实 WebView2、应用权限配置和无开发环境的 Windows 整包仍须主工程联调。
- Windows 下另复制单个测试程序至带中文和空格的空临时目录，子进程只在 PATH 保留 System32，运行演示、完整发布重开、平台库恢复、手填重启、手填恢复与回退、平台交叉核对六个用例。此检查仍使用开发机的系统组件和 Tauri 模拟运行时。

上述月度推导只用于检查共享样本。产品的主角选择、叙事和皮肤匹配仍按[主工程分工](../docs/BACKEND_ARCHITECTURE.md)由消费侧完成。
