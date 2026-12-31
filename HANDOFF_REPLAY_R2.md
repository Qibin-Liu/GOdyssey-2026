# GOdyssey v2 · Replay R2 交接

2026-12-31 · GitHub 分支 `main` · 上一轮基线 `dd4c033` · 本轮程序与打包代码截至 `e443495`

[玩家速览](docs/PLAYER_QUICKSTART.md) · [Windows 签收清单](docs/WINDOWS_DELIVERY.md) · [网页部署与分享](docs/CLOUDFLARE_DEPLOY.md) · [前次交接和线上版本](HANDOFF_2026_12_31.md)

## 可以使用的内容

| 用途 | 状态 | 使用边界 |
| --- | --- | --- |
| Windows 离线个人报告 | 已生成两款 x64 候选包 | 普通版从全年合成演示开始。独立个人版直接进入「我的报告」，只认程序旁的档案。解压到新的可写目录，保留 DLL 和空的 `GOdyssey-Data`。 |
| 异机试用 | 待 Windows 10/11 原生签收 | 本轮在 Linux 交叉构建，未启动原生应用。尤其需要在隔离 Windows 上验证 WebView2、保存对话框、目录联接点、系统工具和断网重开。 |
| 分享程序或年报 | 空白 ZIP 和四种报告样例已核对 | 试用程序只发原始空白 ZIP 与校验值。分享年报先检查作品名、徽标和可见指标。用过的目录和备份可能包含私人内容。 |
| Cloudflare 双站 | R2 已离线验证，未重新部署 | 上一轮的线上 Version ID 只代表上次发布。本轮仅同步 GitHub 源码、测试和文档，未上传报告或发起真实平台账号请求。 |

## 这次改了什么

