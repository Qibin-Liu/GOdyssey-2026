# 四平台导入与本机报告的桌面 IPC

**Assist 文字候选**　[字段筛选](../../app/src/manual/readout-fields.ts)、[表单映射](../../app/src/manual/readout.ts)与[界面核对](../../app/src/manual/readout-panel.tsx)只在前端内存运行。三平台各保留原有确认与提交协议，未新增 IPC、网络权限或通用文件入口。识别与替换草稿不请求宿主，用户主动预览后才发送标准化的表单字段。示例见[文字录入](../platforms/ASSIST.md)。

2026-12-26 · Windows 个人桌面版源码索引。主窗口把 JSON 对象直接交给命令，字段用 camelCase。以[前端调用](../../app/src/desktop.tsx)、[请求和回包类型](../../app/src/manual/platform.ts)、[桌面宿主](../../backend/desktop/src/platform.rs)及[归一化和提交逻辑](../../backend/src/store/platform/mod.rs)为准。[platform_import.v1.schema.json](../contracts/platform_import.v1.schema.json) 是设计阶段的归一化契约，不能用来校验本轮 IPC 请求。本文描述源码能力，不代表旧安装包已经更新或真人联机验收通过。

## 主窗口的 16 条命令

[权限表](../../app/src-tauri/permissions/reports.toml)只授权随包主窗口。[Windows 宿主](../../app/src-tauri/src/host.rs)把 `main` 的导航限制在 `http://tauri.localhost/` 和同源的 `/index.html`，拒绝开发服务器、查询串、片段和新窗口。`library_status` 虽在宿主注册，主窗口没有调用权限。声画试演只用 `read_demo`。无可信个人目录时保留合成演示，个人操作受限。

| 命令 | 请求字段 | 成功回包与用途 |
| --- | --- | --- |
| `read_demo` | `{}` | 只读合成 v2 快照。 |
| `read_library` | `{}` | `{status, snapshot, psnCards?, psnCardsUnavailable?, switchCards?, switchCardsUnavailable?}`。`status` 含 `state, backup, failures`，快照可为 `null`。 |
| `manual_list` | `{}` | `ManualList`，含 `version, canUndo, entries, works`。 |
| `manual_apply` | `{requestId, expectedVersion, action, …}` | `ManualList`。增、改、删和撤销仅作用于手填记录。 |
| `manual_backup_status` | `{}` | `ArchiveStatus`。主库缺失或损坏时仍有独立核对入口。 |
| `manual_backup` | `{expectedVersion}` | `ArchiveStatus`，更新手填固定还原点。 |
| `manual_restore` | `{slot, expectedVersion, confirm}` | `ArchiveStatus`，从固定槽恢复手填库，需显式确认。 |
| `platform_status` | `{}` | `{libraryState, sources, hasStagedPreview, steamKeySaved}`。只读本机状态，空档案不因此建库。 |
| `platform_open` | `{target}` | 无数据。仅向系统浏览器请求打开固定官方入口。 |
| `platform_steam_login` | `{jobId}` | `{steamId}`，经 Valve OpenID 核验的个人身份。 |
| `platform_task` | `{jobId, action}` | `{state, done, total, cancelled}`。动作限 `status`、`cancel`。 |
| `platform_steam_key` | `{action, apiKey?}` | `{steamKeySaved}`，布尔值。动作限 `status`、`save`、`clear`。 |
| `platform_preview` | 由 `kind` 区分的导入对象 | `PlatformPreview`，含本次票据、候选记录及核对提示。 |
| `platform_discard` | `{previewToken}` | 布尔值，只有匹配当前暂存票据才撤下。 |
| `platform_apply` | `{previewToken, expectedManualVersion}` | `{list, sources}`，确认后的手填关联列表和来源概览。 |
| `local_diagnostics` | `{action, entry?}` | `DiagnosticsStatus`（含 `paused, slot, entries`）。记录、暂停、恢复或清空脱敏本地诊断日志（F8）。 |

[手填协议](manual-ipc.md)和[备份协议](manual-backup-ipc.md)分别定义操作参数、重叠确认和恢复槽。还原点的 `expectedVersion` 来自 `ArchiveStatus.version`，平台确认的 `expectedManualVersion` 来自 `ManualList.version`。手填备份、恢复、撤销均不回滚平台提交、私有卡片或系统凭据。

