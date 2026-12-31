# GOdyssey v2 · Replay R6 交接

2026-12-31 · GitHub `main` · 本轮从 [R2](HANDOFF_REPLAY_R2.md) 的 `de34a9c` 继续。上一份 Gemini 交接与当时的 Cloudflare Version ID 见 [HANDOFF_2026_12_31.md](HANDOFF_2026_12_31.md)。

[玩家速览](docs/PLAYER_QUICKSTART.md) · [Windows 签收](docs/WINDOWS_DELIVERY.md) · [双站部署](docs/CLOUDFLARE_DEPLOY.md) · [个人档案协议](docs/backend/manual-ipc.md#replay-r6-个人档案命令)

## 四种使用场景

| 场景 | 本轮状态 | 使用说明 |
| --- | --- | --- |
| 个人离线使用 | 两份 Windows x64 候选包和一份离线浏览器包 | 普通版从合成演示进入个人报告。独立个人版直接进入个人报告，只认同级便携目录。两份均为空白档案，先解压再运行，保留 DLL 和空的 `GOdyssey-Data`。浏览器包用 `studio.html` 开始，主动保存私人工程。已验断网模拟，`file:` 双击待验。 |
| 异机试用 | 待原生 Windows 10/11 签收 | 在 Linux 交叉构建。使用独立 Windows 测试机复核 WebView2、系统窗口、目录防护、断网重开与迁移。 |
| 给朋友分享 | 空白包与六种合成导出物已核对 | 程序只转发原始空白 ZIP 和校验值。公开年报先检查作品名、徽标与可见指标。用过的目录、私人工程、迁移文件都只留给本人。 |
| Cloudflare 双站 | 两站已完成离线预演，**生产未更新** | 现有云环境无法访问部署 API，且没有绑定 Cloudflare 部署权限。未取得本轮线上版本号，不能将旧版本当作本轮验收。 |

## 从哪里体验

| 入口 | 可做的事 | 需要注意 |
| --- | --- | --- |
| 数据完整度 → 待核对 | 直达具体月份的待处理记录。管理页可搜索作品、设备、来源，按状态和年月筛选。 | 只有生涯累计时不生成月份。零分钟保留，未知时长单独显示。 |
| 私人回忆录 | 按月写手记，按年记录年度游戏、通关、角色、遗憾。支持 Ctrl + S、保存并继续和按年月与文字搜索。在「作品关联」里核对跨平台版本。 | 同名只作建议。关联只影响编年史视图，不改原始证据，随时可解除。文字不参与统计、公开投影或诊断。 |
| 生涯编年史 | 从历年书架跳回某年，比较两年，查看年度收藏馆、跨年时间轴、作品轨迹和年度主角。 | 可比月份要求数据来源一致并有完整时长。资料不足时不填补缺失。 |
| 连续回顾 | 每章 6、9、12、18 秒可选，默认 9 秒。支持沉浸观影、暂停与唤回。 | 轻量模式使用缩略图并关闭视频、声音与动效。退出后保持静音。 |
| 分享我的年度回顾 | 用同一份公开范围生成长图、离线年鉴、透明纪念章、脱敏 JSON。挑一至三个月生成竖版 PNG 和 30 秒静音 HTML。 | 精选默认隐名，只能从公开月份再选。支持文件分享的设备可交给系统分享当前竖图，取消后仍能单独保存。 |
| 桌面档案工具 → 导入回执与迁移 | 查看最近一批实际变动并整批撤回。支持首次导入后回到空白档案。 | 明细最多 40 条。写下一批、编辑手填或回忆录、恢复备份、退出后旧回执失效。单条手填撤销和固定还原点独立。 |
| Studio 顶栏 | 从只读示例开始，转到空白工作台。可保存、打开私人工程，查看导入回执、撤回上一批。 | 浏览器不自动存档，刷新前确认下载成功。接收工程先核对，确认后替换本页数据。 |

## 三种文件分别保管

- **桌面换机**　`GOdyssey.transfer` 上限 128 MiB，未加密。保留平台数据、手填和回顾月卡、私人回忆录、作品关联与有效手填还原点。原始文件、登录凭据、Key、诊断日志、旧格式升级前副本和本次会话的撤回权限不随迁。请另行保留原设备的完整目录。
- **Studio 续写**　`godyssey-private-project.v1.json` 上限 16 MiB，未加密，包含原始日期、备注和手记。仅用于 Studio 内部保存和继续编辑。
- **公开分享**　`godyssey-share-2026.v1.json` 是通过 `share.v1` 校验的脱敏报告，可以在本人明确决定公开后单独构建分享站。它不能恢复档案，也不能用于还原已隐藏的内容。

**换机顺序**　在旧设备导出后，先在新设备把干净 ZIP 完整解压。首次进入「我的报告」前，把迁移文件放到新程序同级的 `GOdyssey-Data` 中。点击「核对迁移文件」，核对摘要后点「确认接收档案」。已初始化的档案不合并、不覆盖。完成后重开核对，并把两端的迁移文件妥善移存。校验和不证明文件来源，只接收自己的文件。详见[逐步操作](docs/PLAYER_QUICKSTART.md#换电脑时怎样带走档案)。

## 合成示例

下面的二进制文件、示例与发布包都在本工作区生成，不随 Git 分发。工作区内可下载[五个 ZIP 的统一 SHA-256 清单](app/.checks/GOdyssey-2026-Replay-R6-All.sha256)。可在 `app` 目录运行 `node scripts/build.mjs manual-test`、`node scripts/check-chronicle.mjs --samples` 重新生成六种合成样例。

[六种文件合辑](app/.checks/GOdyssey-2026-Replay-R6-Examples.zip) · [年鉴](app/.checks/yearbook-samples/2026-synthetic.html) · [长图](app/.checks/yearbook-samples/2026-synthetic.poster.png) · [纪念章](app/.checks/yearbook-samples/2026-synthetic.seal.png) · [脱敏 JSON](app/.checks/yearbook-samples/2026-synthetic.v1.json) · [竖图](app/.checks/yearbook-samples/2026-synthetic.moments.png) · [静音回放](app/.checks/yearbook-samples/2026-synthetic.replay.html)

同一份虚构报告在年度全册中公开一、三、七、九、十一月，共五款作品，已知 39 小时 55 分。精选使用一、三、九月。三个 PNG 分别为 1080 × 3126、1440 × 1440、1080 × 1920，检查过 CRC 和元数据。离线 HTML 的脚本和样式摘要与各自的内容安全策略匹配，年鉴不使用脚本。从压缩包解出的回放在 320 × 640 无头浏览器中完整播放，实测 30.457 秒，七帧全部出现，重播、暂停、跳转和精简动效均通过，无外部请求。合辑大小 9,402,880 字节，SHA-256 为 `4928506bee36f59ae62e9adeab0e365f31ee06fc71aa17b9ec30199715bff006`。

## Windows x64 文件指纹

| Windows x64 | 字节 | SHA-256 |
| --- | ---: | --- |
| [普通版 ZIP](app/.checks/GOdyssey-2026-Replay-R6.zip) | 42,920,798 | `bece036d8c8b4f0c0f8650f39733248860a43e0f398ac2991e32056f443258c4` |
| [普通版 EXE](app/.checks/Play-Replay-R6/GOdyssey-2026-Replay-R6/GOdyssey.exe) | 56,461,824 | `c22eb59ee1e995226a13b9567732f3e96a67b13113d0da037be81e1a96f70b0b` |
| [独立个人版 ZIP](app/.checks/GOdyssey-2026-Replay-R6-Personal.zip) | 42,910,347 | `77bc2b5e6a5454d2ceee39d54d05d408fb4ee256a0599fe84fc26718e1de4b20` |
| [独立个人版 EXE](app/.checks/Play-Replay-R6-Personal/GOdyssey-2026-Replay-R6-Personal/GOdyssey.exe) | 56,396,288 | `e5ce060163f8d8eb9a645b3d02e80bac81f93eba1e2e063c4f2903fbfc6534fb` |

两个版本的 `WebView2Loader.dll` 相同，SHA-256 为 `86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5`。另见 [ZIP 校验清单](app/.checks/GOdyssey-2026-Replay-R6-SHA256SUMS.txt)。上表 EXE 仅供核对解压内容。分发请保留完整 ZIP。

在 Linux 上用 Rust 1.100.1、MinGW 和 `x86_64-pc-windows-gnu` 交叉构建，未做代码签名。两包逐项检查 82 个内嵌前端文件，普通版仅含全年合成快照，独立个人版不含演示快照。沿用 [43 项正式媒体](manifests/assets.json) 与 18 个 LFS 文件。两包在组装目录和独立解压目录各通过 12 项检查，另核对了 PE 架构、CRC、目录条目、空数据目录、内部摘要与 README 唯一入口。

在临时目录仅放入本轮 EXE，旧脚本会漏掉必需的 `WebView2Loader.dll`。现已为正常组装和 `-VerifyEmbedded` 启用 [Windows 运行文件核对](tools/check-release-bundle.ps1)。分别试过缺 DLL 和 DLL 内容不匹配，两次均在替换目录和打 ZIP 前中止。对两份完整程序重新组装、检查解压目录，两个 ZIP 的六个条目与上表发行件逐项相同。已对照 Cargo.lock 校验原始依赖包，再将其中的 x64 DLL 与两包内的文件逐字节比较。两份 EXE 都直接依赖它，解压后务必保留。

## 离线浏览器版

[浏览器 ZIP](app/.checks/GOdyssey-2026-Replay-R6-Browser.zip) · [ZIP 校验值](app/.checks/GOdyssey-2026-Replay-R6-Browser.sha256) · 65,096,763 字节 · SHA-256 为 `e07d0e3a780ed5297350c5aae5970942031dbf5aa936ff798280a7c118a41fbc`。

先完整解压。桌面浏览器打开 `index.html` 看十二个月的虚构玩家回顾，点「生成我的报告」进入工作台。也可直接打开 `studio.html`。两页共用同级 `media` 目录，无需服务器、插件、账户或网络。不能直接在压缩包预览器中使用。

- 这是空白 Studio 和合成年报。工作台用「保存工程 → 下载私人工程」存档，按 Ctrl + S 只把手记写到当前页面。关闭网页前核对下载结果。浏览器不能访问桌面版的备份、迁移文件和 Steam 直连。
- 与 Cloudflare 双站使用同一份数据和媒体。每个 HTML 用内容摘要授权内嵌脚本和样式，`connect-src` 禁用数据连接。工作台在需要导出图片的模块里内嵌 12 张月景与 12 张缩略图，避免本地文件跨来源的画布限制。
- [构建与检查说明](docs/CLOUDFLARE_DEPLOY.md#离线浏览器版)列出了两个入口。包内共 100 个文件，含 96 个共享媒体及许可文件、两页、使用说明和校验清单。两次打包逐字节相同，已检查 ZIP 的 CRC、全部文件、内容摘要与画布素材。
- **真实双击待验。** 受管 Chromium 拒绝 `file:` 导航并返回 `ERR_BLOCKED_BY_ADMINISTRATOR`。未调整浏览器策略。最终包解压到含中文、空格和 `#` 的临时目录，与独立重建的 100 个文件逐字节一致。使用 `--memory` 在断网浏览器中从内存返回相同 HTML、媒体和 CSP，不监听端口。两页互跳、全部 58 张 WebP 解码、字体、十月视频与音轨、320 像素窄屏、Steam 和 PSN 离线导入、工程重开、六种分享导出及后退清空通过。绘图时核对了内嵌原图尺寸，竖图与预览逐字节相同，静音回放含七帧。未观察到外发请求或 CSP 违规。

## Cloudflare 双站发布包

[下载双站包](app/.checks/GOdyssey-Cloudflare-R6.zip) · [校验清单](app/.checks/GOdyssey-Cloudflare-R6.sha256) · 56,472,418 字节 · SHA-256 为 `cba660675cdcb80508ede3ca2c30871060d41e296e15f994802eaa7d48cd1304`。

只含 2026 年 12 个月、29 款合成作品及公开应用文件。用两次独立构建核对 206 项预构建文件，含每站 100 个静态文件。重新从正式 OGG 生成 17 条 AAC 后备音轨。解压后逐项核对摘要，使用发布脚本和本地 Worker 响应复测首页、脚本、样式与分段媒体。两站分别对 35 个音视频逐个核对首段、末段、中段、HEAD 和越界响应。每站另有六个发布后回读项目在本机用同一脚本验证。原目录和解压副本都通过官方 `cf` 预演。

**生产状态仍是待更新。** 当前执行环境未放行 Cloudflare 部署 API，也没有绑定部署授权。没有取得本轮线上 Version ID 或线上回读结果。包内只针对现有的 `godyssey-2026-studio` 与 `godyssey-2026-share`。只在确认两站仍应发布合成演示后使用。

在已登录官方 `cf` 且能访问两站的发布机上，先核对账号与外部 ZIP 摘要，完整解压后执行以下命令。第二条对应 Windows 的 `Publish.cmd`，只执行一次。

```powershell
node ./publish-workers.mjs --dry-run
node ./publish-workers.mjs --deploy
node ./publish-workers.mjs --verify
```

脚本先核对两站现有版本、域名和流量。Studio 已更新并回读通过才继续更新分享站。若中途失败，保留两站各自的新旧版本号，先复核再决定是否回滚。完整步骤见[部署指南](docs/CLOUDFLARE_DEPLOY.md#3-更新已有的-workersdev-合成双站)。

## 验收记录

全程使用合成数据、无头静音浏览器、模拟宿主和独立目录。未请求真实平台账号，未读写本人档案，未在用户桌面启动 GOdyssey 或操作系统窗口。

### 桌面与导入

- [安静测试入口](tools/check-quiet.ps1)在独立临时目录重新构建。桌面 TypeScript 检查和 334 项单测通过。平台契约 49 项、诊断 3 项、PSN 命令行 5 项通过。[Windows 组装](tools/asset-pipeline/stage-windows-release.test.mjs)和[目录体检](tools/asset-pipeline/check-release-bundle.test.mjs)合计 16 项通过。用旧 EXE 验证了资源不匹配会在进入浏览器之前失败。
- Rust 工作区常规测试 360 项通过。单独运行两项容量测试通过，覆盖 4,383 条按日记录，以及 2,000 款游戏、144 个月、6,000 条游玩记录和 24,000 条解锁。未运行需要改写文档样本的生成器。Linux 环境另测同一份启动预检源码 6 项通过。
- 桌面 16 套无头界面检查覆盖 12 个月景的 864 次布局、键盘和触摸、低动效、轻量模式、暂停和恢复、导入和撤回、稀疏档案、57 年的生涯编年史、分享导出及 WCAG AA 对比度和 ARIA 抽检。声音测试禁用外放，50 次触发均检查数字输出，最长启动时间 112 毫秒。正式资源和界面测试没有打开原生窗口。
- 三种尺寸的门心定位偏差最多 0.01 像素。一次并行构建时，雾效过渡耗时 1,533 毫秒，超过 1,100 毫秒的验收上限。保持原阈值，串行重跑三组渐清与复雾，耗时分别为 686 / 670、663 / 667、821 / 730 毫秒。
- [私人回忆录](app/scripts/check-memories.mjs)覆盖 1440 和 320 像素。模拟写入冲突，验证保留草稿和错误提示。另用 13 页跨年合成手记验证第二页、重新搜索、切年保存并返回、重开目录和删除后的结果。顶部关闭按钮独立于表单滚动，换机和撤回默认聚焦取消。工作区内可看[窄屏目录](app/.checks/memories/directory-320.png)、[导出结果](app/.checks/memories/export-320.png)和[接收前核对](app/.checks/memories/incoming-320.png)。
- [桌面全流程](app/scripts/check-journey.mjs)通过 [Tauri 模拟宿主](backend/desktop/examples/synthetic_journey.rs) 调用真实 SQLite。四平台合成记录、月卡和手填跨两套临时目录，逐项核对整批撤回、重新导入、导出、取消接收、确认接收、拒绝覆盖、还原点、手记及离线重开。手记用 Ctrl + S 保存，在新目录重开后用全角年份和关键词定位原文。
- [发行版前端](app/scripts/check-release-ui.mjs)从普通版 EXE 取出并比对 82 个文件和全年快照，逐月核对石门、胶片和 2K 月景。实测默认速度 110.4 秒播完十二章并抵达终章，回到总览时保留十二月。个人页与演示切换无写入、无外部请求、无 CSP 违规。
- [十月声画](app/src/topics/duel.tsx)按本次触点的音频采样时间绘制。无声时使用画面时钟，停用、切页或重播不会取得下一次触点的进度。时钟停止推进超过 180 毫秒或落后超过 500 毫秒时，画面自行收尾。没有改动音轨、动作节拍或正式资产。
- [首帧验收](app/scripts/duel-meter.mjs)在画面切换到碰刃和落水时立即读取实际音频时钟，分别核对底图、可见性、素材和声音起点。仍要求画面不得早于同期录音起点 55 毫秒以上。测试不修改时钟。软件绘制时系统时间与音频时间可以相差数百毫秒，这项检查无法测量显示器和扬声器的物理延迟。

### 网页与隐私

- 网页 TypeScript 与 65 项覆盖投影、分享契约、Studio 工程、离线导入、媒体分段、地址互跳与发布保护的测试通过。另用 Cloudflare `workerd` 运行 [定长媒体流测试](web/tests/media-worker.capnp)通过。
- [Studio 工程往返](web/scripts/check-project.mjs)核对只读演示、浏览器临时工作台、重载前的未保存提示、下载私人工程、重新读入、拒绝误选公开文件和整批撤回。在 320 像素宽度下核对 F8、档案工具与手记目录。测试修改一条手记，私人工程中必须有新内容，对应的公开 JSON 必须与修改前逐字节相同。
- [双站模拟](web/scripts/check-web-sites.mjs)检查两站无参数互跳、返回缓存清空、移动端布局、模拟 Safari 音频后备、默认隐名、公开项目与私人资料隔离。另从提供的合成样例重建 5 个月、5 款作品的分享站，逐月比对可见内容。模拟自定义 HTTPS 域名与 `workers.dev` 均通过，两站各 100 个静态文件，零外发请求、零内容安全策略违规。

### Windows 目标与格式检查

在关闭图形显示的 Wine 中运行 Windows GNU 目标，工作区通过 362 项、失败 9 项、按原设置跳过 4 项。两个 Tauri 宿主合计通过 13 项、失败 4 项。与 R2 日志逐项比较，原有通过项没有减少，本轮新增 9 项均通过。失败的 13 项与 R2 完全相同。

- 8 项涉及系统目录、Windows PowerShell 模块与系统 curl。独立探针能解析普通系统盘目录，无法解析 Windows 对象管理器的系统根路径，缺少 PowerShell 模块目录和系统 curl。
- 5 项涉及目录联接点，含两个宿主中的相同预检。独立临时目录的 `mklink /J` 返回 1，未创建联接点。没有放宽路径校验或改用其他工具。工作区另有 1 项按原设置跳过的 NTFS 联接点测试。
- Wine 在文档测试阶段曾输出一次内存访问异常，该轮两条文档测试本身均返回通过。独立重跑 `cargo test --frozen --doc --workspace --target x86_64-pc-windows-gnu` 两项通过，未复现该异常。

这些结果无法代替 Windows 10/11 原生签收。保留原失败记录，尤其要在 Windows 上核对联接点防护和工具启动。

本轮 5 个新增 Rust 文件经过 Rust 2024 默认格式化，逐一与格式化器重放结果对比一致。`cargo fmt --all -- --check` 全仓仍有差异。分别用同版 rustfmt 对 R2 和本轮跟踪的 Rust 源文件逐文件检查，涉及的 91 个旧文件相同。本轮新增文件均通过了格式检查，保留旧模块原有排版。

## 本轮提交与复验入口

| 范围 | Git 提交 |
| --- | --- |
| 精选月份、默认隐名、竖图、离线回放与系统分享 | `1d79abc`、`e633683` |
| 手记、年度心选、作品归组、按状态筛选与手记目录 | `c79494f`、`042e4af` |
| 历年书架、年度比较、年度收藏馆、回忆录和沉浸阅读 | `2ce92c5` |
| Studio 临时工作台、私人工程与导入回执 | `c144ac3` |
| 桌面最近一批撤回、迁移文件、窄屏核对与取消焦点 | `31a1461`、`a213b51`、`02b5e17` |
| 模拟宿主、合成导出、发行件筛查 | `fa39e45`、`851b9c7` |
| 十月声画同步、重播隔离与首帧校验 | `ff606e4` |
| 本轮新增 Rust 模块格式整理 | `fa9fdcc` |
| Windows x64 依赖、延迟加载与 DLL 摘要检查 | `e76c95e` |
| 两个目录换机重开、手记搜索与私人工程往返 | `0072d23` |
| 离线浏览器年报、空白工作台与浏览器专用构建 | `24ff16c` |

主会话负责数据契约、集成、构建和验收，沿用已完成的独立组件与合成测试。本会话使用持久模式，工具没有可独立核验的 GPT-6.3 Astra 型号和 Fast 速度设置。当前环境没有可核实提供方与专属额度的 OpenCode 入口，未转用付费 API。

在已还原 Git LFS 正式资产、安装项目依赖并生成当前正式 EXE 的独立环境里，可以从仓库根目录按以下顺序复测。浏览器必须能以无头、静音、断网方式运行。打包保护测试使用临时合成目录。离线浏览器验收需 FFmpeg 和全新输出目录。若受管机器禁用了 `file:`，可在最后一行加 `--memory`，结果只计入断网模拟。

```powershell
pwsh -NoProfile -NonInteractive -File tools/check-quiet.ps1 -Backend -UI -Journey -ReleaseUI
node --test --test-concurrency=1 tools/asset-pipeline/check-release-bundle.test.mjs tools/asset-pipeline/stage-windows-release.test.mjs
node --test --test-concurrency=1 'web/tests/*.test.ts' 'web/tests/*.test.mjs'
workerd test web/tests/media-worker.capnp
node web/scripts/prepare-browser.mjs app/.checks/Browser-Check-R6
node web/scripts/check-browser.mjs app/.checks/Browser-Check-R6
```

## 后续签收

1. **双站**　在有权限的发布环境中更新两站，分别核对 100% 流量版本、媒体、响应头和双向跳转。记录每站新旧 Version ID。无需在聊天里传令牌。
2. **Windows**　用未使用过的空白包在独立 Windows 10/11 x64 测试机完成[原生签收](docs/WINDOWS_DELIVERY.md)。优先复核 WebView2 缺失提示、系统文件窗口、目录联接点、离线重开与换机。两包分别签收。
3. **离线浏览器版**　在允许打开本机文件的独立客户端完整解压，按[离线浏览器版](docs/CLOUDFLARE_DEPLOY.md#离线浏览器版)直接运行检查，不加 `--memory`。再用桌面 Chrome 或 Edge 从文件打开两个入口，复核媒体、导入和导出。不要放宽受管浏览器策略。
4. **PSN**　沿用 [Gemini 交接](HANDOFF_2026_12_31.md)的最小验证。另获本人同意后，在本人设备上用[仅核对 Excel 表结构](docs/PLAYER_QUICKSTART.md#只看-psn-表结构)查作品代号、统计区间与时区、PS4 和 PS5 分版口径。只有年度汇总或排名就保留年度卡，不按奖杯时间反推时长。原始工作簿和个人报告均留在本人设备。
