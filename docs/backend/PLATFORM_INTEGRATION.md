# 平台对接专题建议

**2026-12-24 更新**　当前以[主工程确认的首轮范围](../PLATFORM_ACCESS_PLAN.md)为准。[Steam 个人版内存预览](STEAM_PREVIEW.md)已用合成回包验证。[PSN 手工核对草案](PSN_ENTRY_DRAFT.md)独立演练年度修订、单作累计与奖杯精度。两项都没有连接平台或开放个人写入。下文保留最初的调查问题和历史判断。

2026-12-23 · 后端草案，供主会话评审。仅核对公开官方资料，尚未授权或执行真实接入。

建议把[首个里程碑](FIRST_MILESTONE.md)的来源调查提前到当前迭代，与离线开发并行。由主会话协调一个专题，四个平台共用一套验收标准。Steam 分开评估 Web API 和年度回顾，共五项。第一轮要回答两个问题。

- **补历史**　安装前的某年某月，能否确认玩过哪些游戏、每款玩了多久？能追溯几年，覆盖整月还是只列热门游戏？
- **持续更新**　安装后，能否在玩家免申请 Key、桌面包不含开发密钥、玩家数据不经第三方中转的条件下更新？若需玩家每年自行取得新文件，明确标为本机导入。

## 首轮调查

| 渠道 | 官方资料能确认什么 | 先核实什么 |
| --- | --- | --- |
| Steam Web API | [浏览器 OpenID](https://partner.steamgames.com/doc/features/auth#website)确认 SteamID。[游戏库](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)受可见性限制，和[单款成就](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)都要求 Key。[Valve 条款](https://steamcommunity.com/dev/apiterms)要求 Key 保密。 | 先确认有无符合发行条件的官方授权路径。登录成功只验身份，不能据此承诺同步或历史月报。 |
| Steam Replay | [Valve 2024 年公告](https://steamcommunity.com/games/593110/announcements/detail/641297020996289524)介绍按月回顾。[公开 API 目录](https://partner.steamgames.com/doc/webapi)中未查到历年 Replay 读取接口。[隐私面板说明](https://store.steampowered.com/privacy_agreement/)提到结构化 HTML。 | 优先核实有无官方支持、用户可主动取得的回顾或游玩历史文件。逐年查可用性、截止日、时区、游戏范围、占比分母和时长精度。面板说明不足以证明有此文件。 |
| PSN | [港区支持页](https://www.playstation.com/zh-hant-hk/support/account/data-request/)说明可申请个人数据 Excel。[2026 年度回顾](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)面向符合条件的玩家，开放至 2027-01-08，历年热门游戏最早可追溯至 2019 年。 | 因活动限时，和 Steam 并行查。分开核实账号地区、Excel 字段、年度榜单范围。尚无依据保证文件含逐月时长，活动截止日也不能套给数据申请。 |
| Xbox | 微软明确说明 [Title History v2](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2?view=gdk-2604)只列有成就进度或解锁的游戏，游玩列表可能不全。 | 结合 [Xbox 服务配置要求](https://learn.microsoft.com/gaming/game-publishing/concepts/xbox-services)查桌面伴侣应用能否获准读取跨游戏数据。成就、时长、全库覆盖分别验收。 |
| Nintendo Switch / Switch 2 | [英国 Nintendo Store 应用说明](https://www.nintendo.com/en-gb/Games/Smart-device-games/Nintendo-Store-2952966.html)支持两代设备，近期活动可逐日查看过去一周。[美国站 2025 回顾](https://www.nintendo.com/us/whatsnew/rediscover-your-playful-past-with-the-nintendo-switch-2025-year-in-review/)是特定年度活动。 | 查目标地区有无可用的官方导出或授权读取方式、日期与时长精度。应用里可见的最近一周不能代表历年记录。隐藏成就栏。 |

## 决定先接哪一家

1. **先做公开资料核对和合成验证。** 各项分别记录可自动同步、可由用户导入、仅能在官方页面查看或仍待确认。没有可用路径时保留手动补录。不抓网页、Cookie 或未公开接口。
2. **实际操作前逐项确认。** 向用户说明平台与账号地区、官方入口、所需权限、要读的字段和时间范围、费用、本机保存与删除方式、取消与撤销授权的影响。Steam 若先验证系统浏览器回调，只确认身份。读游戏库、查看真实回顾、申请或读取真实导出文件均单独确认。
3. **首个数据验证只选一个渠道。** 优先选择能按游戏证明历史月份、授权路径清楚且可本机处理的渠道。目标是从一款游戏、一个月走通读取、核对、去重、离线重开。若只能取得年度榜单或生涯累计，单列其用途，月度能力继续待验。

## 用合成数据先验收的边界

- 同一 Steam 账号和游戏分别有生涯 120 小时、八月占该作回顾期 23%、八月一次解锁。三项分开展示，八月时长保持未知。不同渠道保留出处，同一事实只计一次。
- 新增该作八月精确 5 小时，重复导入仍为 5 小时。与同范围手填记录重叠时交给用户核对。仅一款有数据时，不能据此声明全平台整月 5 小时。
- 来源失效、导入中断或格式变更时保留上次有效结果并标明状态，其他来源和手填档案继续可用。只把有依据的字段写入[现有契约](../BACKEND_ARCHITECTURE.md)，沿用[跨窗口验收规则](OFFLINE_EVIDENCE.md)。
