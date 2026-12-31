# GOdyssey v2 Windows 便携包交付与异机验收

**Replay R7 · 异机物理双击待签收。** [本轮交接与指纹](../HANDOFF_REPLAY_R7.md)记录了交叉构建环境、离线验收结果和 Windows 原生待验项。每轮只取 [README 顶部的「便携 ZIP」](../README.md)，按第三节在另一台 Windows 10/11 x64 电脑验收。链接更新后，重新核对包名、ZIP 和 EXE 的 SHA-256，并重跑清单。不要按目录时间猜版本，也不要把旧包记录沿用到新包。

- **给测试人**　只交接原始净 ZIP 和主工程另给的校验值。玩家操作见[速览卡](PLAYER_QUICKSTART.md)。禁止复制、打包或覆盖已运行的体验目录，包括 `Play-*`、个人自用目录和旧解压副本。
- **给主工程**　第一节说明资产和本机数据边界，第二节用于核对候选。开发机只做静默检查，不启动原生窗口、不读取玩家目录、不外放。原生实测需独立机器或获准的隔离系统会话。
- **给签收人**　要验证的是 README 选定的同一份程序。若当前包仅支持胶片进入，门心项目记为「待换包」，不能用胶片点击代签。浏览器只读预览、无头模拟和旧包原生测试均不能代替异机实测。

## 一、交付内容与数据隔离

### 1. 正式资产与普通程序的范围

2026-12-27 复核 **Finale 终验完稿版** 的内嵌媒体。资产版本升级为 [`2026-e454a7fc7e7f`](../manifests/assets.json)。已按 **43 个稳定 ID** 核对长度、SHA-256 和 EXE 内字节，18 个 LFS 音视频均为实际内容。

| 范围 | 数量与原始字节 | 普通 Windows 包内的结果 |
| --- | ---: | --- |
| 全年月景背景 | 12 幅，8,297,788 B | 2560 × 1440 WebP，按 `media/topic-<题材>.webp` 内嵌 |
| 胶片缩略图 | 12 幅，187,020 B | 384 × 216 WebP，按 `media/topic-<题材>-thumb.webp` 内嵌 |
| 年度与 11 个月正式配乐 | 12 首，15,795,682 B | 48 kHz 立体声 `-18 LUFS` Opus，按 `media/topic-<场景>-bgm.ogg` 内嵌 |
| 十月 v07 扩展 | 7 项，9,126,138 B | 内嵌 8 秒无声 H.264、十月配乐、雨声、三段触点音效及 1,125,050 B 的水下拼刀底板 |
| 清单总计 | 43 项，33,406,628 B | 31.86 MiB，远低于 150 MiB 预算。全部为已批准的正式媒体 |

[构建器](../app/scripts/build.mjs)从[正式映射](../app/scripts/release-media.mjs)取 43 项媒体，加上 [36 项演示画作（含全年 29 幅独立游戏封面）、字体与许可](../app/demo-art.json)及 `index.html`、`app.js`、`app.css`，共 **82 个前端文件**。全年合成快照另行内嵌。三段刀声与落水录音的原始 Opus 共 70,353 B，另外按 Base64 嵌入 `app.js`，便于在离线页面用同一音频时钟调度。普通版默认静音，参阅[声画与操作说明](creative/2026-resonance.md)。不得附带 `GOdyssey-Experience.exe`、`manual_backup.exe`、原片、审阅包或开发工具。

### 2. 净 ZIP、验收副本、个人目录分别管理

| 对象 | 操作边界 |
| --- | --- |
| 原始净 ZIP | 只读保留。应有一个顶层程序目录，内含 `GOdyssey.exe`、`OFL.txt`、`README-WINDOWS.txt`、`SHA256SUMS.txt` 和空的 `GOdyssey-Data/`。只有本次构建明确附带且有校验记录时才接受 `WebView2Loader.dll`。 |
| 验收副本 | 每次将净 ZIP 完整解压到本机可写的全新目录。首次双击前检查 EXE 同级的 `GOdyssey-Data` 确为普通空目录。如果解压工具漏掉空目录，先核对压缩包本身有空目录项，再在新副本补建并记录。遇到非空、链接或联接点就停止，换全新目录。 |
| 已使用的目录 | 一旦运行就按可能含私人内容处理，不改名冒充净包，不清空、覆盖、回传或重新压缩。即使 EXE 哈希未变，旁边也可能已有数据库、备注及明文备份。再次验收从原 ZIP 重新解压。 |

