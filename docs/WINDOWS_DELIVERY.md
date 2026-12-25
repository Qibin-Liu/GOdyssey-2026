# GOdyssey v2 Windows 便携包交付、异机双击验收与回滚手册

2026-12-25 · 适用资产基线 [`manifests/assets.json`](../manifests/assets.json)（`releaseId: 2026-9ae071efa3f4`，31 项正式资产，`16.80 MiB / 150 MiB`）

本手册面向跨年前 Windows 候选包构建、12 项净机白名单离线体检、另一台纯净 Windows 10/11 电脑的 10 分钟物理双击验收，以及正式媒体与本机手填库的应急回滚。面向终端玩家的 3 分钟开箱说明见 [`docs/PLAYER_QUICKSTART.md`](PLAYER_QUICKSTART.md)，2027 全年动态视频与环境音乐扩充预算见 [`docs/creative/2027-motion-audio-roadmap.md`](creative/2027-motion-audio-roadmap.md)。

> **验收红线与不打扰用机原则**
> - 开发机日常复核全程走后台静默命令（[`./tools/check-quiet.ps1`](../tools/check-quiet.ps1) 与离线打包体检脚本），不主动弹出原生窗口、不抢焦点、不外放、不读取私人档案或真实凭据。
> - **另一台无 Node.js / Rust / Python / 开发者 Key 的纯净 Windows 10/11 电脑物理双击实测，是发行前不可替代的最终签收项；未在异机实跑并填妥签收记录前，绝不标为已完成或对外发布。**

---

## 一、Windows 交付架构与运行机制

### 1. 单文件内嵌 44 项前端资源的 `GOdyssey.exe`

- **单一可执行文件交付**：桌面主程序基于 Tauri 2 + Rust + WebView2 构建（配置见 [`app/src-tauri/tauri.conf.json`](../app/src-tauri/tauri.conf.json)），编译时将 `app/dist` 产出的 **44 个白名单前端文件**完整内嵌进单文件 `GOdyssey.exe`，运行期无需携带 `node_modules/`、外部静态资源目录、本地 HTTP 开发服务器或创作工具依赖。
- **44 项内嵌白名单组成**（由 [`app/scripts/build.mjs`](../app/scripts/build.mjs) 与 [`app/scripts/release-media.mjs`](../app/scripts/release-media.mjs) 强校验 SHA-256）：
  - 入口与样式脚本 **3 项**：`index.html`、`app.js`、`app.css`（构建器强制断言桌面包依赖图不含浏览器内联演示快照、不含 `tests/` 夹具、不含 `src/review/` 试演模块）。
  - 演示画作与字体许可 **17 项**：[`app/demo-art.json`](../app/demo-art.json) 登记的 4 幅 WebP 主图、10 幅 320px 缩略图、2 款 WOFF2 离线字体及 `OFL.txt`。
  - 2026 全年获批月景 **24 项**：从 [`manifests/assets.json`](../manifests/assets.json) 提取的 12 幅 `2560×1440` 无 EXIF/XMP 元数据 WebP 背景静帧（`media/topic-<topicId>.webp`）与 12 幅 `384×216` WebP 胶片缩略图（`media/topic-<topicId>-thumb.webp`）。
- **跨年前声画分工与窗口权限边界**：
  - 普通桌面版 `GOdyssey.exe` 与离线只读网页预览 [`app/preview/index.html`](../app/preview/index.html) **默认静音启动**（零自动外放、未开启前零 `AudioContext` 实例）；进入月页后用户可按需点击右上角「开启触点音效」启用 12 章 0-MB 程序化双声道微拟音（切章或切后台 `30ms` 平滑淡出），月度环境 BGM 跨年前保持静音；十月《比雨快一刀》`v07` 清锋的 8 秒静音循环视频与五条 `48 kHz` 双声道 OGG 多轨拼刀声画保留在本机独立体验程序 `GOdyssey-Experience.exe`（见[声画体验说明](frontend/experience.md)）。**`GOdyssey-Experience.exe` 与本机维护工具 `manual_backup.exe` 均不得混入普通发行包。**
  - 主窗口仅允许随包来源 `http://tauri.localhost/` 与 `http://tauri.localhost/index.html`，禁用 DevTools、拖拽接管与打开新窗口，仅开放 [`app/src-tauri/permissions/reports.toml`](../app/src-tauri/permissions/reports.toml) 中的 **11 条本机白名单命令**（`read_demo`、`read_library`、`manual_list`、`manual_apply`、`manual_backup_status`、`manual_backup`、`manual_restore`、`platform_status`、`platform_steam_key`、`platform_preview`、`platform_apply`）。

