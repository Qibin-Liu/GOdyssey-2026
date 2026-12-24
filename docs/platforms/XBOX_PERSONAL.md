# 个人版 Xbox · OpenXBL、XAPI.us 和本机库

[总表](FEASIBILITY.md) · [Xbox 官方来源](XBOX.md) · [旧案](PRIOR_FINDINGS.md) · [PSN 个人版](PSN_PERSONAL.md) · [合成验收](check.personal.synthetic.mjs)

**查证于 2026-12-24，UTC+8。** 如果只能在本人电脑上处理数据，先研究 OpenXbox 的本机库数据模型。它有单独的游玩分钟指标，能帮助我们提出精确的核验问题。若只比较两家托管服务，OpenXBL 对末玩、时长和解锁时刻的介绍更直接，XAPI.us 具体列出了 Xbox 360 与较新作品的区分。两者都会引入第三方，当前不启用。

以下项目和服务以英文公开资料为据。未见它们对中国大陆、香港、美国等逐一承诺相同功能，也未核到可回溯年限、最低可用率、逐月保留或固定下线日。英镑计价不代表适用地区。部分站点直开受限，依据站方网页的公开索引正文。未注册、试用、付费、访问玩家接口或验证可用率。

## 先看两家托管服务

| 待判定事项 | OpenXBL | XAPI.us |
| --- | --- | --- |
| 是什么 | [服务协议与隐私政策，2026-03-24](https://xbl.io/agreement)称为 Xbox Live 网关，访问关联个人 Microsoft 账号，个人 Key 禁止共享或转售。 | [站方首页](https://xapi.us/index.php)自称非官方服务。[文档](https://xapi.us/index.php/docs)要求获授权的 Xbox 账号与服务凭证。应用自行使用和别的产品代查属于不同关系。 |
| 安装前作品 | [产品页](https://xbl.io/)宣传 Title History 有游戏历史、游戏时间、最后游玩与作品详情。未核到无进度、旧世代、PC、隐藏作品的覆盖保证。 | [开发文档](https://xapi.us/index.php/docs)有 Profile Title History、Title Information、TitleHub 成就清单及分代游戏类别。历史、带成就作品、持有库的集合关系待验。 |
| 单作时长和月报 | 有宣传依据。未找到逐字段单位、统计周期、舍入、跨设备去重、起始年和逐月序列保证。 | [Stats 说明](https://xapi.us/docs/)列出逐作统计，以游戏内等级举例。不能推断每款均返回分钟、会话或统一的末玩日期。 |
| 历史成就 | [成就说明，2024-01-05](https://xbl.io/blog/achievements-unlocked)称已解锁项含日期和时间，并提示分页。时间格式、离线成就、缺时刻与 360 兼容性待验。 | [成就文档](https://xapi.us/index.php/docs)分别列 Xbox 360 和其他 Xbox 作品的成就及部分备用类别。未从该目录核实逐项解锁时间、时区、缺省值和跨代一致性。 |
| 成本和持续性 | [价格页](https://xbl.io/pricing)列免费档每小时 150 次，成功、失败和缓存响应都计数。[入门文档，2024-01-15](https://xbl.io/blog/getting-started-xbox-live-api)提及手机号验证。条款不保证服务连续可用。 | [价格页](https://xapi.us/index.php)列试用 15 天，Development 单账号 £5/月，每分钟最多 10 次，标称每小时 600 次。此为相对试用期。[文档](https://xapi.us/docs/)另提示微软上游有独立限额，服务商额度尚余也可能受限。 |
| 数据去向 | [站方政策](https://xbl.io/agreement)列玩家代号、XUID、头像、验证邮箱和电话、请求日志，日志用于计费与排错。可申请删除账号及相关数据，具体日志保留期限未明。 | 经过站方，存在账号授权上下文和查询目标。未从所查公开材料核到日志项、保留期、存放地、删除时限或仅限只读的保证。不能套用 OpenXBL 政策。 |
| Windows 个人版 | 旧项目有对应处理分支，未证实全量成功。仅保留作能力对照。 | GameTrack 的特定路径有采用证据，仍无法解决本项目数据不得经第三方的要求。 |

**一个容量算例。** 假定总共两页作品、200 款各一页成就、每页恰耗一次额度，无统计、失败或续页开销，共 202 次。OpenXBL 免费档至少跨两个小时额度窗口，XAPI.us 的 Development 档至少占 21 个分钟额度窗口。窗口数不能直接换算等待时长。这是合成预算，实际分页、批量、额外统计和上游限制未知，未发出任何请求。两者均未核到由微软交付的本机离线文件。

## GameTrack 究竟用了谁

[GameTrack 隐私说明，2026-11-08](https://gametrack.app/privacypolicy/)明确点名经**玩家代号**关联的 Xbox 查询由其服务器经 XAPI.us 处理。[版本记录](https://gametrack.app/change-log)另述 Microsoft 账号登录与时长跟踪。两条线不能混用，尚不能确认后者的上游、时长字段或授权方式，也没有据此确认 PSN 采用哪个库。

[GameTrack 日记说明](https://gametrack.app/faq)写明会把平台时长转成会话，用户可以确认、拆分或修改。即使产品能生成月报，也缺乏证据说明 XAPI.us 给了原始月表，更不能推断个人版照搬同一路径就能导回旧年每个月。

## 本机优先候选 · Xbox-WebAPI Python

[PyPI 2.1.0，2023-11-25](https://pypi.org/project/xbox-webapi/2.1.0/)是本次固定核对版本。[项目自述](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/README.md)提到 Microsoft 账号 OAuth 和应用身份，并声明未受微软背书。[该版本代码许可](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/LICENSE)不授予 Xbox 数据权限。可在本机运行的封装有机会省去以上两家中转，但实际网络去向、依赖、应用获权和本地凭据保护尚未验证。旧版类型只能证明作者设计过哪些字段。

| 已核的版本模型 | 个人版要验证什么 |
| --- | --- |
| [TitleHub](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/titlehub/models.py#L21-L104)有字符串 `title_id`、设备列表、可选的服务配置与 `title_history`，后者含 `last_time_played` 和可见性。这里的 `Stats` 只声明来源版本。 | 最后游玩与最后解锁分开。设备列表不能直接指出哪台设备玩过多久。一个标题列出 PC 与主机时，不能双份计时，亦不能平分。 |
| [UserStats](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/userstats/models.py#L6-L46)单列 `MinutesPlayed`。统计项有服务配置、名称、类型和字符串值，分组的标题 ID 可缺。 | 有名称依据，仍缺实际供数、计时起点、单位精度、设备范围及生涯含义验证。先确认本人、作品与配置对应唯一。缺归属、多候选、无单位、占位零或异常值都不计。仅在确认为累计分钟时转为生涯秒数，保留分钟精度的限制。 |
| [现代成就模型](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/achievements/models.py#L58-L116)区分 `service_config_id`、成就 ID、关联作品列表、进度状态和 `progression.time_unlocked`。 | 联合本机档案、服务命名空间、配置与成就标识核对唯一性。一个事件关联两款不能复制两次。不同配置下同号同刻也不能自动合并。仅有定义或进度不记解锁。 |
| [Xbox 360 模型](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/achievements/models.py#L9-L55)另有整数作品及成就 ID、是否解锁、是否在线、是否撤销、时间和标题末玩。 | 先判状态和撤销，再核日期有效性。不能把离线等同未获得，也不能凭模型时间类型保证每条有真实日期。不把 360 整数直接拼到现代配置。 |

## 官方交叉核对与下一步

- [微软 Title History v2，GDK 2604](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2?view=gdk-2604)只列有成就进度或解锁的作品，不能证明任一同名服务一定取自它。[Progression，2026-11-11](https://docs.xbox.com/reference/live/rest/json/json-progression)定义首次解锁时刻。两份资料均不能替代各库自己的字段验证。
- [美国 Microsoft 服务协议，2026-09-30 生效](https://www.microsoft.com/en-US/servicesagreement)规定 Xbox 消费者服务为个人非商业用途，并限制绕过访问、使用或可用性限制及违规抓取。个人用途本身不授予跨游戏读取权限。[PC 等开发政策](https://learn.microsoft.com/en-us/gaming/gdk/docs/store/policies/pc/live-policies-pc?view=gdk-2604)对带 Xbox 登录的伴侣体验有发布前通知、适用政策和资料缓存限制。针对应用的义务与玩家本人导出的文件分开审查。
- 下一步先单独确认一项本人可核对的官方单作统计和一条成就，约定平台、版本、地区、可见精度、日期含义和是否仅口头确认。之后才考虑本人已有的合法资料。若评估本机程序，还须有使用本人应用身份、只读范围与本地保留的依据。第三方托管需先重新决定隐私边界，再分别确认供应商、验证信息、数据清单、费用、停用与删除。详见[执行条件](PERSONAL.md)。
