# 首轮核验卡 · Steam 个人版与 PSN

[项目范围](../PLATFORM_ACCESS_PLAN.md) · [平台决策](FEASIBILITY.md) · [Steam 五年回顾](STEAM.md) · [PSN 资格与地区](PSN.md) · [离线演示](replay-lab.html)

**查证于 2026-12-24（UTC+8）。** 仅供后续逐项确认。本轮只查公开说明并使用合成数据。本次补查未查询凭据、读取玩家文件、打开玩家页面或发起平台数据请求。前一轮经授权核对过 Steam 回顾的通用界面。本页将平台明示的条件、建议的首次验证范围和已跑的合成判例分开。

## 1. Steam 个人版先验一款，便携版保持免 Key

建议在用户另行允许后，选本人确认持有、非免费、玩过且有可核对成就的普通游戏，限国际站、一个本人账号和一个指定 AppID。这样可减少免费、借用、共享等因素的干扰。账号地区和测试作品尚未指定。下面每一行都可以单独终止，身份确认、读库、成就和保存分别确认。

| 核验项 | Valve 公开依据 | 建议的首次通过条件 |
| --- | --- | --- |
| 既有 Key 的适用性 | [认证说明](https://partner.steamgames.com/doc/webapi_overview/auth)区分用户 Key 与发行商 Key。用户 Key 关联账号和域名。[Web API 条款第 2 节](https://steamcommunity.com/dev/apiterms)要求本人保密，许可绑定具体应用。 | 本人单独确认是自己已有的用户 Key、登记用途适用于本应用，以及本机保管位置和用后清理范围。旧版成功仅证明旧时可用。登记用途不明则暂缓，不查找、不复制、不新办。 |
| 身份 | [网站验证](https://partner.steamgames.com/doc/features/auth#website)可验证 SteamID。 | 先确定目标账号和本机别名。SteamID 全程按无损标识处理。若另需登录，系统浏览器与 Guard 留给本人。登录不附带读数据权限。 |
| 服务主机 | [Web API 总览与主机区别](https://partner.steamgames.com/doc/webapi_overview)列出公共主机与发行商专用主机。专用主机要求发行商 Key，普通 Key 可能触发 403 和严格限流。 | 个人验证只考虑 HTTPS 公共主机 `api.steampowered.com`。方法页即使展示了 `partner.steam-api.com` 示例，也不能把本人 Key 发往该主机。禁止错误后切换主机、换代理或扩大权限。 |
| 凭据保护 | [Valve 认证说明](https://partner.steamgames.com/doc/webapi_overview/auth)明确支持 `x-webapi-key` 请求头。 | 建议仅在本机受信宿主构造请求头，拒绝跨主机跳转。不放 URL、命令行、剪贴板、页面、快照或日志。也不记录完整请求、响应和带身份的查询参数。当前未实现网络层。 |
| 可见持有信息 | [GetOwnedGames v1](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)有 `appids_filter`、标题信息及免费游戏选项。服务接口建议用 `input_json`。 | 先确认单 AppID 过滤的请求格式和可见性。不确认就不发请求。建议一次只读，限定目标，返回作品若非唯一指定项就停止处理。计数对不上、空对象、拒绝和明确可见 0 款各自标识。绝不以取消过滤、先取全库再本机筛选作为重试。 |
| 生涯累计 | 上述文档说明可见性和输入项，未在该页逐项定义累计值的单位。[GetSingleGamePlaytime](https://partner.steamgames.com/doc/webapi/IPlayerService#GetSingleGamePlaytime)要求 Key 关联相应 AppID。 | 先验证 `playtime_forever` 的含义、单位与缺项。可用官方明确说明或本人可核对的同口径精确显示作为证据，单次近似吻合仅是线索。未证实前不乘 60。缺失不补 0，负值、溢出和下降待核。近期值和最后一次记录不写月时长。 |
| 指定作品成就 | [GetPlayerAchievements v1](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)需用户 Key、SteamID 和 AppID，语言可选。[客户端时间规则](https://partner.steamgames.com/doc/api/ISteamUserStats#GetAchievementAndUnlockTime)适用于另一种接口。 | 仅经另行许可再读一次，绑定同一账号和作品，核实获得标志、稳定事件 ID 和 `unlocktime` 含义。只在秒级绝对时刻获证时归入报告时区。零、缺时刻、未来或越界不产生日期。对不上身份则终止整批。 |
| 本机预览、确认和撤销 | [离线后端现状](../backend/STEAM_PREVIEW.md)可比较内存候选与旧版，已有重复和冲突测试，尚不能把候选当成成功刷新。 | 预览应分别列可见作品、时长有据、成就有时刻、未知、冲突与失败数。取消不改旧版。确认预览不授权写入。落盘、保留期限、备份、清除、扩库、定时刷新与公开发行另议。 |

上述次数是首验建议。服务公开配额不构成对额外读取的许可。**便携版**只保留不需要玩家注册 Key、不含作者凭据、不经开发者服务器的路径。个人版一次成功不能解除这些限制。正式发布还要复核隐私告知、数据存放国家、免责声明、品牌及数据使用条款。未查证公开文档有统一停用日。

### 哪些同名能力无法补月

- [GetTotalPlaytime](https://partner.steamgames.com/doc/webapi/ISiteLicenseService#GetTotalPlaytime)确实有起止时刻与秒数。其服务对象是 Steam PC Café 计划，按场所、作品及许可类型统计，需发行商 Key。它没有为普通个人库证明月度读取能力。
- [Steam 家庭](https://store.steampowered.com/news/app/593110/view/4605582245626919823)有监护用途游玩报告。[Steam 游戏录制](https://help.steampowered.com/en/faqs/view/23B7-49AD-4A28-9590)提供录像功能。没有依据将家庭其他用户或视频长度记为本人实际时长。
- [Valve 隐私政策第 6.6 节](https://store.steampowered.com/privacy_agreement/)提到结构化 HTML。尚未证实包含按月或逐次游玩时长、覆盖范围和正式导入许可。没有进入个人面板验证。Replay 与 API 分开判断。

## 2. PSN 先保留当年可见信息，再核对单作

[SIE 繁中公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)与[英文公告](https://blog.playstation.com/2026/12/08/relive-your-year-of-gaming-with-playstation-wrap-up-2026-available-starting-this-week/)说明回顾会更新，活动至 **2027-01-08**。关闭时区未确认。建议符合条件的本人在本机保留当下版本，年末后、**2027-01-06 或更早**复看。后者是建议余量。未设置提醒。资格、地区与时间差见[分区表](PSN.md)。

| 本人希望保留的内容 | 建议先核对的项目 | 可用于哪里 |
| --- | --- | --- |
| 年度回顾 | 来源年份、查看日期、账号服务区、所示的小时口径、常玩游戏、奖杯里程碑、可见的起止范围。未显示项留空。 | 当年独立汇总。同一年度复看保留修订，明细缺失或减少需核对，不叠加两个版本。2019 起的热门榜只保留有明确年份的作品线索。年度汇总暂不写入手填或快照。 |
| 单款作品 | 平台版本、显示的是年度还是累计、设备范围、单位与是否为约数。 | 本人能确认的累计仅用于生涯。整数小时若属于近似显示，不擅自细化为分钟。仅凭购买不记游玩。确认曾在某月玩过，可在新版手填中只记足迹。 |
| 单个奖杯 | [香港奖杯帮助](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/)与[美国说明](https://www.playstation.com/en-us/support/games/how-to-earn-trophies-on-playstation--consoles/)列 PS5 逐杯详情、PS4 按获得日期排序和手动同步。日期排序证据限 PS4 段落。 | 逐杯核对作品版本、奖杯组、事件标识、等级、获得标志、原始日期和日历。只见获得日期时不造午夜时刻。同步、拍摄、上传和查看日期均不可代替获得日。仅总数不生成事件，缺失稳定 ID 或日历时不自动归月。 |

当前手填不支持单杯录入。旧商店账单及用户先前导出的 Excel 不重复申请。若今后只核对个人页面或一份已有文件，也要限定年份、对象、字段、处理位置与删除范围。不需要提供密码、验证码、原始图片或原始回顾。

## 3. 对照现有代码得到的结果

[历史判例](check.history.synthetic.mjs)使用[后端合成样本](../backend/steam-preview.synthetic.json)的第一款虚构作品和[现有个人统计](../../app/src/manual/report.ts)。只在内存中构造统计输入，不执行真实取数或重新实现后端。范围判断、年度修订选择是独立研究判据，不调用后端。后端预览能力以[后端记录](../backend/STEAM_PREVIEW.md)为准。

| 合成输入 | 通过条件与本轮结果 |
| --- | --- |
| 只允许一款，却返回整份五款样本、另一款、重复作品或计数不一致 | 均未通过单作范围核对。明确可见 0 款与缺块有独立状态。 |
| 同一款原值 135，先不假定单位，再假定核实为分钟 | 未确认时不产生生涯值。只确认累计后，生涯 8,100 秒，月报为空。 |
| 另确认三项已获成就中一项有可靠时刻，另两项为零或缺失 | 唯一可靠事件在 UTC 7 月 31 日 16 时，按上海日历进入 8 月。形成 1 项足迹、0 款确认游玩，时长未知。 |
| 再加入本人已核对的八月手填足迹并关联作品 | 仍为 1 项足迹，确认玩过增至 1 款，生涯仍为 8,100 秒。没有月小时数。 |
| 同年 PSN 两次显示 40、42 小时，里程碑 10、11 项 | 新版为 42 小时与 11 项。仅在合成判据中选版本，不将总数存为游戏或拆成奖杯。 |
| 同一枚铜杯按日和按月各报一次 | 统计函数只记 1 项解锁，未造具体时刻、活跃日或游玩时长。 |