### 2. 数据目录双模式：标准 `%LOCALAPPDATA%\GOdyssey` vs 同目录 `GOdyssey-Data/` 便携模式

| 运行模式 | 触发条件 | 个人档案与快照实际落盘路径 | 适用场景与隔离特性 |
| --- | --- | --- | --- |
| **标准本机模式**（默认） | `GOdyssey.exe` 同级目录**不存在** `GOdyssey-Data/` 文件夹 | `%LOCALAPPDATA%\GOdyssey\profiles\p-local\` | 日常个人电脑固定使用。即使将 `GOdyssey.exe` 单独拷给朋友，也不会把本机 SQLite 个人档案一并带出。 |
| **便携随身模式** | 启动前在 `GOdyssey.exe` 同级目录新建 `GOdyssey-Data/` 文件夹 | `<EXE所在目录>\GOdyssey-Data\profiles\p-local\` | U 盘随身携带、跨机个人自用或纯净测试机隔离验收。验收结束后删除 `GOdyssey-Data/` 即可彻底清空本轮个人测试痕迹。 |

- **惰性零建库**　两种模式下，浏览合成演示、切换 A1/A2 总览或翻看十二章都只需 `read_demo`，**不会提前创建 `profiles/p-local/`、`manual.sqlite3` 或 `library.sqlite3`**。仅在用户主动提交手填记录或确认写入平台预览后才按需建库。
- **凭据不随便携目录拷走**：个人版在「我的报告 → 平台与导入」中若勾选保存官方 32 位 Steam Web API Key，密钥仅写入当前 Windows 登录账户的系统凭据管理器（WinRT `Windows.Security.Credentials.PasswordVault`，资源名 `GOdyssey.SteamWebApiKey`），**绝不写入 `%LOCALAPPDATA%\GOdyssey` 或 `GOdyssey-Data/` 下的任何文件**。在他人电脑或免 Key 便携场景下，请使用 Steam「免 Key 年度回顾（便携通用）」或其他本机离线导入渠道。

### 3. WebView2 Evergreen 运行时离线预检机制

- **离线预检原理**：Windows 11 全系与常规更新的 Windows 10 均已内置 Microsoft Edge WebView2 Evergreen Runtime。`GOdyssey.exe` 在初始化 Tauri 窗口前执行纯本机离线预检，依次核查系统级（`HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}` 及对应 64 位项）或当前用户级（`HKCU\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`）的 `pv` 版本号有效且非 `0.0.0.0`。
- **缺失时的无打扰降级**：若目标机器为移除了 WebView2 的极端精简版系统，程序不会静默闪退，也不会弹窗抢占桌面焦点，而是在可执行文件同级目录（或有效数据目录）生成离线中文诊断文件 `GOdyssey-WebView2-缺失说明.txt`，指引用户安装微软官方 Microsoft Edge WebView2 Evergreen Runtime（x64 常青版运行时），并以返回码 `3` 安全退出。预检全程不联网自动下载安装器、不改写注册表、不创建空个人档案目录。

---

## 二、候选包一键构建与 12 项净机白名单体检

在开发机工程根目录（`D:\GOdyssey`）使用 **PowerShell 7.5+** 离线执行以下步骤。全程后台运行，不启动桌面 GUI。

### 1. 打包前后台静默全量回归

```powershell
git status --short --branch
git lfs status
./tools/check-quiet.ps1 -Backend -UI
```

确认契约、平台合成与导入契约、TypeScript 类型与前端单测（含 32 组对抗证据与时区边界向量）、Rust 工作区测试，以及 **7 套**断网无头静音 Edge 回归（演示、手填、月报、备份、12 个月景与 72 组触点布局、四平台离线 `.html`/`.xlsx`/批量粘贴预览导入、全站 WCAG 2.2 AA 对比度与 ARIA 无障碍巡检）全部通过。

### 2. 一键构建并归集 Windows 候选包

运行 `./tools/stage-windows-release.ps1` 构建 44 项白名单前端与 Release 版 `GOdyssey.exe`，归集至干净候选目录并自动触发白名单体检：

```powershell
# 每次使用新的空目录，保留交付过的程序和用过的档案
pwsh -NoProfile -File ./tools/stage-windows-release.ps1 -OutDir ./app/.checks/Yearbook-Rebuild -PortableDataFolder
```

**可选的发行版前端检查**　在同一份源码上完成 Release 构建后，可运行下面的命令。全程断网、静音，无原生窗口。自动回顾按真实时间播放，单是十二章就需要约 108 秒。

```powershell
./tools/check-quiet.ps1 -ReleaseUI
Get-FileHash -Algorithm SHA256 -LiteralPath ./app/.checks/Yearbook-Rebuild/GOdyssey.exe
```

- [检查脚本](../app/scripts/check-release-ui.mjs)用临时目录重新构建桌面前端，核对 Cargo 输出 `app/src-tauri/target/release/godyssey-demo.exe` 内的 44 个资源键、文件内容与全年合成快照。需要把输出的 EXE 哈希与要交付的文件比对，尤其是手动指定 `-ExeSource` 或复用旧目录时。双月版、内容过期或缺件会在加载页面前被拒绝。
- 脚本只把与白名单匹配的字节交给无头 Edge。沿用随包页面的来源与内容安全策略，在内存里模拟四条只读命令，核对 12 幅 2K 月景、快速翻月、返回位置、两种档案的相互隔离，以及最小窗口从一月到片尾的自动播放。
- 这项检查依赖当前不压缩前端资源的构建配置及 Tauri 对 HTML 的序列化方式。打包方式变更后应复核比对规则。实机 WebView2 加载、本机 IPC 和跨机双击仍按下文单独验收。

> **防污染提醒**：切勿在待发行的候选包目录内直接双击试跑并写入「我的报告」，以免在候选包内生成 `GOdyssey-Data/`、`profiles/` 或 `*.sqlite3*` 导致净机体检拦截。本机冒烟请将候选包复制到 `%TEMP%` 下的独立临时目录进行。

### 3. 执行 12 项净机白名单离线体检

移交压缩或拷入 U 盘前，对候选包目录显式执行 [`./tools/check-release-bundle.ps1`](../tools/check-release-bundle.ps1)（可将报告输出至候选目录**外部**留档）：

```powershell
pwsh -NoProfile -File ./tools/check-release-bundle.ps1 `
  -BundleDir ./app/.checks/Yearbook-Rebuild `
  -MaxMediaBytes 157286400 `
  -MaxTotalBytes 262144000 `
  -ReportPath "$env:TEMP\godyssey-release-bundle-check.json"