普通版的[启动预检](../app/src-tauri/src/preflight.rs)优先使用 EXE 同级的普通 `GOdyssey-Data/`。个人记录落在该目录的 `profiles\p-local\` 下。**普通版缺少整个便携目录会改用 `%LOCALAPPDATA%\GOdyssey`**，可能读到原有本机档案。检测到不可信的便携目录时禁用个人档案，保留只读演示。不要通过移走、重命名或删除现有玩家目录来测试。

仅浏览合成演示不应创建个人库。便携版会在 `GOdyssey-Data/diagnostics/` 写入本机事件，按 F8 可暂停或清空，见[保留范围](LOCAL_DIAGNOSTICS.md)。手填保存或确认平台预览后才允许在验收副本内出现个人记录。便携目录隔离的是应用档案，Windows 或 WebView2 可能保留缓存。凭据在 Windows 账户的系统凭据管理器中，换解压目录不会隔离该账户。使用无历史凭据的专用测试账户，全程不用真实登录、Key 或个人导出文件。

#### 独立个人版

[专用宿主](../app/src-tauri/src/personal.rs)启动后直接进入「我的报告」。它只绑定 EXE 同级的普通 `GOdyssey-Data/`，关闭 AppData 回退，不加载合成快照，`read_demo` 返回不可用。缺少该目录时会提示档案无法读取。移动程序前先退出，连同数据目录一起移动。

在仓库根目录运行以下命令可组装空白个人版。请指定尚不存在的新目录。组装只放入运行文件和空的便携目录，不迁移旧档案。两种版本的打包流程都会拒绝清理含有非空 `GOdyssey-Data` 的目录。合成联调和净包体检均通过后，个人资料只在本人授权的独立自用副本中处理。

```powershell
$personal = "app/.checks/personal-$([guid]::NewGuid().ToString('N'))"
./tools/stage-windows-release.ps1 -PersonalOnly -OutDir $personal -ZipPath ($personal + '.zip')
cargo test --manifest-path app/src-tauri/Cargo.toml --features personal-only --bin godyssey-personal --frozen -j 2 -- --test-threads=1
./tools/check-quiet.ps1 -Journey
```

固定还原点保护手填与回顾月卡。平台库和私人回忆录独立保存。完整保全旧目录请先退出程序。需要把有效记录带到新设备，可使用[档案迁移](PLAYER_QUICKSTART.md#换电脑时怎样带走档案)。`GOdyssey.transfer` 未加密，接收时只在首次初始化前的空白档案上操作。它不会带走原始文件、凭据、诊断日志或旧格式升级前副本。已使用过的个人版不能当作空白包分享。

### 3. WebView2 缺失时

[宿主入口](../app/src-tauri/src/main.rs)在创建窗口前离线检查运行时安装目录与注册表。普通启动若缺少运行时，将以代码 `3` 退出，优先在 EXE 同级写入 `GOdyssey-WebView2-缺失说明.txt`，不可写时尝试有效的数据目录。记录为环境阻塞，由测试机负责人按指引准备 WebView2 Evergreen x64 后重新验收。不要在用户正在使用的桌面上补装或试跑。

## 二、主工程移交前的核对

### 1. 从 README 锁定本轮净包

以下 PowerShell 7.5+ 命令在仓库根目录运行。仅读取 README 和它指向的 ZIP，不扫描已有解压目录。将输出与本次主工程交接记录逐项比对，缺包、入口不唯一或哈希不符时停止。包内 `SHA256SUMS.txt` 不含 ZIP 自身的摘要。

```powershell
$readme = Get-Content -LiteralPath README.md -Raw -Encoding UTF8
$links = [regex]::Matches($readme, '\[便携 ZIP\]\((app/\.checks/[A-Za-z0-9_-][A-Za-z0-9._-]*\.zip)\)')
if ($links.Count -ne 1) { throw '请核对 README 便携 ZIP 入口' }
$zipPath = (Get-Item -LiteralPath $links[0].Groups[1].Value -ErrorAction Stop).FullName
"ZIP  $([IO.Path]::GetFileName($zipPath))  $((Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash)"
$archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
    $archive.Entries | Select-Object FullName, Length
    $exeEntry = @($archive.Entries | Where-Object Name -eq 'GOdyssey.exe')
    if ($exeEntry.Count -ne 1) { throw '普通 EXE 数量不符' }
    $stream = $exeEntry[0].Open()
    try { "EXE  $($exeEntry[0].FullName)  $((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash)" }
    finally { $stream.Dispose() }
} finally { $archive.Dispose() }
```

**Replay R7 · 2026-12-31 · 当前本地候选**　普通与独立个人版均携带 `WebView2Loader.dll`。从[本轮交接](../HANDOFF_REPLAY_R7.md#windows-x64-文件指纹)核对两包、内置 EXE 与 DLL，或使用[本地 ZIP 校验清单](../app/.checks/GOdyssey-2026-Replay-R7-SHA256SUMS.txt)。请在独立 Windows 设备按第三节清单签收。

**历史版 · Replay R6 · 2026-12-31**　[上一轮交接](../HANDOFF_REPLAY_R6.md#windows-x64-文件指纹)与[两包校验清单](../app/.checks/GOdyssey-2026-Replay-R6-SHA256SUMS.txt)保留供回查。

**历史版 · Replay R2 · 2026-12-31**　程序与打包代码截至 `e443495`，本轮两个 ZIP 均携带 `WebView2Loader.dll`。两个版本的[字节数和 SHA-256](../HANDOFF_REPLAY_R2.md#windows-x64-文件指纹)已经从原包与全新解压副本两端核对。保留[两份 ZIP 的校验清单](../app/.checks/GOdyssey-2026-Replay-R2-SHA256SUMS.txt)。普通版完整播完十二章的无头测试用时 109.0 秒。两版的真实 Windows 启动、保存窗口、系统工具和联接点防护仍待原生验证。

**历史版 · Replay 回顾导入版 · 2026-12-30**　Windows x64，正式资产清单 `2026-e454a7fc7e7f`，沿用 82 个前端文件。新增 Steam 回顾静态解析、按月未展开核对、同月异文冲突与完全重复分账提示、首导可选本机目录离线补名、非空旧档绑号提醒、合并与恢复，同步修复网页 Studio 作品改名/跨源关联隐藏导出同源性，并补充终章「回顾至此」十二印石门共鸣与星盘徽记、日晷门心涟漪、十月墨雨矢量环境层、胶片微距缩放及数据律动微动效。开发目录、个人目录和净包独立，旧版保持原样。

| 交付件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| [GOdyssey-2026-Replay.zip](../app/.checks/GOdyssey-2026-Replay.zip) | 40,967,440 | `e953784567905012adedcbcbe55175f1f012a23d11d8d659d8145c7d41f8ff04` |
| `GOdyssey-2026-Replay/GOdyssey.exe` | 53,272,576 | `34e01e3fefbda761ab5d57509419365b30ce84578bf38845898e223d8234a7db` |
| 独立个人版 `godyssey-personal.exe`（组装后名为 `GOdyssey.exe`） | 53,381,120 | `32feba6572f0564c2df3af9ae5f13b7209abcf702b8ffab31ede1d4ea0c15895` |

- 普通版组装、独立个人版组装和全新解压的目录分别通过 12 项检查。净包只有一个顶层目录、四个文件和空的 `GOdyssey-Data/`。包内外程序摘要一致，独立个人版不含演示快照字节。只用表中原始空白 ZIP 分发。
- 本机离线验证通过 282 项桌面前端测试、361 项 Rust 工作区测试（另有 4 项按原配置跳过）、普通与独立宿主分别通过 8 项与 9 项原生单测、5 项打包目录保护单测、19 项网页测试。静音无头 Edge 完成 `-UI`（含 11 幅矢量环境层与终章十二印断言）、`-Journey` 合成 SQLite 联调、`-ReleaseUI` 全年连续播放与双站点离线验收，并以合成演示（`--demo`）将 `godyssey-2026-share` 与 `godyssey-2026-studio` 部署至 Cloudflare Workers 通过线上 `200`/`206`/CSP 核验。没有启动原生窗口或上传任何本机个人档案。
- 原生文件选择和拖放还需在隔离的 Windows 环境签收。可在仓库根目录用下方命令生成单独的[合成样本](../app/tests/replay-fixture.ts)。文件只供程序选取，无需用浏览器打开，也不要装进 ZIP。

```powershell
node --input-type=module --eval 'import {writeFileSync} from "node:fs"; import {mhtml} from "./app/tests/replay-fixture.ts"; writeFileSync("app/.checks/replay-synthetic.mhtml", mhtml(), {flag: "wx"})'
```

**历史版 · Finale 终验完稿版 · 2026-12-28**　Windows x64，正式资产清单 `2026-e454a7fc7e7f`（43 项正式媒体 + 36 项演示美术字体，共 82 个内嵌前端文件）。两份 Cargo 锁文件未改动。与旧版独立，未迁移个人档案。

| 交付件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| [GOdyssey-2026-Finale.zip](../app/.checks/GOdyssey-2026-Finale.zip) | 40,806,725 | `9713840b84202f35f0dae47731a825fe2188ed64c812f0add218d66cc35e1684` |
| `GOdyssey-2026-Finale/GOdyssey.exe` | 52,887,552 | `f2628d43a2a10518d3467141bc2c153f8078606c78923a7760c2d939da11dfd2` |

- 组装目录及全新解压目录各过 `12/12 PASS` 净包检查。ZIP 为唯一顶层目录，含四个常规文件和空的 `GOdyssey-Data/`。编译、组装、归档与解压版 EXE 的 SHA-256 逐字节一致。
- 安静回归通过 49 项平台样例、3 项日志汇总、272 项前端单测、15 项 Cloudflare 网页两遍遮罩脱敏与 Worker 单测、352 项 Rust 工作区测试（4 项按原配置跳过）。无头静音 Edge 对照 82 个内嵌文件和全年快照，通过全部 11 套 `-UI`（含 6 档视口 12 固定槽位 `0 px` 零跳动校验与 12 画境 × 72 组合 = `864/864` 防遮挡检查）、`-Journey` 合成 SQLite 联调、`-ReleaseUI`（108.7 秒 12 章连续回顾）以及 `check-web-quiet.ps1` 双站点离线验收。
- 完成零跳动阅读器骨架、总览与分月同构常驻胶片时间轴、移除典藏版（统一保留 A1 沉浸母版）、年度/月度/生涯多维高密度数据洞察、非 JSON 优先平台导入层级优化，以及全部 13 首 `-18 LUFS` 原创 BGM、29 款演示游戏专属封面、02 月三行归档印章与 12 月十二味满席花环彩蛋。真实音响、本人账号确认写库和异机物理双击仍待本人实机签收。

**历史版 · Resonance · 2026-12-27**　Windows x64，程序源码基线 `083edb5`。本轮未改动正式资产清单或 Cargo 锁文件。与旧版独立，未迁移个人档案。

| 交付件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| [GOdyssey-2026-Resonance.zip](../app/.checks/GOdyssey-2026-Resonance.zip) | 24,724,797 | `983ae79c4d388dc40fedf6f992fdb20addd2d4dde634a00999ae3ab1a814c96b` |
| `GOdyssey-2026-Resonance/GOdyssey.exe` | 36,754,944 | `04366ab8a1a32672a57a415f239c8c7540538a390ad3bbf36b06c965e8285417` |

- 组装目录及全新解压目录各过 12 项净包检查。ZIP 为一个顶层，含四个文件和空的 `GOdyssey-Data/`。编译、组装、归档与解压版 EXE 的摘要一致。用于开发的录屏、汇总工具及所有日志均不入包。
- 安静回归通过 49 项平台样例、257 项前端测试。Rust 调试版和优化版各通过 351 项，各有 4 项专用测试按原配置跳过。另过 8 项桌面宿主测试、14 项组装与预检测试和 3 项日志汇总测试。普通窗口开放 16 条专用命令，新增的 `local_diagnostics` 只接受受限事件与控制请求。合成档案实测单位选择、弹窗、暂停后重启、清空与档案隔离。查看 [PSN 诊断示例](../app/.checks/resonance-psn-journal.jpg)和[十月时间记录](../app/.checks/resonance-duel-journal.jpg)。两图均使用临时宿主，便携版以 F8 中显示的实际位置为准。
- 已用获准的 Sony 工作簿在本机只读复现表名两侧包含英文双引号时的识别错误。修正后进入单位确认，并验证仅保留日期的路径。未把个人数据写入档案。合成第四表另过预览、放弃、写入、跨年、重开和重复导入测试。
- 无头静音 Edge 对照 51 个内嵌文件和全年快照。11 组界面检查、模拟宿主联调和发行版页面回放通过。连续回顾用时 108.8 秒，返回仍选中十二月。50 次触点的音效提交最慢 29 毫秒，实测十月拔刃、交锋与入水主响在 300、1500、2540 毫秒，退出时回收未播完的水声。详见[逐月说明](creative/2026-resonance.md)。
- 未启动桌面原生窗口，未发起平台账号请求。真实音响、本人确认写库、系统浏览器授权和异机物理双击仍待实机验证。

**历史版 · Assist · 2026-12-26**　Windows x64。程序与随包指南基线 `acdc227`，正式资产和锁文件未改动。Connect、Encore R2、Encore 和 Midnight 保持独立。没有读取原有个人档案、自动迁移数据或发起账号请求。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| [GOdyssey-2026-Assist.zip](../app/.checks/GOdyssey-2026-Assist.zip) | 23,464,965 | `93094ec69ff2cd71936f470388c511d7529271c27c7d571f28776c20a2288519` |
| 包内 Windows x64 `GOdyssey.exe` | 35,315,200 | `21a5785a2bd55bca181c16afc9246554982e55f86568c483cd53a3739d05c78c` |

- 从空目录组装、另取空目录解压，各通过 12 项检查。唯一顶层仅含 EXE、中文指南、字体许可、校验清单及空 `GOdyssey-Data/` 目录。编译、组装、压缩包内和解压出的 EXE 摘要一致。流式核对 ZIP 中三个文件与随包清单，未放入咨询材料或测试文件。只分享原始净 ZIP。
- 调试与优化版各通过 345 项 Rust 测试。四项默认跳过中，两组优化版规模回归和 NTFS 联接点隔离单独通过，未运行协议样例再生成。另行通过 8 项桌面预检及模拟宿主测试、2 项备份维护工具测试、4 项 PSN 离线预检。2,000 款游戏、144 个月、6,000 段游玩与 24,000 次解锁的测试库两次重开为 168 和 154 毫秒，另测 4,383 条手填记录。
- 49 项平台样例、232 项前端用例、10 组离线静音界面检查和临时档案联调通过。13 个固定官网入口仅校验请求，未打开网站。覆盖单作与年度卡、仅日期解锁、跨机约数、同日多款的零与未知、返回原表单和二次确认。文字识别与填表期间没有调用宿主，主动生成预览后复用原有命令。正式主窗口维持 15 条报告及平台命令。
- 发行版从 EXE 核对 50 个内嵌文件和全年快照，验证门心、跨月、十月声画和十二月触点。连续回顾用时 108.8 秒，到达终章后返回仍选中十二月。未启动原生窗口，系统浏览器回调、凭据持久化、真实导出文件与异机双击仍待本人实机确认。见[三平台录入和授权边界](platforms/ASSIST.md)。

**历史版本 · Connect · 2026-12-26**　普通 Windows x64 GUI，程序与随包指南基线 `2c7d61d`。资产版本未变，独立空目录，保留旧版。没有代玩家登录、读取个人文件、迁移凭据或开启原生窗口。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| [GOdyssey-2026-Connect.zip](../app/.checks/GOdyssey-2026-Connect.zip) | 23,452,145 | `6db298b0ea21c24184979285e583fc7fc9114cbe606fd3d889126ff8677b7df0` |
| 包内 Windows x64 `GOdyssey.exe` | 35,276,288 | `db7b44db752a01e4995a2d4d8cd93a7b6beca09d1fa5e602bee470d1f3dbeb92` |

- 组装与解压各通过 12 项检查。唯一顶层含 4 个普通文件和空的 `GOdyssey-Data/`。从 ZIP 流式重算 EXE、中文说明和许可证，全部与随包清单一致。构建、组装、包内和解压副本的 EXE 摘要相同。README 顶部只有一个当前包入口。
- 49 项平台样例、201 项前端测试、调试与优化各 341 项 Rust、8 项桌面预检与模拟宿主测试通过。另有 10 组离线静音界面回归与合成档案联调。四项 Rust 默认跳过中，另行单跑了两项规模回归和 NTFS 联接点隔离，未运行协议样例再生成。手填备份维护程序独立编译后，另过 2 项隔离测试，不随包分发。
- 合成规模回归覆盖 12 年、2,000 款游戏、6,000 条游玩记录和 24,000 项解锁。优化版在本机两次重开测试库分别用时 160 和 145 毫秒。另检验了同一作品 4,383 条手填日记录。这些时间只反映存储层。
- 发行版前端比对了 50 个内嵌文件与全年快照。主窗口仅有 15 条报告及平台命令，声画试演只有 `read_demo`，浏览器预览没有个人命令。全年自动播放到终章用时 108.8 秒，返回时保留十二月。逐月核对石门、胶片与 2K 月景，验证十月静音视频和五轨、十二月触点、关闭凭据清除提示与离开演示的声音释放。无头回归仅操作隔离的合成账号替身，实际官网回跳、账号可见范围、系统凭据持久化、本人导出文件兼容性和异机原生启动待验。详见[四平台首验卡](platforms/FIRST_CHECK.md)。

**历史版本 · Encore R2 · 2026-12-26**　构建基线 `65b5f49`。仅使用合成数据。原有 Encore 与 Midnight 体验目录保留。未做原生窗口、异机双击或真实账号验收。

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| [GOdyssey-2026-Encore-R2.zip](../app/.checks/GOdyssey-2026-Encore-R2.zip) | 23,156,452 | `04c5c6e31fc8c57c3eabbc03f1b33ac4cc4a1167647ddb9daf5957d64857e4e1` |
| 包内 Windows x64 `GOdyssey.exe` | 34,486,784 | `811662386bf148f08538df5e1b38ed2376915433296cd086a966bf813f53f0c5` |

- 组装和解压后各通过 12 项检查。唯一顶层包含 4 个文件和空的 `GOdyssey-Data/`。从 ZIP 流式重算三个文件的摘要均符合随包清单。编译、组装、压缩包内和解压出的 EXE 摘要一致。未更改锁文件或正式媒体清单。
- 49 项平台样例、159 项前端测试、223 项 Rust 测试和 9 组静音无头界面检查通过。Rust 默认跳过 4 项，其中两项规模回归已在优化版串行补跑通过，覆盖 4,383 条逐日手填和 2,000 款游戏的 144 个月。未重跑 NTFS 联接点测试或文档样本生成器。
- 在合成档案中实测平台数据提交后阻塞快照发布。旧内容和票据会失效，恢复发布后可重新读到 90 分钟的新版本。再用无头界面模拟写入后丢失应答，核对只提交一次。手填的未知值、显式零、跨年重叠、整库回退及撤销经过两次重开，四个平台的快照逐字段相同。
- 1280×720 可直接看到导入占比的两行提示与操作按钮。另在 960×600、390×844 核对个人页，无横向溢出，较短或较窄窗口可纵向滚动。四轮穿门和连续翻月后，模拟页面隐藏时没有运行的声音时钟、在播音轨或残留转场。手动恢复连续回顾后验证换景、切换阅读模式和背景静音。
- 从本版 EXE 核对 50 个前端文件与全年合成快照。无头 Edge 按实际时钟从一月自动播至终章，用时 108.8 秒，返回后保留十二月。逐月核对 2K 月景、门心预览和胶片，十月的静音视频与五轨、十二月的交互和退出后的声音释放均通过。

**历史版本 · Encore。** [GOdyssey-2026-Encore.zip](../app/.checks/GOdyssey-2026-Encore.zip) 共 23,155,648 B，SHA-256 为 `32d632ff8c7a0f9a6860d3dc20a55ff5bdaea290557523be450ae726ade2ed16`。x64 EXE 为 34,484,224 B，SHA-256 为 `9c757ddd4525c6195dea47daa6a30ef2e8e82410e999778a39bd0ade567eb57d`。Release、组装与解压版摘要相同。组装和解压各过 12 项检查，另核对唯一顶层、4 个普通文件、随包摘要和空便携目录。50 个嵌入文件及全年合成快照与构建匹配。此版本尚未做异机原生双击或真实账号验收。

**历史版本 · 跨年声画。** [GOdyssey-2026-Midnight.zip](../app/.checks/GOdyssey-2026-Midnight.zip) 共 23,154,076 B，SHA-256 为 `64169472d22b71033fe31034ac16379a15a11fa7b95f23dbb5af5947b39d1ce9`。包内 x64 EXE 为 34,478,080 B，SHA-256 为 `a41ccd3cb5da36f3280e71206517c245b46128efc251d991c21840b217810c9c`。构建输出、组装版与解压版 EXE 摘要一致。组装和解压各通过 12 项检查。

**历史版本 · 交互日晷。** [GOdyssey-2026-Gateway.zip](../app/.checks/GOdyssey-2026-Gateway.zip) 共 15,145,736 B，SHA-256 为 `92a0cc565c4e092ff0a4f4df5bb00ad78a8df368aad1f70d956dc8b89d1e3b0b`。包内 x64 EXE 为 26,440,192 B，SHA-256 为 `bd94fe3fa59ce86c8e21d915625d5efbaa0f81e0cb96c5ef7b318958185b6fe6`。该程序含门心按钮和悬停显影层。构建输出、组装版与解压版 EXE 摘要一致。组装及重新解压后各通过 12 项检查。异机物理双击仍待签收。

**已核对的基线指纹，仅供追溯。** 基线 `480dc23` 所指日晷 ZIP 为 15,136,962 B，SHA-256 为 `dc05f05b135c2a249e3b17c15fa5ab5a4f2654e93899a35c31ab0980d51323c5`。其中 x64 EXE 为 26,383,360 B，SHA-256 为 `d2395e80daef853062fb30cd301e1d6b6e71fe577b65b63f236e4a6e25895741`。在内存中核对了全部条目 CRC、三项随包摘要、空便携目录、44 个内嵌键和对应字节，以及全年合成快照。该 EXE 包含胶片选月和日晷刻印，未含新版 `portal-entry` 按钮与 `portal-reveal` 悬停层。遇到此摘要时，第三节的门心交互仍待新版实测。

### 2. 重新组装时只用新目录

以下由主工程在需要构建时执行，接收现成 ZIP 的测试人跳过。优先选全新目录。脚本先在同级临时目录组装和体检，通过后才发布。普通版只重建空目录或清单、摘要、说明都符合要求的未用普通发行包。未知文件（包括 .tmp）、非空数据目录、链接和被修改的包会阻止替换。独立个人版只接受全新目录。不要将 `-OutDir` 指向解压副本或任何个人目录。

加上 `-ZipPath` 会自动创建空白便携目录，并在候选目录之外写一份全新的 ZIP。压缩时只逐项写入已核实的运行文件、说明、字体许可、摘要清单与空目录，再从 ZIP 回读每项长度与 SHA-256。已有同名 ZIP 不会被覆盖。

常规组装还会自动运行[内嵌检查](../app/scripts/release-executable.mjs)，核对 82 份前端内容和演示快照。普通版仅保留全年合成快照，独立个人版不带任何演示快照。两种程序都不带双月试演。若从其他编译环境取得 EXE，请保留同一次的 `app/dist`，使用 `-SkipBuild -ExeSource <路径> -VerifyEmbedded` 复核。只用 `-SkipBuild` 适合合成目录测试，会跳过内嵌文件与 Windows 运行文件核对。

常规组装和 `-VerifyEmbedded` 都会在净机白名单检查中启用 `-VerifyWindowsRuntime`。它只读取 PE 头与导入表，要求 Windows x64 图形程序。普通导入或延迟加载用到 `WebView2Loader.dll` 时必须同级携带该文件。静态链接允许不带。附带时核对 [Cargo.lock](../app/src-tauri/Cargo.lock) 锁定的 `webview2-com-sys 0.39.1` 所带 x64 DLL 的 SHA-256。升级依赖时一并核对来源和摘要。这一步不检查目标机是否装有 WebView2 Runtime。

```powershell
git status --short --branch
git lfs status
./tools/check-quiet.ps1 -Backend -UI -Journey
if (-not $?) { throw '静默回归失败' }
$stage = Join-Path (Resolve-Path ./app) ('.checks/Stage-' + [guid]::NewGuid().ToString('N'))
if (Test-Path -LiteralPath $stage) { throw '输出位置已占用' }
$zip = $stage + '.zip'
pwsh -NoProfile -File ./tools/stage-windows-release.ps1 -OutDir $stage -ZipPath $zip
if ($LASTEXITCODE -ne 0) { throw '组装失败' }
./tools/check-quiet.ps1 -ReleaseUI
if (-not $?) { throw '发行版前端检查失败' }
Get-FileHash -LiteralPath (Join-Path $stage 'GOdyssey.exe') -Algorithm SHA256
Get-FileHash -LiteralPath $zip -Algorithm SHA256
```

[合成档案联调](../app/scripts/check-journey.mjs)也可单独运行 `./tools/check-quiet.ps1 -Journey`。无头 Edge 使用桌面前端和随包 CSP，通过标准输入输出调用[开发测试驱动](../backend/desktop/examples/synthetic_journey.rs)。Tauri 使用模拟运行时，命令、SQLite 写入、预览与恢复都走实际实现。测试驱动仅在新建的临时目录内操作，禁用平台网络和凭据接口，关停时清理。不得向该驱动提供真实输入，也不要把驱动放入发行目录。

该联调从空白个人档案开始，录入未知时长与零分钟，固定手填副本，再新增跨年手填。PSN 合成表使用同一 UTC 日的两行数据，在上海时区分属两年。依次核对放弃预览、重叠提示、四个来源、提交成功却丢失应答、整库恢复、回退、单步撤销及重开。每次改变手填库都比较既有平台快照，返回演示后检查全年数据隔离。另检验 PSN 日期与单位、争议原表行及年度修订、Xbox 仅日期成就和 Switch 原文约数卡。

Steam 直连采用另一份空白临时档案。系统浏览器登录结果和凭据状态在测试进程中模拟。固定的 42 款合成作品通过正式桌面预览命令写入隔离的 SQLite，覆盖放弃、单作 150 分钟只计生涯、重复导入与 40 + 1 两批成就。三次重开后共 41 项解锁、两个月份，生涯合计 190 分钟，包括一款明确为零的作品。测试宿主不接受任何账号或密钥参数。

[发行版前端检查](../app/scripts/check-release-ui.mjs)对照本次构建检查 Cargo 输出的 EXE、82 个资源及合成快照，用无头离线 Edge 和模拟 IPC 回放。核对该输出、组装 EXE、最终 ZIP 中的 EXE 三个摘要一致。检查依赖当前未压缩资源和 HTML 序列化规则。若更换源码、重新压缩或更换 EXE，重新生成对应验收记录。

### 3. 组装后和解压后都要做 12 项体检

用 [check-release-bundle.ps1](../tools/check-release-bundle.ps1) 先检查 `$stage`。压缩时保留空便携目录。再把本轮 ZIP 解压到全新隔离位置，将 `$bundle` 指向其中直接包含 EXE 的目录，重复下列检查。两次均需 `12/12 PASS` 和退出码 `0`。不要把使用过的目录送检。若需 `-ReportPath`，报告放在被检目录外。

```powershell
$bundle = $stage  # 第二次改为新解压副本中 EXE 所在目录
pwsh -NoProfile -File ./tools/check-release-bundle.ps1 -BundleDir $bundle -VerifyWindowsRuntime -MaxMediaBytes 157286400 -MaxTotalBytes 262144000
if ($LASTEXITCODE -ne 0) { throw '候选包未通过，暂停移交' }
```

文件及预算体检不会代替压缩包完整性验证。对照第一节检查唯一顶层目录、文件名、空目录和多余文件，逐项核对 `SHA256SUMS.txt` 中除该清单自身以外的所有随包文件。新旧包不能混用。

| 序号 | 检查 ID | 放行条件 |
| --- | --- | --- |
| 1 | `BUNDLE_NON_EMPTY` | 候选目录存在、非空，且无任何符号链接或目录联接（ReparsePoint）。 |
| 2 | `NO_SQLITE_OR_BACKUP` | 零 `*.sqlite3*`、`*.db`、`*.godyssey-backup*`、`.godyssey-*.part*` 及含 `SQLite format 3\0` 魔数头的文件。 |
| 3 | `NO_PLAYER_PROFILES` | 零 `profiles/`、`user-data/`、`local-tools/` 目录，且不含 `manual_backup.exe`、`GOdyssey-Experience.exe` 或玩家快照夹具。 |
| 4 | `NO_ENV_OR_KEY_FILES` | 零 `.env*`、私钥证书（`*.pem`、`*.key`、`*.pfx` 等）及 `credentials.*` / `secrets.*` / `tokens.*` / `cookies.*`。 |
| 5 | `NO_SUSPECTED_SECRETS` | 文本与 `.exe`、`.dll` 未命中脚本识别的私钥、API Key、`npsso` 或 Bearer 令牌模式。 |
| 6 | `NO_GIT_LFS_POINTERS` | 零 `version https://git-lfs.github.com/spec/v1` 未拉取指针文件或可执行文件内嵌指针文本。 |
| 7 | `NO_RAW_OR_REVIEW_DIRS` | 零 `assets_raw/`、`assets_review/`、`.checks/`、`pipeline-check/` 目录或路径引用残留。 |
| 8 | `NO_REVIEW_MODULES` | 零 `src/review/`、`localReview`、`墨雨试演`、`B-plate.webp`、`rain-loop.mp4`、`fixture-only`、`__archiveHarness` 等试演/测试夹具标记。 |
| 9 | `WHITELIST_CLEANLINESS` | 零 `.git`、`node_modules`、`target`、`tools`、`tests` 目录，且所有文件均在净机白名单扩展名内（拒绝 `.pdb`、`.log`、`.ts`、`.rs`、`.ps1` 等）。 |
| 10 | `RELEASE_MANIFEST_INTEGRITY` | 附带独立 `manifests/assets.json` 时，核对 schema、发行资格、长度和 SHA-256。普通包没有外置清单，因此另核对 EXE 内嵌字节。 |
| 11 | `MEDIA_BUDGET` | 可单独识别的媒体文件 ≤ 150 MiB。普通包的这项读数为 0，内嵌媒体计入 EXE 体积。第一节另列完整清单预算。 |
| 12 | `TOTAL_BUDGET` | 解压后全部文件合计 ≤ 250 MiB（262,144,000 B）。 |

