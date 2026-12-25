# GOdyssey Windows 演示与本机个人报告

**跨年声画版 · 2026-12-26**　[有声演示](../../app/.checks/art-renders/chimes-with-sound.mp4) · [配乐串听](../../app/.checks/art-renders/GOdyssey-season-sampler.m4a) · [更新与复验](../creative/2026-midnight.md)。右上角音符控制配乐，扬声器控制穿门、翻页和画内触点音效。默认静音。十二月可直接点盘沿小食，十二点看烟花，一点钟是呼应一月新海湾的阳伞挞。切换画境只改舞台与声音，报告的月份和数据保持原样。

**先看十二个月景**　打开[只读演示](../../app/preview/index.html)，进入八月，点右上角「五塔传声」换景。也可打开[跨年合成预览](../../app/.checks/manual/index.html#topics-fixture-only)，点「我的报告」看三月、八月、十一月。详见 [T2 入口、交互和验证记录](topics.md)。

本机联调版，2026-12-24。打开[空白合成预览](../../app/.checks/manual/index.html)试用「我的报告」→「手动补录」→「时长未知」，刷新清空。只使用虚构数据。首次检出时先按[联调命令](manual-entry.md#离线复跑)构建。

2026-12-23 的[独立声画体验](experience.md)保留「墨雨试演」及原有触点。本轮没有重打该体验版或替换普通 EXE。

[P0 补录与联调记录](manual-entry.md)包含本机档案边界、统计口径、桌面实测与复跑命令。从「我的报告」或「管理记录」进入[备份与恢复](manual-backup.md)，可固定一个还原点、整库恢复和回到恢复前。主库无法读取时，失败页也可独立查看还原点。开发验收请用隔离脚本，普通 EXE 进入「我的报告」会打开本机档案。

[个人月报的六种隔离样本、证据口径和复跑命令](monthly-evidence.md)已单独整理。开发预览与已构建的桌面程序可能来自不同提交，验证新协议请使用隔离程序。

## 看什么

[跨年声画版](../../app/.checks/Play-Midnight/GOdyssey-2026-Midnight/GOdyssey.exe)默认进入 A1 沉浸，选中一月。鼠标移到胶片、按左右方向键或点两端箭头可换月。悬停门心约 0.8 秒看清月景，移开约 0.9 秒回到雾里。单击门心、点胶片或点「进入」都能打开章节。键盘可用 Tab 聚焦门心，按 Enter 或空格进入。按 Esc 或点「年度总览」返回当前月。按 1、2 切换沉浸和典藏。「年度足迹」按全年时长排序，29 款游戏共 77 个可跳转的月份入口。

十二枚石刻按自然月点亮，个人报告缺月时仍保持原位。手选其他主题只改变门里透出的景色。典藏、生涯与宽度不超过 600 像素的窗口没有门心按钮。宽度不超过 900 像素或缺少视图过渡支持时沿用胶片转场。减少动效时悬停直接切换清晰度，停止雾、光弧和穿门动画。详见[审片与实现记录](../creative/gate-study.md)。

[静音演示](../../app/.checks/art-renders/portal-in-action.mp4) · [悬停前后对比](../../app/.checks/art-renders/portal-hover.jpg)。在仓库根运行 `./tools/check-quiet.ps1 -UI` 可复跑九组无头界面检查，其中 [check-portal.mjs](../../app/scripts/check-portal.mjs) 覆盖椭圆命中区、键盘、减少动效、窄窗和典藏。重建桌面发行版后用 `./tools/check-quiet.ps1 -ReleaseUI` 对照内嵌资源，核验全年演示、缺月个人样例及离线导入边界。

在演示或个人年度页点「连续回顾」，按已有记录顺序每月看 9 秒。按 M 切换完整、简版与纯画面。选「日落调频」后可点「换台」或按回车、空格触发换景，默认静音，可分别开启配乐和音效。生涯累计数据不参与播放，个人报告只使用自己的章节。

点击「查看全部」打开当月游戏列表，弹窗打开时方向键不会翻月。右上角可为当前年月手选主题，也可「恢复本月默认」。偏好只留在当前报告视图内，演示与个人互不继承。系统减少动效、窗口隐藏或手动关闭动效时，页面停用过渡。游戏数据和故事独立于主题。

| 范围 | 已核对的数据 |
| --- | --- |
| 普通版 2026 全年 | 29 款游戏，594 小时，177 项已知解锁。Steam 219 h、Switch 118 h、PSN 140 h、Xbox 117 h |
| 独立试演 8 月、9 月小计 | 10 款游戏，127 小时。Steam 56 h、Switch 31 h、PSN 22 h、Xbox 18 h |
| 8 月 | 9 款、86 小时。《潮汐之外》38 小时，该作解锁 16 项。5 月 6 日到 8 月 8 日相隔 94 天 |
| 9 月 | 6 款、41 小时。《长风原野》9 月 3 日首玩，19 小时、游玩 12 天。Switch 2 不显示成就 |

普通桌面版由 Rust 内嵌[全年合成快照](../contracts/annual.synthetic.json)。只读预览与隔离测试页从同一文件构建。五月的 85 分钟只计一次，跨月日期证据只核实重返。月页「查看全部」可预填个人补录月份，演示记录始终只读。独立声画试演保留[双月回归样本](../contracts/example.synthetic.json)。

## 静默验收

日常使用命令行和独立、无头、静音的 Edge。不要切换用户桌面、窗口或标签页。不要操作用户的鼠标、键盘、剪贴板或系统音量。

[Windows 原生验收脚本](../../app/scripts/check-desktop.ps1)可能弹出 WebView2 窗口。隔离数据目录和隐藏启动参数仍会使用当前桌面。脚本在解析参数后首先检查进程环境变量 `GODYSSEY_NATIVE_TEST_SESSION`。只有实际位于独立机器或隔离系统会话时才可声明 `isolated`，用户明确同意的前台测试时段才可声明 `foreground`。仅在对应测试进程内声明，不持久化。变量本身不提供隔离能力。

默认入口和 `-Manual`、`-Unknown`、`-Migration`、`-Archive`、`-Experience` 均经无标记拒绝验证。每次返回退出码 2 并提示改用无头测试，未创建原生测试目录或启动窗口。退出码 2 表示未执行原生验收。

`npm run test:desktop`、`npm run test:backup:desktop`、`npm run test:experience:desktop` 都包含原生窗口测试，会先构建相应的程序再调用上述脚本。普通工作时不要执行这些命令。桌面版的以往实测保留为历史记录。

## 复跑

从项目根目录打开 PowerShell。本机验证使用 Node.js 24.14、npm 11、Rust MSVC 1.100.1、Windows SDK、Edge 和 WebView2。浏览器测试使用已安装的 Edge 和临时配置。首次获取依赖需要访问 npm 与 crates.io，运行演示无需开发服务器。

```powershell
Set-Location -LiteralPath .\app
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run preview
npm run test:ui
npm run test:topics
npm run test:manual
npm run test:backup
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml
npm run test:outputs
```

- `npm run preview` 用 [preview.tsx](../../app/src/preview.tsx) 将[全年合成快照](../contracts/annual.synthetic.json)内联到浏览器入口。构建会检查个人报告的运行模块未进入只读预览。可双击 `preview/index.html`，也可直接在离线浏览器中打开。
- `npm run build` 只构建桌面前端。构建器校验演示媒体的 SHA-256 和文件白名单，并确认桌面 JS 依赖图中没有浏览器快照。单独打开 `dist/index.html` 应显示读取失败。
- `npm run desktop` 先构建桌面前端，再用独立的 [Cargo.toml](../../app/src-tauri/Cargo.toml) 与锁文件生成调试 EXE。只通过本地路径依赖 [godyssey-desktop](../../backend/desktop/README.md)。未开启安装包构建。
- `npm run test:desktop` 构建桌面程序和隔离测试程序，先走只读演示，再用独立临时档案测补录和关联。`npm run test:outputs` 检查普通 EXE 与两个前端目录中的测试标记。
- `npm run test:backup` 在离线 Edge 中按 11 组纯合成状态逐一核对还原点。`npm run test:backup:desktop` 用独立临时 SQLite 档案实际验证保存、取消、过期、重启、恢复、回退和主库异常。详情见[专项记录](manual-backup.md)。
- 依赖齐备后，亦可执行 `npm run build` 和 `cargo build --offline --locked --manifest-path src-tauri/Cargo.toml`。

## 已实测与模拟覆盖

下表保留 T2 之前的 Windows 原生窗口联调记录。T2 的静默验收和待验项见[月景联调](topics.md)。

| 检查 | 本机结果 |
| --- | --- |
| TypeScript 和 Node | T2 复跑严格类型检查与 64 项用例通过，涵盖演示、手填日期、去重、主角、缺失与零、累计、备份状态和版本校验、主题、快照模式、布局、输入、转场与声画调度 |
| [浏览器脚本](../../app/scripts/check-ui.mjs) | 真实 Edge 离线上下文通过，覆盖 1600×900、1280×720、960×600、390×844。验证切月、返回、两套总览、按月换肤、恢复自动、完整列表、减少动效、缺图字体及无宿主错误页。页面没有发起非文件请求 |
| [手填交互脚本](../../app/scripts/check-manual.mjs) | 离线 Edge 使用内存适配器，覆盖三种时间精度、关联、核对、编辑、删除撤销、版本变化、重试、切回演示和迟到响应 |
| [Rust 测试](../../app/src-tauri/src/host.rs) | 2 项通过。导航白名单和 Tauri 模拟运行时加载实际应用配置。拒绝其他窗口、开发服务器、额外参数和未授权命令。演示不创建个人库，重复提交只写入一次 |
| [桌面脚本](../../app/scripts/check-desktop.ps1) | 此前的 Tauri 2 和 WebView2 实测通过。仅复制 EXE 到独立测试目录，用 Windows UI Automation 核对小计、八九月主角与指标、无成就、返回后切典藏并保持九月。T2 仅验证原生脚本默认拒绝启动 |

本机截图位于忽略目录，复跑会更新。桌面实拍可看 [A1](../../app/.checks/desktop-A1.png)、[八月](../../app/.checks/desktop-08.png)、[九月](../../app/.checks/desktop-09.png)、[A2](../../app/.checks/desktop-A2.png)。浏览器另有[完整列表](../../app/.checks/screens/08-list.png)与[小窗口](../../app/.checks/screens/A1-960.png)。

## 接口与边界

- [桌面入口](../../app/src/desktop.tsx)启动时只调用 `read_demo`。进入个人报告后，按需调用 `manual_list`、`manual_apply`、`read_library` 和 `manual_backup_status`。保存还原点或整库恢复须再次确认，再调用 `manual_backup` 或 `manual_restore`。[宿主](../../app/src-tauri/src/host.rs)让 `DesktopHost` 存活至事件循环退出，沿用后端注册。仅创建标签为 `main` 的窗口，允许 Windows 随包来源 `http://tauri.localhost/` 与 `/index.html`。禁开新窗口，无开发服务器。[普通权限](../../app/src-tauri/permissions/reports.toml)只开放上述七条命令。[声画试演权限](../../app/src-tauri/permissions/showcase.toml)仅允许 `read_demo`。[CSP 与窗口能力](../../app/src-tauri/tauri.conf.json)限定本地资源和 Tauri IPC。拒绝或校验失败显示错误，不返回浏览器样本。
- [演示视图派生](../../app/src/report.ts)处理单年、报告时区一致的完整月窗。按来源和游戏键保留明细，确认同一作品时用 `workId` 去重。总时长须有全部来源完整覆盖。部分覆盖显示已知时长小计，完全未知时隐藏，明确零值保留。跨月整段、生涯秒数和成就不贡献月时长。[个人视图派生](../../app/src/manual/report.ts)另按日历年月分组，支持跨年切换和生涯范围。
- [主题](../../app/src/theme.ts)、[动效](../../app/src/motion.ts)、[媒体](../../app/src/media.ts)分开管理。普通应用按[媒体约定](../media/README.md)预留墨雨的 `theme.ink-rain.background`、`.thumbnail`、`.loop`、`.bgm`。均无正式文件绑定。独立体验构建在月度报告以外加载候选，不新增十月。
- [演示资源表](../../app/demo-art.json)记录四张 WebP 主图、十张 320 像素宽缩略图、两款 WOFF2 和字体许可的来源与哈希。仅需重建这组本机演示图时，从 `app/` 执行 `node scripts/extract-demo.mjs`，需要 FFmpeg 和本机审阅页，会重写演示副本和哈希。普通构建不读取审阅 HTML，也不写正式清单。

当前仅用于本机工程验收。尚未验证另一台干净 Windows 设备、物理断网下的 WebView2 启动、正式媒体、安装或签名。未发起真实平台请求，未读写真实个人记录，未发布。