```

（若 `./tools/stage-windows-release.ps1` 指定了自定义输出目录，请将 `-BundleDir` 替换为实际候选包路径；注意 `-ReportPath` 严禁指向被检候选包目录内部。）

**放行标准：12 项检查必须 `12/12 PASS`（退出码 `0`）**；任一项为 `FAIL`（退出码 `1`）或参数/路径异常（退出码 `2`）均禁止移交：

| 序号 | 检查 ID | 放行条件 |
| --- | --- | --- |
| 1 | `BUNDLE_NON_EMPTY` | 候选目录存在、非空，且无任何符号链接或目录联接（ReparsePoint）。 |
| 2 | `NO_SQLITE_OR_BACKUP` | 零 `*.sqlite3*`、`*.db`、`*.godyssey-backup*`、`.godyssey-*.part*` 及含 `SQLite format 3\0` 魔数头的文件。 |
| 3 | `NO_PLAYER_PROFILES` | 零 `profiles/`、`user-data/`、`local-tools/` 目录，且不含 `manual_backup.exe`、`GOdyssey-Experience.exe` 或玩家快照夹具。 |
| 4 | `NO_ENV_OR_KEY_FILES` | 零 `.env*`、私钥证书（`*.pem`、`*.key`、`*.pfx` 等）及 `credentials.*` / `secrets.*` / `tokens.*` / `cookies.*`。 |
| 5 | `NO_SUSPECTED_SECRETS` | 文本与 `.exe`/`.dll`（UTF-8 + UTF-16LE）中零私钥块、API Key、Steam Web API Key、PSN `npsso` 或 Bearer 令牌。 |
| 6 | `NO_GIT_LFS_POINTERS` | 零 `version https://git-lfs.github.com/spec/v1` 未拉取指针文件或可执行文件内嵌指针文本。 |
| 7 | `NO_RAW_OR_REVIEW_DIRS` | 零 `assets_raw/`、`assets_review/`、`.checks/`、`pipeline-check/` 目录或路径引用残留。 |
| 8 | `NO_REVIEW_MODULES` | 零 `src/review/`、`localReview`、`墨雨试演`、`B-plate.webp`、`rain-loop.mp4`、`fixture-only`、`__archiveHarness` 等试演/测试夹具标记。 |
| 9 | `WHITELIST_CLEANLINESS` | 零 `.git`、`node_modules`、`target`、`tools`、`tests` 目录，且所有文件均在净机白名单扩展名内（拒绝 `.pdb`、`.log`、`.ts`、`.rs`、`.ps1` 等）。 |
| 10 | `RELEASE_MANIFEST_INTEGRITY` | 若附带独立 `manifests/assets.json`，`schemaVersion === 1`、`scope === "release"`、`releaseEligible === true` 且全部稳定资产字节数与 SHA-256 自洽。 |
| 11 | `MEDIA_BUDGET` | 包内媒体体积 ≤ `150.00 MiB`（`157,286,400 B`；当前正式清单 31 项总计 `16.80 MiB`）。 |
| 12 | `TOTAL_BUDGET` | 候选包总体积 ≤ `250.00 MiB`（`262,144,000 B`）。 |

