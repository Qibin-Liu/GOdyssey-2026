# 个人版 PSN · PSNAWP 与 psn-api

[总表](FEASIBILITY.md) · [PSN 官方来源](PSN.md) · [旧案](PRIOR_FINDINGS.md) · [Xbox 个人版](XBOX_PERSONAL.md) · [合成验收](check.personal.synthetic.mjs)

**查证于 2026-12-24，UTC+8。** 两个社区库都有逐作游玩统计和逐杯获得记录的依据。最值得保住的是某个版本的累计、最早与最近游玩日期，以及有日期的每座奖杯。即使每列都有值，也不能还原中间每月的小时数。两个库都依赖 PlayStation 的资料，同时得到相同数字只说明封装结果可能一致。

**建议先按 psn-api 的字段区分游戏版本和奖杯集合，再对照 PSNAWP 的缺失值处理。** 这是本机离线核对顺序。当前不启动这两个库，不改变隐私设置，不重复申请已反馈信息有限的个人 Excel。只有 [2026 Wrap-Up](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/) 有明确期限，繁中公告写明至 **2027-01-08**，未给统一截止时区。适用地区成年账号在 2026 年 PS4 或 PS5 累计至少 10 小时，还要符合数据设置条件。年度资料将更新，建议本人在年末后、1 月 6 日前复看，保留最新版即可。

## 核到哪一层

以下为英文项目站和发布版本的公开说明。没有核到统一地区清单、历史起始年、完整性承诺或服务期限。港服、国服、美服和其他区分别判断。没有读取任何账号、原始返回或第三方导出。