---

## 三、异机 Windows 10/11 x64 十分钟双击验收（待签收）

### 计时前

- [ ] 在另一台 Windows 10 22H2 或 Windows 11 x64 普通电脑上，用独立测试账户。要有 WebView2 Evergreen，无需开发环境、游戏平台账号或 Key。先准备原始 ZIP、独立传递的摘要和本轮体检结果，再断开有线和无线网络。
- [ ] 在测试机用 `Get-FileHash -LiteralPath '<本轮 ZIP 文件>' -Algorithm SHA256` 核对 ZIP。按第一节解压，核对 EXE 及其余文件的摘要、空便携目录。只在这个新副本上运行。若缺少交接记录、摘要不符或出现意外文件，先停测。
- [ ] 全程使用内置合成演示和下列虚构记录。不开启声音，不登录、不选真实导出文件、不接入平台。若看到任何既有个人记录，立即停止，不浏览、不截图、不覆盖。

### 0–2 分钟 · 1　日晷选月、悬停与穿门

- [ ] **开场**　双击 `GOdyssey.exe`，应直接进入 A1 沉浸总览，默认窗口 `1280×720`。一月选中，全年 29 款、594 小时、177 项已知解锁。分平台为 Steam 219、Switch 118、PSN 140、Xbox 117 小时。无命令行黑框、联网报错或自动外放。
- [ ] **选月**　指针移到三月胶片，只悬停。三月胶片选中，日晷仅三月刻印点亮，石门内换成三月画面，仍在总览。
- [ ] **悬停门心**　从胶片移到石门内椭圆的正中央，不按键。约一秒内雾气渐退、三月画面变清晰，月份不变、没有跳页。
- [ ] **移开**　移至门外且不碰胶片或按钮的空白处。约一秒内复雾，三月仍选中。再快速划入划出一次，不应卡在清晰态或误入章节。若用过键盘，先将焦点移出门心。
- [ ] **穿门**　重新悬停门心，保持指针不动按一次 `→`。画面和唯一亮印应一起切到四月，无三月残影。**单击门心一次**，应从门心向前推进，直接进入四月，无白屏、重复跳转或错月。把指针移到空白处，按一次 `Esc`，应回到四月胶片，门内复雾。
- [ ] **常驻时间轴与零跳动**　在总览与任意月份之间切换、点左下「总览」芯片返回或切换完整/简版模式时，顶栏与底部胶片时间轴保持同位置零跳动。若大窗下门心无法进入，先核对 EXE 摘要，旧版标「待换包」，新版标「阻塞」。

