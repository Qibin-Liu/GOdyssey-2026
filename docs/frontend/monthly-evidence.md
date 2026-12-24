# 个人月报 · 证据与信息层

2026-12-24。此页记录 E1 和 E2 的实现与离线检查。演示仍为八、九月合计 127 小时。仅使用本地合成快照和内存手填适配器，不接入平台。

## 直接体验

从 [合成月报](../../app/.checks/manual/index.html#monthly-fixture-only) 点「我的报告」→「进入 08 月」，可切换完整、简版、纯画面。按 M 循环切换，Esc 返回。点「查看全部」→「核对日期与范围」查看原始单位、窗口和日期，Tab 后按 Enter 可以展开。刷新会重置所有临时修改。

| 隔离样本 | 预期结果 |
| --- | --- |
| [占比与日期](../../app/.checks/manual/index.html#monthly-fixture-only) | 长标题、三个作品、两个来源，显示 23.0001% 与其分母范围。仅有日期的作品显示天数 |
| [只有平台占比](../../app/.checks/manual/index.html#ratio-fixture-only) | 即使个人作品列表为空，23% 也能独立成章，不指定作品，不虚构游玩时长 |
| [只有解锁](../../app/.checks/manual/index.html#trophy-fixture-only) | 有解锁记录，已证实游玩 0 款，保留事件时刻 |
| [只有手填足迹](../../app/.checks/manual/index.html#pending-fixture-only) | 记为已玩，未指定天数，列表和回顾结束页都没有小时指标 |
| [明确 0 分钟](../../app/.checks/manual/index.html#zero-fixture-only) | 展示 0 分钟，仅有零值时不选主角 |
| [5 小时加未知](../../app/.checks/manual/index.html#mix-fixture-only) | 两款游戏，已知时长小计 5 小时，按来源展开可核对手填记录 |

首次检出后从项目根目录复跑。需要 Node、已安装的应用开发依赖和 Edge。

```powershell
Set-Location app
npm test
node --test ../docs/platforms/check.synthetic.mjs
node scripts/build.mjs manual-test
node scripts/check-monthly.mjs
node scripts/check-manual.mjs
node scripts/check-backup.mjs
npm run test:ui
```

## 统计和 T2 接入

- [原始证据](../../app/src/evidence.ts)保留来源、范围、时区、比例和事件标识。完整月优先，重叠明细不重复相加。跨月日期按报告日历归属，事件有时刻时按报告时区归月。纯解锁不计入已证实游玩。Switch 不显示解锁。
- [月度模型](../../app/src/monthly.ts)先比较单作整月正时长，再看可比较的时间占比、活跃天数和解锁。同分按作品键排序。无正指标时只展示足迹。不同来源的日期取并集，只有天数没有日期的多份手填各自保留。完整覆盖才给总数，只有部分时长时保留已知时长小计。缺失与明确零分开。
- [个人入口](../../app/src/manual/report.ts)先取得手填列表，再读取本地平台缓存，包括没有任何作品关联的情况。异常时保留手填并提示。仅累计不分配到月份。演示独立校验模式和来源，只采用策展月窗。
- [玩家信息层](../../app/src/manual/chronicle.tsx)的 `PlayerChronicleOverlay` 只收 `month` 与 `brief`。年度、回顾结尾、生涯共用 `PeriodFigures`，明细共用 `Ranking`。T2 可在 [Timeline](../../app/src/manual/timeline.tsx) 外层安排叠加或分栏，保持读屏顺序、焦点、明细按钮和纯画面退出路径。舞台 ID、创意字幕、触点或音效不参与证据和故事计算。现有舞台选择及胶片由 T2 单独切换。

## 本地验证

E2 时严格类型检查与 60 项前端用例、14 项平台合成测试通过。Edge 离线脚本覆盖六个合成档案，检查总览、月页、明细、生涯、回顾结尾、键盘、模式切换和切回演示。长标题在 1280×720、960×600、390×844、320×700 检查页面和明细横向溢出。另复跑只读演示、手填和 11 组备份状态回归。浏览器的手填和平台响应均为内存模拟，不包含宿主或真实账号。隔离用例和截图不进入桌面网页、正式预览和 Git。

本机截图可查看[沉浸月页](../../app/.checks/screens/monthly-full-1280.png)、[典藏月页](../../app/.checks/screens/monthly-full-960.png)、[窄窗明细](../../app/.checks/screens/monthly-detail-390.png)及[混合证据](../../app/.checks/screens/monthly-mixed.png)。