---

## 三、异机（纯净 Windows 10/11）10 分钟双击验收清单

### 测试机前置条件

1. **纯净环境**：另一台未安装 Node.js、Rust、Python、FFmpeg、Git / Git LFS，未配置任何开发环境变量或 Steam Web API Key 的普通 Windows 10（22H2 及以上）或 Windows 11 电脑。
2. **物理断网与便携隔离**：将通过 `12/12 PASS` 体检的候选包拷入目标机本地普通目录（如桌面 `GOdyssey-Verify\`），在 `GOdyssey.exe` 同级新建空文件夹 `GOdyssey-Data/`，并**断开 Wi-Fi 与有线网络**，全程离线验证。

### 10 分钟逐项双击核对步骤

#### 第 0–2 分钟 · 步骤 1：首次演示基准与惰性零建库

- [ ] 双击 `GOdyssey.exe`，无命令行黑框闪烁、无联网报错，直接打开 `1280×720` 主窗口进入年度总览（默认 A1 沉浸，按键盘 `1`、`2` 可在 A1 沉浸与 A2 典藏间切换）。
- [ ] 核对全年合成演示的 **29 款游戏、594 小时、177 项已知解锁**，Steam 219 小时、Switch 118 小时、PSN 140 小时、Xbox 117 小时。首次选中一月，十二张胶片都能到达。
- [ ] 选三月预览石门内的画面，进入三月再翻到十二月。按 Esc 返回后应选中十二月。打开「年度足迹」，从《潮汐之外》跳转到八月。系统开启减少动效时应即时切换。
- [ ] 点击进入 **8 月**：核对 **9 款、86 小时**，月度主角《潮汐之外》**38 小时、16 项成就**（5 月 6 日至 8 月 8 日重返间隔 94 天）。
- [ ] 翻到 **9 月**：核对 **6 款、41 小时**，月度主角《长风原野》**19 小时、游玩 12 天**，Switch 2 主角**隐藏成就栏**。
- [ ] 打开资源管理器查看 `GOdyssey-Data/`：确认仅浏览演示期间目录仍为空，未生成 `profiles/` 或任何 `.sqlite3` 文件。

#### 第 2–4 分钟 · 步骤 2：12 个月 2K 画卷、三母版与窄窗排版

- [ ] 在 8 月章节右上角点击当前主题按钮「五塔传声」，在面板中依次切换 2026 全年 12 个自然月 2K 画卷，确认实图清晰无破图、**默认静音启动无自动外放**（点击右上角「开启触点音效」可按需试听轻拟音，再点「关闭触点音效」立即恢复静音）：
  - **01 月《乐园照常营业》**（暗夜叠字 + 「松开气球」轻触点）；
  - **03 月《再贪一层》**（浅色画卷深墨配色 + 左上对齐避让左下五张底牌 + 点击「收起剑牌」无残边分层收牌并巡览五张底牌文案）；
  - **11 月《日落调频》**（左右分栏母版 + 切换 FM 89.4 / FM 96.8 / FM 104.2 三个电台频道，刻度指针移动且插画无全图色相偏色，右侧下方动态留出字幕坞）；
  - **12 月《十二声开饭》**（盘心枢纽展开盘沿十二道小食钟点回看）。
- [ ] 核对舞台与数据隔离：切换任意 Topic 前后，左侧《潮汐之外》、38 小时、16 项成就与故事文案逐字不变；点击「恢复本月默认」仅重置当前月份手选。
- [ ] 按 `M` 键依次切换「完整 → 简版 → 纯画面」（按 `Esc` 退出纯画面），并将窗口缩窄至最小尺寸 `960×600`（及最大化/高 DPI 缩放），确认文案、底栏与触点字幕均不压盖插画核心主体。

#### 第 4–6 分钟 · 步骤 3：手动补录「时长未知」与备份恢复回退

- [ ] 返回年度总览，点击 **「我的报告」** 进入本机个人视图（此时 `GOdyssey-Data/` 仍未强制写入记录），点击 **「手动补录」**。
- [ ] 按**月**新建一条 `2026-03` 虚构作品（如《测试灯塔》，设备 `PC`，来源 `本地自填`），勾选 **「时长未知（仅记本月足迹）」** 并保存：确认生成 2026 年 3 月章节，页面仅展示本月足迹而不显示 `0 小时`；再按月补录一条明确 `0` 分钟记录，确认明确零值正常保留显示。
- [ ] 点击顶栏 **「备份与恢复」** → 点击 **「保存固定还原点」** → **「确认保存」**，看到固定还原点建立成功提示后关闭对话框。
- [ ] 点击顶栏 **「管理记录」**，将《测试灯塔》编辑修改为 `90` 分钟并保存，确认 3 月月报更新为已知时长（1 小时 30 分钟）；顶栏出现「撤销上一步」按钮。
- [ ] 再次打开 **「备份与恢复」**，在可用还原点列表中找到刚才的固定还原点，点击 **「恢复」** → **「确认整库恢复」**，确认《测试灯塔》退回「时长未知」状态。
- [ ] 再次打开 **「备份与恢复」**，在可用还原点列表中点击 **「回到恢复前」** → **「确认回到恢复前」**，确认 `90` 分钟修改状态无损找回。

#### 第 6–8 分钟 · 步骤 4：四平台两阶段预览、放弃与确认入库

- [ ] 在「我的报告」顶栏点击 **「平台与导入」**，确认四个标签页显示为 `Steam`、`PSN`、`Xbox`、`Switch / Switch 2`。
- [ ] **演练放弃预览零写入**：在 `Steam` 页保持默认的「免 Key 年度回顾（便携通用）」，直接点击 **「生成内存预览」** 进入「核对平台预览差异」页，再点击 **「放弃预览」** 并关闭弹窗，确认个人报告没有新增任何 Steam 月份或占比记录。
- [ ] **演练确认入库与规则拦截**：再次打开 **「平台与导入」**，切换到 `Switch / Switch 2` 页，填写虚构作品名称 `测试果园`、设备选 `Switch 2`、精确累计分钟留空、官方约数提示填 `至少 50 小时`、活跃打卡日期填 `2026-09-03, 2026-09-05`，点击 **「生成内存预览」**；核对预览页提示「Nintendo 来源按契约隐藏且不写入系统成就」且未虚构秒数，点击 **「确认写入本机档案」**，确认 2026 年 9 月个人报告出现《测试果园》活跃 2 天足迹且无成就栏。
- [ ] （可选加验）在 `Xbox` 页填入虚构作品与解锁时刻留空的成就代号（模拟 Xbox 360 离线成就），点 **「生成内存预览」** 核对「有日期解锁 0 项 · 无时刻仅计生涯 1 项」后点 **「放弃预览」**；若携带了**脱敏合成** `.xlsx` 夹具（严禁在未授权测试机拷入玩家真实个人导出原件），可在 `PSN` 页选择该合成文件核对自动解析 `Gameplay Online` 并提示跳过 `Transaction Detail` / `Stars`。

#### 第 8–10 分钟 · 步骤 5：断网离线重开与演示隔离

- [ ] 保持物理断网，完全关闭 `GOdyssey.exe` 窗口并重新双击启动。
- [ ] 确认重启后默认仍展示 **29 款、594 小时**只读合成演示，个人补录的《测试灯塔》与《测试果园》未混入演示视图。
- [ ] 点击 **「我的报告」**，确认断网下秒开刚才保存的 `2026` 年与 `生涯` 范围数据（含 3 月 90 分钟手填与 9 月 Switch 2 活跃足迹）；点击右上角 **「切回演示」** 可随时返回合成演示。
- [ ] 关闭 `GOdyssey.exe`：检查系统托盘与任务管理器无驻留后台进程；若本轮为测试机验收，删除 `GOdyssey-Data/` 目录确认无残留个人档案。

### 异机物理双击终验签收表（实跑前请保持待签收）

| 核验项 | 实测记录（待真机实跑后如实填写） |
| --- | --- |
| 验收日期与签收人 | _待异机实跑签收_ |
| 目标机器 Windows 版本与系统架构 | _待填写（如 Windows 11 24H2 x64，确认无 Node / Rust / Python / Key）_ |
| 目标机器 WebView2 Evergreen 版本 | _待填写_ |
| 候选包 SHA-256 与 `check-release-bundle` 结果 | _待填写（须 `12/12 PASS`）_ |
| 步骤 1–5 实测结论与阻断项 | _待异机实跑后逐项勾选，未实跑前禁止填「通过」_ |

---

## 四、应急回滚手册

### 1. 正式媒体清单与 2K 资产一键回滚（开发机）

若打包复核或异机验收发现某幅正式 2K 媒体存在视觉瑕疵、需要退回上一版已批准清单或退回矢量占位状态，可在开发机工程根目录直接调用 [`tools/asset-pipeline/promote-2026.mjs`](../tools/asset-pipeline/promote-2026.mjs) 的原子回滚命令（快照默认保存在 `assets_review/pipeline-check/snapshots/`）：

```powershell
# 1. 一键回滚至 latest.json 指向的最近一次晋升前状态，并全量复验 SHA-256
node ./tools/asset-pipeline/promote-2026.mjs --rollback