在支持视图转场的 WebView2、宽度大于 900 CSS 像素且动效开启时核对穿门动画。减少动效时渐清、复雾和切页应直接完成。窄窗或不支持视图转场时可退回胶片过渡。记录实际条件，不改机器设置，未看到的动效另列待验。

### 2–4 分钟 · 2　月报与画面

- [ ] 从「年度足迹」点《潮汐之外》进入八月。应有 9 款、86 小时，主角 38 小时、16 项成就。换主题看三月、十月、十一月、十二月，画面清晰且统计不变。「恢复本月默认」回到八月《五塔传声》。十月应有静音雨景视频与触点交锋，减少动效后保留静帧。十二月选一点钟海湾阳伞挞换景，确认统计保持，再恢复默认。
- [ ] 按 `M` 看简版、纯画面，按 `Esc` 退出纯画面。缩至 `960×600` 检查正文、底栏与字幕不重叠，再恢复窗口。翻到九月，应有 6 款、41 小时，《长风原野》19 小时、12 天，Switch 2 隐藏成就栏。
- [ ] 在十月点「水下拼刀」，核对拔刀、双刃相抵与红穗落水。开启触点音效后重播，再点「跳过」检查停声。按 F8 核对 `track` 和 `frame`。返回总览，检查本次验收副本的 `GOdyssey-Data/`，此时允许已有 `diagnostics/`，应无 `profiles/` 或数据库。