## 预览、确认与回执

- `platform_preview` 接受 `steamOfficialLive` 及六类离线对象。可选 `slot` 取 1 至 64，默认 1，来源名为 `<平台>-local-<槽号>`。同槽的 Steam API 与 Replay 共用来源，PSN 工作表与分版数据也共用来源。新档案报告时区默认 `Asia/Shanghai`，旧档案沿用原时区。
- [面板](../../app/src/manual/platform-hub.tsx)在本机内存转换所选文件。普通文件上限 64 MiB，Steam 回顾 MHTML 使用下文的分块限额。[文件分流](../../app/src/manual/platform-input.ts)限定当前平台的离线 `kind`，文件不能发起 `steamOfficialLive`。IPC 不提供任意路径、SQL、任意网址或通用文件读写权限。离线结构递归拒绝 `path / filepath / file / sql / cookie / npsso` 等字段，PSN 排除交易、购买和 Stars，Nintendo 拒绝 `unlocks` 字段，包括空数组。
- 宿主在个人快照副本上生成候选结果，`commitMode` 为 `accept` 或 `supplementPlay`。后者用于 Steam Replay 和 PSN 逐日记录，补充历史证据。预览不会提交平台记录。每次成功预览替换前一张票据，即使输入相同也换票。票据是 **64 个十六进制字符**，只在当前宿主会话暂存。放弃或关闭面板时按票据丢弃，迟到的旧票据不能取消新预览。
- 确认复核票据、平台快照摘要、预览时和客户端所见的手填版本、账号标记与相关私有卡片基线。`stalePreview`、`versionConflict`、`accountMismatch`、`conflictingHistory` 需重新核对，不能自动重提。`recovery` 为只读恢复状态，`unavailable` 不允许导入。
- [提交与回读](../../backend/desktop/src/manual.rs)先确认本机档案，再重载快照、来源和手填关联。写入后若回读失败，宿主撤下旧缓存。**回执缺失不能推断写入失败**。[个人报告](../../app/src/manual/personal.tsx)结束确认后重新读取 `manual_list` 和 `read_library`，再核对手填备份健康度。丢弃票据不会撤销已经提交的事实。

`sources[]` 的每项包含 `sourceId, platform, state, lastSuccessAt?, gameCount, lifetimeGames, periodGames, unlockEvents, timeShares`。来源可只有占比或私有卡片，`gameCount = 0` 也可能已保存记录。

`PlatformPreview` 包含 `previewToken, platform, sourceId, channelLabel, commitMode, summary, games, notes, warnings`，直连可另有 `rememberedKey` 与 `achievementBatch`，MHTML 月卡批次另有 `replay`。

| 字段 | 口径 |
| --- | --- |
| `summary` | `newGames / updatedGames` 是变更数。`totalSourceGames / lifetimeGames / periodPlayRows / timeShares` 按候选来源汇总。`unchanged` 表示本次没有新增变更，卡片变更也会使其为假。 |
| `manualOverlaps` | 候选快照下所有仍为 `counting = review` 的手填条数，包括原有待核对项。不能据此认定平台之间没有重叠。 |
| `datedUnlocks / undatedUnlocks / dayOnlyUnlocks` | 前两项按有无绝对时刻划分。第三项是第二项中有明确日期的子集。完全无日期的数量为第二项减第三项。 |
| `games[]` | 合并后的来源作品，可含未变化的旧记录。`isNew / isUpdated` 标识变化。`lifetimeSeconds` 仅计生涯，`daySeconds` 只小计不重叠的已知逐日读数。`activeDays / firstDay / lastDay` 依据日期证据。面板每页展示 25 款，与 Steam 请求批次独立。 |

平台错误按 `code` 分流，`invalidInput / forbiddenField` 可带 `field`，`loginFailed / remoteFailed` 带 `reason`。日期与重叠类错误见下文。缺失指标不按零补齐，已知零保留。解锁时间不用于推算游玩时长。

## 官方入口与可取消任务

