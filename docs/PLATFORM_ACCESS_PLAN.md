# Steam 与 PSN 首轮接入

2026-12-24 · 已确认产品路线。真实凭据、账号、个人文件、平台请求及写入均未在本轮获授权。平台专题维护[官方证据和疑点](platforms/FEASIBILITY.md)，后端负责隔离适配，主工程负责权限、统计和桌面验收。

## 已用合成数据验证的范围

| 环节 | 已验证 | 接下来还缺什么 |
| --- | --- | --- |
| [Steam 个人版](backend/STEAM_PREVIEW.md) | Rust 可以在内存里核对一款指定游戏、预览变更和识别手填重叠。允许查看持有信息时，收到其他作品或额外成就会拒绝。时间单位与解锁时刻均默认待核。 | 暂无读取凭据、联网、桌面预览或保存流程。首验只计划核对指定作品，不能从合成响应推断实际账号可见性。 |
| [PSN 录入草案](backend/PSN_ENTRY_DRAFT.md) | 年度回顾复看按修订处理，单作时长保留显示精度，逐杯日期与绝对时刻分开。 | 目前只有字段定义、合成样例和测试。年度卡片与逐杯录入尚无界面或独立存储，不能借用普通手填凑成月报。 |
| [个人月报合成验证](platforms/check.history.synthetic.mjs) | 已核实的生涯分钟只进入生涯。纯解锁和本人确认玩过的足迹分开，二者关联同一作品时不重复计数。 | 需要在真实来源获准后再验证对应字段的单位和时间含义。 |

## Steam

| 入口 | 首轮实现 | 如何验收 |
| --- | --- | --- |
| 个人版 | 经本人单独批准后，仅在本机使用本人已有的官方 Web API Key。只向 Valve 官方服务请求，应用界面、日志、快照和发行包不含密钥。 | 首次仅核对一款指定游戏的可见持有信息及累计字段。先核实单作过滤格式，过滤失败即停，不改为拉取全库。成就、保存和扩大范围分别确认。 |
| 便携版 | 不要求朋友办 Key，不打包作者凭据，不经作者服务器中转。保留手填和官方回顾辅助核对。 | 未取得适用授权时隐藏自动同步入口。验收无 Key、无账号也能开箱浏览和补录。 |
| 身份 | 如需绑定身份，由玩家主动进入系统浏览器，Steam Guard 留在官方页面。OpenID 只验证 SteamID。 | 本机回调仍需单验。不能把身份确认呈现为游戏库已同步。 |
| 历年回顾 | [专题曾核对 2022–2026](platforms/STEAM.md)，各年均见 1 月 1 日至 12 月 14 日的统计范围。现阶段可据本人核实的作品和月份保留足迹。 | 三类百分比逐项核实分母和范围。十二月不算整月。不能以生涯、近期时长或成就倒推历史月时长。不自动操纵网页。 |

Valve 的 [OpenID 说明](https://partner.steamgames.com/doc/features/auth#website)限定了身份用途。[游戏库](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)和[单作成就](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)各有 Key 要求。可见持有与实际玩过分开判断。无效或缺失的时间戳不落入 1970 年。发布前复核 [Web API 条款](https://steamcommunity.com/dev/apiterms)及 [OAuth 的申请条件](https://partner.steamgames.com/doc/webapi_overview/oauth)。

## PSN

1. **先保留年度回顾。** 按[索尼公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)，2026 Wrap-Up 持续更新到 2027 年 1 月 8 日。建议本人先在本机留存，年末后再核对一遍。具体关闭时区未核实。先保留来源年份、查看日期、官方显示的年度时长、常玩作品和奖杯里程碑。同一年度的更新覆盖旧版本或保留修订，不作相加。年度汇总独立保存，不写成单作累计或月度时长。
2. **逐作补充。** 按本人看到的官方游戏详情和[奖杯信息](https://www.playstation.com/en-us/support/games/how-to-earn-trophies-on-playstation--consoles/)补录。时长保留显示精度。仅有日期的奖杯保留日期，不补午夜时刻。仅有奖杯汇总不构造逐杯事件。现有手填写入支持时长和足迹，年度汇总及逐杯录入还需独立实现。
3. **暂缓其他渠道。** [旧港服项目记录](platforms/PRIOR_FINDINGS.md)只证实交易与入库，未查证 Excel 原表。购买不参与游玩统计，暂不重复申请导出。未确认适合本应用的官方全库授权，遵守[香港条款第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)，不自动登录、读取会话或抓取活动页面。

### 从哪里找 PSN 数据

| 要核对的内容 | 本人可以查看的位置 | 怎样用于编年史 |
| --- | --- | --- |
| 今年常玩的游戏 | [PlayStation 年度回顾](https://wrapup.playstation.com/)打开后先看年度时长、常玩作品和奖杯里程碑。 | 先留查看日期和页面明确展示的项目。年度卡片尚未接入，先由本人在本机留存，无需把整年拆成月份。 |
| 单作玩了多久 | PS5 主画面右上角头像 → 个人资料 → 游戏，核对 PS4 或 PS5 版本、上次游玩和累计小时。[图解](https://www.tomsguide.com/how-to/how-to-show-play-time-on-ps5) | 确认单作累计时可选「仅累计」，先核对是否与月记录重叠。约数暂按原样留存，不猜分钟。只记得某月玩过，可选该月、勾「时长未知」。 |
| 何时解锁 | 按[港区奖杯说明](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/)，PS5 主画面头像 → 奖杯 → 游戏 → 单杯详情。PS4 可在游戏奖杯列表按选项键，按获得日期排序。 | 只见获得日就留日期，缺日期不造时间。单杯仅证明解锁，除非本人另行确认游玩，不据此填写当月玩过或时长。 |
| 已有的 Excel | [索尼香港的说明](https://www.playstation.com/zh-hant-hk/support/account/data-request/)确认提供 Excel，未列固定表头。先看表名和列名。[第三方资料](https://www.ps-timetracker.com/import)提到部分导出有 `Gameplay Detail`，仅用作核对线索，不上传原表。 | [旧案](platforms/PRIOR_FINDINGS.md)的交易记录能提示作品或版本，尚未核实它和本人所指的 Excel 是否为同一来源。如另有作品、会话起止、时区、时长单位或逐杯获得日期，再核对这些列能否支持补录。 |

## 联调顺序

- **现在可做**　用虚构响应和临时档案核对映射、缺字段、重复导入、变更、部分失败、手填重叠、取消与离线重开。界面测试遵守[安静测试约定](../AGENTS.md)，禁止冒用真实账号测试。
- **首次真实验证前**　按[首轮核验卡](platforms/FIRST_CHECK.md)分别确认 Steam 的服务地区、现有密钥的适用范围与本机保管方式、目标账号和一款游戏的只读范围。PSN 由本人查看并决定提供哪些字段，若需处理个人文件，单独限定文件、用途与留存。不要在聊天中发送密钥、Cookie、验证码或原始回顾。
- **写入前**　预览数据来源、时间范围、完整度、冲突与变更条数。确认保存后才写入个人档案。未确认、取消或读取失败保留上次有效数据。禁止因平台连接失败自动切换到第三方服务。
