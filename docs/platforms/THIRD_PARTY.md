# PSN、Xbox、Switch 和 Switch 2 的第三方路径

[回到决策表](FEASIBILITY.md) · [PSN](PSN.md) · [Xbox](XBOX.md) · [任天堂](NINTENDO.md) · [旧案](PRIOR_FINDINGS.md)

**2026-12-24（UTC+8）结论**　第三方有两类明确价值。第一类帮助发现官方文件可能有哪些内容，例如 PSN 的 `Gameplay Detail`。第二类让已经有记录的人有机会带走自己的旧数据，例如奖杯、成就 CSV 或本地会话日志。跨平台应用能把历史做成月报，但未查到同时满足 Windows 便携、无作者密钥、账号和记录只在本机、可获准长期复用的三平台通用服务。

不建议为这次验证去新注册跟踪网站、公开个人记录、买会员或把旧表交给别人。先核清现有资料的含义，优先能在本人设备上完成的办法。

## 直接影响选型的结果

| 渠道 | 安装前历史与精度 | 后续更新和数据去向 | 判断 |
| --- | --- | --- | --- |
| GameTrack 7，覆盖三家 | 可展示库、时长、奖杯或成就。任天堂明确提到可将游玩历史放入日记。日记能按月统计，未证明每条为原始会话。 | 产品可续记。任天堂与自动日记目前限部分 Apple 设备。涉及 iCloud、可选的服务端同步及部分代理请求。 | 优先研究产品能力与数据来源。未核到可供本应用使用的日记明细导出规范或 Windows 分发许可。 |
| PS-Timetracker，PSN | 历史导入说明提及 Sony 的特定表页，有机会核实会话。在线跟踪本身主要从建立关系后观察。 | 服务端跟踪，旧表导入涉及支持者资格与发送文件。 | 只借用表页线索。现阶段不使用其服务。 |
| TrueTrophies / TrueAchievements | Pro 确认有 CSV，分别涉及奖杯、成就。逐条时间、时区、稳定 ID 和时长列仍需验证。 | 平台数据交由站方处理。已合法取得的 CSV 可以单独评估一次离线读取，更新需本人重导。 | 优先面向已有文件者评估事件补录。没有证实能恢复逐月时长。 |
| Playnite + GameActivity | 本机已记录的游戏会话可能早于本应用安装，可望按游戏、日期统计。 | 由玩家原有插件记录，再由本人导出。只评估独立文件，不连接账号。 | 有旧日志时最值得先验的 Windows 候选，尤其适合 PC 上实际记录的游戏。没有证据说明它可倒取主机全历史。 |
| Exophase 及其任天堂导入插件 | 可见游戏与时长受活动列表限制。存在 Switch 2 跟踪案例。 | 需把好友码和活动可见性提供给站方。下游插件依赖该服务。 | 无法由当前列表还原旧月。仅作对照。 |
| PlayTracker | 可聚合 PSN 和 Xbox 的公开信息。 | 需要绑定账号、由外部服务同步。 | 未查到本机独立运行和会话明细合法转出依据。 |

## 证据与限制

所有条目均查于 **2026-12-24**。国际站未列地区时仅代表其英文产品说明，不能推定国服、港服、日服、美服具有相同资格。未标年份的是当日常设说明，未见固定活动截止或保留年限。部分网站直开受限，依据该服务自己页面的公开检索正文。未登录第三方、上传记录、购买服务、申请授权或调用其接口。

### 1. 最接近目标产品的 GameTrack

