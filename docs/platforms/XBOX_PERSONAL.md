# 个人版 Xbox · 自有应用身份核查、本机库与托管对照

[总表](FEASIBILITY.md) · [个人版决策与渠道增量表](PERSONAL.md) · [Xbox 官方来源](XBOX.md) · [旧案](PRIOR_FINDINGS.md) · [PSN 个人版](PSN_PERSONAL.md) · [合成验收](check.personal.synthetic.mjs)

**复核于 2026-12-24（UTC+8）。** 首要结论：**普通 Windows 个人工具使用自行在 Microsoft Entra ID 注册的应用身份（`Application (client) ID`），目前没有获微软明文批准的合规途径去直接读取本人跨发行商的 Xbox 单作累计分钟与历史成就并在本机长期保存。** `[官方规定]` 虽然社区本机库（`xbox-webapi` 2.1.0 及继任分支 `python-xbox` 0.4.0）在技术上通过个人 Entra ID 应用请求 `xboxlive.signin` 并交换通用 XSTS 令牌，但微软官方认证指南仅面向签署发行协议的 **Managed Partner 游戏标题网站**，且开发者策略默认按游戏 `SCID` 隔离数据、将伴侣数据用途限定在“交付该款游戏”，并通过 `XR-048` 与 30 天删除名单机制禁止超越临时断网缓存的永久本地存储。

以下公开原文与源码核查截至 2026-12-24，以美国英文条款、GDK 2604 文档和固定开源版本为准，未向全球各服务区外推可用性，未注册应用、未登录账号、未调用玩家接口。

## 一、六项权限逐条判定：消费者条款 vs 开发者政策

