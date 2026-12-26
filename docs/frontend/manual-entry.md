# 手动补录 P0 · Windows 联调记录

2026-12-24。M2 已在同次编译的隔离宿主和前端中接通[两端字段约定](../backend/manual-ipc.md)，按[共同验收用例](../contracts/manual-entry-p0.md)验证。所有记录均为虚构样本。

## 使用与验收入口

| 入口 | 用途与保存范围 |
| --- | --- |
| [Windows 隔离程序](../../app/src-tauri/target/debug/examples/isolated.exe) | M2 本机自测入口。只用虚构记录。直接打开会保留程序旁的 `isolated-test-data`，不解析用户档案目录。自动化在另建的临时副本运行 |
| [隔离交互预览](../../app/.checks/manual/index.html) | 用浏览器试填虚构记录。内存适配器模拟请求，刷新清空，未接入 IPC |
| [普通浏览器预览](../../app/preview/index.html) | 仅看八、九月合成演示 |
| [桌面验收脚本](../../app/scripts/check-desktop.ps1) | 带 `-Unknown`、`-Migration`、`-Manual` 或 `-Archive` 时使用独立程序、真实 WebView2、Tauri、SQLite 和临时目录，退出清理临时档案 |

从总览打开「我的报告」后选「手动补录」，或从月页打开「查看全部」再选「手动补录」。月页会预填当前年月。可以新建作品，也可以在「关联作品」中明确选择已有条目。设备、来源是普通文字，无需账号，输入任何名称均不触发扫描、自动导入或联网。

按日或按月只记得玩过时，勾选「时长未知」。按日保留这一天，按月可不填天数。以后从「管理记录」选「编辑」，取消勾选后填写小时或分钟。已知零时长请明确填 0。「仅累计」必须填写数值。

「管理记录」可查看自述状态与备注、修改、删除、核对和撤销上次手填。状态不生成成就，备注仅在编辑和管理详情中出现。遇到重叠时，用户可返回修改，或按后端允许的选项确认互不重叠、累计包含明细或仅备查。后续出现新的平台证据时，可从「待核对」打开原记录，检查对应的作品和来源后再确认。

「我的报告」和「管理记录」都有[备份与恢复](manual-backup.md)。可检查自动副本、固定或更新一个还原点、整库恢复并回到恢复前。主库丢失、损坏或落后时从读取失败页进入。备份未加密且与主库位于同一目录。独立文件导出导入见[本机维护说明](../backend/MANUAL_BACKUP.md)。

## 统计与交互

- [时间与表单](../../app/src/manual/model.ts)按照本地日历接受日期，小时和分钟换算为整数分钟。未勾选时拦截两个空框，勾选后按日或按月始终发送 `minutes: null`，不提交隐藏数值。切到仅累计时清除未知选择及被隐藏的输入。月天数选填，填写时从 1 到当月天数，只有显式 0 分钟也允许 0 天。
- [报告](../../app/src/manual/report.ts)只计入 `counting=include`。日、月进入对应年月，年份可切换。仅累计只进生涯，生涯对手填只计入 `includeLifetime=true`。同名不会自动合并，按 `workId` 归并作品。来源名按大小写和空白归一，保留设备标签和各来源时长。多个不确定的月天数不能相加。
- 月度主角按整月正时长、可比较的占比、天数、解锁依次选择。没有可排名值时仅展示足迹。缺失时长隐藏，明确零值保留，覆盖不全时只显示已知时长小计。舞台不影响统计或故事。详见[个人月报](monthly-evidence.md)。
- [视图与表单](../../app/src/manual/personal.tsx)复用[总览和动效](../../app/src/book.tsx)。表单用原生对话框，Tab 在弹窗内移动，Esc 关闭，输入期间不翻月。退出个人报告会卸载表单和列表，迟到结果不能写回演示。

## 宿主交接

[普通入口](../../app/src-tauri/src/main.rs)使用 Windows 本地应用数据目录下的 `GOdyssey` 子目录和固定别名 `local`。前端不能传目录、别名、账号或 SQL。使用后端的 `DesktopHost::install` 注册命令，[应用权限](../../app/src-tauri/permissions/reports.toml)仅开放 `read_demo`、`manual_list`、`manual_apply`、`read_library`、`manual_backup_status`、`manual_backup` 和 `manual_restore`。只允许随包主窗口。演示不调用个人命令。

[宿主](../../app/src-tauri/src/host.rs)使用 `configure_manual` 预置目标。首次 `manual_list` 才打开档案。再向 `read_library` 读取本机已确认版本。没有关联作品时仍需保留平台级时间占比。提交参数直接放在顶层，确认重叠沿用原请求 ID、版本和令牌。响应不确定时可原样重试，遇到版本变化会重新读取并提示复核。前端不另行存盘，也不记录请求内容。

[后端服务](../../backend/desktop/src/manual.rs)按[手填协议](../backend/manual-ipc.md)惰性加载同目录已有的平台库。列表或提交返回 `unavailable` 时撤下原有内容，提供独立的状态查询与恢复入口。按[备份协议](../backend/manual-backup-ipc.md)，恢复后重新读取列表及需要的平台数据。版本变化和备份应答不明确时需要用户重新核对，不自动重试保存还原点或恢复。

## 本机验证

这里的 Windows 窗口实测对应 M2 及迁移联调版本。[T2 月景](topics.md)只重编隔离程序并执行无头与模拟宿主检查，尚未复验原生窗口。

