# Xbox 个人授权与减少手录复核

2026-12-26 · 适用于 GOdyssey 本机 Windows 工具 · [平台决策](OFFICIAL_GATES.md) · [官网入口](WEB_LINKING.md) · [Xbox 取数依据](XBOX.md)

**近期优先用跨设备历史选作品，再核对单作统计。** 官方 PC 应用已有这两个入口。现有批量文本支持录入作品与累计时长。没有找到官方承诺向独立个人工具开放全库逐月明细。单独做 Microsoft 账号登录也不会增加报告内容。

**优先问微软能否按非游戏 App 申请开通，再核对开放统计。** [微软的合作方步骤](https://docs.xbox.com/services/xbox-services/fundamentals/portal-config/live-setup-partner-center-partners)明确允许选择 App 产品类型。个人年报工具能否获得对应资格、跨作品读取权和数据保留许可仍待确认。仅依据公开资料与项目代码复核，未注册应用、登录、访问玩家文件、申请导出、发起平台请求或联系微软。

## 玩家现在可以少录哪些内容

| 顺序 | 官方入口和操作 | 可用于报告的范围 |
| --- | --- | --- |
| 1. 找到近期玩过的游戏 | [Xbox 电脑应用，香港](https://www.xbox.com/zh-HK/apps/xbox-app-on-pc)是应用介绍与下载页。安装后看侧栏 Most Recent，或 My Library → Play history。主机看首页 Play history。[Xbox 跨设备历史正式推送说明](https://news.xbox.com/en-us/2025/08/28/xbox-august-update-cross-device-play-history-controller-updates/) | 可一次核对主机与 PC 上的近期作品。仅凭排序不能确定哪天、哪个设备或玩了几分钟。不要把可云玩、已安装或已购列表当成游玩证据。 |
| 2. 核对单作 | 在库或侧栏选中一款游戏打开 Game Hub。[正式推送说明](https://news.xbox.com/en-us/2024/04/10/april-2024-update-game-hubs-now-available/)和[指标示例](https://news.xbox.com/en-us/2024/02/26/game-hubs-are-available-now-for-xbox-insiders-on-pc/)分别说明入口和总时长、最近游玩、成就摘要。[香港手机应用](https://www.xbox.com/zh-HK/apps/xbox-app-on-mobile)也可筛选成就。 | 逐作以实际可见的标签、单位和精度为准。总时长归生涯，明确的单次游玩日期最多证实当天活动。只有成就日期只记成就，缺失不补零。 |
| 3. 复制多行文字 | 玩家可用 Windows [截图工具的文本操作](https://support.microsoft.com/en-us/windows/apps/use-snipping-tool-to-capture-screenshots)在本机识别小块文字。先确认截图自动保存位置和剪贴板同步设置，仅框作品名和数值，避开好友与账号。无需使用搜索、分享或上传功能。 | 单作可在[粘贴官方记录](ASSIST.md)核对候选，批量时按下方列序整理。核对天、小时、分钟及同名版本。截图工具可自动保存，识别在设备上执行不保证保存目录没有云同步。 |
| 4. 按需补历史 | [2026 XBOX Playback 与网页版 Archive](https://news.xbox.com/en-us/2026/11/12/xbox-playback-25th-anniversary-review/)展示首款、总时长、最常玩作品、突出年份、连续纪录和里程碑，按可用数据生成。 | 仅公告列明的 15 国开放至 **2026-12-31**，名单未列中国内地、香港、台湾和日本。至少 1 玩家分数、1 成就及 1 分钟合资格游玩，主机入口另要求主机游玩达到 1 分钟。跨年摘要不得写成本年或各月。 |
| 5. 留存后续线索 | [PC 赛后回顾试用公告](https://news.xbox.com/en-us/2026/02/18/available-for-xbox-insiders-on-pc-postgame-recaps/)说明部分会话后可展示解锁与捕获。 | 公告面向 Insiders，且回顾只在部分会话出现。无须为此加入预览，不能据此还原完整场次。 |

[现有文本解析](../../app/src/manual/offline-batch-parsers.ts)接受竖线或制表符分列。下例为合成数据，第三列均是**单作累计**，不要求玩家寻找技术标识。跨设备汇总若无法确认具体硬件，设备栏可写“Xbox”，不要把空设备列的默认值当作已知硬件。

```text
纸岛 | Xbox | 2小时15分钟
蓝桥 | PC | 1日3小时5分钟
```

[单条表单](../../app/src/manual/platform-input.ts)另支持只有日期或有明确时区的成就。[后端规则](../../backend/src/store/platform/xbox_nintendo.rs)对同一游戏的重复累计取最大值，保留 0。已有明确标识的作品须沿用原标识，遇同名版别先核对。相同累计不能按设备相加，两次累计差额不能证明发生在哪天。当前批量入口需要结构化文字，不会自动解读任意截图或微软整份隐私档案。

## 本机能自主部署到哪一步

| 方案 | 官方条件 | 对个人工具的判断 |
| --- | --- | --- |
| Microsoft 个人账号身份 | [应用注册快速入门](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)列出 Azure 有效订阅、租户及至少 Application Developer 权限，可选 Personal accounts only。用自有应用 ID、已登记的[桌面系统浏览器回调](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-configuration)、[授权码与 PKCE](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow)。[openid](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc)提供本应用识别用户的 `sub`。 | 开发者满足条件后可做身份核对。`sub` 不能当作 Xbox 用户标识 XUID。只做身份无须申请邮件、通讯录或离线续期。个人账号须用[支持个人账号的公共云](https://learn.microsoft.com/en-us/entra/identity-platform/v2-supported-account-types)，国家云不支持这类账号。 |
| 原生公开客户端直接读 Xbox | [设备码](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code)支持个人账号，面向输入受限设备。[公开客户端](https://learn.microsoft.com/en-us/entra/identity-platform/msal-client-applications)不能保管应用机密。 | 通用 PKCE 与设备码文档只确立 Microsoft 身份平台的流程。本轮未找到明确允许未签约的个人工具凭 `XboxLive.signin`、PKCE 或设备码直接取得跨作本人数据的 Xbox 条款或公开示例。不能把网站密钥装入桌面程序。 |
| 游戏网站的个人同意 | [Xbox 网站用户授权，2026-12-07 更新](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/service-authentication/live-website-authentication)明确列出自有 Entra 个人账号应用、回调、服务端保密、玩家同意、`XboxLive.signin`、Xbox 用户令牌与 XSTS。文中讨论只读资料、统计等用途。 | 确有用户授权方案。该文示例需要可妥善保密的自有服务，未证明本机无服务方案可用，也没有写明每种用户授权都须先取得商业伙伴证书。若转为服务部署，需另定数据流和许可，当前不部署。 |
| Windows 游戏身份 | [XUser](https://docs.xbox.com/build/core-features/common/user/xuser-crossplatform)在 Windows 通过系统游戏运行时处理登录。[XUserGetId](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/system/xuser/functions/xusergetid?view=gdk-2604)取得 XUID。[Windows GameList](https://learn.microsoft.com/en-us/uwp/api/windows.gaming.preview.gamesenumeration)仅列本机游戏且须微软特别开通。 | 系统已登录不能给任意程序授予历史读取权。游戏运行时身份仍需检查产品、目标服务和资源权限。 |
| GDK 与发行计划 | [微软 2026 年开发入口说明](https://developer.microsoft.com/en-us/games/articles/2026/03/gdc-2026-press-start-get-your-pc-game-ready-for-xbox-in-one-day/)已公开 GDK。按[合作方入门](https://docs.xbox.com/home/onboarding)提交主体资料、签保密协议、同意开发者协议、登记 Partner Center 并完成相应验证。[有限服务](https://docs.xbox.com/publishing/game-publishing/concepts/xbox-services)仅供开发沙箱，无成就或带服务零售发行，完整服务视发行协议而定。 | 没有查到新设的免审核个人跨游戏统计计划。能自行开始登记或获得开发环境，不等于工具取得正式服务和跨发行商权限。消费产品看[Xbox 地区清单](https://www.xbox.com/en-US/regions/)，开发者资格另查。 |
| 合作方网站、伴侣应用与服务调用 | [配置 Web Services](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/custom-service-config/web-services/live-web-services)限具备相应账户权限的 Managed Partners。[服务间调用](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/s2s-calls/live-title-service-calls-xbox-live)涉及商业伙伴证书和作品授权。[数据共享](https://docs.xbox.com/services/xbox-services/fundamentals/portal-config/live-data-sharing-udc)允许作品方按功能为应用或服务配置只读或完整访问。 | 单作获得明确授权是可行的合作方向。产品默认隔离，须分别检查每一种资源有没有更宽的公开读取规则。 |

## 不发行游戏的最低门槛

**最接近年报工具的现行渠道是 Managed Partners 的 App 路线。** [Xbox 2026-11-11 的配置说明](https://docs.xbox.com/services/xbox-services/fundamentals/portal-config/live-setup-partner-center-partners)把 App、Game 与 Game demo 并列。具备合作方资格后，可准备应用原型和合成截图，在 Partner Center 建立 App 产品定义、选择沙箱，完成后从 App setup → Identity details 取得 Store ID，再交微软代表申请启用 Xbox services。此步骤未列先发布一款游戏的条件。后续仍有配置发布与测试，尚未找到个人独立工具自助取得代表、获准零售使用及读取其他发行商数据的明确办法。**先问资格，暂不为探路而注册或提交身份证明。**

| 看似门槛更低的入口 | 已查明的范围 |
| --- | --- |
| 普通 Microsoft Store 应用 | [个人开发者新流程](https://learn.microsoft.com/en-us/windows/apps/publish/whats-new-individual-developer)覆盖近 200 个市场，免注册费，需要身份证件和本人照片核验。[非游戏 UWP 包](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/upload-app-packages)在符合架构和 SDK 条件时可选 Xbox One 发行。两份说明均未授予游戏历史读取权，现有桌面包也不能直接视为相应 UWP 包。 |
| Xbox Live Creators Program 与旧 SDK | [玩家数据说明](https://learn.microsoft.com/en-us/gaming/gdk/docs/services/player-data/live-playerdata-overview?view=gdk-2510)允许该计划的作品使用游戏托管统计。[2026-12-01 成就规则](https://docs.xbox.com/services/xbox-services/player-data/achievements/live-achievements-eb-vs-tm)仍排除该计划使用游戏托管成就。这两项规定针对作品集成，不能据此断定外部读取任意成就的资格。[PC GDK 测试](https://learn.microsoft.com/en-us/gaming/gdk/docs/gdk-dev/get-started/get-started-home?view=gdk-2604)要求已启用服务的产品配置。旧版 [Windows 游戏存档 API](https://learn.microsoft.com/en-us/uwp/api/windows.gaming.xboxlive.storage.gamesaveprovider.getforuserasync?view=winrt-28000)也依赖该游戏的 Title ID 与 SCID，处理的是存档。 |
| 社区统计工具 | [Xbox Wire 2006 年报道](https://news.xbox.com/en-us/2006/08/16/some-new-xbox-community-activity/)列出 Xbox Community Developer Program（XCDP）下的小型独立统计网站。[微软研究团队 2012 年论文第 2 页](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/zimmermann-chigur-2012.pdf#page=2)记载通过该计划获得志愿者的游戏、成就及在线状态。[旧许可](https://nxeassets.xbox.com/shaxam/0201/13/1e/131e522e-7fa6-409d-bc74-feddef12ddfb.pdf#page=1)限个人非商业用途，可中止且仅指明玩家卡和在线状态。报道和许可依据官网公开索引正文，论文可直接核读。未证实该计划仍接受申请或已有继任计划，不能将历史先例当作今天的接口许可。 |

## Xbox Web API 的重要例外与颗粒度

1. **开放统计可以跨客户端。** [UserStats 单项](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/userstats/uri-usersxuidscidsscidstatsget?view=gdk-2604)与[批量统计](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/userstats/uri-batchpost?view=gdk-2604)公开正文把统计分为开放与受限，排行榜属于开放统计。Windows、网页等客户端在有效 XSTS、用户获准进入目标沙箱并通过资源校验时，可以读取开放项。一次请求能跨多个服务配置 ID（SCID），须已知每个配置对应的统计名。此处依据 GDK 2604 页面，正文标注更新于 2025-11-06，尚未核得更新版本的同等承诺。
2. **零售沙箱与具体资源分开授权。** [沙箱与内容隔离](https://docs.xbox.com/services/xbox-services/fundamentals/sandboxes/live-advanced-sandboxes)说明 RETAIL 向零售用户和设备开放，也描述游戏调用服务时的作品身份和资源控制。[内建统计](https://docs.xbox.com/services/xbox-services/player-data/stats-leaderboards/featured-stats/config/live-featuredstats-eb-portal)有游玩时长展示。未证实其统一开放名称、单位、代际覆盖或时间区间。应先就**一款已获准作品的一个已定义统计项**咨询，不能从界面标签猜接口字段。
3. **成就历史有筛选。** [Title History v2](https://docs.xbox.com/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2)仅涵盖成就有进展或已解锁的作品。[UserTitle](https://docs.xbox.com/reference/live/rest/json/json-usertitlev2)的 `lastUnlock` 是末次获得成就的时刻。[Achievements](https://docs.xbox.com/reference/live/rest/uri/achievements/uri-achievementsusersxuidachievementsgetv2)的 [Progression](https://docs.xbox.com/reference/live/rest/json/json-progression) 中 `timeUnlocked` 表示首次解锁时刻。后两种对象的字段说明依据微软公开检索正文。读完所有页仍可能缺作品，不能推导游戏场次、末玩或游玩分钟。

[微软 API 使用条款](https://learn.microsoft.com/en-us/legal/microsoft-apis/terms-of-use)要求遵守具体文档、适用协议、注册和顾客授权范围。使用自有应用身份，禁止借用其他产品凭据或越权。[2026 年 Xbox 规则变更](https://docs.xbox.com/publishing/certification/xr-change-history)已移除旧 XR-007 及其 PC 版本，应核对现行 [Microsoft Store 政策 10.13](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)。该节面向符合其范围的游戏体验，其中 10.13.8、.9、.11 约束缓存刷新、账号跨服务关联、用途、解绑删除及至少每 30 天检查删除请求。独立个人编年工具是否落入该范围、能否长期本机备份及与其他平台并列展示，均需单独确认。不得把旧文中的伴侣应用通知视为现行通行许可。

## 本人导出和跨服务可携

- [Microsoft 服务协议第 2.c 节](https://www.microsoft.com/en-US/servicesagreement)允许本人验证后从隐私面板或产品界面取得可导出数据并迁移，安全和知识产权等可能限制范围。[隐私声明 Xbox 章节](https://www.microsoft.com/en-US/privacy/privacystatement)列有单作时长、成就与进度。[Xbox 第三方数据共享说明](https://www.xbox.com/zh-CN/legal/ThirdPartyDataSharing)描述与对应游戏或应用发行商的共享。这些材料没有承诺将全部收集项逐列交付给本人或任意第三方工具。
- **未找到 `ProductAndServiceUsage.csv` 的官方列字典。** 用文件全名、去扩展名和产品活动类别检索微软公开资料，未证实名称稳定、时间列名、时区、记录是接收还是发生、是否含持续时长、保留区间或主机覆盖。[应用与服务活动说明](https://support.microsoft.com/en-us/accounts-billing/security/apps-and-services-activity-on-the-privacy-dashboard)只明确面板按日展示的是微软收到数据的时间，离线后可能延迟数天。不能反过来定义任一 CSV 列。即便某列形如 UTC 时刻，也无法仅凭格式认定是游玩事件。
- [隐私面板范围](https://support.microsoft.com/en-us/accounts-billing/security/view-your-data-on-the-privacy-dashboard)和[隐私 FAQ](https://www.microsoft.com/en-us/privacy/faq)提供缺失项的咨询渠道。若今后玩家另行同意，在本机先核对单一相关文件的列名与官方定义，姓名、账号、设备编号、聊天和其他产品数据均不进入报告。未明确发生语义的行仅用于玩家选作品，不能生成活动日、分钟或月度分布。
- [Microsoft Graph 权限表](https://learn.microsoft.com/en-us/graph/permissions-reference)检索 Xbox、achievement、gamertag、gaming 均未匹配，未找到面向个人账号的 Xbox 成就读取权限。[个人数据导出](https://learn.microsoft.com/en-us/graph/api/user-exportpersonaldata?view=graph-rest-1.0)面向组织用户，个人 Microsoft 账号委托不受支持。[最近活动](https://learn.microsoft.com/en-us/graph/api/projectrome-get-recent-activities?view=graph-rest-1.0)对个人账号只返回调用应用自己创建的活动。
- [微软 GDPR 数据请求说明](https://learn.microsoft.com/en-us/compliance/regulatory/gdpr-data-subject-requests)提到获取可迁移的电子副本，独立个人账号由本人通过消费者隐私面板办理。微软公开的 [DSA 第 40 条数据入口](https://support.microsoft.com/en-us/bing/providing-bing-datasets-access-for-researchers)针对 Bing 研究项目。[美国州法授权代理说明](https://www.microsoft.com/en-us/privacy/authorized_agent_guidance)另有地域限制，对账号关联数据仍要求有效登录。这些资料均未提供 Xbox 年报工具自动代收接口。
- [欧洲经济区 Windows DMA 申请](https://support.microsoft.com/en-us/windows/privacy/how-to-submit-a-dma-request-for-windows-data-or-interoperability)第 6(9) 条支持最终用户或其授权第三方免费请求 Windows 使用情境中的数据可携。表单全球可访问，适用范围仍受法域和 Windows 使用情境限制，未承诺 Xbox 主机、云游戏或全账号记录。第 6(10) 条另针对商业用户自己的软件。

## 待咨询问题草稿

尚未发送。优先向 [Xbox 开发者合作入口](https://developer.microsoft.com/en-us/games/partner)说明单人、只读、本机保存、无中转服务和无广告，再向[微软隐私团队入口说明](https://www.microsoft.com/en-us/privacy/faq)核实副本。首次咨询不附玩家标识或文件。

1. 不发行游戏的个人 Windows 年报工具能否按 App 类型加入 Managed Partners？无现成微软代表时，应向哪个团队提交资格咨询？XCDP 是否有现行继任计划？请说明适用地区、主体、最低原型与审核要求。
2. 能否用自己的个人账号类型 Entra 注册、系统浏览器 PKCE 或设备码，在没有保密服务和合作方证书时使用 `XboxLive.signin`，获取仅本人的零售 XSTS？作品 ID、回调和权限要求各是什么？
3. 现行 UserStats 是否延续对开放统计的读取？能否以单一账号、单一获准作品起步？官方如何取得可用的 SCID、时长项名称、精度和时间范围？跨作品时是否须各发行商逐一开通？Title History 和 Achievements 是否另有准入条件？
4. 本机长期保存本人累计、成就日期及其备份，和其他平台并列展现，适用何种协议？断网、撤销授权、删除名单、恢复旧备份与分享派生报告分别如何处理？
5. 面向相应地区个人账号，能否取得只含 Xbox 的机器可读副本？请提供产品与服务使用文件的现行名称、版本、字段字典、事件时间与接收时间区分、时区、单位、离线上传和主机、PC、云端重复规则以及可覆盖年份。
