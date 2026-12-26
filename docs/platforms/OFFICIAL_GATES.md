# 从官方页面核对本人游戏记录

2026-12-26 核对公开说明。下列官网由玩家自己打开。本轮没有登录、申请副本、访问个人档案或实测登录后页面。**只有点「用 Steam 登录」才会回传经 Valve 验证的身份。** 其他官网按钮用于查阅资料，GOdyssey 不会收到账号授权或游戏记录。

已有港服 PSN Excel 可先在本机预览。Xbox 和 Switch 优先对照官方应用或主机填写，暂未确认能直接导入目标地区的个人数据副本。

Assist 在三个平台都有「粘贴官方记录」，可先核对候选再填表。见[文字格式、官方授权进展和咨询草案](ASSIST.md)。所有示例为合成记录。

在「我的报告 → 平台与导入」先选一个来源。回到程序后，选择已有的兼容文件，或按官方显示填写一款游戏。选文件即在本机解析，手录点「生成内存预览」。首次核对后先点「放弃预览」。范围和单位都确认后再决定是否写入。详见[首验卡和批量格式](FIRST_CHECK.md)。

## Steam

| 入口 | 玩家操作和数据范围 |
| --- | --- |
| 用 Steam 登录 | 在系统浏览器完成登录与 Steam Guard。[Valve OpenID](https://partner.steamgames.com/doc/features/auth#website)只返回个人 SteamID，应用监听本机一次性回调，最多等待 3 分钟。无法返回时可手填本人 SteamID。 |
| 查看已有 Key | 仅个人版需要。本人在 [Steam 开发者页面](https://steamcommunity.com/dev/apikey)查看已有 Key。遵守 [Valve 的使用条款](https://steamcommunity.com/dev/apiterms)。请勿把 Key 发给他人。 |
| 只读拉取并预览 | 另行发起[带 Key 的请求](https://partner.steamgames.com/doc/webapi_overview/auth)。首次先核对一款本人拥有的作品，之后可读取[可见游戏库](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)和[单作解锁](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)。正式提交需本人再次确认。 |
| 打开 Steam 回顾 | 对照[本人年度回顾](https://store.steampowered.com/replay/)填写，或在本机选择已保存且带数据的网页。不能把回顾比例还原成精确小时。 |

## 香港 PlayStation

| 建议按钮 | 玩家操作与限制 |
| --- | --- |
| [查看 2026 年度回顾](https://wrapup.playstation.com/) | [繁中公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup)列香港开放时间，[日本公告](https://blog.ja.playstation.com/2026/12/09/20261209-playstation-wrap-up-2026-o)明确活动至 **2027-01-08**，关闭时区未明。需当地成年账号、2026 年 PS4 或 PS5 累计至少 10 小时。PS5 还涉及当年同意收集完整资料。回顾仍会更新。年度总数不分摊到月份，单填年度卡只能预览。 |
| [查看港服 Excel 申请步骤](https://www.playstation.com/zh-hant-hk/support/account/data-request/) | 已有本人副本可直接选文件。需要申请时，由本人点说明第一步「帳戶管理」→「私隱設定」→「資料存取要求」→「索取資料」。第二封邮件最长等七天，收到后七天内下载。索尼未保证工作表和计时单位。仅预览含可核对的 `Gameplay Online` 的工作簿。 |
| [打开港服账号与游戏库](https://www.playstation.com/zh-hant-hk/your-account-for-playstation/) · [查看奖杯说明](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/) | 账号页有「登入以管理帳戶」与「登入以檢視您的遊戲保存庫」。持有不等于玩过。PS5 在头像 → 奖杯 → 游戏中查单杯。PS4 在奖杯页选游戏，可按获得日期排序。版本分开，只有日期就只填日期。 |

## Nintendo Switch 与 Switch 2

程序的两个游玩记录入口分别指向[美洲 Nintendo Store 操作说明](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/p/1122)与[日区应用介绍](https://www.nintendo.com/jp/mynintendo/app/index.html)。近期逐日记录可按实际设备一次选一天。Switch App 的个人资料和 Nintendo Store 的近期记录分开核对。

| 建议按钮 | 玩家操作与限制 |
| --- | --- |
| [打开 Nintendo Account](https://accounts.nintendo.com/) | [账号说明](https://support.nintendo.com/tw/nintendo_account/index.html)列出设置、余额和购买记录。核对本人账号即可，购买日期不能证明当天玩过。 |
| [香港 Switch App 说明](https://www.nintendo.com/hk/nintendo-switch-app/index.html) · [台湾 Switch App 说明](https://www.nintendo.com/tw/nintendo-switch-app/index.html) | 主机 HOME → 本人头像 → 个人档案，或在已关联的手机 Switch App 点右上头像后下拉。[初代](https://www.nintendo.com/en-gb/Support/Parental-Controls/How-to-Check-Play-Time-and-Usage-Activity-on-Nintendo-Switch-1494766.html)和[二代](https://www.nintendo.com/en-gb/Support/Troubleshooting/How-to-Check-the-Play-Time-and-Usage-Activity-on-Nintendo-Switch-2-2879091.html)英区说明列最近最多 20 款累计，以本区实际显示为准。[港服 Switch 2 的 23.0.0 更新](https://support.nintendo.com/hk/switch2/update/index.html)会逐步合并更新后玩过的同款跨机时长，别把两台显示值相加。 |
| [日区 Nintendo Store 应用说明](https://www.nintendo.com/jp/mynintendo/app/index.html) | 用关联账号登录手机应用，查看「あそんだソフト」及[近期记录](https://www.nintendo.com/jp/topics/article/4d112563-0098-4f9e-9594-c1731b0f9c12)。可核对首玩日、常玩作品及**最近一周**的逐日记录。逐日分钟和累计分开。只有约数时不填精确分钟，另有明确游玩日才能按日记足迹。 |
| [腾讯国行服务调整说明](https://www.nintendoswitch.com.cn/topics/094ffc05-85aa-4091-9292-6f46f6215467) | 腾讯国行 Switch 相关网络服务于 2026-05-15 22 时停止。仅据本人能核实的内容手填。按实际使用的服务区选择，不能凭所在地推定。 |

**年度回顾**　未查到上述地区 2026 游戏年度回顾的正式入口。美国站 2026 年 1 月的公告对应 [2025 回顾](https://www.nintendo.com/us/whatsnew/rediscover-your-playful-past-with-the-nintendo-switch-2025-year-in-review/)。

**个人副本**　[日本个人信息披露](https://support.nintendo.com/jp/legal-notes/personal-information-request/index.html)要求邮寄申请表和身份证明，每次 500 日元，邮费等另计。[香港](https://www.nintendo.com/hk/about_hp.html)和[台湾](https://www.nintendo.com/tw/about_hp.html)网站的查阅渠道未保证取得逐作历史。[美国个人副本](https://www.nintendo.com/us/privacy-request/)和[欧盟设备数据门户](https://www.nintendo.com/en-gb/Legal-information/Data-Access-via-the-Data-Portal-3187296.html)各有适用范围。未核实港台或日本有可即时下载的游戏记录文件。

## Xbox

| 建议按钮 | 玩家操作与限制 |
| --- | --- |
| [打开 Xbox 账号介绍](https://www.xbox.com/zh-hk/live) · [查看 Xbox 电脑版说明](https://www.xbox.com/zh-HK/apps/xbox-app-on-pc) | 在 Windows 的 Xbox 应用登录本人账号。按[游戏中心说明](https://news.xbox.com/en-us/2024/02/26/game-hubs-are-available-now-for-xbox-insiders-on-pc/)，从库或侧栏点一款 → 成就 → 显示全部。该说明来自预览版，以当前客户端为准。[手机应用](https://news.xbox.com/en-us/2021/05/11/may-2021-xbox-update/)的成就游戏页也可查统计。仅录明确标示的累计与已获成就，不从成就倒推时长。未核到稳定的本人全库统计网页直链。 |
| [打开微软隐私仪表板](https://account.microsoft.com/privacy) | 登录后查「应用和服务活动」，仅在有相应选项时自行下载。[微软服务协议第 2.c 节](https://www.microsoft.com/en-US/servicesagreement)允许通过仪表板或产品取得可导出的数据，未保证 Xbox 专用包或逐作时长。[活动日期表示微软收到数据的时间](https://support.microsoft.com/zh-cn/accounts-billing/security/apps-and-services-activity-on-the-privacy-dashboard)，不能据此归月。不要导入整包。 |
| [查看 Xbox Playback 适用地区](https://news.xbox.com/en-us/2026/11/12/xbox-playback-25th-anniversary-review/) · [美区活动页](https://www.xbox.com/en-US/playback) | 25 周年生涯回顾至 **2026-12-31**。官方列出的 15 个市场不含中国大陆、香港、台湾及日本。符合条件的玩家可在公告中进入视频与 Playback Archive，至少要有 1 点玩家分数、1 项成就、1 分钟有效游玩。记录可能不全，不能当作 2026 全年明细。 |

## 正式授权还缺什么

已逐项复核 [Xbox 的 App 路线与开放统计](XBOX_AUTH_REVIEW.md)、[PlayStation 工具合作及港服适用范围](PSN_AUTH_REVIEW.md)和 [Nintendo 账号与设备副本条件](NINTENDO_AUTH_REVIEW.md)。可申请的渠道还需平台确认应用资格、个人授权和相应字段。

- **PSN** 允许玩家[管理已授权应用](https://www.playstation.com/zh-hant-hk/support/account/manage-authorized-apps/)。[SIE 合作流程](https://sonyinteractive.com/en/news/blog/showing-your-game-to-playstation/)面向游戏项目。尚未核得独立 Windows 工具自助读取跨作品会话、累计和奖杯的权限。需索尼明确批准用途与字段。
- **Nintendo** 允许[合作方请求部分账号信息](https://en-americas-support.nintendo.com/app/answers/detail/a_id/27499/p/850/c/737)。未核得跨作品游玩记录范围。[主机开发者注册](https://developer.nintendo.com/web/development/register)不能证明获准在 PC 读取历史。
- **Xbox** 注册自己的[桌面公共客户端](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-configuration)后，可验证 [Microsoft 账号身份](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc)。读取 Xbox 记录还需[产品准入](https://docs.xbox.com/publishing/game-publishing/concepts/xbox-services)、玩家同意和相应[游戏数据共享权限](https://docs.xbox.com/services/xbox-services/fundamentals/portal-config/live-data-sharing-udc)。有限服务仅供开发沙箱，不支持成就或在零售版启用服务。获准后可评估[有成就进度或解锁的作品](https://docs.xbox.com/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2)及[首次解锁时刻](https://docs.xbox.com/reference/live/rest/json/json-progression)，仍缺全库逐月时长的依据。

**Xbox 发行前复核**　[XR-048](https://docs.xbox.com/publishing/certification/console-cert-tested-requirements)约束适用游戏的用户资料缓存。[认证变更记录](https://docs.xbox.com/publishing/certification/xr-change-history)列明已移除 XR-007 及其 PC 版本。须向微软确认独立工具资格、[商店政策第 10.13 节](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies)的适用范围、留存、解绑和删除责任。

**官网查阅边界**　由玩家点击固定 HTTPS 入口后才打开系统浏览器，不预取、不读取 Cookie。账号、应用说明和活动分别标明。活动过期后撤下当年入口。Xbox 与 Nintendo 的本机文件须符合[现有格式](FIRST_CHECK.md)。部分公告和支持页依据官方站点的检索正文核对，未测试登录后的地区可用性。
