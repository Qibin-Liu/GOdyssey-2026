# 个人版 PSN · 身份借用核查、跨版本奖杯归属与个人导出纠偏

[总表](FEASIBILITY.md) · [个人版决策与渠道增量表](PERSONAL.md) · [PSN 官方来源](PSN.md) · [旧案](PRIOR_FINDINGS.md) · [Xbox 个人版](XBOX_PERSONAL.md) · [合成验收](check.personal.synthetic.mjs)

**复核于 2026-12-24（UTC+8）。** 本轮独立源码复核推翻了“两个 PSN 本机库仅缺条款自动化豁免”的宽松假设：**[`psn-api` 2.18.1](https://github.com/achievements-app/psn-api/tree/v2.18.1) 与 [`PSNAWP` 3.1.0](https://github.com/isFakeAccount/psnawp/tree/v3.1.0) 均在源码中硬编码了索尼官方 PlayStation Android 应用的 `CLIENT_ID`（`09515159-7237-4370-9b40-3806e67c0891`）及固定 `Basic` 认证头，并要求从 `ca.account.sony.com/api/v1/ssocookie` 提取 64 位会话 Cookie `npsso`。** `[源码可见]` 这不仅受港/陆服务条款第 10.6 条及美国第 10.7 条自动化禁令限制 `[官方规定]`，而且**直接触犯本项目“不借用其他产品身份或授权、排除提取 Cookie 或会话凭据”的双重红线**。因此，个人版与便携版**均不调用这两个库发起网络请求**，仅保留其公开模型作为跨版本归属与缺值防错的静态参照。

**限时窗口与个人文件最新纠偏。** [2026 Wrap-Up](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/) 开放至 **2027-01-08**（关闭时区未公布），建议符合资格的本人在年末数据更新后、**2027-01-06 前**自行复看留存最终版 `[官方规定]`。另据总交接单记录的本机只读纠偏，官方个人导出 Excel 可同时含 **`Gameplay Online`**（列含 `Name`、`Date Of Play`、`Session Duration`、`Total Session`）与 **`Transaction Detail`**（仅作购买/入库候选清单，不计游玩；Stars 收藏品不等于奖杯），本轮已用纯内存虚构表格补齐准入判据，未触碰任何真实原表。

## 一、源码身份与条款边界核查

| 核查项 | [`PSNAWP` 3.1.0（2026-10-25）](https://pypi.org/project/psnawp/3.1.0/) | [`psn-api` 2.18.1（npm latest）](https://www.npmjs.com/package/psn-api?activeTab=versions) | 合规与工程裁决 |
| --- | --- | --- | --- |
| 客户端身份与会话获取 | `psnawp_api.core.authenticator` 硬编码 `CLIENT_ID = "09515159-7237-4370-9b40-3806e67c0891"`、`REDIRECT_URI = "com.scee.psxandroid.scecompcall://redirect"`、`SCOPE = "psn:mobile.v2.core psn:clientapp"` 及固定 `Authorization: Basic ...`，以用户浏览器会话提取的 64 位 `npsso` 换取令牌；README 明示逆向接口有封号风险。`[源码可见]` + `[第三方自述]` | 认证模块同样依赖浏览器登录态访问 `ca.account.sony.com/api/v1/ssocookie` 取出 `npsso`，并用上述同一组官方移动端 `client_id` 与重定向协议换取 OAuth `code` / JWT。`[源码可见]` | **双重否决（个人版亦不启用）**：借用索尼第一方移动端凭据 + 提取主会话 Cookie，叠加[香港第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)、[中国大陆第 10.6 条](https://www.playstation.com/zh-hans-cn/legal/terms-of-service/)（均 2026-04-23 生效）与[美国第 10.7 条](https://www.playstation.com/en-us/legal/terms-of-service/)（2026-04 修订）对脚本/机器人交互的限制 `[官方规定]`。代码 MIT 许可不授予平台访问权。 |
| 游玩统计世代与缺失值转零 | 用户统计文档明示仅覆盖 **PS4 及以后**。[转换逻辑第 37–68、113–115 行](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/src/psnawp_api/models/title_stats.py#L37-L68)将时分秒初值设为 0 且未强制消费完整字符串：缺键、空串、`PT1.5S` 会静默产出 `0` 秒，`PT1H5X` 会截出 `3,600` 秒。`[源码可见]` + `[合成复现]` | [游玩模型](https://github.com/achievements-app/psn-api/blob/v2.18.1/src/models/user-played-games-response.model.ts#L1-L158)分列版本 `titleId`、跨版本 `concept`、`playCount`、首末时间与 `playDuration`；类别虽含 `pc_game` / `unknown`，不构成全平台覆盖承诺。`[源码可见]` | 缺值、空串、非整秒小数或尾部脏字符一律拦截为未知/待核；只有严格完整匹配的 `PT0S` 且确认实测覆盖时才保留 `0` 秒；旧工程转换出的零值表不可直接信任。`[合成复现]` |

## 二、版本、服务命名空间（`trophy` vs `trophy2`）与奖杯集合归属规则

PlayStation 的**游玩版本标识**与**奖杯集合标识**分属两套正交体系，入快照前必须按五元组 **`(本机档案别名, npServiceName, npCommunicationId, trophyGroupId, trophyId)`** 核定唯一身份 `[源码可见]` + `[合成复现]`：

1. **游玩版本（`titleId`）与跨版本概念（`concept.id`）**：
   - 单条游玩累计（`playDuration`）与首末日期绑定具体版本（如 PS4 `CUSAxxxxx_00`、PS5 `PPSAxxxxx_00`）。PS4 版与 PS5 版各自计时，不能因同名自动合并，也不能把首末游玩日之间的空档月份平摊时长 `[合成复现]`。
   - PS3 与 PS Vita 作品可有奖杯记录而无 PS4/PS5 游玩统计，缺失时长保持隐藏，不填 `0` `[源码可见]`。
2. **两代奖杯服务命名空间（`npServiceName`）决定共享与隔离边界**：
   - **`trophy`（PS3 / PS4 / PS Vita 旧架构）**：同一套 `npCommunicationId`（形如 `NPWRxxxxx_00`）**可跨 PS3、PS4、PS Vita 多平台共用同一份奖杯列表（Shared Trophy List）** `[源码可见]`。若玩家在 PS4 与 PS Vita 都启动过该作，同一座已获奖杯只发生过一次：无法唯一判定由哪一端触发时，只能挂在集合级独立条目或暂缓待核；若误向 PS4、Vita（或 PS4、PS5）两条 `game` 重复投递同一事件，即使共用 `workId`，当前 `v2` 月报仍会重复计为 2 次 `[合成复现]`。
   - **`trophy2`（PS5 及支持 PSN 奖杯的 PC 新架构）**：PS5 版本拥有**独立的 `npCommunicationId`**，与同作 PS4 版的 `trophy` 集合完全分开 `[源码可见]`。存档继承触发的“秒跳奖杯”在平台侧是带有新解锁时刻的独立 `trophy2` 事件，可作为该集合已获记录，但**严禁将集中跳杯计入游玩款数、活跃天数或反推游玩时长** `[官方规定]` + `[合成复现]`。
3. **本体与追加组（`trophyGroupId`）**：
   - 集合内分 `"default"`（本体）与 `"001"`、`"002"`…（DLC 追加包）。默认只查本体会漏掉 DLC 已获奖杯；稳定事件 ID 须纳入 `trophyGroupId` 与 `trophyId`，避免不同组或不同集合的同编号奖杯互相覆盖 `[源码可见]` + `[合成复现]`。
   - 仅 `earned === true` 入账；仅有获得日（如 PS4/PS5 界面查看无时区秒级时刻）只落日历日窗口，不伪造午夜 UTC；离线未标日期的已获奖杯保留无 `at` 的历史窗口，不借用同步日或末玩月 `[官方规定]` + `[合成复现]`。

## 三、官方个人导出 Excel 的多表纠偏与离线准入条件

对照[香港](https://www.playstation.com/zh-hant-hk/support/account/data-request/)、[台湾](https://www.playstation.com/zh-hant-tw/support/account/data-request/)、[中国大陆](https://www.playstation.com/zh-hans-cn/support/account/data-request/)、[美国](https://www.playstation.com/en-us/support/account/data-request/)、[爱尔兰](https://www.playstation.com/en-ie/support/account/data-request/)数据访问请求说明（两封邮件、最多等 7 天、收到后 7 天内下载 Excel）`[官方规定]`、欧盟 [EU Data Act 设备日志说明](https://www.playstation.com/en-ie/legal/eu-data-act/) `[官方规定]` 以及原会话获准执行的**一次本机表结构核验纠偏**：

| 可能出现的工作表或类别 | 已核实的表头与线索 | 准入边界与禁止推导项 |
| --- | --- | --- |
| `Gameplay Online`（个人导出 Excel） | 核见 `Name`、`Date Of Play`、`Session Duration`、`Total Session` 列。**纠正早期文档“导出必无游玩表”的笼统印象**，但 Sony 未公开承诺所有账号区和历史年份均完整交付该表。 | **不重复申请导出，不拿真实原表作测试夹具。** 正式解析前须逐项确认：`Session Duration` 的精确单位（秒/分/格式化文本）、`Total Session` 是次数还是累计时长（防同行或跨行双计）、离线游玩是否漏记、`Date Of Play` 的时区归属及跨午夜切分。单位或去重键未证实前全部列为 `needs-review` 待核 `[待验]` + `[合成复现]`。 |
| `Gameplay Detail`（第三方提及线索） | [PS-Timetracker 导入页](https://www.ps-timetracker.com/import) 称欧美加请求可能含该表，并提醒可能漏记及云游戏设备标注失真。`[第三方自述]` | Sony 支持页无此表名的公开字段契约；仅在本人已有文件确有该表且另行授权核查表头时评估。`[待验]` |
| `Transaction Detail` 与 Stars 收藏 | 含商店购买、会员领取、订阅等记录；另有 PlayStation Stars 数字收藏品记录。 | **严禁产生 `play`、`activeDates`、`firstPlayedOn`、`lifetimeSeconds` 或 `unlocks`。** 交易仅作候选游戏名参考；**Stars 收藏品绝不等于奖杯** `[合成复现]`。 |

## 四、一款游戏最小验证方案（仅研究设计，未授权不执行）

1. **阶段 A · 限时回顾留存 + 单作官方界面核对（本人自看，零脚本、零 Cookie）**：
   - **年度回顾**：符合条件的本人在年末后、**2027-01-06 前**自看一次 2026 Wrap-Up，按 [PSN 录入草案](../backend/PSN_ENTRY_DRAFT.md) 保留最新一次 `viewedOn` 与修订，不与 12 月初读数相加。
   - **单作与单杯**：由本人在 PS5（头像 → 个人资料 → 游戏 / 奖杯）自选 **1 款同时有 PS4 与 PS5 版本（或含 DLC 奖杯组）的作品**，仅核对：① 界面显示的累计小时精度（整数小时抑或含分）；② PS4 版与 PS5 版是否分列两条独立时长；③ 单枚已获奖杯详情页展示的是“仅日期”还是“含时分与时区”。核实后的单作累计或已知游玩月份可直接用现有 P0 手填（「仅累计」或按月「时长未知」）。
2. **阶段 B · 本人既有 Excel 的离线单作结构核验（仅在用户另行立项并确认后）**：
   - 若用户后续决定评估本机既有 Excel 的 `Gameplay Online` 离线导入，先用纯合成夹具（已落地缺表、空表、未知单位、重复行、取消 5 类判例）走通两阶段预览协议，再由用户单独确认是否对指定 **1 款游戏、1 个月份** 验证 `Session Duration` 单位与 PS5 面板累计的一致性。
