# 三平台官方接入与本机录入

2026-12-26 · Windows Assist。**目前只有 Steam 支持通过官方浏览器回调核对身份，读取游戏库另需本人已有的 Key。** PSN、Xbox 和 Nintendo 可在系统浏览器打开官网，玩家自己决定在本机导入哪些记录。没有代登、取会话、向第三方同步或后台读取剪贴板的步骤。

## 距离点一次授权读到数据，还差什么

| 平台 | 已有的官方依据 | 还需对方确认 | 现在可用 |
| --- | --- | --- | --- |
| [Xbox 复核](XBOX_AUTH_REVIEW.md) | [Managed Partners 能以 App 建立产品](https://docs.xbox.com/services/xbox-services/fundamentals/portal-config/live-setup-partner-center-partners)，交 Store ID 给微软代表开通服务。[开放统计](https://learn.microsoft.com/en-us/gaming/gdk/docs/reference/live/rest/uri/userstats/uri-batchpost?view=gdk-2604)对拥有相应沙箱权限的应用有条件可用。 | 个人开发者是否符合非游戏应用资格，原生公开客户端能否取得个人数据权限，哪些发行商和统计开放，是否允许本机长期缓存。 | 在 Xbox 电脑应用「我的库 → 游玩历史」找作品，再核对游戏中心的时长与解锁。最近列表顺序、玩家分数和隐私面板的接收日不作游玩证据。 |
| [PlayStation 复核](PSN_AUTH_REVIEW.md) | [港服账号管理](https://www.playstation.com/zh-hant-hk/support/account/manage-authorized-apps/)支持给已接入的平台分享部分游玩信息。[PlayStation Partners](https://partners.playstation.net/)有工具合作入口。 | 工具类别能否覆盖玩家年报、港服可读范围、逐作时长与奖杯字段、保留和撤销条件。 | 优先选择已有的官方 Excel，预览 Gameplay Online。单位不明可只保留日期。年度回顾、单作累计和奖杯在另一页分开记。 |
| [Nintendo 复核](NINTENDO_AUTH_REVIEW.md) | [Nintendo Store 美洲操作说明](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/p/1122)与[日本应用介绍](https://www.nintendo.com/jp/mynintendo/app/index.html)列出本人可查的活动。 | 独立桌面应用能否取得第三方跨作游玩授权，地区与回溯范围，如何识别跨主机汇总。 | 所在地区支持时，先记近期逐日明细。只有主机约数时，保留原文，不能确定设备就选「跨机合计或未分机」。 |

对直接授权，优先核实 Xbox 的 App 资格。即便能够做 [Xbox 网站授权](https://docs.xbox.com/services/xbox-services/fundamentals/s2s-auth-calls/service-authentication/live-website-authentication)，该示例仍需在服务端保管机密。网页分享和个人桌面版均没有启用该服务。若平台只能提供服务器方案，先重新评估隐私和发行边界。

符合地区与设备条件的玩家还可核对 [Sony 欧盟设备数据渠道](https://www.playstation.com/en-pl/legal/eu-data-act/)和 [Nintendo 数据门户](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html)。本人核验、接收方条件和数据字段需逐项确认。尚未核实港服适用性或副本内含足够的逐作历史。请勿把整包隐私副本交给应用或协作者。

## 第一次用哪种记录

1. 在「我的报告 → 平台与导入」选 PSN、Xbox 或 Switch / Switch 2。只核对文件就选本机文件，文字走「粘贴官方记录」。官网登录不会自动启动导入。
2. 只选本人游戏名、统计标签、单位及相关日期。可用 [Windows 截图工具的文本操作](https://support.microsoft.com/en-us/windows/apps/use-snipping-tool-to-capture-screenshots)在设备上识字，再主动粘贴文字。先确认系统截图保存和剪贴板同步设置。不要粘贴账号、凭据、订单或好友资料。程序不读原图，常见敏感标记拦截不能替代人工检查。
3. 点「识别并核对」。成功后只保留识别出的候选，逐项核对，尤其是未采用的行、单位和日期。没有明确名称标签时，回表单补上作品。遇到错误可以重新粘贴。Esc 返回原草稿，切换平台会清空草稿。
4. 点「填到表单」。已有填写内容时需再确认才会替换。检查后点「生成内存预览」，同日多款改点「批量文本预览」。检查来源、增量、重合和提醒。首次试用可点「放弃预览」。**最后点「确认写入本机档案」才会保存。** 撤销手填和手填备份不回滚平台导入。

以下是合成示例，说明识别范围。格式可以来自用户整理的文字，平台没有承诺固定排版。

### PSN 单作或年度回顾

```text
游戏名称：钟楼花园
主机：PS5
游玩时间：39.0 小时
查看日：2026-11-03
```

也可加一项已获本体奖杯的「奖杯名称」「奖杯等级」「获得日期」。单作累计保留显示精度。没有查看日可以在表单补充。年度数据单独切到「年度回顾」，同一年按本机现有修订建议下一版，榜单需要自行核对。年卡总数不分摊到月份。

```text
2026 Wrap-Up
总时长：71.0 小时
奖杯总数：0
```

### Xbox 单作与成就

```text
Game: Paper Isles
Time played
1d 2h 30m
Achievement name: First light
Unlocked on: 2026-09-21
```

这条记录只给生涯增加累计依据，9 月保留解锁日期。仅有日期不填午夜。实际游玩日期与累计一起粘贴时，请用「总时长」或「Total time played」说明范围。没有解锁日期但确实已解锁的成就，可直接在单作表单补录。

### Nintendo 同日多款

选「同日多款」，选一天和实际设备，只粘贴该日的逐作记录。整段可以每行用竖线或制表符分列，也可每个作品名和时长各占一行。不要混入合计、签到或不同日期。

```text
火车花园 | 55 分钟
纸岛 | 0 分钟
月下花市 | 仅日期
```

明确零分钟保留数值，不能单独证明活跃。确实玩过但未知时长才用「仅日期」。如果主机显示「已遊玩 50 小時以上」等约数，只能在「单作与约数」中按原文保存。约数不增加作品、时长或月份。跨机约数卡与单台设备卡分开，旧程序不能读取含跨机约数的卡片集合。不要让旧程序读写新版便携数据目录。

## 向谁核实资格

公开入口大多服务于商业伙伴或游戏发行。先问独立 Windows 应用有没有适用的申请类别，不能用虚构的游戏或机构占位。

- Xbox 可先核对 [Xbox 开发者合作说明](https://developer.microsoft.com/en-us/games/partner)，首问如何找到负责应用资格的微软代表。已有 Managed Partner 资格的团队才按 App 产品流程确认下一步。
- PlayStation 可先看 [PlayStation Partners](https://partners.playstation.net/)，先问玩家工具是否适用 Tools & Middleware。港服本人导出问题另按[账号资料请求说明](https://www.playstation.com/zh-hant-hk/support/account/data-request/)核对。
- Nintendo 可按[开发者门户地区联系页](https://developer.nintendo.com/contact)查询合适的业务窗口。开发、发行和个人资料请求的适用范围不同。

## 合作方回应后如何推进

- [Xbox 英文稿](XBOX_APP_BRIEF.en.md)、[PSN 英文稿](PSN_APP_BRIEF.en.md)与 [Nintendo 英文稿](NINTENDO_APP_BRIEF.en.md)均为未发送草稿。未申请资格、提交资料、请求个人导出或使用玩家凭据。合成截图只供内部检查。初次咨询仅提资格与公开说明，遵守 [SIE 关于主动提案的条款](https://sonyinteractive.com/en/terms-of-service/)，不发送产品方案、截图、代码或其他作品。
- 先取得适用渠道、允许的数据范围、地区、保留与撤销要求，再确认原生回调和权限。仅有身份登录时明确显示身份核对，不显示已同步。
- 优先核对正式字段说明与无个人资料的官方样例。验证空值、精度、去重、拒绝授权、换号、取消和撤销。真实账号首验由玩家另行逐项决定，先只读一款，用户确认前不写入。
- 对个人文件和网页登录的复核范围见[桌面首验卡](FIRST_CHECK.md)，网页分享见[网页授权边界](WEB_LINKING.md)。
