# 手填记录的备份与恢复

2026-12-23 · Windows 本机联调。打开[普通桌面程序](../../app/src-tauri/target/debug/godyssey-demo.exe)，选 **我的报告 → 备份与恢复**。在个人月页和「管理记录」中也可以进入。若列表读取失败，页面会直接提供「备份与恢复」和「重新读取」。无需绑定账号。

**恢复会替换当前档案的全部手填记录**，包括备注、作品关联与单步撤销历史。平台快照和演示不变。刚误删一条时，可先用「撤销上次手填」。准备集中调整时，建议先保存固定还原点。

## 如何核对

1. 查看主库和自动备份状态。总条数包括待核对和仅备查记录。未建立、丢失或损坏时显示「条数未知」。已建立的空库明确显示 0 条。
2. 选「保存固定还原点」并确认。每档一份，后续自动轮换不动它。已有固定副本时，先对照旧副本再选「确认替换」。空库也能保存，确认前会提示将变为空副本。
3. 需要恢复时，按来源、修订号、条数和 UTC 修改时间核对可用副本。自动副本 A、B 轮换使用，列表把修订较高的一份排在另一份之前。选择「恢复」后先比较当前库与所选副本，确认范围后再点「确认整库恢复」。默认焦点在「取消」，Esc 退回所选行。选中 0 条副本会清空当前手填列表。
4. 恢复完成后查看个人报告和「管理记录」中的待核对项。「回到恢复前」使用最近一次成功保留的恢复前副本。回退前的可读内容另存为「回退前副本」。两种切换都需要重新确认。主库损坏或丢失时无法保全本次操作前的内容，此时仍存在的恢复前副本可能来自更早的操作。

| 状态 | 操作边界 |
| --- | --- |
| 主库正常，单个副本无法使用 | 仍可补录。未通过校验的副本会保留，不能选择。损坏的固定副本不能覆盖 |
| 自动副本落后或不可用 | 成功提交的记录仍有效。可核对其他可用副本，健康主库可另存固定还原点 |
| 主库待核对、损坏或丢失 | 撤下旧报告、旧表单和确认票据，停止补录及覆盖固定副本。单独读取可用还原点 |
| 版本已变化、还原点消失或应答不明 | 取消原确认，单独刷新状态。先核对新状态及记录，再重新选择和确认。不会自动重放写入 |
| 无可用副本或状态查询失败 | 保留原件，提供刷新和重新读取。不会自动新建空库替换、显示旧报告或切换为演示 |

**同目录副本包含备注且未加密**，不能防止整盘或整个目录丢失。桌面界面只操作五个固定位置。独立文件导入导出见[后端维护工具说明](../backend/MANUAL_BACKUP.md)，该工具不随应用打包。只读声画试演和普通浏览器预览均无个人档案权限。

## 宿主与界面

- [宿主](../../app/src-tauri/src/host.rs)沿用 `DesktopHost::install`，不另装命令处理器。仅在[普通窗口权限](../../app/src-tauri/permissions/reports.toml)加入 `manual_backup_status`、`manual_backup`、`manual_restore`。[试演窗口](../../app/src-tauri/permissions/showcase.toml)只允许 `read_demo`。两者都限制为随包 `main`。
- [桌面调用](../../app/src/desktop.tsx)与[状态校验](../../app/src/manual/archive.ts)按[后端协议](../backend/manual-backup-ipc.md)区分 `ArchiveStatus.version` 和 `ManualList.version`。保存只传 `expectedVersion`。恢复还要传已核验的 `slot` 和明确的 `confirm: true`。固定副本的修订号和条数需与确认页吻合。恢复应返回新版本，主库条数要与所选副本吻合。任一项不符会重新核对状态。无目录、文件、SQL 或档案选择参数。核对页仅显示元数据。
- [个人报告](../../app/src/manual/personal.tsx)在列表读取和提交后独立查询自动副本健康度。即使管理页已打开，遇到 `unavailable` 也撤下旧内容。[确认页](../../app/src/manual/archive-view.tsx)在写入中禁止重复提交。恢复成功会丢弃先前表单、票据、列表和报告，忽略迟到响应。先读 `manual_list`，出现平台作品时再读 `read_library` 并重新派生统计，最后更新副本状态。重读失败时分别说明恢复结果和读取失败。

## 本机结果

以下只用虚构记录及独立临时档案。普通 EXE 只验证演示。写入和故障演练使用与普通 EXE 共用前端、权限与宿主的[隔离程序](../../app/src-tauri/examples/isolated.rs)。[Windows 脚本](../../app/scripts/check-backup.ps1)实际操作 Tauri 2、WebView2 和 SQLite，重启使用同一个临时档案。脚本只在退出后清理自身随机测试目录，窗口截图保留在本机忽略目录。离屏取证时单独启用软件合成，避免截图漏掉对话框图层。