**适用对象必须分开。** `[官方规定]` 《[Microsoft 服务协议](https://www.microsoft.com/en-US/servicesagreement)》（2026-07-30 发布、2026-09-30 生效，第 2.c 节、行为准则及 Xbox 条款）约束的是**消费者通过微软官方主机或应用使用 Xbox 服务**（限个人非商业用途，禁止规避访问/可用性限制及未经授权抓取），**不向第三方或个人自编程序授予 `*.xboxlive.com` 接口调用许可**。自编客户端接入 Xbox 网络属于《[Microsoft APIs Terms of Use](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use)》与 GDK 开发者政策管辖范围。

| 判定维度 | 微软官方原文与源码机制 | 结论与证据等级 |
| --- | --- | --- |
| 1. 本人登录（自有应用身份） | 《[标题网站 Xbox 服务登录](https://learn.microsoft.com/en-us/gaming/gdk/xbox-services-sign-in-for-title-websites)》记载了在 Entra ID 注册仅限个人 Microsoft 账号（`Personal Microsoft accounts only`）的应用、请求 `xboxlive.signin` / `xboxlive.offline_access`、并以 `"RpsTicket": "d=<access_token>"` 换取 Xbox User Token 与 XSTS Token 的流程，**但明文限定对象为 Managed Partner 在 Partner Center 配置 Relying Party 的标题网站**。`xbox-webapi` 2.1.0 与 `python-xbox` 0.4.0 沿用该 OAuth 链路请求通用 `http://xboxlive.com` 依赖方，未借用微软第一方 `client_id`。 | **`[官方规定]` + `[源码可见]` + `[待验]`**：未借用他人密钥，但非 Partner Center 产品的独立个人工具未获官方明文列为 `xboxlive.signin` 合规调用方。 |
| 2. 单作读取（自有作品 vs 他人作品） | 《[启用 Xbox 服务](https://learn.microsoft.com/en-us/gaming/game-publishing/concepts/xbox-services)》区分两类开发者：**Creators Program** 仅获有限沙箱/隔离服务，**不支持成就且不可携完整服务发行**；**Managed Partners**（签署发行协议，如 ID@Xbox）方可为自身 `Title ID` / `SCID` 启用成就与统计。 | **`[官方规定]`**：官方仅授权 Managed Partner 读取**自身签约作品**（或显式配置共享的关联作品）的数据。 |
| 3. 跨发行商全库读取 | 《[Access Policies](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/s2s-auth-calls/custom-service-config/access-policies/live-access-policies-overview?view=gdk-2604)》与《[数据共享配置（UDC）](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/portal-config/live-data-sharing-udc?view=gdk-2604)》规定玩家设置与统计默认限该游戏自身，跨产品或伴侣访问须由**拥有该作品的发行商**在 Partner Center 配置共享。《Microsoft APIs Terms of Use》亦限制调用未公开文档化的内部服务（如 `titlehub.xboxlive.com`）。 | **`[官方规定]` + `[待验]`**：无公开自助的跨所有发行商读取许可；即使个人令牌在部分端点返回数据，技术可达不等于跨作授权成立。 |
| 4. 长期离线保存 | 《[PC、移动与 Creators Program 政策](https://learn.microsoft.com/en-us/gaming/gdk/docs/store/policies/pc/live-policies-pc?view=gdk-2604)》（2025-11-06 版）规定从 Xbox 服务取得的玩家数据**仅限用于交付该游戏（solely for delivering the game）**；认证要求 **`XR-048`（Profile Settings Usage）** 明确**禁止永久本地存储源自 Xbox 网络的用户信息**，仅允许为断网保留临时本地缓存，且重连后必须刷新。**注**：玩家本人从[微软隐私仪表板](https://account.microsoft.com/privacy)主动下载的个人数据副本属于消费者数据可携权产物，不受开发者 `XR-048` 缓存禁令约束。 | **`[官方规定]`（推翻直接 API 永久存盘设想）**：经 Xbox 服务接口拉取的数据不得直接作为永久不刷新的离线编年史落盘；本人主动导出的个人副本则分开评估。 |
| 5. 解绑与定期删除 | 上述 `live-policies-pc` 要求：玩家解绑（de-link）Xbox 账号或作品移除时，**必须永久删除玩家标识符及关联数据**；且服务方**必须至少每 30 天核查一次微软提供的删除请求名单（DSR）**并执行清除。纯离线单机工具无服务端常驻轮询能力。 | **`[官方规定]` + `[待验]`**：本机若曾缓存接口数据，解绑时须提供一键物理抹除；无服务端应用能否豁免 30 天名单轮询属待核项。 |
| 6. 公开发行与便携分发 | `live-policies-pc` 要求含 Xbox 登录的伴侣体验在**发布前必须通知微软**（通知本身不自动授予跨作读取权）。同时 `xbox-webapi` / `python-xbox` 认证流程依赖 Web Redirect URI 与 `client_secret`：内置密钥违背桌面端机密保管原则，让普通用户自注册 Azure 应用则违反便携版“免办 Key”边界。 | **`[官方规定]` + `[源码可见]`**：便携版绝不内置或启用该链路；个人版在未获微软明确答复前保持关闭。 |

### 需向微软官方确认的四个问题（仅列清单，绝不代为联系）

1. **客户端身份资格**：无游戏发行计划的独立个人记录工具，是否有合规途径注册并使用仅限本人只读（Self-only Read）的 `xboxlive.signin` Entra ID 客户端？
2. **跨发行商本人只读边界**：经玩家本人 OAuth 显式同意后，工具在本机读取该玩家账号下跨发行商作品的 `MinutesPlayed`（`userstats.xboxlive.com`）与历史成就（`achievements.xboxlive.com`），是否受支持，还是仅限已配置 UDC 共享的自有 `SCID`？
3. **`XR-048` 与无服务端单机留存**：数据 100% 仅保存在玩家本人 Windows 设备、无任何开发者服务器的个人编年史，能否获准跨年保留本人累计时长与成就解锁时刻？
4. **30 天删除名单（DSR）履行方式**：完全无开发者后端的本地工具无法存储其他玩家 XUID 或轮询云端删除名单，仅在玩家本机执行“解绑/清除来源”时彻底删除本地 SQLite 与快照中的 Xbox 记录，是否满足合规删除要求？

---

## 二、数据层交叉核对：官方 GDK vs 本机库（`xbox-webapi` 2.1.0 / `python-xbox` 0.4.0）

除原交接基线的 [`xbox-webapi` 2.1.0（2023-11-25）](https://pypi.org/project/xbox-webapi/2.1.0/) 外，本轮补核了社区活跃维护的继任包 **[`python-xbox` 0.4.0（2026-10-18，`tr4nt0r/python-xbox`）](https://pypi.org/project/python-xbox/)**。`[源码可见]` 两者在 Entra ID OAuth（`http://localhost/auth/callback` + `d=` 前缀 RPS 票据）及 `TitlehubProvider`、`UserStatsProvider`、`AchievementsProvider` 三大模块上的底层端点完全同源，无需重做基础字段表，重点补齐以下三处实质差异与防错规则：

| 核查焦点 | 官方 GDK 公开规范 | 社区本机库（2.1.0 / 0.4.0）源码实现 | 风险与准入防错规则 |
| --- | --- | --- | --- |
| 历史作品列表：`Title History v2` vs `TitleHub` | 《[Title History v2](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2?view=gdk-2604)》（`titlehistory.xboxlive.com`）**明文规定只返回已解锁至少一项成就或已有成就进度的作品**；只有 `lastUnlock`，无最后游玩时刻。`[官方规定]` | `TitlehubProvider` 调用 **`titlehub.xboxlive.com/users/xuid({xuid})/titles/titlehistory/decoration/...`**（**该域名未列入 GDK 公开 REST 目录**），带 `devices`、`service_config_id` 与 `title_history.last_time_played`，默认 `max_items=5`。`[源码可见]` | `Title History v2` 必然漏掉**零进度与无成就作品**；`TitleHub` 属第一方客户端内部服务，对**无成就 Win32 PC 游戏、久远 Xbox 360 作品、隐藏游戏**的全历史回溯深度与返回上限无官方承诺。`[待验]` |
| 单作分钟关联与跨设备防双计：`UserStats` | `userstats.xboxlive.com` 提供按 `SCID` 单查与 `POST /batch` 批量查询统计项。`[官方规定]` **Xbox Play Anywhere** 作品在 Xbox 主机与 Windows PC 间共享进度、成就与同一 `SCID` 统计容器。`[官方规定]` | `UserStatsProvider` 请求 `GeneralStatsField.MINUTES_PLAYED`（`"MinutesPlayed"`），返回字符串值；`groups` 内的 `titleid` 可缺，统计归口在 `scid`。`[源码可见]` | **三大双计与误判陷阱**：① Play Anywhere 或跨代共用同一 `SCID` 时，`TitleHub` 可同时列出 `PC` 与 `XboxSeries`（或两个关联 `TitleId`），按设备或关联 `TitleId` 各写一次会使生涯分钟翻倍 `[合成复现]`；② **Xbox 360 无现代 `SCID` `MinutesPlayed`**，部分现代作品也未上报该统计，缺项或占位 `"0"` 不可当作实测 0 分钟 `[待验]`；③ 累计回修（如 `600 → 660 → 630`）绝不能拆月或算负时长 `[合成复现]`。 |
| 成就解锁时刻 vs 末玩 vs 360 离线哨兵 | 现代成就（Contract v2）由《[Progression](https://docs.xbox.com/reference/live/rest/json/json-progression)》定义 `progression.timeUnlocked` 为首次解锁时刻（7 位小数 UTC），对象含 `titleAssociations` 数组。`[官方规定]` | 现代成就筛选 `progress_state == "Achieved"`；Xbox 360 独立走 Contract v1（`get_achievements_xbox360_earned`），模型分开定义整数 ID、`unlocked`、`unlocked_online`、`is_revoked` 与 `time_unlocked`。`[源码可见]` | ① `last_time_played` 与 `lastUnlock` / `timeUnlocked` 严禁混用；② 现代成就若 `titleAssociations` 关联多款作品，须按 `(本机档案, serviceConfigId, achievementId)` 唯一落位，禁止复制到多条 `game` `[合成复现]`；③ **Xbox 360 离线解锁原机不生成时间戳**，接口或下游常出现空值或 `0001-01-01` / `1970-01-01` 哨兵值，须先剔除 `isRevoked == true`，并将离线/哨兵项剥离 `at` 仅留部分历史窗，防止生成公元 1 年或 1970 年幽灵月份 `[第三方自述]` + `[合成复现]`。 |

---

## 三、托管网关对照（OpenXBL 与 XAPI.us 维持排除）

| 待判定事项 | OpenXBL（`xbl.io`） | XAPI.us（`xapi.us`） |
| --- | --- | --- |
| 性质与凭据 | [服务协议与隐私政策，2026-03-24](https://xbl.io/agreement) 声明为 Xbox Live 网关，关联个人 Microsoft 账号，个人 Key 禁止共享或转售。`[第三方自述]` | [首页](https://xapi.us/index.php) 自称非官方服务，[文档](https://xapi.us/index.php/docs) 要求授权 Xbox 账号与服务凭证。[GameTrack 隐私政策，2026-11-08](https://gametrack.app/privacypolicy/) 证实其按玩家代号查 Xbox 走 XAPI.us（与 MSA 登录路径分开）。`[第三方自述]` |
| 可得字段与缺口 | 宣传含历史、时长、末玩与带时间的已解锁成就，无逐月时长序列、跨端去重或无进度覆盖承诺。`[第三方自述]` | 列分代成就（360 与现代）和游戏统计目录，未证实每作统一返回累计分钟与逐项时间。`[第三方自述]` |
| 额度与数据去向 | [免费档](https://xbl.io/pricing) 150 次/小时（含失败与缓存），收集玩家代号、XUID、邮箱/手机与请求日志。200 款单页成就加 2 页作品约 202 次，至少跨 2 个小时窗口。`[第三方自述]` + `[合成复现]` | [试用 15 天](https://xapi.us/index.php)，Development £5/月（10 次/分），另受微软上游限流；202 次至少跨 21 个分钟窗口，数据经第三方服务器。`[第三方自述]` + `[合成复现]` |
| 项目裁决 | **不接入**。违反“个人记录与凭据不出本机、不经外部中转”边界。 | **不接入**。同样违反本机隐私边界且涉及付费订阅。 |

---

## 四、一款游戏最小验证方案（仅研究设计，未授权不执行）

在未获微软开发者政策澄清前，**第一阶段仅限零程序接入的「本人官方界面单作核对」**；仅当未来合规依据与本人单独授权均齐备时，才允许评估第二阶段的单作离线只读检查：

1. **阶段 A · 本人官方界面单作口径核对（无代码、无令牌、无截图上传）**：
   - **选样建议**：由本人在 Xbox 主机或 Windows Xbox 官方应用中任选 **1 款同时支持 PC 与主机（Play Anywhere）或确知游玩过的现代作品**，另选 **1 款曾离线或早年游玩的 Xbox 360 作品**（可选）。
   - **只核四个问题**：① 官方统计页显示的时长单位（天/小时/分钟）是否为跨 PC 与主机的同一份累计值；② 统计页显示的时长与最近一次游玩后的变化粒度；③ 一项已解锁现代成就显示的日期/时刻时区；④ 360 离线成就是否显示“离线获得”且无日期。
   - **产出边界**：仅记录字段语义结论，不收集玩家具体小时数、XUID 或截图；确认属于生涯累计的数值可通过现有 P0 手填按「仅累计」录入。
2. **阶段 B · 已有合法本地文件的单作只读验结构（仅限本人原有文件）**：
   - 不重新导出已知仅含服务端接收日的 `ProductAndServiceUsage.csv`。若本人本机已有 `Playnite + GameActivity 3.7` 会话汇总 CSV 或已合法持有的 `TrueAchievements` CSV，须先单独确认文件版本与表头范围，在隔离内存中仅针对 **1 款指定游戏、1 个历史月份** 核对去重、时区与哨兵时间过滤，预览与落盘分两次确认。