[入口白名单](../../backend/desktop/src/access/browser.rs)接受 `steamReplay, steamIdHelp, steamKey, psnAccount, psnExport, psnWrap, xboxAccount, xboxStats, xboxPlayHistory, xboxPrivacy, nintendoAccount, nintendoActivity, nintendoActivityJp`。`xboxPlayHistory` 指向 Xbox 跨设备历史说明，`nintendoActivity` 与 `nintendoActivityJp` 分别指向美洲及日本的 Nintendo Store 游玩记录说明。宿主只接收枚举值。打开官网不会回传网页或会话，也不会自动申请导出。PSN、Xbox、Nintendo 当前依赖本人可见记录和本机导入。

[Steam 登录](../../backend/desktop/src/steam_login.rs)在系统浏览器使用 Valve OpenID。密码与 Steam Guard 留在官方页面。宿主在 IPv4 回环地址的临时端口等待，限时 180 秒，核对本次回调及断言并向 Valve 校验，成功只返回 `steamId`。登录只核对身份，不提供 Web API Key、库读取权限或 Replay 文件归属证明。个人面板也允许填写本人 17 位个人 SteamID，格式通过不代表已登录。

[任务控制](../../backend/desktop/src/access.rs)共用一个活动位置。登录与直连读取各有独立 `jobId`，由面板随机产生 64 个小写十六进制字符。并发启动返回 `taskBusy`，不匹配或已结束的任务返回 `idle`。`login / library` 等待结果，`achievements` 的 `done / total` 按本批作品计数。接受取消时 `cancelled = true`，不再调度后续请求，原调用以 `remoteFailed` 和 `cancelled` 结束。已发请求可能需要时间结束，外部浏览器页面不会被强关。进入 `finishing` 后取消不再生效，最终结果以原调用为准。取消任务、丢弃票据和清除凭据相互独立。

## Steam 个人版

- 桌面首次进入直连页时查询新版凭据有无。状态未返回或失败时禁用记住 Key，仍可临时输入。查询不会因键入 Key 而中断，失败后可重试。复用和保存均须主动勾选，清除本机共用的凭据须二次确认。
- 重新登录时先清空回顾草稿、已核对的身份、临时 Key、复用与记住选项，并回到单作且不读成就的默认范围。手动修改已核对或完整有效的 SteamID 同样重置读取选项。切换至其他平台会清空本次身份。

### 本人 Key 和本机账号标记

- `platform_status.steamKeySaved` 只读宿主缓存，`null` 表示尚无已知状态。面板明确进入个人 API 模式时才按需请求 `platform_steam_key` 的 `status`。状态可以命中缓存，只表示本机是否有新版条目，不能证明 Key 有效或能读取目标库。
- `save` 是单独的显式保存接口，仅检查 32 个十六进制字符的格式，`status / clear` 不接受随附密钥。面板读取时采用 `rememberKey`，仅在本次返回可核验的累计读数或解锁事实且预览成功后保存或替换。相同读数和明确零分钟可作为依据，旧快照单独不足。`rememberedKey = false` 表示此次没有可核验事实，`true` 表示已保存，未请求保存通常省略该字段。保存失败时本次票据被阻止提交。**保存发生在游戏记录确认之前**，放弃预览不会删除已保存的 Key。
- [凭据实现](../../backend/desktop/src/steam_live/credential.cs)使用 Windows 凭据管理器通用条目 `GOdyssey.SteamWebApiKey.Local.v1`，`CRED_PERSIST_LOCAL_MACHINE` 限本机同一 Windows 用户。各档案、槽位和程序副本共用这一条目。`clear` 仅清除新版条目。旧版 PasswordVault 的 `GOdyssey.SteamWebApiKey` 不自动读取、迁移或删除，也不计入新版状态。
- Steam 官方来源有实际变更时，确认事务在来源私有游标中保存 SteamID 的比对摘要。登录回传前核对默认槽，直连在读取 Key 和发出库请求前核对目标槽，预览及确认再核对。更换账号触发 `accountMismatch`。旧来源没有标记时会提示核对，登录、无变更确认和 Replay 补录均不单独固化或替换账号。账号标记独立于凭据，不能证明导入文件属于该账号。

### 官方游戏库与成就

[直连](../../backend/desktop/src/steam_live.rs)使用 `kind = steamOfficialLive`，字段为 `steamId, scope, jobId?, slot?, apiKey?, useSavedKey?, rememberKey?`。面板附带 `jobId`，旧模拟宿主可省略。本人当次提供 `apiKey` 或显式选用 `useSavedKey`，二者互斥。未提供或指定条目不存在时返回 `missingApiKey`。不内置作者 Key。

