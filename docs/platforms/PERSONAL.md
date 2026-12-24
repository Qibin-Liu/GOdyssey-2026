# PSN 与 Xbox 个人版 · 权限裁决、渠道增量表与历史边界

[总表](FEASIBILITY.md) · [PSN 身份与归属分册](PSN_PERSONAL.md) · [Xbox 权限与本机库分册](XBOX_PERSONAL.md) · [旧案](PRIOR_FINDINGS.md) · [其他第三方](THIRD_PARTY.md) · [接力核查单](ANTIGRAVITY_HANDOFF.md)

**2026-12-24（UTC+8）复核结论。**
1. **Xbox 自有应用身份直连被微软明文政策阻断**：普通 Windows 个人工具使用自建 Microsoft Entra ID 应用身份，**没有获准的微软公开途径**直接读取跨发行商单作累计分钟与历史成就并在本机永久留存 `[官方规定]`。GDK《[标题网站 Xbox 服务登录](https://learn.microsoft.com/en-us/gaming/gdk/xbox-services-sign-in-for-title-websites)》仅面向 Managed Partner 游戏标题网站；跨作品访问受 UDC / Access Policies 隔离；伴侣政策限定数据“仅用于交付该游戏”，且 **`XR-048` 禁止超越临时断网缓存的永久本地保存**，另有解绑删除与每 30 天检查删除名单义务（详见 [Xbox 分册](XBOX_PERSONAL.md)）。
2. **PSN 两个本机库因硬编码借用官方客户端身份与提取 Cookie 一并排除**：`psn-api` 2.18.1 与 `PSNAWP` 3.1.0 均硬编码索尼官方 PlayStation Android 应用 `CLIENT_ID`（`09515159-7237-4370-9b40-3806e67c0891`）及 `Basic` 密钥，并从 `ca.account.sony.com/api/v1/ssocookie` 提取 64 位 `npsso` 主会话 Cookie `[源码可见]`，违反项目“不借用其他产品身份、不提取 Cookie”边界及港/陆第 10.6 条、美第 10.7 条 `[官方规定]`（详见 [PSN 分册](PSN_PERSONAL.md)）。
3. **当前可执行路径**：保留[首轮范围](../PLATFORM_ACCESS_PLAN.md)，把安装前的**游戏版本、单作累计、有日期的奖杯及成就**按本人官方界面核对或本人既有合法文件离线评估拆开还原；任何联网程序接入在未获厂商明确书面许可前保持关闭。

## 一、渠道交付增量矩阵（截至 2026-12-24，UTC+8）

| 渠道与版本 | 地区与查证日期 | 直接来源与证据等级 | 身份与凭据机制 | 可得字段与历史边界 | 更新、数据去向、本地保留与发行条件 |
| --- | --- | --- | --- | --- | --- |
| **微软官方 GDK 服务**（Title History v2 / Achievements v2 / UserStats，GDK 2604） | 美国英文开发文档及消费者条款，未列全球开放区；2026-12-24 | [启用条件](https://learn.microsoft.com/en-us/gaming/game-publishing/concepts/xbox-services) · [标题网站登录](https://learn.microsoft.com/en-us/gaming/gdk/xbox-services-sign-in-for-title-websites) · [伴侣政策](https://learn.microsoft.com/en-us/gaming/gdk/docs/store/policies/pc/live-policies-pc?view=gdk-2604) `[官方规定]` | Entra ID 个人账号 OAuth（`xboxlive.signin`）换 XSTS，官方限 Managed Partner 在 Partner Center 登记的标题/依赖方 `[官方规定]` | `Title History v2` 仅含已有成就进度或解锁作品（漏零进度与无成就作）及 `lastUnlock`；`Achievements v2` 含 7 位小数 UTC `timeUnlocked`；`UserStats` 按 `SCID` 查统计，无逐月时长序列 `[官方规定]` | 在线重读。直达微软，但受 UDC 跨作隔离、用途限交付该游戏、`XR-048` 禁永久本地存储、解绑删除与 30 天 DSR 名单检查约束；伴侣发布前须通知微软。**暂不接** `[官方规定]` |
| **Xbox 本机库**（`xbox-webapi` 2.1.0 / `python-xbox` 0.4.0） | 英文开源仓库与 PyPI（2023-11-25 / 2026-10-18），无地区承诺；2026-12-24 | [xbox-webapi 2.1.0](https://github.com/OpenXbox/xbox-webapi-python/tree/v2.1.0) · [python-xbox 0.4.0](https://pypi.org/project/python-xbox/) `[源码可见]` + `[待验]` | 自建 Entra ID 应用（`http://localhost/auth/callback` + `client_secret`），`d=` 前缀 RPS 换 `http://xboxlive.com` XSTS，未借用第一方密钥 `[源码可见]` | 调未入公开 GDK 目录的 `titlehub.xboxlive.com`（含 `last_time_played`、`devices`）、`userstats` `MinutesPlayed`（字符串，`titleid` 可缺，Play Anywhere 共用 `SCID`）及现代/360 两代成就；360 无 `MinutesPlayed` 且离线解锁无时间戳；无逐月时长 `[源码可见]` + `[待验]` | 再读仅刷新当前累计。直连 `*.xboxlive.com`，本机存 `tokens.json`；跨发行商读取权与长期留存权未获微软明文支持，桌面包亦不可内置 `client_secret`。**仅作字段与防双计研究，不实测** `[官方规定]` + `[待验]` |
| **OpenXBL / XAPI.us**（第三方 Xbox 网关） | 英文国际站（XAPI 英镑计价），无分区承诺；2026-12-24 | [OpenXBL 协议 2026-03-24](https://xbl.io/agreement) · [XAPI 文档](https://xapi.us/index.php/docs) · [GameTrack 隐私 2026-11-08](https://gametrack.app/privacypolicy/) `[第三方自述]` | 个人绑定 Microsoft/Xbox 授权并持网关 Key（OpenXBL 免费 150 次/时；XAPI 试用 15 天后 £5/月）`[第三方自述]` | 宣传含作品历史、总时长、末玩与分代成就时间；无逐月原始时长、零进度覆盖或跨端消重保证 `[第三方自述]` + `[待验]` | 经第三方网关代查并留存 XUID/请求日志；202 次全库算例分别跨 2 小时窗或 21 分钟窗。**违反数据不出本机边界，个人版与便携版均排除** `[第三方自述]` + `[合成复现]` |
| **PSN 本机库**（`psn-api` 2.18.1 / `PSNAWP` 3.1.0） | 英文开源仓库（npm latest / 2026-10-25），港/陆/美条款分别核对；2026-12-24 | [psn-api 2.18.1](https://github.com/achievements-app/psn-api/tree/v2.18.1) · [PSNAWP 3.1.0](https://github.com/isFakeAccount/psnawp/tree/v3.1.0) · [港区 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/) `[源码可见]` + `[官方规定]` | **硬编码索尼 PlayStation Android 应用 `CLIENT_ID`（`09515159-...`）与 `Basic` 密钥**，并从 `ca.account.sony.com/api/v1/ssocookie` 提取 64 位 `npsso` 会话 Cookie `[源码可见]` | PS4 及以后版本 `titleId`、跨版 `concept`、次数、首末与累计 `playDuration`（PSNAWP 3.1.0 会将缺值/脏串转 `0` 秒）；PS3/Vita/PS4（`trophy`）与 PS5/PC（`trophy2`）分集合与 `trophyGroupId` 逐杯记录；无历史逐月时长 `[源码可见]` + `[合成复现]` | 再读只更新累计与新杯。虽本机直连 PSN，但借用第一方客户端密钥、提取主会话 Cookie 且触犯自动化禁令（作者亦提示封号风险）。**个人版与便携版均不调用，仅留模型作静态参照** `[源码可见]` + `[官方规定]` |
| **PSN 官方个人导出与 Wrap-Up 2026** | 港/台/陆/美/爱尔兰支持页及欧盟 Data Act；活动至 **2027-01-08**；2026-12-24 | [港区数据请求](https://www.playstation.com/zh-hant-hk/support/account/data-request/) · [2026 Wrap-Up 公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/) · 原会话本机表头核验 `[官方规定]` + `[待验]` | 本人登录官方网页申请（邮件最多 7 天到达、7 天内下载 Excel）或本人浏览器自看年度页 `[官方规定]` | Wrap-Up 含年度总时数、常玩榜（热门可追至 2019）与奖杯里程碑；Excel 可同含 `Gameplay Online`（`Name`、`Date Of Play`、`Session Duration`、`Total Session`）与 `Transaction Detail`（仅交易候选，Stars ≠ 奖杯）`[官方规定]` + `[待验]` | 离线静态副本由本人保管，不受开发者缓存禁令限制；Wrap-Up 建议 **2027-01-06 前**自看留存最终修订；Excel **不重复申请**，单位、离线覆盖与去重键未获证实前不落库；便携版不内置未验证解析器 `[官方规定]` + `[合成复现]` |
| **GameDock / PlayTracker / 成就站 CSV** | 英文国际常设站；2026-12-24 | [GameDock 导出与隐私 2026-11-13](https://gamedock.co/privacy) · [PlayTracker 条款](https://playtracker.net/terms/) · [TrueTrophies / TrueAchievements](THIRD_PARTY.md) `[第三方自述]` | 外部站点绑定平台账号或 Pro 会员下载 CSV `[第三方自述]` | GameDock 解锁与订单可追多年，但**分期游玩仅从建档跟踪日起算**；PlayTracker 含抽样推估；两家成就站 CSV 限筛选后的奖杯/成就事件 `[第三方自述]` | 服务端托管并同步平台授权资料。**禁止为取数新注册或绑定**；仅在用户原已合法持有独立 CSV 且单独授权时，才评估单次本机离线事件核对 `[第三方自述]` |

## 二、推翻或补强旧判断的关键证据

1. **推翻“Xbox 自建 Entra ID 应用可直接作为合规个人版长期离线接入方案”的设想** `[官方规定]`：《[标题网站 Xbox 服务登录](https://learn.microsoft.com/en-us/gaming/gdk/xbox-services-sign-in-for-title-websites)》确认 `xboxlive.signin` 官方流程隶属 Managed Partner 标题网站；《[伴侣与 PC 政策](https://learn.microsoft.com/en-us/gaming/gdk/docs/store/policies/pc/live-policies-pc?view=gdk-2604)》及 **`XR-048`** 进一步限制数据仅用于交付该游戏、禁止永久本地存储并强制解绑删除与 30 天删除名单检查。
2. **补强并升级对 `psn-api` / `PSNAWP` 的排除理由** `[源码可见]`：不仅因为服务条款第 10.6 / 10.7 条限制自动化，源码直接证实两库均内置索尼 PlayStation Android 客户端 `CLIENT_ID`（`09515159-7237-4370-9b40-3806e67c0891`）与 `Basic` 密钥并依赖提取 `npsso` Cookie，触犯本项目“不借用其他产品身份、不提取 Cookie”的硬边界。
3. **补强社区 Xbox 本机库代际与防双计细节** `[源码可见]` + `[合成复现]`：确认 `xbox-webapi` 2.1.0 已有 2026-10-18 继任包 `python-xbox` 0.4.0；查明其 `titlehub.xboxlive.com` 未列入 GDK 公开 REST 目录，Play Anywhere 作品跨 PC/主机共享同一 `SCID` 的 `MinutesPlayed` 且现代成就 `titleAssociations` 可关联多 `TitleId`，Xbox 360 离线解锁无时间戳（易现 `0001-01-01` / `1970-01-01` 哨兵值）且可带 `isRevoked`。
4. **纠偏 PSN 官方导出 Excel 的表结构认知** `[待验]` + `[合成复现]`：原会话本机只读核验已确认导出除 `Transaction Detail` 外可含 `Gameplay Online`（`Name`、`Date Of Play`、`Session Duration`、`Total Session`），纠正早期“仅核到交易记录”的单一印象；同时明确交易与 Stars 收藏绝不计入游玩或奖杯，单位与去重未核清前禁止直接入库。

## 三、合成演练与保留的产品反例（共 14 项个人版判例）

[14 项个人版合成判例](check.personal.synthetic.mjs)（含原 10 项基线与本轮新增 4 项）已全部并入[静默检查](../../tools/check-quiet.ps1)，全套平台合成测试 **41 项全部通过**。全程仅使用内存虚构数据对照 [v2 结构](../contracts/library_snapshot.v2.schema.json)、[证据归并](../../app/src/evidence.ts)、[年月与生涯统计](../../app/src/monthly.ts)与[个人报告](../../app/src/manual/report.ts)，未安装社区库、未联网、未修改应用或契约。

| 合成判例 | 结果及其工程约束 |
| --- | --- |
| Xbox 累计在 8 月 30 日、9 月 2 日、9 月 3 日依次为 `600`、`660`、`630` 分钟 | 假定曾多报 30 分钟后回修，真实新增的 30 分钟可全在八月也可全在九月，两组经历产生完全相同的三次读数。**禁止用累计差、首末跨度、解锁分布或年比例拆月，亦不记负游玩。** `[合成复现]` |
| Xbox Play Anywhere 共享 `SCID` 与 `titleAssociations` 跨端防双计（新增） | 同一 `SCID` 的 `630` 分钟与关联 PC/主机双 `TitleId` 的成就若按设备各写一条，生涯翻倍为 `75,600` 秒、当月解锁翻倍为 `2` 项；入快照前按 `(档案, scid)` 唯一落位后保持 `37,800` 秒、`1` 款作品、`1` 项解锁。`[合成复现]` |
| Xbox 360 离线哨兵时刻与 `isRevoked` 拦截（新增） | 离线解锁带 `0001-01-01T00:00:00.0000000Z` 或 `1970-01-01T00:00:00Z` 及已撤销成就均被拦截，不生成公元 1 年或 1970 年幽灵月份；离线有效解锁仅保留无 `at` 的历史证据。`[合成复现]` |
| PSN 同一奖杯误写入两条版本 & `trophy` / `trophy2` / `trophyGroupId` 五元组归并（原例保留 + 新增） | `v2` 仅在单来源单条 `game` 内按事件 ID 去重，误投 PS4/PS5 两版会计 `2` 次；按 `(档案, npServiceName, npCommunicationId, trophyGroupId, trophyId)` 预归并后，`trophy` 跨 PS4/Vita 共享集合只计 `1` 座，DLC `"001"` 组与 PS5 `trophy2` 独立集合各自保留且不生成游玩时长。`[合成复现]` |
| PSN `PSNAWP` 缺值/脏串防转零 & 虚构 Excel 多表核验（原例保留 + 新增） | 空值、`PT1H5X`、`PT1.5S` 均拦截为未知，仅 `PT0S` 保留 `0` 秒；虚构工作簿中缺 `Gameplay Online`、空表、用户取消、未知单位及 `Transaction Detail` / Stars 均不产出游玩秒数，重复行去重后才生成日窗已知小计。`[合成复现]` |
| 两项跨月解锁，单作再补 `630` 分钟生涯累计（已知应用限制保留） | 月报各 `1` 项、年报 `2` 项均保持；**当前生涯解锁从 `2` 变为 `undefined`**（生涯聚合选中累计行后不再合并月份事件行）。已作为回归反例固定保留，交主工程统计线独立修复时长与生涯事件选取逻辑。`[合成复现]` |
| 更新中断、单源失败与手填重叠隔离 | 失败来源沿用上次确认快照与 `lastSuccessAt`，`review` 待核手填不叠加；平台快照完全不可读时仍保留独立手填 `20` 分钟。`[合成复现]` |

## 四、单作最小验证顺序（详见各分册第四节）

1. **限时机会优先**：[PSN 2026 Wrap-Up](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/) 至 **2027-01-08**，建议本人于年末刷新后、**2027-01-06 前**自看留存最新版。
2. **零代码官方界面单作口径核对**：经本人单独确认地区与作品后，Xbox 选 1 款 Play Anywhere 或已知现代作品在官方统计/成就页核对跨端累计合并与时间显示；PSN 选 1 款双版本或带 DLC 作品在 PS5 面板核对分版累计精度与单杯日期粒度（详见 [Xbox 最小方案](XBOX_PERSONAL.md) 与 [PSN 最小方案](PSN_PERSONAL.md)）。
3. **既有本地文件优于外部服务**：不重复申请 PSN Excel 或微软活动 CSV，不注册第三方服务，不传原件给模型；任何单文件离线验表头、单作预览与落盘均须逐项分步确认。