### 4–6 分钟 · 3　手填与还原

- [ ] 「我的报告 → 手动补录」按月填 `2026-03`，设备 PC、来源本地自填。《测试灯塔》勾「时长未知」后保存，足迹不能显示成零小时。再填《测试零点》明确 0 分钟，保留零值。
- [ ] 「备份与恢复 → 保存固定还原点 → 确认保存」。在「管理记录」把《测试灯塔》改为 90 分钟并保存。回到固定还原点，点「恢复 → 确认整库恢复」，应恢复未知。再点「回到恢复前 → 确认回到恢复前」，应找回 90 分钟。

- [ ] **R2 新入口**　在年度总览用「数据完整度」打开一个空白月份，核对补录月份后取消。打开「生涯编年史」查看已有作品。再用「分享我的年度回顾」裁剪月份或指标，检查预览。用合成记录试存和取消一次，再核对长图、离线 HTML、星盘 PNG、JSON 都能在本机打开。只使用合成资料，导出文件另存到独立测试目录。

### 6–8 分钟 · 4　两阶段导入

打开「平台与导入」后保持在离线导入方式。不要选择个人版官方直连，选择直连会检查 Windows 凭据保存状态。全程只用合成数据。

- [ ] Replay 版在空白验收副本中选取上方合成 MHTML。核对 2025 年 3 月的两款游戏、折叠提示和待补名项，放弃后再拖入。给无名项填一个合成标题，重新查重、确认合并，再选同一文件，应有两条已有、零新增。回到合并前的自动副本，核对记录已还原。