| `scope.mode` | 范围 |
| --- | --- |
| `singleOwned` | `appId` 对应的单作累计读数。前端可从 Steam 官方商店链接提取数字，IPC 只传数字。 |
| `singleWithAchievements` | 在同一单作范围内额外核对成就。 |
| `fullLibrary` | 读取可见库。`includeAchievements = true` 时额外核对第一批成就。 |
| `achievementPage` | 每次重读可见库，`page` 是 1 至 65,535 的整数，超出本次实际批数不产生可提交结果。 |

直连只访问 Valve 官方 HTTPS 的 `GetOwnedGames` 和 `GetPlayerAchievements`。前者以编码的 `input_json` 传递库参数，单作使用 `appids_filter`。系统 curl 禁用默认配置、URL 展开和重定向，单请求连接超时 7 秒、总时限 15 秒、响应上限 8 MiB。Key 经子进程标准输入进入 `x-webapi-key` 请求头，凭据读写使用固定脚本及管道。Key 不进入命令行、URL、平台快照、SQLite、日志或回包。

- [成就分批](../../backend/src/store/platform/steam.rs)仅选择本次正分钟作品，按累计分钟降序、同值按 AppID 升序，每批最多 40 款。`achievementBatch = {page, pages}` 和 `notes` 标明批次及范围。每批独立预览和确认，继续下一批只更新页码和手填版本，不自动发请求。连续覆盖依赖清单与排序稳定。库或时长变化后相邻批次可能重复或漏项，单作查询仍可独立使用。
- 库返回须有与作品列表匹配的 `game_count`。空对象不能证明零持有，明确为零仅表示本次无可见作品。已有累计缺失或下降时保留旧值。核对返回的账号、AppID、单作范围和成就归属，两端均有游戏名且不一致时跳过该作成就并提示。无统计或全库个别不可用、数据不全的作品会提示覆盖不足，拒绝访问、超时、限流或取消会终止本轮。缺少解锁时刻或时间为零的已解锁事件只计生涯。
- `steamOfficial` 保留给受信任的本机 IPC 适配与合成验证。字段为 `subject, scope, ownedJson, achievementsJson?, slot?`。`subject` 是待核对的个人 SteamID 字符串。`ownedJson` 是库回包的 JSON 文本，`achievementsJson` 按十进制 AppID 字符串索引各作回包的 JSON 文本，最多 500 项，单份回包上限 8 MiB。离线文件本身不证明账号所有权。玩家的回顾入口仅接受 `steamReplay`，不能通过选文件导入 `steamOfficial` 或触发直连。

### 免 Key 年度回顾

#### MHTML 月卡 · 2026-12-29

复用 `platform_preview`、`platform_discard` 和 `platform_apply`。不增加命令或文件权限。玩家选定文件后，[分块读取器](../../app/src/manual/replay-mime.ts)核对归档边界和首个 HTML 部件的回顾地址。每批 1 至 10 份同账号的 `.mhtml` 或 `.mht`，每份上限 1 GiB，编码后的正文上限 8 MiB，读取块 256 KiB。附件不解码。文本、QP 或 base64 解码后的正文须为 UTF-8。只依据首个 HTML 部件识别月卡，拒绝未知来源、混合账号、越界日期与无法核对的卡片。

[归档模型](../../app/src/manual/replay-model.ts)中的 `steamReplayArchive` 由面板在内存生成，不能从 JSON 文件直接导入。请求的 `subject` 为当前批次的 SteamID64，`reports[]` 包含 `year, cutoffDate, played?, folded, foldedMonths?, cards[]`，每张卡仅含 `month, appId, labels[]`。标题映射 `titles[]` 限于本批的 `appId, title, source`，来源为 `page` 或 `manual`。正式 Windows 宿主仅在用户显式勾选或点击本机补名时使用 `useCatalog`，只读取安装目录下 `appcache/appinfo.vdf` 的对应游戏名，当前支持版本标记 `0x07564429`。不能传缓存内容或用户指定路径。其他格式、缺失及超限均回退到待补名。Web 端没有此操作。

