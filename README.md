# GOdyssey v2

**总规划交接**　Antigravity 请从[工程进度、首轮任务与验收清单](ANTIGRAVITY_HANDOFF.md)接手。文档汇总前后端、平台、美术和 Windows 交付的依赖关系。

GOdyssey 是一款面向 Windows 的个人游戏编年史。它把多平台的游玩记录按月份串起来，让玩家在生涯总览和不同年份间切换。首次启动展示合成数据。普通桌面版可从「我的报告」进入个人档案，也可以一直离线看演示。

**2026-12-23 联调进展**　年度总览选定 A1 融合版，A2 典藏版可切换。[月度交互稿](assets_review/monthly-v1/index.html)可离线翻看 12 个月。[Rust 存储核心](backend/README.md)已在本机验证，[桌面演示](docs/frontend/README.md)已用 WebView2 读取八、九月合成快照。真实平台连接与正式发行仍待验证。

**2026-12-24 联调进展**　[Windows 隔离测试版](docs/frontend/manual-entry.md)已支持按日或月勾选「时长未知」，完成跨版本恢复、回退和撤销验证。可用[临时合成预览](app/.checks/manual/index.html)试填，刷新后清空。

**十二个月景已接入演示和个人月报。** 打开[只读演示](app/preview/index.html)，进入八月，点右上角「五塔传声」换景。也可在[跨年合成预览](app/.checks/manual/index.html#topics-fixture-only)点「我的报告」，比较时长未知、90 分钟和明确 0 分钟的月份。当前为静音插画占位，普通桌面程序尚未替换。详见[月景验收记录](docs/frontend/topics.md)和[增量计划](docs/MONTHLY_UPGRADE_PLAN.md)。

## P0 · 本机手动补录

在[普通 Windows 桌面版](docs/frontend/manual-entry.md)打开「我的报告 → 手动补录」，或从月页「查看全部 → 手动补录」预填年月。无需绑定账号，设备与来源可自填。记录可以精确到日或月，只知道累计时长时仅计入生涯。自定义来源不触发扫描或自动导入。

手填记录在本机独立保存。前后端已用隔离的合成档案验证重启、修改、删除、撤销、重叠核对与演示隔离。详见[共同验收用例](docs/contracts/manual-entry-p0.md)、[桌面联调记录](docs/frontend/manual-entry.md)和[后端验收记录](docs/backend/P0_VERIFICATION.md)。

### 备份与恢复

普通桌面版的[「我的报告 → 备份与恢复」](docs/frontend/manual-backup.md)可以查看两份轮换的自动副本，也能在批量修改前保存一份固定还原点。「管理记录」和手填库读取失败页都保留这个入口。[声画体验版](docs/frontend/experience.md)只读取合成演示。

恢复前请核对修订号、条数和修改时间。确认后会替换当前档案的**全部手填记录**，平台与演示数据保持原样。原库可读且已成功保全时，可用「回到恢复前」撤回恢复。主库损坏或丢失时无法为它创建新的回退副本。

还原点包含备注，未加密，保存在主库所在目录。同目录副本不能防止整盘丢失。独立文件导入导出由本机维护工具执行，工具不随应用分发。详见[操作与故障处理](docs/backend/MANUAL_BACKUP.md)和[桌面命令协议](docs/backend/manual-backup-ipc.md)。

新版首次写入未知时长时会保留一份独立的升级前副本，未加密且不会自动清除。它不占用固定还原点，只能通过新版维护工具从文件恢复。恢复旧内容后主库仍是新版，旧程序和旧工具无法读取。

## 首轮并行分工

以下是已派发的工作和交接目标，完成状态以各线的验收结果为准。主会话协调跨模块变更、复核统计范围并负责最终集成。

**全项目派工偏好**　已批准且可公开的独立工作，优先用 OpenCode 内置 `Google AI Ultra plan` 的 **Gemini 4 Carbon High** 或 **Gemini 4 Neon High**。Neon 可按需调至 `xhigh`。各负责人按[额度与隐私约定](docs/ASSET_WORKFLOW.md#opencode)分派，Codex 负责总控与验收。

| 负责人 | 本轮写入范围 | 首个可验收结果 |
| --- | --- | --- |
| 前端与交互架构师 | `app/`、`docs/frontend/` | Windows 宿主调用 `read_demo`，可从 A1、A2 进入八月和九月，再返回原选月。浏览器预览和桌面实测分开记录。 |
| 后端架构师 | `backend/`、`docs/backend/` | 为桌面读取命令提供七种情形的合成响应，用测试核对实际序列化结果。覆盖未绑定、空档案、就绪、部分来源失败、旧版可读、副本恢复和不可用。 |
| 多平台数据接入可行性专题 | `docs/platforms/` | 优先核对 Steam Web API、历年 Replay、PSN 个人数据导出和限时年度回顾，同轮覆盖 Xbox 和 Nintendo Switch / Switch 2。分别判断补历史、持续同步和手填的可行性。 |
| 艺术总监 | `docs/creative/ink-rain/` | 根据[十月声画试演](assets_review/ink-rain-v01/index.html)三稿交付安全区、倒月交互坐标、动作时序、声音和无障碍回退方案。保留候选状态。 |
| 资产工程负责人 | `tools/asset-pipeline/`、`manifests/`、`docs/media/`、`assets_review/pipeline-check/` | 只读检查已有候选，生成缩略图、媒体规格与校验报告。试演资源与可发行资产分开管理。 |

**集成检查**　以[合成快照](docs/contracts/example.synthetic.json)为准。八月 9 款、86 小时，主角 38 小时、16 项解锁。九月 6 款、41 小时，主角 19 小时、游玩 12 天，隐藏成就。127 小时只表示这两个月的合计。十月《比雨快一刀》单独验收声画，不能据此添加十月游玩记录。候选素材不随正式版本发布。

## 接手入口

| 想了解什么 | 从这里开始 |
| --- | --- |
| 哪些决定已定，哪些操作有边界 | [项目协作约定](AGENTS.md) |
| Steam 个人版与便携版有什么区别，PSN 先保留什么 | [首轮接入范围与确认步骤](docs/PLATFORM_ACCESS_PLAN.md) |
| 哪些平台能补历史、能否持续同步、还要验证什么 | [多平台接入决策表](docs/platforms/FEASIBILITY.md) · [Steam](docs/platforms/STEAM.md) · [PSN](docs/platforms/PSN.md) · [Xbox](docs/platforms/XBOX.md) · [Nintendo](docs/platforms/NINTENDO.md) |
| 旧年鉴、数据适配器和视觉原型在哪里，旧统计有哪些问题 | [旧项目与 v2 决策沿革](docs/PROJECT_HISTORY.md) |
| 如何分派 Codex 和 OpenCode 工作，如何使用 Stitch、Gemini、Flow 并验收素材 | [多模态生产与版本管理](docs/ASSET_WORKFLOW.md) |
| 如何评审年度总览与月度章节 | [年度定稿方向](assets_review/annual-overview-v3/index.html) · [月度交互稿](assets_review/monthly-v1/index.html) · [设计记录](docs/PROJECT_HISTORY.md) |
| 如何比较 2026 年每月的两套原创选题 | [离线选稿页](assets_review/creative-2026/index.html) · [艺术总监候选表与发行依据](docs/creative/2026-topics.md) · [结构化选题](docs/creative/2026-topics.json) |
| 如何核对月度数字、来源和后端分工 | [架构提案](docs/BACKEND_ARCHITECTURE.md) · [合成样本](docs/contracts/example.synthetic.json) · [首个里程碑](docs/backend/FIRST_MILESTONE.md) |

## 产品目标

- **开箱即用**　便携包在 Windows 上双击运行。玩家无需安装 Node.js、Python 或创作工具，也无需申请开发者 Key。
- **随意组合平台**　目标覆盖 Steam、Nintendo Switch / Switch 2、PSN 和 Xbox。每个平台独立接入，任意一个可用即可生成个人报告。具体可取得的字段由主工程逐项验证。
- **同步后离线浏览**　平台连接器写入本机快照。切换年份、浏览时间轴、切换主题和播放音乐均从本机完成。连接失败保留上次有效数据。
- **时长未知也有足迹**　月度主角依次参考精确时长、同分母占比、活跃天数和去重解锁。按日或月手填可选择时长未知。未知与明确零值分开，只有部分时长时标「已知时长小计」。
- **年度母版与月度舞台**　总览保留 A1 沉浸和 A2 典藏。胶片缩略图和月景默认按 01–12 月匹配 Topic，跨年复用，允许按年月覆盖、手选或恢复默认。玩家故事和统计独立取自个人记录，创作参考游戏只供选题。

桌面版使用 Tauri 2、Rust 和 WebView2，界面由 Preact、TypeScript 和 esbuild 构建。本机 SQLite 保存记录，v2 JSON 快照将平台采集与展示分开。

## 用户在使用电脑时怎样测试

在项目根目录用 PowerShell 7.5 运行 [`./tools/check-quiet.ps1`](tools/check-quiet.ps1)。默认验证合成契约、平台样例、前端类型和单测。加 `-UI` 在独立临时目录串行验证无头、断网、静音的 Edge 界面，覆盖演示、手填、月报、备份、十二个月景切换和 72 组触点布局。加 `-Backend` 跑本机 Rust 测试，限制为两个构建任务和两个测试线程。可组合使用。无需切换桌面、关闭浏览器或停止工作。

此入口不启动桌面程序，不连接个人账号。真正的 WebView2 与系统窗口交互另在隔离系统会话、独立机器或用户同意的空档验证。[原生脚本](docs/frontend/README.md)默认拒绝直接启动，未运行的项目保持待验。

## 下一步怎样验收

1. **平台接入**　Steam 个人版已有[单作内存预览](docs/backend/STEAM_PREVIEW.md)，便携版保持免 Key。PSN 已有[年度回顾、单作和奖杯录入草案](docs/backend/PSN_ENTRY_DRAFT.md)。两端只用合成数据验证。首次读取前按[首轮核验卡](docs/platforms/FIRST_CHECK.md)逐项确认范围，真实连接和导入仍关闭。
2. **月报与舞台**　同一组个人合成数据分别验证缺失、明确零值和部分时长。切换 12 个 Topic 并恢复本月默认，故事和数据保持一致。候选素材只在本机审阅。
3. **版本管理**　本地 Git 和 LFS 已初始化。每个里程碑核对工作区、暂存内容与 LFS 状态，再按模块提交。原片另行备份。
4. **交付**在另一台 Windows 设备上验证首次演示、离线切换、个人数据隔离和无开发环境启动。