- [ ] 核对 Steam、PSN、Xbox、Switch / Switch 2 四个页签。选 Steam「免 Key 年度回顾」，先确认示例未填入。手填合成年份 `2026`、截止日 `2026-12-14`、占比 `2026-08: 60%` 和 `2026-12: 40%`，每月一行。点「生成内存预览」，只展示占比，不折成小时。点「放弃预览」，个人报告无新增 Steam 记录。
- [ ] Switch / Switch 2 填《测试果园》，选 Switch 2。精确分钟与单日记录留空，约数填「至少 50 小时」，活跃日填 `2026-09-03, 2026-09-05`。点「生成内存预览」，核对后点「确认写入本机档案」。九月只记活跃 2 天，不推算精确时长，无成就栏。

### 8–10 分钟 · 5　离线重开与隔离

- [ ] 关闭后断网重开同一验收副本，演示仍为 29 款、594 小时、177 项已知解锁。「我的报告」三月仍有 90 分钟，若第 4 步已提交，九月仍有 2 天足迹。切回演示，个人测试作品不得出现。
- [ ] 正常关闭，确认程序退出。该解压目录现已使用，仅留在测试机，不随记录回传。只交接下表中的非个人结论。

**可另行加验**　A1 用 `Tab` 聚焦门心后按 `Enter` 进入，检查回到对应胶片。连续回顾从一月到片尾，逐月查十二幅画面与缩略图。另用合成输入检查 PSN、Xbox 的预览与放弃，详见[四平台首验卡](platforms/FIRST_CHECK.md)。未实测的项目单独留空。