| 验证方式 | 实测结果 |
| --- | --- |
| WebView2 普通 EXE（12 月 23 日旧版结果） | 八九月 127 小时，主角分别 38 小时和 19 小时，9 月没有成就栏。返回总览切换典藏仍选中 9 月 |
| [M2 隔离实测](../../app/scripts/check-unknown.ps1) | 8 月勾选未知，0 天被拦截，留空保存。固定还原点后补 90 分钟，重启、撤销、再重启，仍只记足迹。同月重复项核对，改成 0 分钟留作备查。固定恢复、再启动、回到恢复前通过。个人月页 9 月 135 分钟与 8 月仅足迹往返后仍各自独立。切回演示保持 127 小时 |
| [M1 与 M2 跨版本实测](../../app/scripts/check-unknown.ps1) | 用 v1 整数月记录 135 分钟设固定点，编辑为仅足迹后主库升级至 v2，再补 90 分钟。恢复固定点、回到恢复前、撤销各重启一次，依次为 135 分钟、90 分钟、仅足迹。主库仍为 v2，固定点与升级前独立副本均保持 v1 且文件摘要不变。加入 3 小时的同名合成平台记录后再恢复，135 分钟待核对，报告仅计 3 小时。切回演示仍为 127 小时 |
| WebView2 隔离程序 | 8 月游戏列表预填月份，PC、自定义甲、2 小时 15 分。关闭并重新启动进程后仍为 135 分钟。编辑为 90 分钟，删除后撤销恢复 90 分钟。重复项仅备查，报告保持 90 分钟 |
| WebView2 与本地合成平台快照 | 注入 3 小时证据后，原手填暂缓计入。用户关联并确认后为 1 款、2 来源、270 分钟。换成 4 小时证据后再次待核对，未丢失原 90 分钟，确认后合计 330 分钟。切回演示仍为 127 小时 |
| Tauri 模拟运行时与真实临时库 | 2 项宿主测试通过。验证主窗口来源和拒绝额外参数，演示不建库，同一请求提交两次仍为一条记录 |
| TypeScript 与离线 Edge | 类型检查与全应用 62 项单测通过。键盘切换未知、核对返回焦点、闰日仅足迹、切换月份、明确零分钟和累计不接受未知均已在浏览器内验证。隔离适配器验证闰日、跨年、仅累计、累计包含明细、仅备查、模拟丢响应重试、版本过期、迟到响应、文本转义与统计溢出后的管理入口 |
| [备份与恢复专项](manual-backup.md) | 11 组合成元数据和 36 个可选位置通过离线交互检查。实机验证固定、替换、恢复、重启、回退、取消、版本拒绝、主库异常、空库及平台待核对 |
| 构建与日志 | [构建器](../../app/scripts/build.mjs)检查依赖图、素材哈希和白名单。[产物检查](../../app/scripts/check-outputs.mjs)核对两个前端目录各 20 个文件及普通 EXE 的测试标记。应用侧未打印表单或请求，测试脚本只输出断言状态，不输出备注和令牌 |

本次 M2 本机窗口截图见[仅记足迹](../../app/.checks/unknown-form.png)、[八月章节](../../app/.checks/unknown-month.png)、[补填后](../../app/.checks/unknown-edited.png)、[重复核对](../../app/.checks/unknown-overlap.png)及[个人切月](../../app/.checks/unknown-switch.png)。

本机桌面截图见[填表](../../app/.checks/native-entry.png)、[首次生成](../../app/.checks/native-created.png)、[撤销恢复](../../app/.checks/native-restored.png)、[重复核对](../../app/.checks/native-conflict.png)、[平台核对](../../app/.checks/native-link-confirm.png)、[月度主角](../../app/.checks/native-linked.png)、[分来源明细](../../app/.checks/native-sources.png)和[刷新待核对](../../app/.checks/native-refresh.png)。[生涯预览](../../app/.checks/screens/manual-career.png)来自浏览器内存适配器。截图和生成物均保留在本机忽略目录。

## 离线复跑

首次准备依赖见[前端说明](README.md)。以下从项目根目录执行，要求本机已有 Edge、WebView2 与工程依赖。

```powershell
Set-Location -LiteralPath .\app
npm test
npm run test:ui
npm run test:manual
npm run test:backup
node scripts/check-monthly.mjs
cargo build --offline --locked --manifest-path src-tauri/Cargo.toml --example isolated
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml
```

下列原生回归仅在[允许的独立系统会话或前台测试时段](README.md#静默验收)内逐项执行。它们可能显示真实窗口，默认以退出码 2 拒绝。上面的隔离构建命令本身不启动窗口。

```powershell
powershell.exe -NoProfile -NonInteractive -File .\scripts\check-desktop.ps1 -Unknown
powershell.exe -NoProfile -NonInteractive -File .\scripts\check-desktop.ps1 -Migration
powershell.exe -NoProfile -NonInteractive -File .\scripts\check-desktop.ps1 -Manual
powershell.exe -NoProfile -NonInteractive -File .\scripts\check-desktop.ps1 -Archive
```

M2 不替换用户的普通 EXE。请勿用旧宿主、旧维护工具打开已升级的库。有普通 EXE 时，可另行运行 `npm run test:outputs` 核查测试标记，这一项只检查内容隔离。

[隔离程序](../../app/src-tauri/examples/isolated.rs)与普通 EXE 共用同一宿主、权限及前端源码。脚本把它复制到 `app/.checks/isolated-<随机值>/`，只读写副本旁的测试档案。平台刷新由测试程序在窗口关闭期间写入合成的本机确认版，再重启验证。没有调用真实平台、模拟账号登录或测试在线同步。未制作安装包，未做签名或干净机器验收。