[宿主计划](../../backend/src/store/manual/replay.rs)使用主 Steam 来源 `steam-local-1`，先比对平台和手填的账号标记。已有本机记录但尚未绑定 Steam 账号标记的旧档案，在存在可新增月卡时返回仅含 4 位账号尾号的绑定提醒。预览返回 `replay.years[]`（含按月核对后的 `folded` 与未展开月份列表 `foldedMonths?`，仅当同月存在卡片数不少于折叠版的未折叠归档时才解除该月提醒）、`rows[]`、`repeated`（仅统计无批内冲突且原文完全一致的重复月卡张数）与可选的 `catalog`。每行保留年月、AppID 和卡片原文，另有 `title?`、`nameFrom?` 和下列状态。此路径的 `summary.periodPlayRows` 仅计可新增月卡，`games[]` 为空，平台快照保持不变。

| 状态 | 处理 |
| --- | --- |
| `new` | 仅这些行进入待写计划，同一 AppID 跨月共用作品 |
| `duplicate` | 原有 Steam Replay 记录同月、同编号且证据一致，跳过 |
| `unresolved` | 没有可核实的名称，允许补名后重新预览 |
| `overlap` | 相交的手填或平台证据，保留原记录 |
| `conflict` | 同批或历史原文不同、同名异号歧义、原记录需复核，跳过 |

确认前再次检查档案、预览版本和快照。存在新增时先保护手填自动副本，再用一个 SQLite 写事务保存账号比对摘要和全部新增记录，清空单条撤销。手填库中只留与档案实例绑定的摘要，不保存 SteamID 原文、文件路径、原网页或图片。旧库首写仍先保护 v1。无新增时不改手填版本。来源为 `Steam Replay`，月精度，分钟与天数均未知，标签留在备注，不进入时间占比或成就。网页 Studio 采用[内存计划](../../app/src/manual/replay-memory.ts)，刷新或清空即失效。

#### 兼容 HTML、JSON 与年度手填

`steamReplay` 传 `year, decemberPartial?, cutoffDate?, monthlyShares?, games?, slot?`。[HTML 解析器](../../app/src/manual/offline-batch-parsers.ts)只静态提取兼容内嵌 JSON，不运行网页脚本、不重放登录、不补抓远端数据。仅有动态页面外壳、缺少可识别年份或截止日的 HTML 无法通过面板校验。年份范围为 2022 至 2030，部分覆盖按实际截止日含当天处理。面板不会采用底层兼容接口中的默认截止日。

`monthlyShares[].fraction` 以整段回顾为分母，`games[].months[].shareFraction` 以对应作品为分母，均在 0 至 1 之间。手填带百分号时按百分数处理。`activeDates` 必须属于对应月份，`seconds` 只取已有明确秒数。占比不能推算小时，截止日之后的月份和足迹不补齐。

## PSN

### Gameplay Online 工作表

[工作表解析](../../app/src/manual/xlsx-gameplay.ts)在前端完成。XLSX 的 ZIP 最多 256 个条目，整个工作簿解压后最多 32 MiB，包含被跳过的表。只取唯一的 `Gameplay Online` 工作表及必要的索引、样式和共享字符串。前 10 行内同一行需有 `Name`、`Date Of Play`、`Session Duration`。其他工作表名称随 `ignoredSheets` 交给本机宿主，预览仅显示数量，不导入交易、Stars 等表的记录。兼容 CSV 也可使用显式秒数列 `durationSeconds` 或 `seconds`。

`psnGameplay` 含 `rows, ignoredSheets?, slot?`，一次 1 至 200,000 条。每行含 `title, playedAt, durationSeconds, totalSessions?`。`Total Session` 或 `Total Sessions` 只核对非负整数，不乘以时长。表格缺必填项会报错。IPC 必须有 `durationSeconds` 键，`null` 表示仅有日期证据，`0` 是已知零秒。

| 原读数 | 预览前的处理 |
| --- | --- |
| 三段时分秒、带时间样式的 Excel 数值、显式秒数列中的数字 | 分别按时分秒、Excel 天数、秒换算。明确零保留。 |
| 未标单位的非零数字 | 该类读数需明确秒、分钟、小时、Excel 天数或未知。 |
| 两段非零时间 | 该类读数需明确分秒、时分或未知。 |

