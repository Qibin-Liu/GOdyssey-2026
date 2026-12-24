# Steam 与 PSN 首轮接入

2026-12-24 · 已确认产品路线。真实凭据、账号、个人文件、平台请求及写入均未在本轮获授权。平台专题维护[官方证据和疑点](platforms/FEASIBILITY.md)，后端负责隔离适配，主工程负责权限、统计和桌面验收。

## Steam

| 入口 | 首轮实现 | 如何验收 |
| --- | --- | --- |
| 个人版 | 经本人单独批准后，仅在本机使用本人已有的官方 Web API Key。只向 Valve 官方服务请求，应用界面、日志、快照和发行包不含密钥。 | 先验证一款指定游戏的可见持有信息、累计时间单位及可用成就时间，先预览再决定是否写入或扩大范围。 |
| 便携版 | 不要求朋友办 Key，不打包作者凭据，不经作者服务器中转。保留手填和官方回顾辅助核对。 | 未取得适用授权时隐藏自动同步入口。验收无 Key、无账号也能开箱浏览和补录。 |
| 身份 | 如需绑定身份，由玩家主动进入系统浏览器，Steam Guard 留在官方页面。OpenID 只验证 SteamID。 | 本机回调仍需单验。不能把身份确认呈现为游戏库已同步。 |
| 历年回顾 | [专题曾核对 2022–2026](platforms/STEAM.md)，各年均见 1 月 1 日至 12 月 14 日的统计范围。现阶段可据本人核实的作品和月份保留足迹。 | 三类百分比逐项核实分母和范围。十二月不算整月。不能以生涯、近期时长或成就倒推历史月时长。不自动操纵网页。 |

Valve 的 [OpenID 说明](https://partner.steamgames.com/doc/features/auth#website)限定了身份用途。[游戏库](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)和[单作成就](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)各有 Key 要求。可见持有与实际玩过分开判断。无效或缺失的时间戳不落入 1970 年。发布前复核 [Web API 条款](https://steamcommunity.com/dev/apiterms)及 [OAuth 的申请条件](https://partner.steamgames.com/doc/webapi_overview/oauth)。

## PSN

1. **先保留年度回顾。** 按[索尼公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)，2026 Wrap-Up 持续更新到 2027 年 1 月 8 日。建议本人先在本机留存，年末后再核对一遍。具体关闭时区未核实。先保留来源年份、查看日期、官方显示的年度时长、常玩作品和奖杯里程碑。同一年度的更新覆盖旧版本或保留修订，不作相加。年度汇总独立保存，不写成单作累计或月度时长。
2. **逐作补充。** 按本人看到的官方游戏详情和[奖杯信息](https://www.playstation.com/en-us/support/games/how-to-earn-trophies-on-playstation--consoles/)补录。时长保留显示精度。仅有日期的奖杯保留日期，不补午夜时刻。仅有奖杯汇总不构造逐杯事件。现有手填写入支持时长和足迹，年度汇总及逐杯录入还需独立实现。
3. **暂缓其他渠道。** [旧港服 Excel](platforms/PRIOR_FINDINGS.md)只证实交易与入库。购买不参与游玩统计，不重复申请。未确认适合本应用的官方全库授权，遵守[香港条款第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)，不自动登录、读取会话或抓取活动页面。

## 联调顺序

- **现在可做**　用虚构响应和临时档案核对映射、缺字段、重复导入、变更、部分失败、手填重叠、取消与离线重开。界面测试遵守[安静测试约定](../AGENTS.md)，禁止冒用真实账号测试。
- **首次真实验证前**　分别确认 Steam 的服务地区、现有密钥的本机保管方式、目标账号和一款游戏的只读范围。PSN 由本人查看并决定提供哪些字段，若需处理个人文件，单独限定文件、用途与留存。不要在聊天中发送密钥、Cookie、验证码或原始回顾。
- **写入前**　预览数据来源、时间范围、完整度、冲突与变更条数。确认保存后才写入个人档案。未确认、取消或读取失败保留上次有效数据。禁止因平台连接失败自动切换到第三方服务。
