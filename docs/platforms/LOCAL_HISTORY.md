# 本机旧记录能补哪些月份

[决策表](FEASIBILITY.md) · [第三方路线](THIRD_PARTY.md) · [纯合成检查](check.history.synthetic.mjs)

**查于 2026-12-24（UTC+8）。** 作者发布的 [GameActivity v3.7，2026-10-06](https://github.com/Lacro59/playnite-gameactivity-plugin/releases/tag/v3.7) 有逐次游玩汇总，已从该版公开源码核到会话起点与用时秒数。适合评估的是玩家**原本就有且早于本应用的 PC 本机记录**。今天开始记录不能恢复从未观测到的旧会话。未证明有主机全历史，也不把这个插件用作 Steam 数据连接器。Steam 仍限 [Valve 官方路径](STEAM.md)。

本次核对面向 Windows 的公开版本，无账号地区资格或活动截止日。只看作者仓库与 SDK 文档，未安装或运行插件，未扫描电脑、读取私人文件或解析真实导出。其他版本、计时设置、语言和列选择仍须独立核对。

## 同名的「游玩时间」有三种重复风险

| 公开实现 | 核到什么 | 对后续验收的影响 |
| --- | --- | --- |
| [默认导出类](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityDatabase.cs#L60)和[遍历逻辑](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityExport.cs#L104-L148) | 对传入的游戏遍历会话，一条会话出一行。 | 首选**会话汇总**。导出的游戏范围、漏记与短会话过滤仍要核实。单个文件不能证明完整生涯。 |
| [列定义](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityExport.cs#L53-L70)与[实际值](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityExport.cs#L141-L148) | 内部键 `PlaytimeSeconds` 和 `PlaytimeFormatted` 使用同一翻译名称，值都来自同一 `ElapsedSeconds`。 | 900 和 00:15:00 同行出现时只有一份 15 分钟。以内部语义和实际列位置对应，不能把本机翻译名当唯一键。两列不一致时待核对。 |
| [性能明细单独导出](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityDetailsExport.cs#L111-L125)与[按采样点遍历](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityExport.cs#L191-L231) | 一条日志出一行。各行又写回[同一会话起点、整段用时和单个采样时刻](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityExport.cs#L247-L262)。没有采样也可能有一行。 | 15 分钟的会话出现 3 个性能采样，误相加会得到 45 分钟。此类表不进入首次验证。裁掉采样列后不能仅凭剩余表头、行数或重复率认定为汇总。 |
| [公共导出组件的列选择与分隔符](https://github.com/Lacro59/playnite-plugincommon/blob/f4296738def99fce6cfba1fa984fec14fe88c4fc/CommonPluginsShared/Plugins/PluginExportCsv.cs#L61-L72)及[写入方式](https://github.com/Lacro59/playnite-plugincommon/blob/f4296738def99fce6cfba1fa984fec14fe88c4fc/CommonPluginsShared/Plugins/PluginExportCsv.cs#L99-L152) | 可选列、分隔符、本地化表头，UTF-8，字符串可能包含引号、换行和分隔符。取消导出时要留意已写出部分。 | 缺识别列时不猜单位或顺序。列为空也不能假设一定没有敏感信息。确认导出类型与完成状态，优先最少字段。禁止执行公式、宏或外链。 |
| [游戏对象的累计和末次活动](https://api.playnite.link/docs/api/Playnite.SDK.Models.Game.html) | 当前库的累计时长与会话历史是两种记录。 | 已经覆盖同一会话的累计、旧月汇总、手填与再次导出不得多计。按作品名直接去重也会漏掉确实独立的记录。 |

## 为什么只有起点与用时仍会跨错月

1. **先确定日历。** [会话建立](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/GameActivity.cs#L211-L250)记录起始时间。[公共组件](https://github.com/Lacro59/playnite-plugincommon/blob/f4296738def99fce6cfba1fa984fec14fe88c4fc/CommonPluginsShared/Plugins/PluginExportCsv.cs#L187-L209)会把 UTC 值转换为导出环境的当地时间，默认字符串精确到秒，未带偏移。列为 `DateSession` 时不能直接补 `Z`。导出电脑、实际游玩地和报告时区可能不同。夏令时回拨还会出现两个相同的当地钟点。若所有可能性在同一月内，也只能保留能独立证明的粒度。
2. **查清计时来源。** [Playnite 停止事件](https://api.playnite.link/docs/api/Playnite.SDK.Events.OnGameStoppedEventArgs.html)的单位是秒。[插件处理](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/GameActivity.cs#L319-L365)还可能使用累计差值、实际经过时间或扣减暂停。另有[手工补记](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/ViewModels/GameActivityAddTimeViewModel.cs#L215-L235)和[合并操作](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/ViewModels/GameActivityMergeTimeViewModel.cs#L243-L263)。不能从 CSV 起点和净时长反推出可靠的结束时刻。原始 0、后备计时、未知和真实零时长要分开。
3. **验证归属。** [汇总列](https://github.com/Lacro59/playnite-gameactivity-plugin/blob/v3.7/source/Services/GameActivityExport.cs#L53-L102)中的来源是作品当前来源名称，缺省可能写成 Playnite。未见直接给出可用于去重的原平台游戏 ID、账号 ID 和唯一会话 ID。电脑名、配置和性能明细无需收集。先由本人确认来源、设备、作品与日期范围，同名、跨机镜像、相同起点的冲突记录只供核对。
4. **只接纳有依据的范围。** 若本人另有证据确认同日的两次 900 秒相互独立、没有跨日且口径一致，可先按原始记录精度归为该日已知 1,800 秒。重报不再增加，整月只列已知小计。只知道八月末 23 时 40 分开始、净时长 15 分钟，暂停 20 分钟就可能跨月。没有分段证据时不分摊。若只确认八月玩过，可按月记未知时长。

## 第一次真实检查前的分界

- 先确认本人是否已有合适的独立文件、版本、导出类型和可离线使用的权限。没有就跳过，不建议为补旧史临时安装、登录或覆盖旧记录。插件可能在导出后[打开文件夹](https://github.com/Lacro59/playnite-plugincommon/blob/f4296738def99fce6cfba1fa984fec14fe88c4fc/CommonPluginsShared/Plugins/PluginExportCsv.cs#L74-L84)，本轮没有触发导出。
- 另行同意后，先在本机只验必要表头、列位置、时区及完整性。读取一款一个月的必要内容与写档再分两次确认。发现性能明细、列意义无法辨识、多人资料、合并历史不清或授权范围不符时停止。
- 本机文件即使可用，也不代表平台提供了 API。无法可靠对应到快照的来源、游戏和窗口时，不强行映射平台枚举。[现有手填](../frontend/manual-entry.md)保留独立来源，只在明确支持的粒度上使用。普通版没有 CSV 导入器，也不依赖插件。