- **导入核对**　Steam 回顾按月核对展开范围。只有单份展开文件覆盖该月全部已见 AppID，才解除折叠提示。可取消或换文件，旧任务不能覆盖新选择。切到桌面直连后 AppID 可正常输入。Studio 离线导入不要求 Key，确认只更新当前页面。
- **四平台增量合并**　Studio 复用稳定的作品和版本标识，保留旧月份、已有关联与不相关平台。PSN 带时区的时间按上海日历归日，复核同日重复和冲突。手填和平台重叠在预览时列出。清空后上一轮的确认或手填请求不再生效。生涯累计、年度卡与约数保持独立。
- **数据完整度**　按年度查看十二个月、各来源和证据类型。已记录的月份可回看，缺月可直接打开补录。缺失时长、明确为零、仅占比、解锁与已知时长小计分开呈现。待核对冲突与缺名作品可从这里进入管理。
- **生涯编年史**　按实有记录定位最早月份、跨年作品与平台。只凭同名不合并，不把空档写成停玩。重逢天数需要同一来源、作品、设备及完整区间的日期证据。年度主角先看有依据的正时长，再看有游玩记录的月份数和已知解锁数，同分可切换。
- **回顾画面**　每月石印亮度按当年已确认游玩的作品数相对分档。胶片标出当月确认游玩作品最多的平台，并列或来源不明时保留中性色。稀疏报告只点亮实际有记录的月份。跨年切换使用四套循环色调与天气，减少动效时保持静态。未更换正式媒体。
- **公开范围**　桌面和 Studio 共用分享选择与统计。纯占比作品可单独隐藏，两个入口都沿用正在查看的年度。先裁去未选作品、平台、月份和指标，再重新计算。受裁剪影响的占比会一并隐藏。无法确认属于四个平台的自定义来源不会公开。星盘图样只依据公开内容。
- **本机核对 PSN**　在「平台与导入 → PSN」选「仅核对 Excel 表结构，不导入」。只在本机检查代号跨月复用、覆盖区间、时区、分版和年度／累计列的线索，不把原始行传给宿主。命令行的 `--structure-only --json` 只输出状态枚举和布尔值。未读取真实工作簿，仍需本人另行确认数据范围。见 [PSN 说明](docs/platforms/PSN.md#replay-r2-的本机核对)。

## 看一份合成示例

[个人总览](app/.checks/yearbook-samples/year.png) · [数据完整度](app/.checks/yearbook-samples/coverage.png) · [编年史](app/.checks/yearbook-samples/career.png) · [年度收藏墙](app/.checks/yearbook-samples/heroes.png) · [分享设置](app/.checks/yearbook-samples/share.png) · [手机布局](app/.checks/yearbook-samples/mobile-share.png)

同一份裁剪结果公开 5 个月、5 款作品，合计已知 39 小时 55 分，包含时长未知和明确为零的记录。四种文件使用相同的公开范围。

| 文件 | 特点 |
| --- | --- |
| [分享长图](app/.checks/yearbook-samples/2026-synthetic.poster.png) | 样例为 1080 × 3126。过长时会缩放或提示分月导出。 |
| [离线网页](app/.checks/yearbook-samples/2026-synthetic.html) | 单文件，可展开月份，无脚本或远端资源。 |
| [星盘纪念章](app/.checks/yearbook-samples/2026-synthetic.seal.png) | 1440 × 1440 透明 PNG。两份 PNG 均无文本和 EXIF 数据块。 |
| [脱敏 JSON](app/.checks/yearbook-samples/2026-synthetic.v1.json) | 可重建分享站，不能恢复个人档案。已有脱敏文件需要改变公开范围时，应从原报告重新选择。 |

上述样例和下方二进制文件位于本次工作区，均被 Git 忽略。重新生成示例可在 `app` 下运行 `node scripts/build.mjs manual-test` 和 `node scripts/check-chronicle.mjs --samples`。只用合成档案。

## Windows x64 文件指纹

| 文件 | 字节 | SHA-256 |
| --- | ---: | --- |
| [普通版 ZIP](app/.checks/GOdyssey-2026-Replay-R2.zip) | 42,735,724 | `c84a64a16faa8849d161e1d1ce0cd29f7283e371284abaff3e84fc420d5baefb` |
| [普通版 EXE](app/.checks/Play-Replay-R2/GOdyssey-2026-Replay-R2/GOdyssey.exe) | 55,904,256 | `2e6d233af58304cad07eaa833d07ac4a88066ee7ad0a73b95e716a679b0949d8` |
| [独立个人版 ZIP](app/.checks/GOdyssey-2026-Replay-R2-Personal.zip) | 42,724,767 | `68d6e71e88e640ba7205bf87273e334dcb0f3334ef557003a8126a31f4eee0d1` |
| [独立个人版 EXE](app/.checks/Play-Replay-R2-Personal/GOdyssey-2026-Replay-R2-Personal/GOdyssey.exe) | 55,839,232 | `5a3d6a319c5bd5b6d538c3d6ffb5a916bf3bd088ba8958eecec5f3b4184f28c4` |

两份 ZIP 各自只有一个顶层文件夹，内含 `GOdyssey.exe`、`WebView2Loader.dll`、`OFL.txt`、`README-WINDOWS.txt`、`SHA256SUMS.txt` 和空的 `GOdyssey-Data/`。两份 DLL 均为 160,880 字节，SHA-256 为 `86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5`。[下载两份 ZIP 的校验清单](app/.checks/GOdyssey-2026-Replay-R2-SHA256SUMS.txt)。

首次 MinGW 构建误带旧双月合成快照。现已隔离各入口，去除符号和本机编译路径。普通版仅含全年快照，个人版不含两种快照。两份程序各核对 82 个内嵌文件，沿用 [43 项正式媒体](manifests/assets.json)及 18 个 LFS 文件。组装和独立解压后，两个版本各通过 12 项目录体检，并复核了 ZIP 条目、CRC 和 SHA-256。

## 验收记录

- Linux 上使用 Node.js 24.22.3、PowerShell 7.7.1、Rust 1.100.1 和 MinGW-w64，Windows 目标为 `x86_64-pc-windows-gnu`。界面验收使用静音无头 Chromium，离线文件通过内存响应提供，未验证系统双击 HTML、微信转发或真机 Safari。
- 桌面 307 项、平台契约 49 项、诊断 3 项、PSN 命令行 5 项、打包 7 项通过。12 套界面检查完成，6 组视口下 12 个固定槽位最大位移 0 px，12 个画境共 864 次布局核对。
- Rust 工作区常规测试 350 项通过。另跑两项容量测试，覆盖 4,383 条按日补录及 2,000 款游戏、144 个月、6,000 条游玩记录和 24,000 条解锁。未运行覆盖文档样本的生成器。
- 合成宿主联调使用 Windows 目标的 Tauri 模拟运行时与临时 SQLite。通过预览、放弃、合并、重开、恢复及跨年核对。重开后仅导出 2025 年 12 月的 1,800 秒，未带入另一个年份或生涯累计。查看与导出没有额外的宿主请求。
- 普通版发行前端检查从 EXE 提取与本次构建匹配的资源，在无头浏览器中验证了全年石门、胶片、2K 月景、演示与个人页隔离。连续回顾实际用时 109.0 秒，抵达终章后返回仍选中十二月。没有启动原生应用。
- R2 两站各 100 个文件，网页 42 项测试通过。默认全年合成站点覆盖 3 次分段响应、模拟 Safari AAC 后备、清空与换用户，未出现 CSP 违规或外网请求。另用上方脱敏样例在独立目录重建，逐月核对作品与时长可见性，并逐字节比对静态站和预构建文件。
- 在 Wine 上加跑 Windows 目标测试，工作区 353 项通过、9 项失败，两个 Tauri 程序共 13 项通过、4 项失败。8 项涉及 Windows 系统路径、PowerShell 或系统 curl，另 5 项涉及目录联接点。独立探针确认当前 Wine 缺少所需系统路径或工具，且无法用 `mklink /J` 建立测试联接点。相同启动预检源码在 Linux 上 6 项通过。原生 Windows 的结果仍待验证，未降低系统路径或目录检查要求。

## 可追溯提交

本轮由 Codex 集成。当前环境没有可核实额度的 OpenCode 入口，未改用付费 API。助手沿用主会话配置，当前接口没有返回可独立核验的具体推理及 Fast 速度档位。

| 范围 | 提交 |
| --- | --- |
| Steam 折叠、替换与取消、AppID | `5ff7ac8`、`404cfb7`、`8203a09` |
| 公开范围、Studio 增量导入、清空与年度 | `bd35d55`、`75fa27b`、`417be40`、`3d129a6` |
| 导出、编年史、PSN 结构与视觉集成 | `cfe267f`、`3d802a9`、`a5be00c`、`2fd01e7` |
| 编译、组装保护、SQLite 联调、双站隔离及程序核对 | `9abb44b`、`018970b`、`472e1d2`、`a292439`、`e443495` |

## 下一步

优先用[Windows 异机清单](docs/WINDOWS_DELIVERY.md)在独立系统签收同一份 ZIP。使用合成档案，复核保存、取消、重开、空白目录和旧档案隔离。真实 PSN 文件、真实账号、凭据、个人档案写入及 Cloudflare 发布各自保留授权边界。不要把个人工作簿、登录信息或用过的程序目录发给下一会话。