### R7 视频验收（全程用合成资料）

构建普通版后，可用 `pwsh -NoProfile -NonInteractive -File ./tools/check-quiet.ps1 -ReleaseUI -Movie` 读回 EXE 内嵌前端，通过模拟宿主保存视频，并用 ffprobe 和 FFmpeg 检查帧数、片长与画面。也可以对完整界面套件用 `-UI -Movie`。这些可选检查需要可用的 WebCodecs H.264 编码器，不会启动 EXE。

- [ ] 在开启 WebCodecs H.264 编码的 WebView2 里，点「30 秒回放 → 生成 MP4」。中途取消一次，确认没有空文件。再生成一次，核对月份和作品名授权状态。在系统保存窗口取消后，应仍可重新保存。
- [ ] 用播放器检查 720 × 1280 竖屏视频。片长 30 秒，静音，能拖动到最后一幕，最后 3 秒回到封面。勾选「精简动效」后仅切换画面。编码不可用的设备应能继续保存 HTML。
- [ ] 真实窗口、保存和系统工具只在获准的独立 Windows 环境验收。无头模拟无法确认目标机的编码支持情况。

### R6 补充验收（另计时，全程用合成资料）

- [ ] **最近导入**　用新的验收副本导入一批合成回顾月卡。核对回执中实际新增数和作品。先取消，核对数据没变，再确认整批撤回，检查能否重新导入。下一次保存手记或退出后，上一批撤回入口应失效。
- [ ] **私人回忆录**　补一条月手记和一份年度心选，分别用 Ctrl + S 和「保存手记」保存。修改后切换月份，检查「继续编辑」保留草稿，「保存并继续」写入原页再跳转。重新打开，在「手记目录」里按年份和关键词找回两页。关联一对已核实的合成作品，查看生涯编年史再解除。脱敏文件中不应出现手记内容。
- [ ] **窄窗和连续回顾**　点「添加」补录，月页从「更多」选择简版。切换每章时长、轻触唤回沉浸工具栏。轻量模式下无视频、声音和画面动效，退出时不自动发声。
- [ ] **十月声画**　在允许外放的独立测试机上按需戴耳机，主动打开触点音效。观察碰刃和落水，重播时不叠加第一刀，播放中关闭音效后画面继续。确认「减少动效」只显示静帧，切页和隐藏后声音停止。
- [ ] **精选导出**　用一至三个月分别导出竖版 PNG 和离线 HTML。核对默认隐名、预览与文件一致。断网打开回放，检查暂停、拖动与结束效果。只在本人授权的独立 Windows 环境使用系统保存窗口。
- [ ] **换机**　从已有四平台合成记录、手记和固定还原点的验收副本导出迁移文件。用另一份同版 ZIP 全新解压，首次启动前将文件复制进空的 `GOdyssey-Data`。先核对并取消，再确认接收。比对条数、已知零与未知值、手记及还原点，断网重开。保留两端目录与原文件，禁止用真实玩家资料验收。
- [ ] **拒绝覆盖**　在同一份合成副本上尝试再次导出，已有同名文件应得到提示，旧文件的 SHA-256 保持不变。再次启动已接收目录时应直接读取本地档案，不再次提示接收。

