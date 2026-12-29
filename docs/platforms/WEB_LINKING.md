# 网页版能从四个平台取得哪些记录

**公开资料核验日为 2026-12-26（UTC+8）。** 适用场景是朋友打开同一条 GOdyssey 网页链接，各自在自己的浏览器生成报告。沿用[协作与隐私约定](../../AGENTS.md)和[平台接入决定](../PLATFORM_ACCESS_PLAN.md)。本文是可行性判断，未开通网页连接、申请应用身份、访问玩家账号或处理个人文件。

**建议先开放「在此设备生成报告」，不要求登录，也不要求玩家申请 Key。** 玩家能手填自己核实过的记录，或自行选择已获准且已验证格式的本地文件。网页只在当前设备处理。需要更新时，玩家再次选择文件或补录。四家均未核到同时满足免玩家 Key、个人记录不经运营者服务器、可跨发行商读取完整历史并长期保留逐月明细的公开授权。

## 朋友打开链接后能做什么

| 平台 | 身份与授权机制 | 本人能核对的历史 | 网页入口建议 |
| --- | --- | --- | --- |
| [Steam 国际站](#steam) | OpenID 2.0 能验 SteamID。库和成就另需 Web API Key，并受可见性约束。 | Replay 有按月展示。持有清单、近期列表、单作成就分别回答不同问题。 | 可选取本人保存的简中回顾 MHTML，或按回顾补录。网页不接收 Key。 |
| [PlayStation](#playstation) | 官方支持部分第三方应用授权。独立网站自助接入及跨游戏历史权限未证实。 | 部分地区本人可取 Excel。Wrap-Up 限时展示年度概况，奖杯可逐项查看。 | 「补录年度回顾或单作」。已有 Excel 的本机解析优先做样本核验。 |
| [Xbox](#xbox) | Microsoft 账号可登录网站。Xbox 服务授权、游戏方共享设置和数据用途另有条件。 | 成就历史只覆盖部分作品，有些统计页面能看时长。 | 「补录单作统计或成就」。经核验的本人结构化文件可另行评估。 |
| [Nintendo Switch 与 Switch 2](#nintendo) | Nintendo Account 可向合作方分享部分账号信息。未核得游戏活动读取范围。 | 支持地区的 Nintendo Store 应用能看近期逐日活动和历史列表。 | 「补录近期活动」。地区性个人副本需要先核对字段与归属。 |

表中的入口都是建议。**手填、文件导入、账号验证、一次读取、持续同步、向他人分享**分别选择。只为在自己设备上看报告，无需先让网站知道玩家是谁。官网可见、账号登录成功、旧版曾连通和[桌面导入已支持某种输入](../backend/PLATFORM_HUB_IPC.md)，都不能单独证明网站有权取数。各区资格以账号所属服务和当地说明为准，不能按网页语言推断。遇到受限内容时不要求玩家公开资料或扩大数据收集范围。

## Steam

**2026-12-29 本地实现更新。** Studio 源码支持选择或拖入本人用 Chrome 或 Edge 保存的简体中文 Steam 回顾单文件网页。只读取文件中可见的月份和游戏卡片，按年份、月份和 AppID 核对，在当前页面内合并。详情见[回顾导入步骤](../PLAYER_QUICKSTART.md#用-steam-回顾补齐月份)。此入口不访问或跟踪分享链接，没有部署到线上。桌面专用的本机 Steam 补名功能不会在网页端运行。

- **身份。** [Valve 网站认证说明](https://partner.steamgames.com/doc/features/auth#website)支持网站引导玩家到 Steam 登录，验证返回声明后取得 64 位 SteamID。登录与 Steam Guard 全程留在 Valve。即使验证成功，页面也至多显示「身份已确认，尚未读取游戏记录」。OpenID 不附带库、成就、Replay 或持续刷新权限。
- **跨作品数据。** [GetOwnedGames 和近期游戏](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)需用户认证 Key。可见的持有库可以包含不同发行商的作品，免费游戏有单独选项，单作时长方法另要求 Key 关联该 AppID。[GetPlayerAchievements](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)按 SteamID 和 AppID 查询，亦需 Key。[游戏详情与总时长隐私](https://store.steampowered.com/news/posts/?appids=593110&enddate=1528828991)能影响可见范围。登录不解除私密设置。持有、近期、累计和解锁均不足以还原任意历史月。
- **为什么暂不开放网站取数。** [用户与发行商 Key](https://partner.steamgames.com/doc/webapi_overview/auth)各有条件。[Web API 条款第 2 节](https://steamcommunity.com/dev/apiterms)允许符合条件的登记应用按用户请求提供个人用途数据，要求密钥保密、公布隐私政策并说明保存内容及所在国家等。把 Key 放入网页会暴露给访问者。用站方服务代查会让玩家标识和库数据经过站方，与本项目边界冲突。桌面个人版的本人 Key 不移植到网页。[Steam OAuth](https://partner.steamgames.com/doc/webapi_overview/oauth)需 Valve 发放 Client ID，官方说明只支持计划提供跨平台云同步或创意工坊支持的申请，且部分方法仍需发行商 Key。编年史用途未满足该条件。
- **回顾降级。** [Valve 的 Replay 月度展示说明](https://store.steampowered.com/news/posts/?enddate=1735239638)和[2026 公告](https://store.steampowered.com/news/app/593110/view/685272339021037992)支持本人查看。按[项目此前逐年核对](STEAM.md)，2022–2026 五份回顾均只覆盖当年 1 月 1 日到 12 月 14 日，排除离线等情形。已确认作品和月份即可记录足迹，比例须核清分母，十二月标部分覆盖。[隐私政策第 6.6 节](https://store.steampowered.com/privacy_agreement/)的结构化 HTML 指隐私面板。[公开 API 目录](https://partner.steamgames.com/doc/webapi)及上述资料未证实 Replay 有正式 HTML/JSON 文件导出或历年读取接口。即使[桌面解析器](../../app/src/manual/offline-batch-parsers.ts)能识别合成样本，网页也不引导抓取、另存源码或使用隐藏载荷。[订户协议第 4.C 节](https://store.steampowered.com/subscriber_agreement/)另有限制自动化交互的规定。[蒸汽平台](https://store.steamchina.com/privacy_agreement/)服务区单独核验。

## PlayStation

[Sony 欧盟设备数据渠道](https://www.playstation.com/en-pl/legal/eu-data-act/)允许符合条件的本人核验第三方代提的请求。未确认港服、跨作奖杯或自动更新。详见[PSN 地区复核](PSN_AUTH_REVIEW.md)。

- **授权。** [香港账号支持页](https://www.playstation.com/zh-hant-hk/support/account/manage-authorized-apps/)确认玩家可同意第三方应用访问部分数据，例如在线状态和游玩信息，并可取消连接。公开说明没有列出可供任意网站申请的单作累计、会话和跨发行商奖杯权限。[SIE 合作方流程](https://sonyinteractive.com/en/news/blog/showing-your-game-to-playstation/)面向游戏项目，审核与签约后可取得开发资料。仍需 Sony 明确接纳独立报告网站及具体用途。[香港条款第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)限制脚本和机器人交互，不自动登录、代申请或抓取活动页。
- **文件优先核查。** [香港个人数据请求](https://www.playstation.com/zh-hant-hk/support/account/data-request/)确认提供 Excel，第二封邮件最多等七天，收到后七天内可下载。页面未保证工作表、单位、时区或历史年限。[项目先前核对的表头](PSN.md)中有 `Gameplay Online`、`Date Of Play`、`Session Duration` 和 `Total Session`。先用合成文件验证，真实版本获准后再核对账号归属、行粒度、跨日、离线覆盖、时长单位及重复行。跳过交易和 Stars，不把次数当时长。不能确认时只接受本人明确核实的事实，不要求重新申请。另有[欧盟适用情形下的设备数据请求](https://www.playstation.com/en-ie/legal/eu-data-act/)，可能给 CSV/TSV，设备日志不足以证明某玩家的游玩时间。
- **年度与奖杯。** [2026 Wrap-Up 公告](https://blog.playstation.com/2026/12/08/relive-your-year-of-gaming-with-playstation-wrap-up-2026-available-starting-this-week/)和[日本站公告](https://blog.ja.playstation.com/2026/12/09/20261209-playstation-wrap-up-2026-o)列明活动至 **2027-01-08**，未说明统一关闭时区。受地区、成年资格、当年 PS4/PS5 至少 10 小时及数据收集设置限制。年度总时长、常玩榜和奖杯里程碑按年度展示，同年重看只更新修订。最早追溯至 2019 年的热门榜不能补全每年或每月。[奖杯详情](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/)按版本和奖杯组核对，只有日期时不补午夜，汇总数不生成逐杯事件。

## Xbox

[游戏网站授权流程](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/service-authentication/live-website-authentication)有 Xbox 用户同意与令牌交换的官方说明。该示例要由自有服务保管应用机密，不能把机密放进 Cloudflare 静态包或桌面程序。即使取得玩家同意，也要核实产品权限与开放统计范围。[App 资格和统计条件](XBOX_AUTH_REVIEW.md)尚待官方确认。单纯分享已核准的合成年报不需要登录。

- **身份和作品范围。** [Microsoft OIDC](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc)可验证个人 Microsoft 账号。[Xbox 游戏网站登录](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/service-authentication/live-website-authentication)还涉及发行方应用注册、玩家同意和 Xbox 服务授权。[自定义网站服务及依赖方配置](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/custom-service-config/web-services/live-web-services)只向具有相应权限的 Managed Partners 开放。[产品服务等级](https://docs.xbox.com/publishing/game-publishing/concepts/xbox-services)和[游戏数据共享配置](https://docs.xbox.com/services/xbox-services/fundamentals/portal-config/live-data-sharing-udc)说明游戏数据默认限本作，可按功能向其他应用开放。不能从注册成功推断所有发行商都开放了统计。
- **有权限也可能缺作品。** [Title History v2](https://docs.xbox.com/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2)只列有成就进度或解锁的作品。[成就进度字段](https://docs.xbox.com/reference/live/rest/json/json-progression)中的 `timeUnlocked` 表示首次解锁。[精选统计](https://docs.xbox.com/services/xbox-services/player-data/stats-leaderboards/featured-stats/config/live-featuredstats-eb-portal)包含游玩时长展示，未证明开放全库逐月读取。[隐私仪表板的活动日期](https://support.microsoft.com/en-us/accounts-billing/security/apps-and-services-activity-on-the-privacy-dashboard)表示微软接收数据的时间，不能直接认作游玩日。优先本人核实的单作累计与解锁日期，区分[支持地区](https://www.xbox.com/en-US/regions/)。
- **发行与留存。** [Xbox 认证 XR-048](https://docs.xbox.com/publishing/certification/console-cert-tested-requirements)对适用游戏的网络用户资料规定断网缓存与重连更新。[Microsoft Store 政策第 10.13 节](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)还涉及账号关联限制、数据用途、解绑删除及至少每 30 天检查删除请求名单。这些条款有各自适用对象。独立网页是否获准关联其他平台身份、跨年离线保存及如何履行撤权删除义务，须微软明确答复。不能直接套用于玩家手填或自行取得的个人副本，也不能据此默认网页豁免。

## Nintendo

[Nintendo 欧盟数据门户](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html)的设备数据访问与普通 Nintendo Account 应用登录有不同条件。尚未验证副本中的逐作日期与精度，[不接收整包个人导出](NINTENDO_AUTH_REVIEW.md)。

- **身份。** 任天堂支持合作方请求[分享 Nintendo Account 信息](https://en-americas-support.nintendo.com/app/answers/detail/a_id/27499/p/850/c/737)，示例包括昵称、邮箱和生日。玩家可以[撤销授权](https://www.nintendo.com/en-gb/Support/Troubleshooting/How-to-Manage-Services-with-Access-to-Nintendo-Account-Information-2483073.html)。生成报告无需这些字段。[开发者门户注册](https://developer.nintendo.com/web/development/register)涉及主机开发与发行资源，未查到独立网站读取不同发行商游戏历史的公开权限。[美国站使用条款](https://www.nintendo.com/us/terms-of-use/)限制未经提供的自动化访问。
- **按区核对。** 英国站的 [Switch](https://www.nintendo.com/en-gb/Support/Parental-Controls/How-to-Check-Play-Time-and-Usage-Activity-on-Nintendo-Switch-1494766.html) 和 [Switch 2](https://www.nintendo.com/en-gb/Support/Troubleshooting/How-to-Check-the-Play-Time-and-Usage-Activity-on-Nintendo-Switch-2-2879091.html)说明主机个人页及 Switch App 最多显示最近 20 款的累计。[美洲 Nintendo Store 支持页](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/p/172/c/495)说明从账号关联起可见历史，上传可能延迟。[美国应用介绍](https://www.nintendo.com/us/mobile-apps/nintendo-store/)明确近期逐日范围为过去一周。不能据此回填更早的每日时长。两代同一活动只记一次，约数不转精确秒数。家庭主机总量不归给个人，排除监护与儿童记录。港台按服务区另核，[腾讯国行](https://www.nintendoswitch.com.cn/topics/094ffc05-85aa-4091-9292-6f46f6215467)网络服务已调整，先保留手填。
- **个人副本。** [美国个人资料请求](https://www.nintendo.com/us/privacy-request/)可申请数字副本。[欧盟适用情形的数据门户](https://www.nintendo.com/en-gb/Legal-information/Data-Access-via-the-Data-Portal-3187296.html)要求关联设备，[数据条款](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html)列出 JSON，并区分本人经门户取得与第三方经验证后邮件接收。当前只评估本人取得的文件。两条途径均未核实逐用户、逐作、逐日计时字段和留存年限。

## 浏览器本地处理与将来授权的分界

1. **本地生成。** [浏览器 File API](https://www.w3.org/TR/FileAPI/)可以读取玩家主动选中的文件。先说明接受的版本与字段，仅在内存预览，展示来源、期间、覆盖、跳过项和重复项。玩家确认后才用于报告。禁止执行输入中的脚本、公式或外链，不联网补封面。清空或换人时移除原件、预览和派生结果，忽略旧任务迟到返回。文件名、原文、账号标识、令牌和报告内容不进入 URL、日志、分析或远程错误报告。载入公共网页仍有正常网络请求，不能宣称匿名或全程离线。
2. **身份回调。** [浏览器同源策略](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy)限制网页读取其他站点内容。另一个标签已登录不构成授权。即使只增加登录，站点也可能接触稳定标识、回调参数和会话信息。先确认是否确需身份、谁可处理、在哪些地区处理、日志与保留期、退出与解绑方式。未确认前不开放回调。禁止收集密码、验证码、平台 Cookie、客户端凭据或借用第一方应用身份。
3. **数据授权。** 逐平台先取得适用于独立网页的正式准入依据，限定账号区、用户本人、作品范围、可读字段、历史跨度、允许的处理方与存储期限。只读一款时不得先读全库再过滤。一次授权不默认刷新、跨平台关联或分享。任何站方代查、云端收件、后台刷新、第三方接收或公开个人报告都改变现有边界，必须先另行讨论产品及隐私安排并获得用户明确同意，同时满足平台许可。真实读取、保存和发行分别确认。
4. **证据不足。** 权限拒绝、过期、部分失败、漏页与明确零值分开显示。缺失隐藏，已知零保留，部分覆盖标「已知时长小计」。生涯时长、年度汇总和解锁事件不推算月时长。无时长但本人确认玩过可保留足迹。取消或临时失败不覆盖上次确认结果。明确撤权或要求删除时按适用范围停止处理并清除，不把技术缓存当成继续保留的许可。

**将来评估浏览器直连时还需单独验证技术条件。** 官方必须支持该类网页客户端，允许目标站点[跨源读取](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)，且整个取数过程无需把应用私钥交给浏览器。只有身份回调成功或接口在桌面可读都不够。若平台要求由服务端持密调用，维持本机导入，不增加中转服务。

## 最小合成验收

本次已在本机运行 `node --test --test-concurrency=1 ./docs/platforms/check.import-contracts.synthetic.mjs`，[8 组既有检查](check.import-contracts.synthetic.mjs)全部通过，覆盖[7 个正例与 25 个反例](../contracts/fixtures/platform-imports.synthetic.json)。这些检查验证归一化输入和统计规则。以下网页验收仍待实现，使用隔离浏览器、合成文件和模拟授权响应，全程不访问真实平台。

| 合成操作 | 通过标准 |
| --- | --- |
| 两位朋友分别打开同一空白链接，再在同一设备清空后换人。旧解析任务迟到。 | 各自只看到自己的输入。公共资源预载完成后断网仍能生成。在线复测导入、取消、报错和清空时，网络与日志中没有测试标记、文件名和个人字段。 |
| 模拟四家仅返回身份、用户取消、只授权一款却返回多款、授权过期及撤销。 | 仅验身不生成任何记录，无权限不发取数请求。范围错误整批拒绝，无自动扩权、重试换源或假零值。撤销后不能用旧授权恢复读取。 |
| Steam 月卡只有 23% 且未知分母，十二月截至 14 日。 | 保留已确认的月份足迹，不生成分钟或跨作排名，十二月不标完整月。 |
| PSN 合成 Excel 混入交易、Stars、重复行、未知单位。同年两版年度卡。 | 交易和收藏不计游玩，重复只算一次，单位未知不计时长。年度修订替换旧值，不拆月。 |
| Xbox 同账号同一 SCID 跨设备重复，另有无时刻解锁与跨月接收日。 | 已确认共享的同一统计只算一次，不用接收日或占位时间造月份。 |
| Switch 与 Switch 2 重报同一活动，另给「至少 50 小时」、家庭合计和 `unlocks`。 | 个人活动去重，约数不填精确时长，家庭合计不归个人，系统成就字段即使为空数组也拒绝。 |