- **覆盖范围。** [产品 FAQ](https://gametrack.app/faq)写明 PlayStation 的作品与奖杯、Xbox 的作品、成就和时长，以及 Switch、Switch 2 等的游戏库和游玩历史。任天堂历史可进入日记。它的[功能对照](https://gametrack.app/pricing)把任天堂和自动会话标为目前适用于 iPhone、iPad、Mac。[美国 App Store 说明](https://apps.apple.com/us/app/gametrack/id1136800740)另列付费年度回顾，不能把该功能和一般日记混报为免费导出。
- **月报的来源。** [日记说明](https://gametrack.app/faq)描述把平台时长转换成会话，允许用户检查、跨日拆分、添加奖杯或手动修改。[版本记录](https://gametrack.app/change-log)列出 2026-10-15 的 Apple 7.0.0 新增日记与 Nintendo 同步，还记载过 PlayStation 时长异常合成一条长会话、跨 PS4/PS5 共享奖杯重复及 Switch 2 版本匹配问题。不能将“有月报”直接解释为“平台提供逐月原始小时”。需要分别核实已有历史深度、同步后推算、手动改动和跨设备去重。
- **隐私和许可。** [2026-11-08 隐私说明](https://gametrack.app/privacypolicy/)称登录令牌保存在设备上，多数请求直达平台。Apple 设备另有 iCloud，创建账号后库也同步至其数据库，按玩家代号查询 Xbox 等路径会使用外部服务。[条款](https://gametrack.app/terms)说明各平台可更改或撤回访问。没有看到这些能力可转授其他桌面软件的证据。若日后有正式数据文件，应先辨别本人手记、平台原始值和基于增量生成的会话。

### 2. PSN 的关键线索是文件类型

[PS-Timetracker 的历史导入说明](https://www.ps-timetracker.com/import)点名 **`Gameplay Detail`**，语境是向 Sony 请求游戏会话、时间和主机活动资料。该站还提醒可能漏记，云游戏的设备标注也可能失真。其介绍针对欧洲、美国和加拿大的资料请求情形。不能据此判断具体地区的法定资格、办理周期或每份 Excel 的表结构。

[美国支持页](https://www.playstation.com/en-us/support/account/data-request/)、[加拿大法语支持页](https://www.playstation.com/fr-ca/support/account/data-request/)和[香港支持页](https://www.playstation.com/zh-hant-hk/support/account/data-request/)证明有个人 Excel 渠道。本轮未查到 Sony 对上述表名、会话列和覆盖率的公开承诺。也没有证明旧港服账单和这类详细资料相同。**不重导同类 Excel。** 若今后用户愿意核对现有文件，只需先由本人在本机确认是否有相应表页。没有就停，有也要另行确认表头、单位、时区、有效游玩与挂起的区别。

[该服务首页](https://www.ps-timetracker.com/)与[支持方案](https://www.ps-timetracker.com/support)说明在线跟踪依赖外部账号、公开可见性和在线状态，历史表导入另有条件，运营者声明与 Sony 无官方隶属或授权关系。现阶段不采用该链路，也不寄送表格。另见 [PSN 服务条款与地区差异](PSN.md)。

### 3. PSN 奖杯和 Xbox 成就有明确的 CSV 路线

| 需核实的问题 | TrueTrophies（PlayStation） | TrueAchievements（Xbox） |
| --- | --- | --- |
| 哪些内容能下载 | [2024-04-05 功能说明](https://www.truetrophies.com/news/my-trophies-details-view)和[Pro 权益](https://www.truetrophies.com/gopro?s=12)确认按筛选下载奖杯列表 CSV。 | [2024-04-04 功能说明](https://www.trueachievements.com/news/my-achievements-details-view)和[Pro 权益](https://www.trueachievements.com/gopro)确认按筛选下载成就列表 CSV。 |
| 时长与历史范围 | [2020-11-26 说明](https://www.truetrophies.com/n18864/playstation-5-games-time-tracking-and-trophy-progress-are-now-live-on-truetrophies)提到受支持的 PS4、PS5 时长。[2025 站方年报说明](https://www.truetrophies.com/myyearonplaystation/)指出年初基线缺失会限制选取范围，时长不足时可按奖杯选最常玩作品。 | [2021-04-26 说明](https://www.trueachievements.com/n45338/xbox-games-time-played)称可见逐作总时长，排除 Xbox 360。[2024 年报规则](https://www.trueachievements.com/news/announcing-my-year-on-xbox-2024)按注册时间和游戏开始年份限制范围。两份是历史说明，不能作为当前账号完整性保证。 |
| 数据交给谁 | [隐私政策](https://www.truetrophies.com/privacypolicy)列出 PSN 标识与来自 Sony 的游戏历史。 | [隐私设置要求](https://www.trueachievements.com/privacy-settings)和[隐私政策](https://www.trueachievements.com/privacypolicy)说明可见性、玩家代号与微软游戏历史的处理。 |
| 软件能否直接采集 | [TrueTrophies 条款](https://www.truetrophies.com/help/termsandconditions)限制未经书面许可的自动采集。 | [TrueAchievements 条款](https://www.trueachievements.com/termsandconditions.aspx)同样限制自动采集，项目使用另行联系。 |

两站的 CSV 说明均覆盖所选条件下的多页结果。筛选后全页不等于完整生涯。应辨认已解锁与未解锁、获得日与站方发现日、离线未标日期、名称本地化与跨版本共享 ID。页面可按时长排序并不证明事件 CSV 含时长。即使合法持有个人导出，批量读取、缓存、再分发文字或图标的权利也要分别核实。

### 4. 任天堂的公开跟踪与跨平台聚合

- **Exophase。** [2022-09-09 服务说明](https://www.exophase.com/281290/nintendo-switch-playtime-tracking-added/)涉及好友码和公开活动，承认可见历史有限、可清空、老游戏可能归为一组。[管理员于 2025-06-05 的答复，第 62 楼](https://forums.exophase.com/threads/nintendo-switch-playtime-tracking.56772/page-4)说明已有 Switch 2 作品和时长跟踪。[2026-06-17 支持答复](https://forums.exophase.com/threads/switch-2-system-not-tracking.74244/)仍强调可见性。不能由此证明任天堂向第三方批准了逐作历史接口。Switch 与 Switch 2 均不生成系统成就。
- **转出边界。** [2026-12-09 管理员答复](https://forums.exophase.com/threads/personal-achievement-data-export-read-only-integration.76481/)当时把个人导出列为计划，未为第三方脚本背书。[服务条款](https://www.exophase.com/terms/)和[站方说明](https://www.exophase.com/faq/)还涉及上传内容与服务器保存。[Nintendo Exophase Importer 项目](https://github.com/MatisAgr/Nintendo-Exophase-Importer)描述向 Playnite 转入游戏、时长和最后游玩日。下游读取不能弥补上游缺少的月份，也不产生独立授权。
- **PlayTracker。** [账号关联](https://playtracker.net/info/account_linking/)、[可见性要求](https://playtracker.net/guide/setting_up/)、[隐私说明](https://playtracker.net/privacy/)和[条款](https://playtracker.net/terms/)证明可聚合 PSN、Xbox 等平台记录。公开资料和站方处理不满足当前本机边界。总时长、平台估计和个人逐次游玩分别判断。
- **官方对照。** [Nintendo Store 美洲说明](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/p/172/c/495)支持近期一周逐日查看，关联以来的作品列表另算。[欧洲数据门户](https://www.nintendo.com/en-gb/Legal-information/Data-Access-via-the-Data-Portal-3187296.html)和[数据规则](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html)给符合条件者提供本人的数据路径，尚未证明 JSON 包含逐作会话。不能忽略这些路径，也不能将欧洲资格外推。

### 5. 可以优先评估的本机第三方文件

[Playnite](https://playnite.link/)在 PC 本地保存库。[SDK 游戏对象](https://api.playnite.link/docs/api/Playnite.SDK.Models.Game.html)的 Playtime 以秒为单位，LastActivity 是时间点。两者合起来仍缺少每月证据。[GameActivity 作者说明](https://github.com/Lacro59/playnite-gameactivity-plugin)分别提到会话日期、用时和 CSV 导出，[插件文档](https://github.com/Lacro59/playnite-gameactivity-plugin/wiki)列出单次会话详情。公开说明未保证每个版本的 CSV 都含完整会话和时区。只有已经在本机产生的对应记录才有回填价值。不能把 Xbox PC 游戏直接归成主机游玩。

**合成复核**　[本机检查](check.synthetic.mjs)模拟同一作品生涯 100 小时，2 月 3 日 45 分钟、2 月 5 日 15 分钟。两条日合计分别用不同窗口 ID 重报一次。个人统计仍只列 2 月一款、已知 1 小时，生涯仍为 100 小时。移除日合计、只保留生涯、20% 占比和 3 项解锁后，不生成月时长。此项只验证已归一记录进入现有统计函数后的结果，未实现 CSV 解析、真实导入或后端去重。

## 研究边界与后续授权

本轮按用户要求，以 OpenCode 内置 Google AI Ultra plan 的 Gemini 4 Neon High 做了一次隔离的公开候选评审。仅给通用问题，禁用工具，不传项目文件、原始数据或个人地址。候选逐项用站方资料复核。PSNProfiles 与 HowLongToBeat 等尚未找到足够的第一方导出规范，不列为已验证来源。上文服务的对外描述不代表主机平台向本应用发放的许可。

后续按[总体授权清单](FEASIBILITY.md)逐项确认。先区分本人已经拥有的合法文件与为了取数新开服务。前者先确认地区、版本、表头、离线检查范围与退出方式，再决定是否允许查看内容。后者涉及公开状态、个人数据去向、订阅、撤销与删除，当前不启用。联系站方、注册、购买、授权、处理样本、写入档案与发行均未执行。