| 维度 | [PSNAWP 3.1.0，2026-10-25 发布](https://pypi.org/project/psnawp/3.1.0/) | [psn-api 2.18.1，核对时 npm 标为 latest](https://www.npmjs.com/package/psn-api?activeTab=versions) |
| --- | --- | --- |
| 运行与身份 | Python 本机库。[项目说明](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/README.md)明示非官方，依赖逆向所得接口，作者警告过度使用可能导致账号遭临时或永久封禁。 | JavaScript 库。[维护者说明](https://psn-api.achievements.app/)明示与 Sony 无隶属关系。一个封装操作可能包含多次平台访问。 |
| 游玩版本和购买 | [用户模型](https://psnawp.readthedocs.io/en/stable/generated/psnawp_api.models.user.html)将游玩统计范围限定为 PS4 及以后。标题、次数、首末和时长等在[模型](https://psnawp.readthedocs.io/en/stable/generated/psnawp_api.models.title_stats.html)中可空。 | [用户文档](https://psn-api.achievements.app/api-docs/users)区分最近游玩、玩过的作品和购买。购买列表写明 PS4、PS5。游玩类别另列 PC 和未知，不能据此承诺所有 PC 作品可得。 |
| 标识与时长 | [3.1.0 定义与转换](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/src/psnawp_api/models/title_stats.py#L24-L117)有版本 ID、平台、游玩次数、首末时间和时长。类别仅单列 PS4、PS5，其余可落入未知。 | [2.18.1 游玩模型](https://github.com/achievements-app/psn-api/blob/v2.18.1/src/models/user-played-games-response.model.ts#L1-L158)将版本 `titleId` 和跨版本概念分开，有 `playCount`、`firstPlayedDateTime`、`lastPlayedDateTime`、`playDuration`。文档称精确到秒，服务器实测误差、离线补传和计时边界待验。 |
| 奖杯与解锁 | [3.1.0 奖杯定义](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/src/psnawp_api/models/trophies/trophy.py#L37-L136)区分奖杯定义与带进度的奖杯。`earned` 和 `earned_date_time` 允许缺失，进度最后更新时间另列。 | [2.18.1 奖杯模型](https://github.com/achievements-app/psn-api/blob/v2.18.1/src/models/trophy.model.ts#L4-L36)的 `earned` 与 `earnedDateTime` 可缺。[用户奖杯文档](https://psn-api.achievements.app/api-docs/user-trophies)区分 PS3、PS Vita、PS4 和 PS5，不能把旧世代有奖杯外推为也有游玩时长。 |
| 资料完整性 | [用户文档](https://psnawp.readthedocs.io/en/stable/generated/psnawp_api.models.user.html)列出标题统计、奖杯标题和逐杯列表的不同分页尺寸，默认本体分组会漏掉额外组。定义和本人进度还可能分开取得。 | [游玩清单](https://psn-api.achievements.app/api-docs/users)有总项数和后续页标记。[奖杯标题汇总](https://psn-api.achievements.app/api-docs/user-trophies)一页至多 800 条，排序依据还可能是首次同步。此上限仅指相应汇总。 |
| 更新与文件 | 再次取得的累计可能变化。未见可交付的索尼官方本机文件、逐次会话或历史月表承诺。 | 同样需要再次获得可见数据。静态类型必填不能证明实值存在。未见逐月回补、推送保证或官方文件。 |

## 拿到零秒时先看什么

[PSNAWP 3.1.0 转换函数第 37–68 行](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/src/psnawp_api/models/title_stats.py#L37-L68)先把时、分、秒均设为零，缺输入或匹配失败仍可返回零时长。匹配也未要求消费完整字符串。[第 113–115 行](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/src/psnawp_api/models/title_stats.py#L113-L115)把可能缺键的值直接交给该函数。以下是静态阅读和自写合成判例，未执行该库，未声称平台一定会产生异常输入。

| 虚构原值 | 3.1.0 逻辑可产生 | 个人版验收期望 |
| --- | --- | --- |
| 缺键、空值、空串 | 0 秒 | 隐藏时长。仅剩转换后零的旧表也要待核。 |
| `PT0S` | 0 秒 | 已确定单位、覆盖和确为实测值时保留零。 |
| `PT25H` | 90,000 秒 | 保留整段，不按一天取余。验证统计周期后才能计入生涯。 |
| `PT1H5X`、`PT1.5S` | 可能分别保留 3,600 秒和 0 秒 | 前者只匹配部分，后者精度无约定。整项待核，不能截取前缀。 |

## 身份、日期和重复的处理

1. **一条游玩事实只属于经证实的版本与本人档案。** 同名、同概念、跨区版、主机向下兼容都不足以决定是否合并累计。次数不代表活跃日数。同一件事经两个库看到两次，只核对一次。
2. **奖杯集合与游戏版本分开。** [奖杯映射说明](https://psn-api.achievements.app/api-docs/user-trophies)区分游玩标题标识与 `npCommunicationId`，后者对应奖杯集合。集合内另有本体和追加组。先确认本机档案、服务命名空间、集合、编号的唯一范围，必要时纳入组。仅凭名称、时间相同或版本不同都不能判重。若两版确共用一套，且不能唯一归属版本，暂缓把该杯分给某个版本。独立两套的同号杯继续分开，集中跳杯不能用来估算时间。
3. **只有获得事实才计解锁。** 用本人获得状态和原始时间核对。进度更新、稀有度、列表顺序、同步日和购买日均不代替解锁。只有可靠日历日就用日期窗口，不虚构午夜。完全无日期只能留作待核，已获总数不拆成匿名事件。已证首玩和末玩只落相应日，中间月份留空。
4. **私密与缺页要区分。** [香港奖杯同步说明](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/)和[爱尔兰隐藏游戏说明](https://www.playstation.com/en-ie/support/games/hide-games-playstation-library/)说明本机进度、同步和其他人可见范围存在差异。不可见、未同步、翻页中断和明确零分开处理。不得据此推断本人查询必然缺同样的内容。

## 允许做的下一步

[港区第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)及[生效通知](https://www.playstation.com/zh-hant-hk/legal/update-notice/)自 2026-04-23 起限制脚本或机器人与内容、账号交互。[中国大陆第 10.6 条](https://www.playstation.com/zh-hans-cn/legal/terms-of-service/)和[美国第 10.7 条](https://www.playstation.com/en-us/legal/terms-of-service/)也有限制。所查版本未见个人只读自动化的一般豁免。[维护者的自限速说明](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/README.md#L33-L34)不能当作 Sony 认可的安全用量或账户保障。两个项目标示的 MIT 许可适用于各自代码，不能授权平台访问、缓存和再分发。即使库运行在本机，仍涉及账号上下文和非公开能力，当前不接入。

- **本人核对**须先约定地区、年度、单作版本和一座奖杯。只核官方可见的时间标签、单位、时区和精度。由本人查看，不要求更改隐私或提供会话。另有可合法取得的文件时，先单独确认用途、表头可查范围和删除要求。
- **程序验证**须先有可适用的官方许可依据，再逐项确认角色、最小字段、单次范围、撤销与失败保留策略。预览、写入、扩大范围、自动同步及发行每步另议。不能确认授权时继续用官方查看与手填。
- **现有产品**可手填单作日、月、时长未知和累计。单杯正式写入、跨版本归属和下载器均未开放。见[个人版合成判例和实际报告限制](PERSONAL.md)。