两类歧义独立选择，`numericUnit` 取 `seconds / minutes / hours / excelDays / unknown`，`clockUnit` 取 `minutesSeconds / hoursMinutes / unknown`。单位选项只在前端使用，未知仅使对应读数变成 `null`。明确时长折算至整数秒，单行最大 86,400 秒。正数不足半秒时拒绝舍入为零。导入日范围为 1994 年至报告时区当天。`YYYY-MM-DD`、`YYYY/MM/DD` 可单独出现，也可接空格或 `T` 和时分、秒、小数秒。带偏移的 RFC 3339 时刻按报告时区归日。只有日期时不补造零点。

[按日归并](../../backend/src/store/platform/psn.rs)先按作品和报告日分组。同一位置相同读数只计一次，表示同一 UTC 瞬间的时间写法等价。不同明确时刻的时长可在同一天相加。全为显式零的组仍为零，不凭零值制造活跃日。未知时长只提供日期，有已知时长时仅小计已知部分。

| 未签发票据的错误 | 处理边界 |
| --- | --- |
| `gameplayDate {row}` | 首个无效日期的数据序号。 |
| `gameplayReview {dates, skip}` 的 `dates` | 同作同日汇总与带时刻的读数混用且合计非零、同一位置读数不一，或已知合计超过 24 小时。列出整组。 |
| 同一错误的 `skip` | 同一来源同作同日已有秒数，本批读数冲突或无法判定。列出整组，优先于 `dates`，旧读数不覆盖。 |

两个数组有序、互斥、去重，包含组内重复行的序号。后端只返回从 1 起算的本次数据序号，不回传标题和日期。[核对面板](../../app/src/manual/psn-review.ts)在有映射时还原原表行号，重试也保留原位置。玩家可以放弃整批，或明确同意只将 `dates` 行改为 `durationSeconds = null`、排除 `skip` 行，其余原样重新预览。全部排除后无可确认的结果。重新预览不改原表。

### 年度回顾、分版累计与奖杯

`psnWrapUp` 含 `annual?, versions?, lifetime?, trophies?, slot?`。仅有一张有效年度卡也可单独确认。年度与分版的 `viewedOn` 为实际查看日，上限为报告时区当天。往年的回顾可在之后查看。

- [年度卡](../../backend/src/store/platform/annual.rs)以来源、`year` 和正整数 `revision` 区分。年份 2018 至 2030，`source = wrap-up`，`coverage = partial`。`duration`、`frequentTitles`、`trophyMilestones` 至少有一项。时长保留 `value` 十进制文本、尾零和 `unit`（`hours` 或 `minutes`），精度为 `displayed`。常玩作品最多 20 项，每项最多 200 字。奖杯可为总数或四个等级，各类型只出现一次，零值保留。
- 每次和每槽最多 128 份年度修订。同年按修订号取最新，查看日不得随修订倒退。相同修订内容一致时去重，内容不同则拒绝。旧版留作核对，不能覆盖新版。年度总数不拆成月份、单作时长或逐杯事件，常玩名单也不创建游戏事实。
- `versions` 以本机 `id, title, edition` 区分 `ps4 / ps5 / combined / unspecified`。面板可按标题和版别生成代号。[历史核对](../../backend/src/store/platform/psn/history.rs)只在唯一匹配时复用已有代号。`lifetime` 的 `version` 引用本批版别，`duration` 的展示时长换算为生涯秒数。同批同版的不同读数拒绝，跨批较大累计更新，较小读数拒绝。`trophies` 按 `version, group, id` 去重，已获奖杯同时保留等级，`earnedOn` 与 `earnedAt` 必选其一，日期不伪造时刻。
- Gameplay Online 不含版别。[个人生涯统计](../../app/src/manual/psn-career.ts)在同一来源内核对规范化标题。工作表与已有分版累计同名时，生涯只计分版累计，工作表仍用于年、月。该规则不会合并作品 ID 或奖杯，不能判定同名异作或异名同作。

## Xbox 与 Switch / Switch 2

[本机归并](../../backend/src/store/platform/xbox_nintendo.rs)支持名称作为作品标识，无需玩家掌握数据库编号。显式标识和名称匹配方式混用可能产生身份冲突。同名且均未提供编号的作品有合并风险。[活动 CSV](../../app/src/manual/activity-csv.ts)支持作品名、可选标识、设备、日期、当日分钟和平台累计列。CSV 不承载逐项成就。单日上限 1,440 分钟，历史同日已有不同明确值时不直接改写。

