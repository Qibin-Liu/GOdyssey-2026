# GOdyssey v2 双向总交接台账（Codex ↔ Antigravity ↔ OpenCode）

**最后更新**　2026-12-31 · Replay R7 · GitHub `main`。本轮基线为 `632ebfe`。[R7 交接与文件指纹](HANDOFF_REPLAY_R7.md)列出可转发的朋友版、桌面和完整浏览器包、双站预演及待签收项。**Cloudflare 生产站未更新。** 下方 Version ID 属于历史发布。

### 当前本地候选版 · Replay R7

- **给朋友试用**　可直接转发原始[朋友版压缩包](app/.checks/GOdyssey-2026-Friends-R7.zip)。内含一个可以从演示转入空白工作台的 HTML、30 秒隐名竖屏样片、用法与校验清单。另见[单文件构建与验收](docs/CLOUDFLARE_DEPLOY.md#单文件朋友版)。
- **自己制作**　在「精选瞬间」挑一至三个月。竖图、静音 HTML 回放和 MP4 默认隐藏作品名。离开网页前单独保存私人工程，公开分享前核对各格式的内容。详见[玩家速览](docs/PLAYER_QUICKSTART.md)。
- **待签收**　断网内存测试、Windows 文件核对、合成双站预演已完成。仍需在允许打开本地文件的独立设备检查双击，在 Windows 10/11 x64 复核 WebView2 和系统保存窗口。双站需在可访问 Cloudflare 且已授权的发布环境完成部署与线上核对。

### 历史记录 · [Replay R6](HANDOFF_REPLAY_R6.md)

[玩家速览](docs/PLAYER_QUICKSTART.md) · [Windows 签收清单](docs/WINDOWS_DELIVERY.md) · [Cloudflare 维护者发布步骤](docs/CLOUDFLARE_DEPLOY.md#3-更新已有的-workersdev-合成双站)

- **主工程**　桌面支持导入回执、最近一批整批撤回、私人手记与心选、按年月与文字查找手记、跨平台作品关联、待核对筛选和空目录迁移。Studio 支持保存与打开私人工程、只读示例和离开保护。私人工程与迁移文件只在本人设备保管。桌面接收文件前须保留新的空白程序目录。
- **阅读与分享**　历年书架、年份比较、年度收藏馆和作品轨迹按已知证据展示。支持四档速度、沉浸工具栏和轻量阅读。十月碰刃与落水跟随当前音效的采样时钟，静音时继续画面。分享增加默认隐名的三幕竖图、30 秒静音离线回放和支持设备上的系统分享。未改动正式媒体。
- **离线浏览器版**　[组装和验收](docs/CLOUDFLARE_DEPLOY.md#离线浏览器版)使用独立输出目录。打开 `index.html` 看合成回顾，`studio.html` 制作自己的报告。网页与离线 Studio 都在构建时排除桌面诊断、备份和迁移面板。断网内存模拟已通过，受管 Chromium 禁止 `file:` 导航，本机文件直接打开待验。
- **验收与交接**　已用两个隔离的合成目录核对撤回、迁移、拒绝覆盖和重开。Windows 原生和异机运行仍需签收。真实平台请求与个人资料未触及。合成站点未取得新的生产版本号，待部署环境获得网络和授权后按上方步骤核对。

### 历史本地候选版 · [Replay R2](HANDOFF_REPLAY_R2.md)

[普通版 ZIP](app/.checks/GOdyssey-2026-Replay-R2.zip) · [独立个人版 ZIP](app/.checks/GOdyssey-2026-Replay-R2-Personal.zip) · [玩家速览](docs/PLAYER_QUICKSTART.md) · [Windows 异机清单](docs/WINDOWS_DELIVERY.md)

- **导入和统计**　Studio 分批合并四平台，在同一份账本上计算可选作品和公开数据。只占比作品也可隐藏。Steam 按月核对展开范围，替换文件、取消、清空后拒绝旧回调。PSN 可单独检查代号、时区和分版线索。
- **回看和分享**　新增数据完整度、生涯编年史与年度主角收藏，支持按公开范围生成长图、离线网页、星盘和脱敏 JSON。日晷、胶片和终章与记录同步，跨年更换色调与天气。
- **交付边界**　包与示例只在本地生成。只用合成数据做验收，Windows 原生及异机测试、真实账号、真实 PSN 导出与个人网页发布仍需另行核验。Wine 未通过项和发行指纹见[专项交接](HANDOFF_REPLAY_R2.md)。

### 历史线上记录 · 2026 Replay（Steam 回顾 MHTML + 独立个人版 + 艺术微动效 + Cloudflare 双站已上线）

[专项评审闭环与交接单](HANDOFF_2026_12_31.md) · [2026-12-30 评审输入](GEMINI_REVIEW_2026_12_30.md) · [便携 ZIP](app/.checks/GOdyssey-2026-Replay.zip) · [Windows 交付与校验指纹](docs/WINDOWS_DELIVERY.md) · [Cloudflare 双站部署指南](docs/CLOUDFLARE_DEPLOY.md) · [玩家速览](docs/PLAYER_QUICKSTART.md)

- **Steam 回顾 MHTML 离线导入、独立个人版与评审全量闭环（`db58a0d`..`982734e`）**　支持同一玩家 1–10 份简中 Steam 回顾 `.mhtml` / `.mht` 纯离线静态树提取、AppID 封面锚点识别、可选一步从本机 Steam 目录离线补名、`AbortSignal` 分块流式即时取消，以及单事务带合并前自动备份的原子入库；新增直接进入「我的报告」且严格绑定同级 `GOdyssey-Data/` 的独立个人版 `godyssey-personal.exe`；全量闭环 [`GEMINI_REVIEW_2026_12_30.md`](GEMINI_REVIEW_2026_12_30.md) 全部 5 项发现——① Studio 作品改名/跨源关联升级后 `Work.title` 与隐藏芯片同源同步 + `wipeAll` 单调 `epoch` 世代锁 + 未绑号非空尾号核对提醒（`3ae6994`）；② 按月 `foldedMonths`（`maxUnfoldedCards >= maxFoldedCards`）精确核对未展开「显示更多」；③ `repeated`（仅完全同文重复）与 `conflict` / `overlap` 分账提示 + 筛选态可见条数与整批写入条数并列说明；④ [`tools/stage-windows-release.ps1`](tools/stage-windows-release.ps1) 递归拦截 `.mhtml/.mht/.xlsx/.vdf/.sqlite3*/profiles/diagnostics` 防误清（`982734e`）。
- **全站艺术特效与前端微动效补强（`2d38b5d`）**　严守 `style-src 'self'` 零违规、6 档视口 12 固定槽位 `0px` 零位移与 `[data-motion=off]` 即时清零（`getAnimations().length === 0`）：新增终章「回顾至此」右侧石门十二枚月份石印错峰同辉与金丝星芒收束（`FinaleArch`）+ 左侧十二刻度双环星盘徽记（`.finale-crest`）五段谢幕编排；年度日晷门心悬停双层焦散水光涟漪（`.portal-ripple`）；底部 12 月胶片与画境网格内部缩略图 `scale(1.06)` 微距推镜与暖金顶光内缘；补齐十月 `ink-rain`《墨雨断桥》矢量环境层（双层视差银墨斜雨、寒江水雾与双环涟漪、朱砂刀穗呼吸与双刃冷青寒芒，拼刀激活自动让位 `Duel`）并丰富一月深空星芒与八月远海三塔信标接力脉冲；年度/月度洞察趋势柱、贡献条与平台占比底线平滑生长动效及彩蛋金印落款弹入。
- **Cloudflare 双站点正式上线与本地 Release 指纹同步**　已用合成演示（`--demo`）与官方 `cf deploy --prebuilt` 发布 `godyssey-2026-share`（Version `1862e1c7-40d7-497a-b136-9430cefb5d4b`）与 `godyssey-2026-studio`（Version `62f376f8-8288-41e9-96e7-01d6b7d49829`），边缘实测 `200 OK`、`STRICT_WEB_CSP`、`OGG/MP4/M4A` `206 Partial Content` 与跨站零参数互跳全部通过。本机静默回归通过 `49/49` 平台样例、`282/282` 桌面前端单测、`361` 项 Rust 测试、`19/19` 网页单测、`11` 套无头 `-UI`（含 11 幅矢量环境层与终章十二印断言、`864/864` 画境布局、WCAG AA）、`-Journey` 与 `-ReleaseUI`（82 文件逐字节核验 + 108.7 秒全年连播）。最新空白净包 `GOdyssey-2026-Replay.zip`（`40,967,440 B`）SHA-256 为 `e953784567905012adedcbcbe55175f1f012a23d11d8d659d8145c7d41f8ff04`，普通版 `GOdyssey.exe`（`53,272,576 B`）SHA-256 为 `34e01e3fefbda761ab5d57509419365b30ce84578bf38845898e223d8234a7db`，独立个人版 `godyssey-personal.exe`（`53,381,120 B`）SHA-256 为 `32feba6572f0564c2df3af9ae5f13b7209abcf702b8ffab31ede1d4ea0c15895`（各过 `12/12 PASS` 体检）。异机物理双击仍保持诚实「待签收」。

### 上一版 · 2026 Finale（全声画完稿 + Cloudflare 双站点工程就绪）

[Windows x64 程序](app/.checks/Play-Finale/GOdyssey-2026-Finale/GOdyssey.exe) · [便携 ZIP](app/.checks/GOdyssey-2026-Finale.zip) · [浏览器只读预览](app/preview/index.html) · [Cloudflare 双站部署指南](docs/CLOUDFLARE_DEPLOY.md) · [独立评审闭环记录](GEMINI_REVIEW.md)

- **原创音乐与专属封面全量闭环**　补齐年度与其余 11 个月共 **12 首 Flow Music (`Lyria 4`) 原创立体声配乐**（连同十月共 **13 首正式原声**，经 `tools/asset-pipeline/master-music-2026.mjs` 执行无缝循环交叉淡化与 `-18 LUFS` EBU R128 响度母带标准化）及 **19 幅 Google Flow (`Nano Banana 3`) 16:9 绘画感专属游戏封面**（全年 **29 款演示作品**全部拥有独立 `320×180` WebP 封面）。正式清单升级为 `releaseId: 2026-e454a7fc7e7f`（**43 项正式媒体，`31.86 MiB / 150.00 MiB`**），桌面与预览白名单锁定 **82 个文件**。
- **交互、彩蛋、音效对齐与四平台加固**　修复 `listening.tsx` 同月换景误触翻页音效（仅跨 `pageKey` 触发）；补齐 02 月桌面显式「续写一行」按钮与**三行归档印章彩蛋**（`墨带归档 · 三行已存妥`）、12 月**十二味尝遍满席彩蛋**（`十二味俱全 · 团圆开席` + 金色瓷纹花环）、全局捕获 `Escape` 收起与 `ArrowLeft/Right` 焦点同步；升级 A1 日晷石印雕刻对比度与门心金丝引线；全站移除最后 3 处 SVG 字符串 `style`，统一收紧 `style-src 'self'`；对齐前后端 **685 项**诊断日志白名单并防 `invalidRequest` 熔断；修复 `unbound` 目录排障提示、Steam `curl.exe --noproxy "127.0.0.1,localhost,::1"` 系统代理兼容、PSN 合并版+分版生涯防双计（`psnLifetimeScopeConflict`）、ZIP/CSV 重复列拦截与 Xbox `2005-11-22` 哨兵拦截。两份 `Cargo.lock` 零改动。
- **Cloudflare 双站点工程就绪（本机离线全绿，未提前上线）**　新增 `web/` 双站点（官方 `cf` CLI `cloudflare.config.ts`，`workersDev: false, previewUrls: false`）：**分享站 `web/dist/share`（100 文件）**采用 `share.v1` 纯白名单与「先裁剪、后重聚合（Prune-First, Re-Aggregate-Second）」脱敏导出器（[`tools/export-web-share.mjs`](tools/export-web-share.mjs)），彻底堵死 4 条差额反推链；**制作站 `web/dist/studio`（100 文件）**提供纯浏览器标签页内存补录与四平台离线导入、一键清空零残留与脱敏 JSON 下载；配齐 `media-range-worker.mjs`（RFC 9110 `206 Partial Content`）与 17 项 `.m4a` / `__DUEL_AAC__` Safari 后备音轨。
- **全量静默回归与独立 Carbon High QA 终验签收**　`49/49` 平台样例、`258/258` 前端单测、`7/7` 网页脱敏与 Worker 单测、`352/352` Rust 工作区测试、`11` 套无头静音 `-UI`、`-Journey` 合成 SQLite 联调、`-ReleaseUI`（82 文件核对 + 108.8 秒 12 章连播）与 `./tools/check-web-quiet.ps1` 全绿。组装与解压均通过 `12/12 PASS` 体检。`GOdyssey-2026-Finale.zip`（`40,791,538 B`）SHA-256 为 `a8e0c9bbe1bc35fb6e7938685e9ad8729bf58cc2eb26578dd0abe760309762e9`，`GOdyssey.exe`（`52,839,936 B`）SHA-256 为 `dc9efcb9dcae30e6eaa8d6e25950ad8a8df76ed47f2f19998080b03222c36bda`。独立 Carbon High QA 督导会话（`2747da29-3695-4156-a3e6-79e0acd9777e`）已完成第二轮只读终验并正式 **SIGNED OFF**。

### 上一版 · Resonance 声画联调与跨年声画

- **Resonance（2026-12-27）**：[Windows x64 程序](app/.checks/Play-Resonance/GOdyssey-2026-Resonance/GOdyssey.exe) · [Resonance 便携包](app/.checks/GOdyssey-2026-Resonance.zip)（ZIP SHA-256 `983ae79c4d388dc40fedf6f992fdb20addd2d4dde634a00999ae3ab1a814c96b`，EXE SHA-256 `04366ab8a1a32672a57a415f239c8c7540538a390ad3bbf36b06c965e8285417`）。修复带引号 PSN 表名、十二章触点时间表与钟琴降 B 调音、F8 本地诊断日志。

### 历史版 · 跨年声画 Midnight

[Windows x64 程序](app/.checks/Play-Midnight/GOdyssey-2026-Midnight/GOdyssey.exe) · [Midnight 便携包](app/.checks/GOdyssey-2026-Midnight.zip) · [29 秒有声演示](app/.checks/art-renders/chimes-with-sound.mp4) · [全年配乐串听](app/.checks/art-renders/GOdyssey-season-sampler.m4a) · [浏览器只读预览](app/preview/index.html)

- `09676bb` 和 `ac8b0ec` 已集成年度与月景音乐、操作音、十月获批多轨和十二章环境动效。[实施和试听](docs/creative/2026-midnight.md)。右上角音符控制配乐，扬声器控制穿门、翻页和画内触点音效。默认静音。十二月可直接点盘沿小食，十二点看烟花，一点钟是呼应一月新海湾的阳伞挞。切换画境只改舞台与声音，报告的月份和数据保持原样。
- 十二月保留 B2 瓷盘，矢量阳伞挞覆盖旧主题的听筒糖。十月保留独立试演，普通版使用获批雨景视频与五条声音。其他场景的 WebAudio 音乐为本机原创小样，尚无正式混音晋升。清单、正式素材、Cargo 依赖均未改。艺术总监、前端、资产和对接专员已交回本轮结果，OpenCode 内置 Ultra 有两份隔离建议返回。Antigravity 仍未确认静默入口。
- 148 项前端单测、49 项平台样例、九组无头界面回归通过。发行版匹配 50 个内嵌文件及合成快照，十二章实时连播 108.8 秒。组装和解压各通过 12 项体检。ZIP 的 SHA-256 为 `64169472d22b71033fe31034ac16379a15a11fa7b95f23dbb5af5947b39d1ce9`，EXE 为 `a41ccd3cb5da36f3280e71206517c245b46128efc251d991c21840b217810c9c`。仅使用合成数据、无头临时浏览器和模拟 IPC。实际音响试听、[异机签收](docs/WINDOWS_DELIVERY.md)与真实数据首验仍待办。

### 上一版 · 交互日晷

- [Windows x64 程序](app/.checks/Play-Gateway/GOdyssey-2026-Gateway/GOdyssey.exe) · [分享用原始 ZIP](app/.checks/GOdyssey-2026-Gateway.zip) · [15 秒穿门演示](app/.checks/art-renders/portal-in-action.mp4) · [三月悬停前后](app/.checks/art-renders/portal-hover.jpg)。保留旧版目录，只用新的原始 ZIP 分享。ZIP 的 SHA-256 为 `92a0cc565c4e092ff0a4f4df5bb00ad78a8df368aad1f70d956dc8b89d1e3b0b`，EXE 为 `bd94fe3fa59ce86c8e21d915625d5efbaa0f81e0cb96c5ef7b318958185b6fe6`。
- `b929814` 将门心做成独立的椭圆按钮。选月后悬停渐清，移开复雾，单击进入，按 Esc 返回该月。十二枚石刻沿石带落位。键盘聚焦也能看清月景。典藏与窄屏仍可用胶片。[实现与验证](docs/creative/gate-study.md)。
- `14d1bbb` 覆盖跨年导入和手填恢复后旧预览失效。`ea164d2` 将直连时勾选的新 Key 保存推迟到拉取和预览核验成功后。前端 `eb8e389` 限制离线文本类型，切入个人版官方直连才查凭据，修正 Replay 的 `1%` 及 PSN 仅有日期的奖杯说明。[个人速览](docs/PLAYER_QUICKSTART.md) · [单来源首验](docs/platforms/FIRST_CHECK.md)。
- 通过 49 项平台样例、144 项前端单测、八组无头界面检查及 Rust 工作区默认测试。发行版 44 个资源和全年快照与构建匹配。合成个人报告与演示隔离，十二章实时连播 108.9 秒，期间未新增宿主请求。组装和解压各通过 12 项检查，包内三份摘要均一致。仅用离线无头 Edge 与模拟宿主，未读取个人数据或打开原生程序。实际凭据库写入异常、真实账号和[异机双击](docs/WINDOWS_DELIVERY.md)仍待单独验收。
- 六位 Codex 负责人已交回前端、艺术、后端、平台、资产与跨端协调任务。主工程与各组通过 OpenCode 内置 Google AI Ultra plan 合计收回五份独立建议。无法确认档位或超时的任务改由本机完成，未自动切换到付费 API。[Antigravity 艺术复核](docs/creative/ANTIGRAVITY_REVIEW_QUEUE.md)已留单，静默入口和专属额度未确认，未直派。

### 早期版本 · 日晷

- 用户选定日晷。`deb4a95` 已接入 A1 演示与个人年度报告，用薄雾、门沿微光和渐清的月景处理穿门效果。A2 典藏沿用胶片。[实现与验收](docs/creative/gate-study.md) · [18 秒静音样片](app/.checks/art-renders/sundial-mist.mp4) · [初稿与新版对比](app/.checks/gate-art/index.html)。
- [Windows x64 程序](app/.checks/Play-Sundial/GOdyssey-2026-Sundial/GOdyssey.exe) · [分享用干净 ZIP](app/.checks/GOdyssey-2026-Sundial.zip)。均为本机生成物。勿覆盖用户已用过的体验目录。ZIP 的 SHA-256 为 `dc05f05b135c2a249e3b17c15fa5ab5a4f2654e93899a35c31ab0980d51323c5`，EXE 为 `d2395e80daef853062fb30cd301e1d6b6e71fe577b65b63f236e4a6e25895741`。
- 静默检查通过 49 项平台样例、142 项前端单测和 7 套无头界面回归。实际 Release 内嵌 44 文件与合成快照一致，12 章实时连播 108.9 秒。组装和解压各通过 12 项检查。未开原生窗口，异机双击与真机表现待验。未读取玩家档案。

### 旧版全年体验与审片记录

- `36f6de8` 增加独立审片页。日晷、潮汐各 12 章往返通过，原交付 ZIP 和 EXE 校验值未变。
- `ea75297` 将普通宿主的 `read_demo` 切至[全年快照](docs/contracts/annual.synthetic.json)。`4848c89` 接入沉浸石门预览、全年胶片双向转场、十二篇合成手记及「年度足迹」。打开后应选中一月，共 29 款、594 小时、177 项已知解锁。独立声画试演和协议样例保留 8、9 月的 127 小时，个人报告仍按证据显示。
- 交给玩家的[独立体验目录](app/.checks/Play-2026/GOdyssey-2026-Yearbook/GOdyssey.exe)来自[干净 ZIP](app/.checks/GOdyssey-2026-Yearbook.zip)。请保留已经交付的体验目录。若需重建，另选全新输出路径。分享用原 ZIP，勿复制用过的个人目录。[13 秒静音预览](app/.checks/annual-dev/passage.mp4)取自无头 Edge 的隔离合成页面。
- 本轮 `./tools/check-quiet.ps1 -Backend -UI` 通过，平台样例 49 项，前端单测 142 项，Rust 工作区 219 项通过、4 项按原配置跳过，断网静音 Edge 7 套通过。另跑桌面宿主 8 项、独立试演 3 项、Windows 打包与校验 10 项。组装和解压后均通过 12 项白名单检查。普通 EXE 内逐字节匹配全年样本，未发现双月快照副本。
- 12 月 25 日补验通过。运行 `./tools/check-quiet.ps1 -ReleaseUI` 后确认 Cargo 输出与交付版 EXE 哈希一致，内嵌的 44 个资源和全年快照与当前构建一致。无头 Edge 在 960×600 实时自动播完十二章，用时 108.9 秒，片尾返回选中十二月。快速翻月、切换主题、演示与三个月份的合成个人档案隔离均通过。此项使用内存模拟 IPC，未启动原生程序。
- ZIP SHA-256 为 `9ecb5da7231d7782bd448f9928089a80ed9ca148d0ae74e9d29cc65eb59bd755`。EXE SHA-256 为 `67a6c878997a50ce0ae7242c4c9546ffc5d3854eb03bb642cd90272afc44dbe8`。
- 下文原版 WebView2 7 套实测记录只对应 `7298699` 交接的旧候选。全年体验版未开启原生窗口，待在获准的隔离环境或异机复核。没有读取玩家档案或发起平台请求。OpenCode 使用隔离的 Neon High 和 Carbon High 提供合成手记草案及交互用例建议。

本文是 **Codex 主会话**、**Antigravity 规划/工程/艺术会话** 与 **OpenCode 隔离沙盒 worker** 之间切换时的**磁盘唯一事实源（Single Source of Truth）**。任何一方接手或交班前，**必须先读本文、`git status --short --branch` 与 `git log -n 8 --oneline`**，严禁基于 12 月 24 日旧基线（`1eb82a2`）重复施工或回退已封板模块。

---

## 一、给 Codex 接手的第一条指令（可直接复制）

> 请在 `D:\GOdyssey` 工作区接手主工程总控。先读 `ANTIGRAVITY_HANDOFF.md`、`README.md` 与 `AGENTS.md`，并核对 `git status --short --branch`、`git log -n 12 --oneline` 与 `git lfs status`。
> 12 月 24 日交接单中的全部核心缺口（生涯解锁独立聚合、2026 全年 12 幅 2K 实图晋升绑定与三母版舞台、十月 `v07` 清锋与 12 章 `<StageFx />` + 默认静音可选 0-MB WebAudio 触点微音效、四平台两阶段预览与事务入库、Steam Replay `.html` 离线提取、PSN 官方 `.xlsx` 加固解析、多平台批量粘贴、WebView2 离线预检与 `GOdyssey-Data/` 便携模式、32 组对抗证据向量及 7 套无头 Edge 含 WCAG 2.2 AA 巡检、`7/7` 原生 WebView2 套件、`12/12 PASS` Windows Release 便携包）**均已在 `main` 完成交付并通过验证**。
> 请保护现有已封板契约与测试（不要改动 `Cargo.toml` / `Cargo.lock`，测试默认走 `./tools/check-quiet.ps1` 后台静音），先只读汇报你核对到的当前 `HEAD` 状态，并等待我决定下一步是做「本机个人真实数据首轮试导」还是「异机 Windows 双击终验问题收口」。未经我逐项明确同意，不要读取私人文件、发起真实平台请求或弹窗。

---

## 二、2026-12-24 → 2026-12-25 已封板里程碑清单（请勿重复返工）

自上次交接基线 `1eb82a2` 起，`main` 已按模块完成 **27+ 次受控本地提交**，所有旧阻塞项均已闭环：

| 领域 | 模块代号与关键提交 | 当前真实状态与关键文件（已封板） |
| --- | --- | --- |
| **统计与对抗验证** | 生涯修复 `5ab18f7`<br>`Q3` 对抗向量 `37b50f9` | 已在 [`app/src/evidence.ts`](app/src/evidence.ts) 与 [`app/src/monthly.ts`](app/src/monthly.ts) 独立聚合生涯时长与去重解锁（补入累计 `37800s` 前后生涯解锁均稳保不丢），并修复同月多作单侧 `denominator: 'game'` 占比跨作误选主边界；新增 **32 组对抗合成向量** [`docs/platforms/fixtures/adversarial-evidence-vectors.synthetic.json`](docs/platforms/fixtures/adversarial-evidence-vectors.synthetic.json) 与 [`app/tests/evidence-adversarial.test.ts`](app/tests/evidence-adversarial.test.ts) 全量通过。 |
| **2026 全年美术与正式资产** | `A1` `4ceaffb` · 管线 `3aec9cd`<br>2K 补齐 `d5a3a8d` / `7cf10b0`<br>`A2` 正式晋升 `8b6784a` | 用户已在艺术总监会话终审签收全年 12 幅 `2720×1530` 2K 原片与十月 `v07` 清锋。通过 [`tools/asset-pipeline/promote-2026.mjs`](tools/asset-pipeline/promote-2026.mjs) 正式晋升 **31 项发行媒体**入 [`manifests/assets.json`](manifests/assets.json)（`releaseId: 2026-9ae071efa3f4`，体积 **`16.80 MiB / 150 MiB`**，6 个音视频走 Git LFS，回滚快照 `snap-2026-12-24T18-55-12-602Z-2c9d4b91`）。 |
| **月度舞台、画内叠层与微音效** | `F1` `49a7a4d` · `F2` `c12106b`<br>`F3` `e3745b9` · `F4` `3405854`<br>`F5` `e393685` · `F6` `2ee6a76` | 一月已定稿切换为 `arcadia-open`《乐园照常营业》（兼容旧键回退）；桌面 `dist` 与只读 `preview`（各 **44 项白名单文件**）已绑定 24 幅正式 2K WebP 主图与缩略图；实装三母版（8 暗 + 4 浅 `03/04/07/08` + 分栏 `04/11`）、三月五张底牌 `2720×1530` 无残边分层收牌、十二月盘沿 12 道小食热区、全 12 章 SVG [`stage-fx.tsx`](app/src/topics/stage-fx.tsx) 视觉叠层，以及**默认静音启动**的 0-MB 程序化双声道 WebAudio 触点微拟音 [`stage-sfx.tsx`](app/src/topics/stage-sfx.tsx)（右上角 `开启触点音效` / `关闭触点音效`，切章 `30ms` 淡出；月度环境 BGM 跨年前保持静音；十月 `v07` 多轨拼刀保留在独立 `GOdyssey-Experience.exe`）。 |
| **四平台两阶段预览与离线导入** | 契约 `18d47f2` · `P1-P4` `a11dced`<br>面板 `766fb3f` · `P5` `7e2e886`<br>`P6` `58010a8` | 后端 [`backend/src/store/platform/mod.rs`](backend/src/store/platform/mod.rs) 与 Tauri 总枢纽 [`backend/desktop/src/platform.rs`](backend/desktop/src/platform.rs) 已开放 4 条白名单 IPC（总计 11 条）：支持 `platform_preview`（一次性 `previewToken` + 手填重叠核对 + 放弃零写盘）→ `platform_apply` 事务落盘。<br>• **Steam**：个人版通过 WinRT `PasswordVault` 本机保管 32 位官方 Key；便携版支持免 Key 在本机读取浏览器另存为的官方 Replay `.html` 离线网页或 `.json`（[`offline-batch-parsers.ts`](app/src/manual/offline-batch-parsers.ts)）。<br>• **PSN**：纯本机解压官方导出 `.xlsx`（[`xlsx-gameplay.ts`](app/src/manual/xlsx-gameplay.ts)，兼容 Excel 数值序列日期/`date1904`/`>24h` 时长，仅读 `Gameplay Online` 并跳过 `Transaction Detail` / `Stars`），附本机零泄露 CLI 预检工具 [`tools/verify-psn-xlsx-local.mjs`](tools/verify-psn-xlsx-local.mjs)；同时支持 2026 Wrap-Up 分版录入与多行批量粘贴。<br>• **Xbox / Switch & Switch 2**：支持 `.json` / `.csv` / `.txt` 与面板内多行卡片批量粘贴，强校验 `(profile, scid)` 防双计、哨兵日期拦截、Nintendo 约数不转秒数与全链路零 `unlocks`。 |
| **Windows 交付、无障碍与回归门禁** | `R1` `dbaf064` · `Q2` `1fdb4aa`<br>`Q3` `37b50f9` · 文档 `5704cb7` / `a61f163` | [`app/src-tauri/src/preflight.rs`](app/src-tauri/src/preflight.rs) 已实现同级 `GOdyssey-Data/` 便携目录自动识别（防符号链接/联接点劫持）与 WebView2 离线无弹窗预检（缺失时写 `GOdyssey-WebView2-缺失说明.txt` 并以退出码 `3` 退出）；一键组装脚本 [`tools/stage-windows-release.ps1`](tools/stage-windows-release.ps1) 已产出 Release 候选包 `app/.checks/release-win-x64/GOdyssey.exe` 并通过 [`tools/check-release-bundle.ps1`](tools/check-release-bundle.ps1) **`12/12 PASS`**；新增全站无头 WCAG 2.2 AA 与 ARIA 巡检 [`app/scripts/check-a11y.mjs`](app/scripts/check-a11y.mjs)、玩家指南 [`docs/PLAYER_QUICKSTART.md`](docs/PLAYER_QUICKSTART.md)、异机验收与回滚手册 [`docs/WINDOWS_DELIVERY.md`](docs/WINDOWS_DELIVERY.md) 及 2027 扩充蓝图 [`docs/creative/2027-motion-audio-roadmap.md`](docs/creative/2027-motion-audio-roadmap.md)。 |

---

## 三、原双月候选回归记录（2026-12-25，全年体验版结果见文首）

1. **后台静默全量门禁**（`./tools/check-quiet.ps1 -Backend -UI`，锁屏安全、零原生窗口）：
   - 契约与平台 Schema 合成验证：**`49/49 PASS`**
   - TypeScript `tsc --noEmit` & 前端单测：**`137/137 PASS`**（含 32 组对抗证据向量、XLSX 加固、离线 HTML/批量解析、StageFx、StageSfx、WCAG 算子）
   - Rust 工作区测试（`cargo test --workspace --frozen`）：**全量通过**（含四平台并发与脏数据压力测试 [`backend/tests/platform_stress.rs`](backend/tests/platform_stress.rs)）
   - 断网无头静音 Edge 套件（**`7/7 PASS`**：`ui`、`manual`、`monthly`、`backup`、`topics` 72 组布局、`platforms`、`a11y` 全站对比度与无障碍；外部请求 `0`，未捕获错误 `0`）
2. **资产管线、Windows 组装器与脱敏 `.xlsx` 预检单测**（`node --test ./tools/asset-pipeline/*.test.mjs`）：**`28/28 PASS`**
3. **本机原生 WebView2 + SQLite 桌面实测**（经用户 12-25 授权空档串行实跑 [`app/scripts/check-desktop.ps1`](app/scripts/check-desktop.ps1)）：
   - `Default`、`Manual`、`Archive`、`Unknown`、`Migration`、`Platforms`、`Experience` **`7/7 PASS`**（零残留进程）
4. **Windows Release 离线便携候选包**：
   - 目录：`D:\GOdyssey\app\.checks\release-win-x64\`（`GOdyssey.exe`、`OFL.txt`、`README-WINDOWS.txt`、`SHA256SUMS.txt`、`GOdyssey-Data/`）
   - 净机白名单体检：`./tools/check-release-bundle.ps1` **`12/12 PASS`**

---

## 四、跨年前仅剩的待办与人工签收项（2026-12-25 ~ 12-31）

全年体验版已经完成静默回归。实际数据和新版 Windows 原生窗口仍需分别确认。

1. **【可选 · 本机个人真实数据首轮试跑】**（需用户逐项确认授权，按 [`docs/platforms/FIRST_CHECK.md`](docs/platforms/FIRST_CHECK.md) 执行）：
   - 用户本人在本机打开 `GOdyssey.exe`（建议先拷到独立测试目录配 `GOdyssey-Data/`），实测本人单个 Steam `AppID` 官方 API Key 只读预览、本人 Steam Replay `.html` 离线导入，或本人 Sony GDPR `.xlsx` 离线导入（亦可先在终端跑 `node ./tools/verify-psn-xlsx-local.mjs "<本地路径>"` 查看零落盘脱敏摘要）。
   - 若真实导出文件暴露出任何新型表头/编码边缘格式，由当班主工程（Codex 或 Antigravity）只用**脱敏结构化合成样例**补单测与兼容分支（严禁将真实个人文件写入仓库或云端上下文）。
2. **【必做 · 异机纯净 Windows 10/11 物理双击终验签收】**（发行前唯一硬门禁）：
   - 将 [README 顶部所指的便携 ZIP](README.md) 在另一台无 Node.js / Rust / Python / 开发者 Key 的普通 Windows 10/11 电脑上完整解压，物理断网执行 [`docs/WINDOWS_DELIVERY.md`](docs/WINDOWS_DELIVERY.md) 第三节的 **10 分钟双击验收清单**，实跑通过后如实回填签收表（实跑前严禁代填“通过”）。

---

## 五、多智能体角色台账与「对接专员」换班规程

### 1. 当前活跃角色与会话分工

| 角色 | 载体 / 会话标识 | 职责与边界 |
| --- | --- | --- |
| **Codex 主工程总控** | Codex 会话 | 额度充裕时承担主工程复核、真实试跑边缘修复、集成终验与架构拍板。 |
| **Antigravity 对接专员（常驻置顶）** | 独立轻量置顶会话（见侧边栏 Pin） | **只做跨端状态同步与派单路由**：读 `git log` / `git status` / 本台账，更新交接单，输出给 Codex 或新工程会话的精准接手口令，按需串行调度 `%TEMP%` 下的 OpenCode worker；**不读大源码、不改业务代码、不跑 `cargo build`**，极低额度开销常驻至 12-31。 |
| **Antigravity 工程总控（第一棒）** | `f9c17e7a-5129-4236-9e5a-da2564b41298` | 已完成 12-25 全量冲刺集成（`9d4d6d5`..`a61f163`）；额度恢复后可继续承担重度修复或交由新工程会话接棒。 |
| **Antigravity 艺术总监** | `866a786c-258d-4283-ba5b-6438f31b245e` | 已完成全年 12 幅 2K 原片取回、十月 `v07` 签收及 `144/144` 视觉终检。[日晷已由用户选定](docs/creative/gate-study.md)，无需重复选版。[AG-1225-01 石刻复核](docs/creative/ANTIGRAVITY_REVIEW_QUEUE.md)待领取。 |
| **OpenCode 隔离沙盒 Worker** | `opencode run --standalone --archived --auto`（`google-ai-plan/gemini-4-neon#high` 或 `gemini-4-carbon#high`） | 仅在仓库外独立临时目录（如 `%TEMP%\godyssey-oc-*`）**串行**执行可公开的最小合成任务包（关闭 stdin，单任务设超时保护），产出经主工程净机审查后再拷入仓库。试点截至 `2027-01-09`，禁止自动切付费 API。 |

### 2. 铁律提醒（任何接手方必守）

1. **净机禁词红线**：任何打入 `app/dist/` 或 `app/preview/` 的前端源码（`app/src/**`）严禁出现 `assets_review/`、`assets_raw/`、`src/review/`、`ink-rain.hero.v`、`墨雨试演`、`fixture-only`、`B-plate.webp`、`rain-loop.mp4`（连代码注释也不允许！）。
2. **离线锁版本红线**：严禁改动 `Cargo.toml` / `Cargo.lock`（保持 `--frozen` / `--offline --locked` 可编译）。
3. **静默不打扰红线**：未经用户明确同意当前桌面空档，禁止运行 `check-desktop.ps1` 或任何弹出窗口、抢占焦点、外放音频的命令；日常回归一律跑 `./tools/check-quiet.ps1 -Backend -UI`。
4. **Git 显式暂存红线**：严禁 `git add .` / `git add -A`；按模块显式暂存路径，核对 `git diff --cached --name-status`、`git diff --cached --check` 与 `git lfs status` 后本地提交，不主动推送远端。
