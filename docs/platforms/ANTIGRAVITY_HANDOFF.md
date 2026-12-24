# GOdyssey 个人版接力单 · PSN 与 Xbox

2026-12-24（UTC+8）整理，研究基线为本地提交 `1eb82a2`。**同日 Antigravity 已在公开原文、源码与纯合成判例范围内完成下述四项复核（未联网调用玩家接口、未读私人文件、未改动应用与契约）：**
- **首要问题结论**：普通 Windows 个人工具使用自建 Microsoft Entra ID 应用身份，**没有获微软明文批准的途径**直接读取跨发行商 Xbox 单作累计分钟与历史成就并在本机长期保存（受《[标题网站 Xbox 服务登录](https://learn.microsoft.com/en-us/gaming/gdk/xbox-services-sign-in-for-title-websites)》Managed Partner 适用对象、UDC 跨作隔离及 `live-policies-pc` / `XR-048` 禁止永久本地缓存与 30 天删除名单义务约束；详见 [Xbox 分册](XBOX_PERSONAL.md)）。
- **PSN 复核与表头纠偏**：查明 `psn-api` 2.18.1 与 `PSNAWP` 3.1.0 均硬编码借用索尼 PlayStation Android 应用 `CLIENT_ID`（`09515159-7237-4370-9b40-3806e67c0891`）并提取 `npsso` 会话 Cookie，个人版亦排除调用；补齐 `(档案, npServiceName, npCommunicationId, trophyGroupId, trophyId)` 归属与官方导出 `Gameplay Online` / `Transaction Detail` 合成准入判据（详见 [PSN 分册](PSN_PERSONAL.md) 与 [渠道增量总表](PERSONAL.md)）。
- **合成回归**：保留原有全部反例并新增 4 项判例，[个人版 14 项](check.personal.synthetic.mjs)、[平台全量 41 项](check.synthetic.mjs)及 `./tools/check-quiet.ps1` 全部后台静默通过。

本文可单独阅读，外链指向公开原文，文末相对链接供有本机工程访问权时复查。

## 给 Antigravity 的任务

**请首先查清一个问题。普通 Windows 个人工具使用自己的应用身份，是否有获准的途径直接读取本人的 Xbox 单作累计分钟和历史成就，并在本机长期保存？** 请优先寻找能证实或推翻这一点的微软原文，再独立复核 PSN 授权与版本归属。已有字段清单无需重做。

目标是补回安装前的游戏历史，并为后续更新保留可信证据。当前仅做公开文档、公开源码的静态研究与虚构案例验证。以下结论均截至整理日，未实测这些库或服务的账号可用性。

## 已查到的结果

| 路径 | 已有证据 | 仍缺什么 |
| --- | --- | --- |
| Xbox-WebAPI Python 2.1.0 | [TitleHub](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/titlehub/models.py)有末玩和设备。[UserStats](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/userstats/models.py)有 `MinutesPlayed`，值为字符串，分组的作品 ID 可缺。[成就模型](https://github.com/OpenXbox/xbox-webapi-python/blob/v2.1.0/xbox/webapi/api/provider/achievements/models.py)分现代与 360。 | 这是 2023 年发布的库。需要核实当前支持的应用身份、实际返回范围、统计周期、设备是否合并、留存权。模型存在不能证明账号能读到。 |
| OpenXBL | [产品说明](https://xbl.io/)列时长和末玩，[成就说明](https://xbl.io/blog/achievements-unlocked)提到解锁时间。[免费档](https://xbl.io/pricing)每小时 150 次。 | [隐私条款](https://xbl.io/agreement)列出玩家资料、验证信息与请求日志。需要外部中转，当前排除。 |
| XAPI.us 与 GameTrack | [GameTrack 隐私政策](https://gametrack.app/privacypolicy/)明确按玩家代号关联 Xbox 时使用 XAPI.us。[服务目录](https://xapi.us/index.php/docs)有分代成就和游戏统计，[价格页](https://xapi.us/index.php)列 15 天试用。 | 不能外推到 Microsoft 账号登录路径。未证实每款都给统一时长和逐项时间。[日记](https://gametrack.app/faq)会把时长转换为可编辑会话，不能据此认定上游提供逐月原始记录。 |
| psn-api 2.18.1 | [游玩模型](https://github.com/achievements-app/psn-api/blob/v2.18.1/src/models/user-played-games-response.model.ts)有版本、次数、首末与时长。[奖杯模型](https://github.com/achievements-app/psn-api/blob/v2.18.1/src/models/trophy.model.ts)中获得状态和获得时间都可缺。 | 游玩版本、跨版本概念和奖杯集合要分别核实。共享奖杯不能各版复制。旧世代有奖杯也未必有时长。 |
| PSNAWP 3.1.0 | [标题统计](https://psnawp.readthedocs.io/en/stable/generated/psnawp_api.models.user.html)注明 PS4 及以后。[时长转换](https://github.com/isFakeAccount/psnawp/blob/v3.1.0/src/psnawp_api/models/title_stats.py#L37-L68)可能把缺失或错误输入转成零，也可能只接受一段前缀。 | 旧表若仅存转换后的零，无法区分缺失和实测零。两个 PSN 库依赖同一平台，结果一致也无法证明覆盖完整。 |
| GameDock | [可导出分类表格](https://gamedock.co/features/your-data)，但[分期时长从开始记录时起算](https://gamedock.co/features/insights)。 | [服务端保管授权资料](https://gamedock.co/privacy)。仅在用户本来已有合法文件且单独许可后评估本机离线价值。 |

**旧案已核对。** 2026-12-11 曾讨论 PSNAWP 和 OpenXBL，旧程序有处理分支。已完成记录能支持 PSN 港服商店交易整理、Xbox 微软活动日期与另行核对的统计和成就截图。未证实两库曾完整取回历史。用户反馈以前的 PSN Excel 内容很少，不重复申请，不把交易日期或微软收到数据的日期当成游玩日。

## 接下来按此顺序查证

1. **Xbox 权限。** 对照[微软服务协议](https://www.microsoft.com/en-US/servicesagreement)、[Xbox 服务启用条件](https://learn.microsoft.com/en-us/gaming/game-publishing/concepts/xbox-services)和[伴侣应用政策](https://learn.microsoft.com/en-us/gaming/gdk/docs/store/policies/pc/live-policies-pc?view=gdk-2604)。分别判断本人登录、单作读取、跨发行商读取、长期离线保存、解绑删除和公开发行。区分消费者条款和开发者政策的适用对象。没有明文支持就列待核，给出需要向微软确认的问题，不代为联系。
2. **Xbox 数据。** [官方 Title History v2](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/titlehistory/uri-titlehistoryusersxuidhistorytitlesgetv2?view=gdk-2604)只覆盖有成就进度或解锁的作品。查清社区库的 TitleHub 与该列表差异，尤其零进度、PC、主机、360 和无成就作品。核实分钟值能否唯一关联作品与服务配置，关联多台设备时防止双计。用[官方 Progression](https://docs.xbox.com/reference/live/rest/json/json-progression)区分解锁时刻和末玩。
3. **PSN 权限和历史。** [香港条款第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)、[大陆第 10.6 条](https://www.playstation.com/zh-hans-cn/legal/terms-of-service/)与[美国第 10.7 条](https://www.playstation.com/en-us/legal/terms-of-service/)限制自动化。未核到个人只读通用豁免。优先查适用地区的正式授权或用户可自行取得的历史文件。依[奖杯说明](https://psn-api.achievements.app/api-docs/user-trophies)区分版本、奖杯集合、本体及追加组。**[2026 Wrap-Up](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)至 2027-01-08**，具体截止时区未明，建议本人在年末更新后尽早保留。
4. **交付增量。** 按渠道给出地区、查证日期、版本、直接来源、身份、可得字段、历史边界、更新、数据去向、保留和发行条件。每条标明官方规定、第三方自述、源码可见、合成复现或待验。列出推翻或补强旧判断的证据，以及一款游戏最小验证方案。只写研究结论，真实操作另议。

## 需要保留的合成反例

- 8 月 30 日、9 月 2 日和 9 月 3 日累计分钟依次为 600、660、630。即使确定曾多报 30 分钟，真实新增的 30 分钟仍可全部在八月或九月。不能据累计差、首末跨度、解锁分布或年度比例拆月。未知隐藏，明确零保留。
- 同一奖杯误写入 PS4、PS5 两条记录，即使合为同一作品，当前月报函数仍计两次。先按本人档案、奖杯集合和编号的有效范围消重，归属不清时暂缓。Xbox 共享成就也要防止按关联作品重复计数。
- 同作两项跨月解锁各计一次，补上 630 分钟累计后，年报仍有两项，当前生涯解锁数却从 2 变成缺失。应独立验证生涯时长与事件的选择逻辑。上述两处产品限制已复现，尚未修改应用。
- 更新中断保留上次确认的快照。待核手填不叠加，平台不可读时仍保留独立手填。上轮 37 项平台测试和 64 项前端测试通过，包含 10 项新增个人版判例，未做联网或原生桌面验收。

## 工作边界与本机索引

全程后台静默，不动用户桌面、浏览器或剪贴板。不登录，不申请 Key、授权、导出、试用或付费，不调用玩家接口，不读取凭据、个人文件或回顾。不得把玩家信息、私有工程或测试输出交给外部服务。任何真人核验、样本访问、连接、保存与扩大范围都须逐项另行确认。当前只交接研究，不启动其他任务，不改应用、契约或资产。

有工程访问权时先读 [README](../../README.md) 和 [AGENTS](../../AGENTS.md)。专题材料见[个人版决策](PERSONAL.md)、[PSN 分册](PSN_PERSONAL.md)、[Xbox 分册](XBOX_PERSONAL.md)、[旧案](PRIOR_FINDINGS.md)、[第三方对照](THIRD_PARTY.md)及[合成判例](check.personal.synthetic.mjs)。可在工程根目录用 `node --test --test-concurrency=1 docs/platforms/check.personal.synthetic.mjs` 离线复核。其他平台已有[总表](FEASIBILITY.md)、[Steam](STEAM.md)和[任天堂](NINTENDO.md)专题，本次优先 PSN 与 Xbox。