- `xboxStructured` 的 `titles` 最多 10,000 行。作品优先按 `scid`，其次 `titleId`，再按规范化名称识别。`minutesPlayed` 为累计，跨设备重复时取较大值。`sessions[].date` 可单独提供，`minutes` 是当日读数，同日同值去重，冲突拒绝。`achievements` 的 `id` 可来自所见成就名或代号。`unlockedOn` 和 `timeUnlocked` 互斥，两者均无时仅计生涯。占位时刻拒绝，未解锁或已撤销的条目不新增解锁，部分导入不能删除已有解锁。
- `nintendoActivity` 的 `titles` 最多 5,000 行。`titleId` 可省，面板要求注明实际设备。`firstPlayedOn / lastPlayedOn` 不填充中间日期。`activeDates / daily` 保存明确日期和当日读数，`cumulativeMinutes` 仅接收精确累计。结构化输入还可有 `deviceLogs`。分机的 `hardware` 区分设备，`reportedCumulativeMinutes` 与其他明确累计取最大值。`daily` 的同日总读数优先，不再加分机读数，分机大于总数时拒绝。没有日总数时两机同值只计一次并提示，不同值相加后仍受当日上限约束。
- [Switch 约数卡](../../backend/src/store/platform/switch_notes.rs)只保留 `title, device, displayPlaytimeText, titleId?`。标题最多 200 字，原文最多 120 字。设备可为单台 `Switch`、`Switch 2` 或未分机的 `Switch / Switch 2`。后者单独保留原文，不能视作两个单机值或精确总数。只在创建设备约数卡时扩充了选项，没有修改既有精确日志的归并规则。新表单和卡片文本拒绝未分机约数附带日期或精确时长。旧 JSON 与 CSV 的已有分机日志按原规则处理。约数卡与逐日证据分开，约数不参与累计。旧版无法读含未分机约数的卡片集合，请保留独立的便携目录。
- 每次最多 256 条约数输入，每槽最多 256 张卡。同作同设备重放相同原文去重，同批互相矛盾则拒绝。跨批替换会在预览中列出新旧原文，确认后只保留最近一次。纯约数卡不生成游戏、日期、时长、占比或解锁。

## 私有卡片与验证范围

[私有卡片](../../backend/src/store/platform/private_cards.rs)与来源事实一起确认，分别写入 PSN 或 Nintendo 来源的本机私有游标。每槽序列化后上限 256 KiB，遇到未知格式、损坏内容或基线变化时不覆盖。仅有卡片时允许空作品来源，已有游戏保留。卡片不进入公开 v2、演示或分享。

[个人报告回读](../../backend/desktop/src/lib.rs)只在 `ready` 或只读 `recovery` 状态随 `read_library` 附带 `psnCards`、`switchCards`，每张卡带 `sourceId`，空数组可省略。卡片读取异常可带对应的 `psnCardsUnavailable` 或 `switchCardsUnavailable`。`stale` 状态不拼接另一版本的私有卡片。没有独立的卡片写入命令，修改仍需新预览和确认。

现有离线合成用例覆盖[核心导入与本机重开](../../backend/src/store/platform/psn/gameplay_tests.rs)、[模拟宿主与平台事务](../../backend/desktop/tests/platform.rs)、[模拟登录回调](../../backend/desktop/src/steam_login/tests.rs)、[传输与凭据替身](../../backend/desktop/src/steam_live/tests.rs)和[前端预览及回执分支](../../app/scripts/check-platforms.mjs)。这些用例不能证明真实登录、官方接口权限与限流、地区差异、Windows 凭据持久性、真实导出格式或桌面原生联调已通过。

[桌面联调](../../app/scripts/check-journey.mjs)从空档案检验单作放弃、累计、去重、精确解锁和跨月全库分批。登录结果与凭据状态由内存模拟。只给[独立测试宿主](../../backend/desktop/examples/synthetic_journey.rs)发送合成工单编号和四种固定读取范围之一。测试宿主内部构造身份、密钥和回包，再执行正式预览、提交和 SQLite 重开。它拒绝外部账号、密钥、文件路径、官方登录和任意直连请求。该宿主不随应用发行。