# （可选）回滚至指定历史快照 ID
node ./tools/asset-pipeline/promote-2026.mjs --rollback --snapshot "<snapshotId>"

# 2. 重新构建前端与桌面候选包，并复跑静默检查与白名单体检
./tools/check-quiet.ps1 -UI
pwsh -NoProfile -File ./tools/stage-windows-release.ps1
```

- **回滚安全机制**：`--rollback` 执行前会先核对快照目录内备份清单与全部备份资产的字节数及 SHA-256（若备份损坏立即以 `SNAPSHOT_INTEGRITY_FAILED` 退出码 `2` 中止，绝不破坏当前工作区）；通过后依次原子恢复旧资产文件、原子恢复 [`manifests/assets.json`](../manifests/assets.json)、清理本次晋升新增的文件与空目录，最后再次全量复验磁盘哈希并在快照目录写入 `rollback-receipt.json`。
- **前端自动降级保护**：若回滚至晋升前的空正式清单（`assets: []`），重新构建后的桌面版与只读预览会自动退回 12 个自然月轻量矢量占位组件（`TopicPlaceholder`），不会影响任何玩家统计、手填记录或四平台快照读取。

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
     $backup = "$env:LOCALAPPDATA\GOdyssey\profiles\p-local\manual.before-v2\r3.godyssey-backup"
     $targetRoot = "$env:LOCALAPPDATA\GOdyssey-Recovered"
     $preview = & $tool $targetRoot local preview $backup | ConvertFrom-Json
     $preview | Select-Object primary, currentEntries, backupRevision, backupEntries, canUndo
     # 核对无误后显式确认恢复：
     & $tool $targetRoot local recover $backup $preview.version --confirm
     ```