### 异机签收记录（每个 ZIP 独立填写）

| 项目 | 结果 |
| --- | --- |
| 日期、Windows 版本、WebView2 版本、窗口大小、缩放和动效 | 待填写 |
| README 对应的 ZIP 文件名、ZIP 与 EXE 各自的 SHA-256 | 待填写 |
| 原包与空目录检查、组装和解压两次 12 项体检 | 待填写 |
| 1　选月 / 渐清 / 移开复雾 / 换月 / 单击穿门 / Esc 返回 / 减少动效 | 逐项待验 |
| 2　八九月、主题与零建库 | 待验 |
| 3　未知、零值、还原与撤回、完整度、编年史及四种文件保存 | 待验 |
| 4　放弃与写入 | 待验 |
| 5　离线重开与隔离 | 待验 |
| 复现步骤、降级原因、待补验项与放行结论 | **未签收** |

---

## 四、应急回滚手册

### 1. 正式媒体清单与 2K 资产回滚（仅主工程）

发现素材错误先暂停移交，保留失败包的指纹与复现条件。仅由主工程确认回滚目标后，在开发机使用 [promote-2026.mjs](../tools/asset-pipeline/promote-2026.mjs)。`--rollback` 使用最近一次晋升前快照，指定旧快照时用 `--rollback --snapshot "<snapshotId>"`，两者择一。不得在测试机或玩家目录操作。

工具在恢复前校验快照内的清单、文件长度与 SHA-256。校验失败时停止，检查 `SNAPSHOT_INTEGRITY_FAILED`。恢复后复核清单、磁盘哈希和 `rollback-receipt.json`。若退回空正式清单，月景为矢量占位，不能按本轮 2K 资产签收。按第二节分配全新输出目录、重建、体检，更新 README 入口后再做第三节。

### 2. 本机手填库误恢复、异常或跨版升级回退（玩家机 / 测试机）

手填数据库的所有备份与恢复仅作用于当前档案的手填表（`manual.sqlite3`），**不会覆盖或清空已导入的四平台快照（`library.sqlite3` / `library_snapshot.json`）与内置合成演示**。完整槽位语义与命令行工具说明见 [`docs/backend/MANUAL_BACKUP.md`](backend/MANUAL_BACKUP.md)。

1. **误点整库恢复后的单步撤回（「回到恢复前」）**：
   - 每次执行整库恢复前，只要当前主库仍可读，宿主都会先将其自动保全到 `beforeRestore`（恢复前副本）槽位。
   - 打开 **「我的报告 → 备份与恢复」**，在「可用还原点」列表中核对 `恢复前副本` 的修订号与 UTC 时间，直接点击 **「回到恢复前」** → **「确认回到恢复前」** 即可撤回刚才的整库恢复（当前库会同时另存为 `beforeReturn` 避免提前覆盖）。
2. **批量误改或主库读取异常时的同目录副本回退**：
   - 宿主在每次手填提交成功后自动轮换 `autoA`、`autoB` 两份自动副本（按修订号与 UTC 修改时间识别新旧，不要按 A/B 字母猜先后），并保留用户主动保存的 `saved` 固定还原点。
   - 若主库损坏或读取失败，可直接从读取失败救援页点击 **「备份与恢复」** 选择最近一份通过校验的还原点执行 **「确认整库恢复」**；原损坏文件会以 `manual.damaged-*.sqlite3` 留在原档案目录供排查，不会被静默销毁。
3. **跨版本首次写入「时长未知」前的旧库独立副本回退**：
   - 档案首次写入 `minutes: null`（将手填库 `PRAGMA user_version` 从 `1` 升级至 `2`）前，宿主会在档案目录下自动保全一份不参与自动轮换的独立文件：`profiles\p-local\manual.before-v2\r<修订号>.godyssey-backup`（未加密，不会自动清除）。
   - 若需从该独立文件找回升级前内容，请先完全退出 `GOdyssey.exe`，使用与当前桌面版本配套的本机维护工具 `manual_backup.exe`（不随发行包分发）先预览核对、再恢复至空白新根目录（已升级的 v2 库不能交回旧版程序直接打开）：
     ```powershell
     $tool = '<配套新版 manual_backup.exe 完整路径>'
     $backup = '<本人已核对的独立备份完整路径，按原档案所在模式选择>'
     $targetRoot = '<全新空白恢复根目录，不能指向现有档案或交付目录>'
     $preview = & $tool $targetRoot local preview $backup | ConvertFrom-Json
     $preview | Select-Object primary, currentEntries, backupRevision, backupEntries, canUndo
     # 核对无误后显式确认恢复：
     & $tool $targetRoot local recover $backup $preview.version --confirm
     ```
