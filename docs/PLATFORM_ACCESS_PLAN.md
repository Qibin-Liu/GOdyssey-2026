# Steam 与 PSN 首轮接入

2026-12-26 · Assist。三家主机平台的[授权复核、合作询问草稿和文字录入](platforms/ASSIST.md)已就绪。玩家操作请见[四平台首验卡](platforms/FIRST_CHECK.md)，协议以[桌面导入说明](backend/PLATFORM_HUB_IPC.md)为准。真实凭据、账号、个人文件、平台请求及写入由玩家本人在本机分别发起。公开资料见[官网入口与授权要求](platforms/OFFICIAL_GATES.md)。回归只使用隔离合成样本。

## 已用合成数据验证的范围

| 环节 | 已验证 | 接下来还缺什么 |
| --- | --- | --- |
| [Steam 个人版](backend/STEAM_PREVIEW.md) | 系统浏览器 OpenID、本机回调、单作与全库、可选成就批次、预览和确认入库。登录与 API 读取独立。 | 玩家在实际网络中确认回跳、本人已有 Key、单作过滤和返回单位，再决定是否扩大范围。 |
| [PSN 录入](backend/PSN_ENTRY_DRAFT.md) | 支持 Gameplay Online Excel 单位与同日冲突核对、独立年度卡和按版本录入单作与奖杯。 | 玩家亲自核对导出格式、日期与时长单位。其他地区的导出可能不同。 |
| [个人月报合成验证](platforms/check.history.synthetic.mjs) | 已核实的生涯分钟只进入生涯。纯解锁和本人确认玩过的足迹分开，二者关联同一作品时不重复计数。 | 需要在真实来源获准后再验证对应字段的单位和时间含义。 |

## Steam

| 入口 | 首轮实现 | 如何验收 |
| --- | --- | --- |
| 个人版 | 本人已有的官方 Web API Key 可单次使用，或明确选择存入本机同一 Windows 用户的通用凭据。Key 不进入报告和发行包。 | 首次仅核对一款指定游戏的可见持有信息及累计字段。过滤失败不改为全库。全库、成就、保存和正式入库分别确认。 |
| 便携版 | 同一个程序提供免 Key 的手填和回顾入口，无作者凭据或中转。主动进入个人版直连才查询本机凭据状态。 | 无 Key、无账号也能开箱浏览和补录。回顾只能使用有明确范围和分母的数据。 |
| 身份 | 玩家主动进入系统浏览器，Steam Guard 留在官方页面。OpenID 只验证 SteamID。 | 合成测试使用本机回环，真实回跳仍待本人验证。身份验证成功后仍需选择范围并点击读取。 |
| 历年回顾 | [专题曾核对 2022–2026](platforms/STEAM.md)，各年均见 1 月 1 日至 12 月 14 日的统计范围。现阶段可据本人核实的作品和月份保留足迹。 | 三类百分比逐项核实分母和范围。十二月不算整月。不能以生涯、近期时长或成就倒推历史月时长。不自动操纵网页。 |

Valve 的 [OpenID 说明](https://partner.steamgames.com/doc/features/auth#website)限定了身份用途。[游戏库](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)和[单作成就](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)各有 Key 要求。可见持有与实际玩过分开判断。无效或缺失的时间戳不落入 1970 年。发布前复核 [Web API 条款](https://steamcommunity.com/dev/apiterms)及 [OAuth 的申请条件](https://partner.steamgames.com/doc/webapi_overview/oauth)。

## PSN

1. **先保留年度回顾。** 按[索尼公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)，2026 Wrap-Up 持续更新到 2027 年 1 月 8 日。建议本人先在本机留存，年末后再核对一遍。具体关闭时区未核实。先保留来源年份、查看日期、官方显示的年度时长、常玩作品和奖杯里程碑。同一年度的更新覆盖旧版本或保留修订，不作相加。年度汇总独立保存，不写成单作累计或月度时长。
2. **逐作补充。** 按实际看到的游戏版本、累计读数和[奖杯信息](https://www.playstation.com/en-us/support/games/how-to-earn-trophies-on-playstation--consoles/)补录。保留显示精度。仅有日期的奖杯保留日期，只有奖杯汇总时不构造逐杯事件。
3. **先用已有的官方工作簿。** 可在「PSN → 官方个人导出 Excel」选取本机文件并预览。只提取可识别的游玩表，交易不参与统计。未确认适合本应用的官方全库授权，遵守[香港条款](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)，不自动登录、读取会话凭据或抓取活动页面。

### 从哪里找 PSN 数据

| 要核对的内容 | 本人可以查看的位置 | 怎样用于编年史 |
| --- | --- | --- |
| 今年常玩的游戏 | [PlayStation 年度回顾](https://wrapup.playstation.com/)打开后先看年度时长、常玩作品和奖杯里程碑。 | 使用 PSN 年度卡保留实际查看日与页面显示的项目。同年更新选择「录入新版」，不相加、不拆成月份。 |
| 单作玩了多久 | PS5 主画面右上角头像 → 个人资料 → 游戏，核对 PS4 或 PS5 版本、上次游玩和累计小时。[图解](https://www.tomsguide.com/how-to/how-to-show-play-time-on-ps5) | 确认单作累计时可选「仅累计」，先核对是否与月记录重叠。约数暂按原样留存，不猜分钟。只记得某月玩过，可选该月、勾「时长未知」。 |
| 何时解锁 | 按[港区奖杯说明](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/)，PS5 主画面头像 → 奖杯 → 游戏 → 单杯详情。PS4 可在游戏奖杯列表按选项键，按获得日期排序。 | 只见获得日就留日期，缺日期不造时间。单杯仅证明解锁，除非本人另行确认游玩，不据此填写当月玩过或时长。 |
| 已有的 Excel | [索尼香港的说明](https://www.playstation.com/zh-hant-hk/support/account/data-request/)确认提供 Excel，未列固定表头。 | 从首张匹配的 `Gameplay Online` 工作表读取。时长单位未明可仅留日期，同日冲突请对照原表核实。只有交易表的导出不能补游玩。 |

## 联调顺序

- **现在可做**　用虚构响应和临时档案核对映射、缺字段、重复导入、变更、部分失败、手填重叠、取消与离线重开。界面测试遵守[安静测试约定](../AGENTS.md)，禁止冒用真实账号测试。
- **首次真实验证前**　按[首轮核验卡](platforms/FIRST_CHECK.md)分别确认 Steam 的服务地区、现有密钥的适用范围与本机保管方式、目标账号和一款游戏的只读范围。PSN 由本人查看并决定提供哪些字段，若需处理个人文件，单独限定文件、用途与留存。不要在聊天中发送密钥、Cookie、验证码或原始回顾。
- **写入前**　预览数据来源、时间范围、完整度、冲突与变更条数。确认保存后才写入个人档案。未确认、取消或读取失败保留上次有效数据。禁止因平台连接失败自动切换到第三方服务。