| 验证 | 实测结果 |
| --- | --- |
| [管理入口](../../app/.checks/archive-manage.png)、[还原点列表](../../app/.checks/archive-points.png)与[整库确认](../../app/.checks/archive-confirm.png) | 固定 135 分钟后编辑为 90 分钟。取消替换未改变固定文件，取消恢复未改变主库。恢复后为 135 分钟，原备注随之恢复 |
| [版本过期](../../app/.checks/archive-stale.png) | 确认打开时，在合成档案中放入同实例的另一份有效副本。原确认被拒绝，主库摘要未变。重新选择后才恢复 |
| [回到恢复前](../../app/.checks/archive-return.png)和[回退后状态](../../app/.checks/archive-returned.png) | 重启仍为 135 分钟，回到恢复前再重启仍为 90 分钟，保留回退前副本 |
| [旧连接](../../app/.checks/archive-behind.png) | 编辑期间放回更新的合成副本。旧连接提交被拒，主库摘要未变，旧列表和表单撤下。选较新自动副本恢复成功 |
| [损坏](../../app/.checks/archive-damaged-points.png)、[丢失](../../app/.checks/archive-missing.png)与[可用副本](../../app/.checks/archive-missing-points.png) | 两种情况下都能独立查状态并找回固定的 135 分钟。损坏原件被隔离。单独损坏自动副本 A 时该副本不可选，主库仍可由 90 分钟修改为 91 分钟，损坏副本摘要未变 |
| [平台核对](../../app/.checks/archive-platform-review.png)和[零条警告](../../app/.checks/archive-empty-confirm.png) | 恢复后重新读取本机合成快照。重叠的 135 分钟待核对，仅计平台 3 小时。删除后以 0 条替换固定副本，仍可撤销删除。恢复空库后手填 0 条，平台 3 小时保留。回退后 1 条待核对。切回演示仅见八九月 127 小时小计 |

[离线 Edge 验收](../../app/scripts/check-backup.mjs)使用测试适配器，按场景注入[11 组后端合成元数据](../backend/manual-backup-fixtures.json)，逐一打开并取消 36 个可选位置。覆盖两套主题、四档窗口、键盘焦点、旧连接、迟到响应、状态或重读失败、应答丢失和版本冲突。外部请求及未捕获错误均为 0。可看[小窗口](../../app/.checks/backup/confirm-320.png)与[测试摘要](../../app/.checks/backup/results.json)。这些故障注入属于模拟。样本和适配器不进入应用。

[前端单测](../../app/tests/archive.test.ts)含 7 项备份专项，全部前端测试共 44 项。对 11 组样本各检查固定保存、五个位置及五个过期确认，合计 121 种选择。内存中截获 43 次预期命令，其余 78 次在调用前被拒绝。Tauri 模拟运行时加载实际配置与真实临时库，普通宿主 2 项通过，试演目标 3 项通过，其中 2 项为共享宿主回归。验证权限、未绑定、来源、额外字段、非法槽位、缺少确认、过期确认和演示隔离。[产物检查](../../app/scripts/check-outputs.mjs)另核对 Tauri 解析后的 7 条与 1 条权限。未读写真实个人档案，未登录或联网同步，未做另一台机器、安装包和签名验收。

[入口](../../app/src/app.tsx)由普通桌面版和测试页单独传入个人界面。用 esbuild 的依赖图核对，普通浏览器预览和声画试演的两个入口均未加载 `src/manual/` 下的运行模块。已有声画试演 EXE 保持原文件，并单独复跑只读演示、连续回顾、声画和返回九月。

## 离线复跑

依赖已按[前端说明](README.md)准备后，从项目根目录运行。Windows UI 自动化使用同一测试 WebView2 配置，各个桌面脚本顺序执行。`test:backup:desktop` 会重新构建普通程序及隔离程序。试演权限测试需要本机审阅素材，只准备测试前端即可，无需覆盖已有体验 EXE。

```powershell
Set-Location -LiteralPath .\app
npm test
npm run test:backup
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml
node scripts/build-experience.mjs native
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml --features local-experience --example experience
npm run preview
npm run test:outputs
```

`npm run test:backup:desktop` 和 `powershell.exe -NoProfile -NonInteractive -File .\scripts\check-desktop.ps1 -Archive` 都涉及原生窗口，须遵守[静默验收约定](README.md#静默验收)。后者使用已构建的最新隔离程序。缺少会话声明时脚本以退出码 2 拒绝，日常用 `npm run test:backup`。其余演示和补录回归见[手动补录记录](manual-entry.md)。
