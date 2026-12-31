# GOdyssey v2

**接手入口**　[Replay R2 本地交接与指纹](HANDOFF_REPLAY_R2.md) · [上一版 Replay 与线上版本记录](HANDOFF_2026_12_31.md) · [双向总交接台账](ANTIGRAVITY_HANDOFF.md)

GOdyssey 是一款面向 Windows 的个人游戏编年史。它把多平台的游玩记录按月份串起来，让玩家在生涯总览和不同年份间切换。普通桌面版先展示合成演示，点「我的报告」进入独立的个人档案。[独立个人版](docs/WINDOWS_DELIVERY.md#独立个人版)直接打开程序旁的档案，没有演示入口。

**Replay R2 · Windows x64 本地候选版**　[便携 ZIP](app/.checks/GOdyssey-2026-Replay-R2.zip) · [独立个人版 ZIP](app/.checks/GOdyssey-2026-Replay-R2-Personal.zip) · [普通版程序](app/.checks/Play-Replay-R2/GOdyssey-2026-Replay-R2/GOdyssey.exe) · [玩家速览](docs/PLAYER_QUICKSTART.md) · [验收与 SHA-256](HANDOFF_REPLAY_R2.md)。两包均为空档案。请完整解压到新的可写目录，保留同级 DLL 和空的 `GOdyssey-Data`。便携包及样例仅在本次工作区生成，未纳入 Git。Windows 异机双击待签收。

- **核对和补录**　在「我的报告 → 数据完整度」选择月份。Steam 免 Key [回顾导入](docs/PLAYER_QUICKSTART.md#用-steam-回顾补齐月份)支持替换文件和取消。PSN 可先[仅核对 Excel 表结构](docs/PLAYER_QUICKSTART.md#只看-psn-表结构)。Studio 的四平台导入支持分批合并，所有记录只存在当前页面。
- **回看**　「生涯编年史」记录最早月份、跨年重逢、同作的设备轨迹和历年主角。个人年度的石印亮度与胶片标色来自记录，终章只点亮有记录的月份。
- **分享**　在[「分享我的年度回顾」](docs/PLAYER_QUICKSTART.md#分享我的年度回顾)选择公开月份、作品、平台和指标，预览后可导出长图、单文件离线网页、透明星盘纪念章或脱敏 JSON。转发程序请使用原始空白 ZIP，不要重新打包使用过的目录。

**网页路线**　[双站部署与分享](docs/CLOUDFLARE_DEPLOY.md) · [Cloudflare 路线](docs/CLOUDFLARE_ROADMAP.md) · [四平台网页授权与数据能力](docs/platforms/WEB_LINKING.md)。R2 的只读分享站和零上传 Studio 各 100 个文件。支持 `workers.dev` 双站自动互跳，离开制作台前可先导出，媒体按需分段读取。合成双站已通过离线验收及 `cf` 预演，生产部署待完成。[发布包生成与核对](docs/CLOUDFLARE_DEPLOY.md#3-更新已有的-workersdev-合成双站) · [前次线上版本](HANDOFF_2026_12_31.md)。

**2026 终验完稿版 · Finale**　[Windows x64 程序](app/.checks/Play-Finale/GOdyssey-2026-Finale/GOdyssey.exe) · [历史版 ZIP](app/.checks/GOdyssey-2026-Finale.zip) · [玩家速览](docs/PLAYER_QUICKSTART.md) · [浏览器只读预览](app/preview/index.html) · [Cloudflare 部署指南](docs/CLOUDFLARE_DEPLOY.md)。采用零跳动统一阅读器与底部常驻胶片时间轴（仅保留沉浸版母版），首屏内置多维年度洞察（12 月可切换律动趋势柱、四平台多维矩阵、跨月常青与重逢高光、月度年度定位与作品贡献条、作品×12 月出勤点阵抽屉），内置全部 **13 首** `-18 LUFS` 立体声原创配乐（年度 + 12 个月）、全年 **29 款**演示游戏独立专属封面（桌面前端白名单 **82 个文件**，正式媒体清单 `2026-e454a7fc7e7f` 共 **43 项 / 31.86 MiB**）、02 月「续写一行」三行归档印章彩蛋与 12 月十二味满席花环彩蛋。解压到新的可写目录并保留空 `GOdyssey-Data`。旧档案没有迁移，请勿交叉使用新旧程序和档案。分享给朋友只发原始 ZIP。真实账号与异机双击待本人验证。

**首次连接**　点「我的报告 → Steam 官方直连 → 用 Steam 登录」，在官网完成 Steam Guard 后再独立选择读取范围（已兼容 Windows 系统代理网络回跳验签）。读库需要本人已有的官方 Key。没有 Key 可用 Replay。PSN、Xbox 和 Nintendo 可在「平台与导入」主动选择资料或「粘贴官方记录」，先核对候选与预览，再确认保存。官网登录不会自动回传这三家的游戏记录。详见[四平台首验卡](docs/platforms/FIRST_CHECK.md)和[授权复核与识别示例](docs/platforms/ASSIST.md)。

**历史版本**　[Replay](app/.checks/GOdyssey-2026-Replay.zip) · [Resonance](app/.checks/Play-Resonance/GOdyssey-2026-Resonance/GOdyssey.exe) · [Resonance 便携包](app/.checks/GOdyssey-2026-Resonance.zip) · [Assist](app/.checks/Play-Assist/GOdyssey-2026-Assist/GOdyssey.exe) · [Assist 便携包](app/.checks/GOdyssey-2026-Assist.zip) · [Connect](app/.checks/Play-Connect/GOdyssey-2026-Connect/GOdyssey.exe) · [Connect 便携包](app/.checks/GOdyssey-2026-Connect.zip) · [Encore R2](app/.checks/Play-Encore-R2/GOdyssey-2026-Encore-R2/GOdyssey.exe) · [R2 便携包](app/.checks/GOdyssey-2026-Encore-R2.zip) · [Encore](app/.checks/Play-Encore/GOdyssey-2026-Encore/GOdyssey.exe) · [Midnight](app/.checks/Play-Midnight/GOdyssey-2026-Midnight/GOdyssey.exe)。每版体验目录互相独立，请勿覆盖。「撤销上次手填」只影响手填操作。

**看十二个月的动作**　[全年声画回放](app/.checks/resonance-film/year/film01/GOdyssey-12-months.mp4) · [29 秒拼刀与钟琴试听](app/.checks/resonance-film/film02/GOdyssey-resonance.mp4) · [逐月操作和节奏](docs/creative/2026-resonance.md)。回放使用应用画面和离线混音，演示数据均为合成。配乐可听[全年串听](app/.checks/art-renders/GOdyssey-season-sampler.m4a)。

右上角音符控制配乐，扬声器控制穿门、翻页和画内触点。默认静音。开启动效，进入十月点「水下拼刀」，看双刃交锋、红穗落水。十二月按顺序点盘沿小食，钟琴按 F 大调上行，十二点看烟花。换画境时玩家记录保持不变。

**导入与排查**　PSN 官方 Excel 的 `Gameplay Online` 表名带一对英文双引号也可识别。时长单位未注明时可选「不确定的行只记日期」。桌面版按 **F8** 打开[本地诊断](docs/LOCAL_DIAGNOSTICS.md)，查看最近事件、暂停或清空。默认仅在本机保留最多四份日志，合计不超过 512 KiB。详见[交付记录和校验值](docs/WINDOWS_DELIVERY.md)。

总览与分月共用底部常驻胶片时间轴，默认从一月开场。悬停胶片、悬停左侧 12 月趋势柱或按左右键选月，日晷对应的石刻会同步亮起。把鼠标移入石门，雾散开后能看清月景；移开会复雾，单击门心即可进入，无需等雾散完。点左下「总览」芯片或按 Esc 回到刚才选中的月份，也可以直接点任意胶片切月。「年度足迹」可查看作品×12 月出勤点阵并跳转，「连续回顾」可从头看完十二章。个人报告在桌面端保留 12 月自然刻度位并仅点亮有记录的月份。

**2026-12-23 联调进展**　当时可在 A1、A2 间切换，现行版使用统一沉浸总览。[月度交互稿](assets_review/monthly-v1/index.html)可离线翻看 12 个月。[Rust 存储核心](backend/README.md)已在本机验证，[桌面演示](docs/frontend/README.md)已用 WebView2 读取八、九月合成快照。真实平台连接与正式发行仍待验证。

**2026-12-24 联调进展**　[Windows 隔离测试版](docs/frontend/manual-entry.md)已支持按日或月勾选「时长未知」，完成跨版本恢复、回退和撤销验证。可用[临时合成预览](app/.checks/manual/index.html)试填，刷新后清空。

**2026-12-25 联调与正式定稿进展**

- **全年 12 个月 2K 定稿画卷与十月 `v07` 清锋正式入库**　12 幅 `2560×1440` 无元数据 WebP 背景静帧、12 幅 `384×216` WebP 胶片缩略图及十月《比雨快一刀》`v07` 清锋扩展资产共 **31 项正式媒体**已获批晋升入库（[正式资产清单](manifests/assets.json)，`releaseId: 2026-9ae071efa3f4`，总计 **`16.80 MiB / 150 MiB`**）。桌面前端与[离线只读演示](app/preview/index.html)（当时各 44 个白名单文件，Connect 各 **50 个**）已绑定真实 2K 月景、三母版（暗夜叠字 / 浅色画卷 / 分栏）及 12 章画内轻触点（含一月《乐园照常营业》、三月《再贪一层》五张底牌无残边分层收牌、十一月《日落调频》三台调频、十二月《十二声开饭》盘沿十二道小食回看）。详见[月景验收记录](docs/frontend/topics.md)与[增量实施计划](docs/MONTHLY_UPGRADE_PLAN.md)。
**2026-12-26 个人档案与官网入口 · Connect**

- **我的报告**　新档可以直达 Steam 官方登录，也可以手动补录或选择其他平台。「平台与导入」先在内存核对来源、单位、手填重叠与预览差异，再由本人决定是否提交。放弃预览不会写入这批游戏记录。若本人已选择保存 Key，凭据独立保留。操作见[玩家速览](docs/PLAYER_QUICKSTART.md)与[四平台首验卡](docs/platforms/FIRST_CHECK.md)。
  - **Steam**　系统浏览器完成 Valve OpenID 与 Steam Guard，成功后回到程序核对身份。读取游戏库需要本人已有的官方 Web API Key。可选单作或全库，成就每批最多核对 40 款。新版可选保存在本机 Windows 用户的通用凭据中，各新版副本共用，旧版凭据不迁移。免 Key 可用简中回顾 MHTML 批量补齐游戏月份，也可按本人核对的比例手填，或选择兼容的本机 HTML 和 JSON。
  - **PSN**　本人登录官网查阅或选择已有官方导出。只提取 Excel 的 `Gameplay Online` 游玩表，跳过交易和 Stars。单位未明确可只留日期，同日冲突按原表行号核对。年度卡可单独保存和修订。PS4、PS5 版本及奖杯支持逐作和多行录入。
  - **Xbox**　对照官方显示逐作记录、批量粘贴或导入兼容 CSV 和 JSON。按可核对的 SCID 合并跨设备的同一作。解锁按绝对时刻、仅知日期和无日期分开，缺少时刻时不推断午夜。
  - **Switch / Switch 2**　支持按设备录入、同日多款、批量文本与兼容 CSV 和 JSON。仅有「至少 50 小时」之类的约数时可独立保留原文，跨机合计或无法分机时选对应范围。有日期可生成足迹，约数不计入精确时长。无系统成就。
- **授权范围**　PSN、Xbox 与 Nintendo 的按钮会在玩家点击后打开[对应官网](docs/platforms/OFFICIAL_GATES.md)，当前均需回到桌面程序选择文件或提供读数。未取得自动读取这三家跨游戏历史的权限。详见[四平台桌面协议](docs/backend/PLATFORM_HUB_IPC.md)。
- **诚实验收边界**　开发与回归测试全程仅使用合成夹具（含 [32 组对抗证据与日历边界测试向量](docs/platforms/fixtures/adversarial-evidence-vectors.synthetic.json)），**真实账号连接与个人导出文件读取须由玩家本人在本机主动发起**；本机普通版默认静音，可按需开启背景音乐与操作音。十月有正式音视频，其余为原创实时配乐小样。**另一台无开发环境 Windows 10/11 电脑的物理双击验收单独列为发行前最终签收项，未在异机实跑签收前绝不标为已完成**。玩家开箱指引见 [3 分钟玩家速览卡](docs/PLAYER_QUICKSTART.md)，交付打包、白名单体检、异机 10 分钟验收清单与应急回滚步骤见 [Windows 交付与异机验收手册](docs/WINDOWS_DELIVERY.md)。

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
| 前端与交互架构师 | `app/`、`docs/frontend/` | Windows 宿主调用 `read_demo`，可从统一总览进入十二个月，再返回当前月。浏览器预览和桌面实测分开记录。 |
| 后端架构师 | `backend/`、`docs/backend/` | 为桌面读取命令提供七种情形的合成响应，用测试核对实际序列化结果。覆盖未绑定、空档案、就绪、部分来源失败、旧版可读、副本恢复和不可用。 |
| 多平台数据接入可行性专题 | `docs/platforms/` | 优先核对 Steam Web API、历年 Replay、PSN 个人数据导出和限时年度回顾，同轮覆盖 Xbox 和 Nintendo Switch / Switch 2。分别判断补历史、持续同步和手填的可行性。 |
| 艺术总监 | `docs/creative/ink-rain/` | 根据[十月声画试演](assets_review/ink-rain-v01/index.html)三稿交付安全区、倒月交互坐标、动作时序、声音和无障碍回退方案。保留候选状态。 |
| 资产工程负责人 | `tools/asset-pipeline/`、`manifests/`、`docs/media/`、`assets_review/pipeline-check/` | 只读检查已有候选，生成缩略图、媒体规格与校验报告。试演资源与可发行资产分开管理。 |

**集成检查**　普通版与预览使用[全年合成快照](docs/contracts/annual.synthetic.json)，共 29 款、594 小时、177 项已知解锁。用 `node tools/generate-annual.mjs` 校验可复现性，确认数据改动后加 `--write` 重建。独立声画试演与旧契约继续使用[双月样例](docs/contracts/example.synthetic.json)，127 小时只表示八月和九月的合计。十月主角《夜雨断桥》来自演示游玩记录，独立声画的《比雨快一刀》不参与统计。

## 接手入口

| 想了解什么 | 从这里开始 |
| --- | --- |
| 哪些决定已定，哪些操作有边界 | [项目协作约定](AGENTS.md) |
| 如何开箱双击上手、构建候选包、跑 12 项净机体检、执行异机验收与回滚 | [3 分钟玩家速览卡](docs/PLAYER_QUICKSTART.md) · [Windows 交付与异机验收手册](docs/WINDOWS_DELIVERY.md) · [正式资产清单](manifests/assets.json) · [媒体晋升与体检说明](docs/media/README.md) |
| Steam 个人版与便携版有什么区别，四平台两阶段导入怎样工作 | [四平台总枢纽 IPC 协议](docs/backend/PLATFORM_HUB_IPC.md) · [两阶段导入契约 v1](docs/contracts/platform_import.v1.schema.json) · [首轮接入范围与确认步骤](docs/PLATFORM_ACCESS_PLAN.md) |
| 哪些平台能补历史、能否持续同步、还要验证什么 | [多平台接入决策表](docs/platforms/FEASIBILITY.md) · [Steam](docs/platforms/STEAM.md) · [PSN](docs/platforms/PSN.md) · [Xbox](docs/platforms/XBOX.md) · [Nintendo](docs/platforms/NINTENDO.md) |
| 旧年鉴、数据适配器和视觉原型在哪里，旧统计有哪些问题 | [旧项目与 v2 决策沿革](docs/PROJECT_HISTORY.md) |
| 如何分派 Codex 和 OpenCode 工作，如何使用 Stitch、Gemini、Flow 并验收素材 | [多模态生产与版本管理](docs/ASSET_WORKFLOW.md) |
| 如何评审年度总览与月度章节 | [年度定稿方向](assets_review/annual-overview-v3/index.html) · [月度交互稿](assets_review/monthly-v1/index.html) · [设计记录](docs/PROJECT_HISTORY.md) |
| 如何比较 2026 年每月的两套原创选题与 2027 动态音景蓝图 | [离线选稿页](assets_review/creative-2026/index.html) · [艺术总监候选表与发行依据](docs/creative/2026-topics.md) · [触点音效设计稿](docs/creative/2026-sound-cues.md) · [2027 动态与环境音扩充蓝图](docs/creative/2027-motion-audio-roadmap.md) |
| 如何核对月度数字、来源和后端分工 | [架构提案](docs/BACKEND_ARCHITECTURE.md) · [合成样本](docs/contracts/example.synthetic.json) · [首个里程碑](docs/backend/FIRST_MILESTONE.md) |

## 产品目标

- **开箱即用**　便携包在 Windows 上双击运行。玩家无需安装 Node.js、Python 或创作工具，也无需申请开发者 Key。
- **随意组合平台**　目标覆盖 Steam、Nintendo Switch / Switch 2、PSN 和 Xbox。每个平台独立接入，任意一个可用即可生成个人报告。具体可取得的字段由主工程逐项验证。
- **同步后离线浏览**　平台连接器写入本机快照。切换年份、浏览时间轴、切换主题和播放音乐均从本机完成。连接失败保留上次有效数据。
- **时长未知也有足迹**　月度主角依次参考精确时长、同分母占比、活跃天数和去重解锁。按日或月手填可选择时长未知。未知与明确零值分开，只有部分时长时标「已知时长小计」。
- **年度母版与月度舞台**　总览采用统一沉浸版。胶片缩略图和月景默认按 01–12 月匹配 Topic，跨年复用，允许按年月覆盖、手选或恢复默认。玩家故事和统计独立取自个人记录，创作参考游戏只供选题。

桌面版使用 Tauri 2、Rust 和 WebView2，界面由 Preact、TypeScript 和 esbuild 构建。本机 SQLite 保存记录，v2 JSON 快照将平台采集与展示分开。

## 用户在使用电脑时怎样测试

在项目根目录用 PowerShell 7.5 运行 [`./tools/check-quiet.ps1`](tools/check-quiet.ps1)。默认检查合成契约、平台样例、前端类型和单测。加 `-UI` 串行验证 **12 套**无头、断网、静音的 Edge 界面，覆盖演示、穿门、手填、月报、备份、全年触点、音乐、音效响应、四平台导入、编年史与分享、连接和无障碍。加 `-Backend` 跑本机 Rust 测试，限两个构建任务和两个测试线程。加 `-Journey` 用合成档案串起页面、宿主、SQLite、重开与 F8 日志。可组合使用。

构建 Release 后还可加 `-ReleaseUI`，核对 EXE 内的 82 个前端文件与全年快照，再用无头 Edge 验证演示和个人页隔离，并按真实速度播完十二章。Cloudflare 网页双站点（分享站 + 自助工作台）可通过 [`./tools/check-web-quiet.ps1`](tools/check-web-quiet.ps1) 执行离线无头验收。详见[发行版前端检查](docs/WINDOWS_DELIVERY.md)与[Cloudflare 部署手册](docs/CLOUDFLARE_DEPLOY.md)。

此入口不启动桌面程序，不连接个人账号。真正的 WebView2 与系统窗口交互另在隔离系统会话、独立机器或用户同意的空档验证。[原生脚本](docs/frontend/README.md)默认拒绝直接启动，未运行的项目保持待验。

## 发行前最终验收与操作边界

1. **四平台本机核验**　在「我的报告 → 平台与导入」生成预览。Steam 个人版的「只读拉取并预览」会使用 Key。确认范围与重叠后再点击「确认写入本机档案」。真实账号请求和个人文件读取仅由玩家本人在本机主动执行，见[首轮核验卡](docs/platforms/FIRST_CHECK.md)。
2. **月报、2K 舞台与声画分工**　桌面与只读预览使用同一份 **43 项**正式媒体清单（`2026-e454a7fc7e7f`）与 **36 项**壳层美术资源（共 **82 个**白名单文件）。全部 13 个场景（年度 + 12 个月）均绑定正式立体声原声 `bgm.ogg`（保留 `score.ts` 作为离线兜底），29 款演示作品均拥有独立封面。固定一份月报，切换 12 个 Topic 并恢复本月默认，核对玩家故事、主角和统计保持一致。动效可跳过，配乐和触点音效分别开启。
3. **版本管理与净机白名单**　本地 Git 和 LFS 已初始化，候选包移交前须通过 [`./tools/check-release-bundle.ps1`](tools/check-release-bundle.ps1) 的 12 项净机白名单离线体检（拦截 `.sqlite3*`、`profiles/`、凭据密钥、LFS 指针、原片与审阅试演残留，核验 `150 MiB` 媒体预算）。每个里程碑核对工作区、暂存内容与 LFS 状态后再按模块提交。
4. **异机物理双击终验（待签收）**　按 [Windows 交付与异机验收手册](docs/WINDOWS_DELIVERY.md) 在另一台无 Node / Rust / Python / Key 的纯净 Windows 10/11 设备上实跑 10 分钟双击清单（首次演示 594 小时、全年胶片与窄窗、手填未知时长与备份回退、四平台预览放弃与确认入库、断网离线回放）。未完成真机实跑签收前，保持待终验状态。
