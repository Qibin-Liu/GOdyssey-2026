# Xbox 取数依据

[回到决策表](FEASIBILITY.md) · 以下逐条查证于 **2026-12-23**。以美国英文消费者条款、Microsoft 支持与 GDK 公开开发文档为准。开发文档未给出全球账号可用名单。无日期的常设页以查证日记录，未公布活动式截止。[Xbox 地区目录](https://www.xbox.com/en-US/regions/)需按具体产品与市场查看，消费者服务在某地可用不代表开发者也有相应权限。

**2026-12-24 补查**　TrueAchievements 的成就 CSV 时间列仍待验。[GameActivity 3.7 的 PC 会话汇总](LOCAL_HISTORY.md)有开始时间和秒数，性能采样明细会重复整段时长。仅适合已有记录，不能推定主机历史。GameTrack 和 GameTome 的免 Key 公开接口未见私人逐次会话。见[第三方方案](THIRD_PARTY.md)。

**个人版民间接口。** [OpenXBL、XAPI.us 和 Xbox-WebAPI Python](XBOX_PERSONAL.md)分列托管与本机路径，核对了分代成就、末玩、游玩分钟字段和使用条件。未验证实际授权与账号可用性。

## 本人副本和官方展示

**旧项目已经处理过一次。** 2026-12-11 的 Codex 年鉴记录与旧工程进度说明相互印证，微软隐私导出 `ProductAndServiceUsage.csv` 提供了按 UTC 日期整理的活动线索。单作小时和分钟另据 Xbox 官方统计截图，逐项解锁日期来自成就截图。旧工程把整理结果合入过年鉴。没有证据可将这些小时分解成某年每月时长。见[旧项目复核](PRIOR_FINDINGS.md)。

| 官方原文 | 已核实 | 应用边界 |
| --- | --- | --- |
| [Microsoft 服务协议，2026-07-30 发布、09-30 生效，第 2.c 节、行为准则及 Xbox 条款](https://www.microsoft.com/en-US/servicesagreement) · [隐私 FAQ](https://www.microsoft.com/en-us/privacy/faq) | 本人以 Microsoft 账号验证，可在隐私仪表板或产品界面取得可导出数据，无法导出时有隐私联络渠道。微软可为服务安全或知识产权限制导出。消费者 Xbox 服务限个人非商业使用，并限制违规抓取和绕过访问限制。 | 有通用个人数据途径。未证实存在统一的 Xbox 专用本机包、固定格式、保留年份、交付周期、下载有效期或申请频次。不能套用其他产品的压缩包、30 天或 PSN 的七天规则。个人数据获取与软件发行许可分开。 |
| [微软隐私声明，2026-11 版，Xbox 部分](https://www.microsoft.com/en-US/privacy/privacystatement) | 微软说明会收集所玩游戏、进度、成就、逐作游玩时长等。离线数据可能后送。部分数据会随产品需要提供给相应开发者和发行商。 | 未承诺用户副本交付这些列，也没有授权任意应用读取所有公司的游戏。首次只核对类别、时间含义、单位、游戏主键、设备、成就事件和完整范围。 |
| [仪表板范围](https://support.microsoft.com/en-us/accounts-billing/security/view-your-data-on-the-privacy-dashboard) · [中文日期说明](https://support.microsoft.com/zh-cn/accounts-billing/security/apps-and-services-activity-on-the-privacy-dashboard) · [应用和服务活动的日期含义](https://support.microsoft.com/en-us/accounts-billing/security/apps-and-services-activity-on-the-privacy-dashboard) | 仪表板可有应用与服务活动。显示日期对应微软收到数据的时间，可能延迟数天。 | 游戏启动、应用使用、后台运行、设备在线和实际游玩分别判定。仪表板的说明不能直接定义每种 CSV 的字段。接收日期不可作 `activeDates`、首玩或归月依据。若文件另有明确事件时间，须独立核对时区和持续长度。无证据则只保留可核对的累计或放弃该列。 |
| [Xbox Wire，2021-05-11 移动端更新](https://news.xbox.com/en-us/2021/05/11/may-2021-xbox-update/) · [GDK Featured Stats，2025-11-06](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/player-data/stats-leaderboards/featured-stats/config/live-featuredstats-eb-portal?view=gdk-2604) | 官方曾在移动端成就游戏页加入时长，事件型 Featured Stats 的内建展示含玩家分数、已得成就、游玩时间。 | 证明有时长这种展示指标。各作、各代、当前客户端和隐私设置下能看到什么仍待验。展示值的舍入、覆盖和逐月读取权未确立。 |
| [2024 Year in Review，2024-12-04 公告](https://news.xbox.com/en-us/2024/12/04/xbox-year-in-review-2024/) | 仅部分市场，开放至 **2025-01-31**，列年度总时长、成就、最活跃月和前三款等。 | 已过期。最活跃月不提供十二个月的时长序列。未在所查官方材料中确认新的 2025 或 2026 活动范围与期限，不沿用旧年。 |

旧会话引用了 Xbox 官方[中文](https://support.xbox.com/zh-CN/help/games-apps/my-games-apps/time-played)和[英文](https://support.xbox.com/en-US/help/games-apps/my-games-apps/time-played)游玩时间帮助页。本次公开读取仅返回需要 JavaScript 的提示，未从中确认新的操作步骤、地区覆盖或时长口径。旧记录里的 `activityDatesUtc` 是整理结果的字段名，不能当作微软导出格式的保证。

普通版暂只允许玩家手填可确认的单作月、日或生涯数据。后续若在本人副本中确认有适用文件，只按用户每次主动提供的新版本更新。新版本可能回补离线数据，重复范围重验，不累计两份副本。

## Xbox 服务的三道限制

1. **产品与身份。** [合作方入门，2026-12-21 更新](https://docs.xbox.com/home/onboarding)说明开发者注册、保密协议和 Partner Center 流程。[启用 Xbox 服务](https://learn.microsoft.com/en-us/gaming/game-publishing/concepts/xbox-services)区分有限开发沙箱和依赖发行协议的完整服务。有限服务不支持成就和携服务正式发行。产品有 Title ID、MSA App ID、SCID。[Xbox 服务认证](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/s2s-auth-calls/service-authentication/live-title-service-authentication?view=gdk-2604)解释 XSTS 声明与目标服务的关联。Microsoft 账号登录、获授权的 Xbox 用户、可访问某资源的应用是三项检查。不能借用其他产品标识或要求玩家提供令牌。
2. **范围。** [Access Policies，2026-01-14](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/s2s-auth-calls/custom-service-config/access-policies/live-access-policies-overview?view=gdk-2604)及[数据共享配置](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/fundamentals/portal-config/live-data-sharing-udc?view=gdk-2604)说明，游戏设置和数据默认限该游戏，获许可的产品可为伴侣、其他游戏或服务配置共享。数据共享页另列权限和 Creators Program 的适用限制。这一机制无法单独证明跨所有发行商的个人历史读取权。针对每个资源还要看自身的授权条件。
3. **发行和保留。** [PC、移动与 Creators Program 政策，2025-11-06 版](https://learn.microsoft.com/en-us/gaming/gdk/docs/store/policies/pc/live-policies-pc?view=gdk-2604)明确有 Xbox 登录的伴侣体验，发布前须通知微软，部分成就和多人会话要求豁免，其余适用要求保留。玩家数据限交付该游戏的用途，禁止出售、许可或第三方分享，有解绑标识删除、至少每 30 天检查删除请求名单等责任。XR-048 限制网络用户资料的本地缓存，重连须更新。不能据此默认获准永久保存离线编年史。须先问清独立统计工具是否符合、哪些事实可长期保留、断网和解绑如何履行删除义务。通知微软不自动授予读取权。这些开发者条款与玩家主动下载的个人副本须分开评估。

## 能证明的字段

| 方法及版本 | 官方语义 | 准入结论 |
| --- | --- | --- |
| [Title History v2，GDK 2604，2026-12-02 更新](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2?view=gdk-2604) · [UserTitle v2](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/json/json-usertitlev2?view=gdk-2604) | 需要获授权的 Xbox 用户。只列有成就进展或解锁的作品。含作品标识、平台、服务配置、已得数等。`lastUnlock` 是最后获得成就时间。续页可能短于要求的页长。 | 有条件补安装前的部分作品。遗漏零进展乃至无成就游戏的风险成立。即使读完所有页也不能声称覆盖全部玩过、启动过或持有的作品。不把 `lastUnlock` 当作最后游玩时间或逐项事件。该对象规格未给逐月时长。 |
| [Achievements v2，GDK 2604](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/achievements/uri-achievementsusersxuidachievementsgetv2?view=gdk-2604) · [Achievement JSON](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/json/json-achievementv2?view=gdk-2604) | 需授权，区分可获得、进展中、已解锁。可按作品筛选，存在只给定义的模式。[Progression，2026-11-11 更新](https://docs.xbox.com/reference/live/rest/json/json-progression) 的官方检索正文将 `progression.timeUnlocked` 定义为首次解锁时刻，直开该页受限。REST 示例为带七位小数的 UTC 秒。挑战有效期与解锁时间不同。 | 只接收已解锁、身份范围和事件 ID 均明确的项。定义、进度和总数不生成事件。参考示例与对象页对状态命名并非完全相同，须核对真实版本、缺省值和跨作品共享成就。v2 `at` 接受带小数秒的 UTC 字符串，已用七位小数合成例通过 Schema 验证。需保持原精度，不得四舍五入越月或用显示精度去重。无时刻只保留可证窗口。 |
| [统计展示的配置说明](https://docs.xbox.com/services/xbox-services/player-data/stats-leaderboards/featured-stats/config/live-featuredstats-eb-portal) | 有内建时长显示。 | 未在上述资源中证实统一对外的任意作品时长字段、单位、历史区间或免开发者审批的访问范围。即便能验证累计，也不作月度拆分。 |

**推荐顺序**　不重复申请同一类活动文件。先用合成数据把活动线索、累计时长和解锁事件拆开。若后续另行获准，先请本人核实一款游戏统计页的时间范围与精度，以及活动文件的时间列含义。未证实实际发生时间的活动日期不进入 `activeDates`。仅有解锁日期时保留可证日历窗口，不伪造 UTC 时刻。随后再考虑伴侣资格、跨作品读取与缓存删除条件。
