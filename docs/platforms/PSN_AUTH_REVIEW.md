# PSN 授权与减少手填的可行路径

2026-12-26 复核，香港优先。仅查阅 Sony 公开资料和项目源码。没有登录、发起账号请求、读取玩家副本、注册合作方或发送咨询。本文更新 [PSN 取数依据](PSN.md)和[官网入口](OFFICIAL_GATES.md)中的实现状态。

**已有港服 Excel 的玩家，直接在本机选文件最省事。** 无需为解析再登录、重新申请或逐作抄写。年度回顾另存为年度卡。现有桌面代码允许单独确认保存年度卡并查看旧版，早期文档所说的「只能预览」已过时。见[年度卡存储](../../backend/src/store/platform/annual.rs)和[卡片界面](../../app/src/manual/psn-cards.tsx)。

**尚未核得独立 Windows 工具或网站可自助注册的 PSN 跨游戏读库权限。** 有两条值得向官方确认的新线索。PlayStation Partners 接受特定工具开发商，须先确认玩家端应用的适用性。欧盟设备数据渠道允许用户指定第三方，仍需用户授权和设备核验。两条都没有证明可在港服自动读取逐作时长、往年会话或奖杯。

## 在港服先做什么

已有 Excel 时优先只预览。单作、已获本体奖杯或年度总数可选「粘贴官方记录」，见[文字示例](ASSIST.md)。当前会拒绝存在工作表映射冲突、混合交易列、使用公式缓存或单元格类型不明的游玩表。月份格式本身不能确定时间单位。

1. **已有副本**　在「我的报告 → 平台与导入 → PSN → 官方个人导出 Excel」选择本人原始 `.xlsx`，先查看预览。解析器只选唯一的 `Gameplay Online` 数据表，会读取工作簿索引、共享字符串和样式。前十行之一需同时有 `Name`、`Date Of Play`、`Session Duration`。`Total Session` 或 `Total Sessions` 可选，不乘到时长上。跳过交易、Stars 和其他表。只有购买清单时停止，不生成游玩记录。见[本机解析器](../../app/src/manual/xlsx-gameplay.ts)。
2. **计时不明**　无单位的非零数字和双段时间分开核对。无法核实时选择仅保留日期。明确零保留，零秒本身不增加活跃天。缺列、空白时长、无效值与单位未知分开处理。相同作品同日有汇总与分项冲突，按原表行号复核，可主动选择保留日期或排除与旧记录冲突的行后重做预览。核对实际变化后才确认。见[冲突复核](../../app/src/manual/psn-review.ts)和[日期与时长规则](../../backend/src/store/platform/psn.rs)。
3. **没有副本且本人希望申请时**　从[港服资料存取说明](https://www.playstation.com/zh-hant-hk/support/account/data-request/)进入「帳戶管理 → 私隱設定 → 資料存取要求 → 索取資料」。第一封邮件确认请求，第二封通知下载，最长等七天。收到第二封邮件后七天内下载。此期限适用于下载链接。Sony 仅说明提供 Excel，未承诺上述工作表、保留年限、语言、时区或计时单位。[港服隐私政策](https://www.playstation.com/zh-hant-hk/legal/privacy-policy/)说明可能收集离线活动、时长和奖杯，个人副本所含字段仍需另核。
4. **已有单作读数**　多款共用查看日时，可在「年度回顾与分版奖杯」用批量粘贴，按行写 `示例港湾 | ps5 | 39h | 2026-12-20`。若需逐字核对 `39.0` 这类小数，优先用[单作表单](../../app/src/manual/platform-input.ts)保留原数和单位。同名 PS4、PS5 分开，合并版须有官方合并依据。单作累计不推算游玩月份。上述文本及兼容 JSON 属于[项目输入格式](../../app/src/manual/offline-batch-parsers.ts)，未核得 Sony 签发的同格式下载。

### 2026 年度回顾

玩家在[官方回顾](https://wrapup.playstation.com/)查看后，可仅填回顾年份、修订号、实际查看日和至少一项可核对的年度读数。回顾仍会更新。若 2027 年 1 月再次查看 2026 回顾，仍归 2026 年，按新版留存，旧版可查，不相加。常玩榜仅代表榜单，最早可追溯至 2019 年。总小时、奖杯里程碑和游戏库增长不拆成月份、单作累计、购入记录或逐杯事件。

[繁中公告](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)列香港开放安排。[英文公告](https://blog.playstation.com/2026/12/08/relive-your-year-of-gaming-with-playstation-wrap-up-2026-available-starting-this-week/)和[日本公告](https://blog.ja.playstation.com/2026/12/09/20261209-playstation-wrap-up-2026-o)对应截止日为 **2027-01-08**，没有核得统一关闭时区。需符合地区及成年条件，当年 PS4 或 PS5 合计至少 10 小时。港服与英文稿要求当年同意 PS5 完整资料收集，欧洲等指定地区另有 PS4 额外资料条件。日文稿写明 18 岁以上并提示 PS5 追加资料设置影响资格。无需为本项目扩大隐私设置。

公告提到总结卡，未核得官方 Excel、JSON、可持续读取的回顾接口或历年完整导出。可优先验证**用户自行选中的本机截图或主动粘贴的可见文字**能否减少录入。只生成带原单位、范围和年份的候选项，逐项确认后再预览。屏蔽账号信息、好友和链接，取消即丢弃。此为建议，未以真实截图核验。无需读取网页源码、会话或浏览器。

## 登录、连接与迁移能做什么

| 官方依据 | 可确认的能力与项目决定 |
| --- | --- |
| [香港已授权应用](https://www.playstation.com/zh-hant-hk/support/account/manage-authorized-apps/) · [美国](https://www.playstation.com/en-us/support/account/manage-authorized-apps/) · [爱尔兰](https://www.playstation.com/en-ie/support/account/manage-authorized-apps/) · [日本](https://www.playstation.com/ja-jp/support/account/manage-authorized-apps/) | 玩家可同意部分应用取得在线状态、游玩信息等，亦可从账号管理、主机或 App 解除。未见任意应用自助登记的 OAuth 范围、回调规则、适用作品清单或长期保留许可。当前[三个桌面入口](../../backend/desktop/src/access/browser.rs)只打开官方页面，应用未取得 PSN 身份回传、数据授权或刷新权。 |
| [香港服务条款第 1.3、2.1、3.4、10.6、13.1 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/) · [Sony 账号关联](https://www.playstation.com/zh-hant-hk/linking-accounts/) | 仅指定服务或受批准系统可使用相应连接。浏览器可能保留登录状态，玩家应核对当前账号。集团参与服务可同步部分基本账号资料。用户可选择分享部分活动，未获准的脚本、机器人和借用会话仍排除。 |
| [港服 PC 游戏连接](https://www.playstation.com/zh-hant-hk/support/games/sign-in-pc/) · [Discord 连接](https://www.playstation.com/zh-hant-hk/support/subscriptions/link-status-discord/) | 符合资格的 PC 游戏间可同步账号连接，部分游戏有奖杯叠加界面。Discord 可显示在线和正在玩的状态。两者都未授予独立工具转接权限，不要求公开状态或用在线时长推算游玩。 |
| [PS4 或 PS5 向 PS5 迁移](https://www.playstation.com/zh-hant-hk/support/hardware/transfer-games-saved-data-ps4-ps5/) · [PS5 USB 备份](https://www.playstation.com/zh-hant-hk/support/hardware/back-up-ps5-data-USB/) | 主机迁移要求另行同步奖杯，USB 备份明确排除奖杯。没有通用历史清单依据，不解析整机备份或存档。 |
| [港服 App](https://www.playstation.com/zh-hant-hk/playstation-app/) · [奖杯核对与同步](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/) · [美国 PS5 统计](https://www.playstation.com/en-us/ps5/) | App 可看本人奖杯，PS4 可按获得日期排序，PS5 可查看单杯详情。日期和有偏移时刻分别处理。美国 PS5 生涯统计包含 Portal 遥控游玩，不能再次加总。未核实港服等价面板或逐作文件。 |

## 按地区区分个人副本和设备数据

账号地区、居住地和设备资格分别判断。[港服说明](https://www.playstation.com/zh-hant-hk/support/account/check-account-country-region/)明确建号后不能改变账号地区。切换官网语言不会使另一地区的权限生效。

| 地区 | 官方渠道与限制 |
| --- | --- |
| 香港 | [Excel 请求](https://www.playstation.com/zh-hant-hk/support/account/data-request/)优先。[亚太隐私咨询](https://www.playstation.com/zh-hant-hk/legal/privacy-policy/)列出 `sie.apac.privacy@sony.com`。可先问公开字段定义。个人查询可能要求身份核验，部分情形可能收费，本轮不发起。 |
| 美国 | [美国 Excel 请求](https://www.playstation.com/en-us/support/account/data-request/)同样有两封邮件及两个七天期限。[美洲隐私附录](https://www.playstation.com/en-us/legal/privacy-policy/)另有访问与更正渠道，需本人核验。未证实可替第三方应用建立长期连接。 |
| 日本 | [日区资料请求](https://www.playstation.com/ja-jp/support/account/data-request/)在账号管理的隐私设置中申请 Excel，期限同上。[日本隐私附录](https://www.playstation.com/ja-jp/legal/privacy-policy/)指向个人资料请求。[集团账号共用](https://www.playstation.com/ja-jp/linking-accounts/)限参与服务。 |
| 欧洲 | [爱尔兰账号副本](https://www.playstation.com/en-ie/support/account/data-request/)同样提供 Excel。[隐私附录的访问及可携带权](https://www.playstation.com/en-ie/legal/privacy-policy/)依适用法律并受核验限制。欧盟设备数据另走下述渠道。 |

**欧盟另有正式的第三方接收选项。** [SIE 爱尔兰公告](https://www.playstation.com/en-ie/legal/eu-data-act/)要求账号与设备关联。[波兰站英文表单](https://www.playstation.com/en-pl/legal/eu-data-act/)与[马耳他站英文表单](https://www.playstation.com/en-mt/legal/eu-data-act/)的近期公开索引列出本人收取、本人指定第三方接收、获授权第三方依据第 5 条代提三种情形。涉及设备序列号、第三方注册地址、条款确认和用户核验。[斯洛文尼亚支持页](https://www.playstation.com/en-si/support/account/data-request/)近期索引也区分设备与个人资料。部分公开页面旧版本未展开表单，须再核当地最新页面。

设备使用、状态、系统和事件日志随设备、版本及设置而变，原生数据通常为 JSON，交付可能是 CSV 或 TSV。实时产生不保证实时开放，设备日志可能混有其他用户。Sony 可能限制涉商业秘密的内容。未核得逐用户、逐作、逐日字段、接口、保留年限或固定下载期。[法律目录](https://www.playstation.com/en-gb/legal/)列有[数据访问及使用条款](https://www.playstation.com/en-gb/legal/eu-data-act-terms/)，本轮未能读取条款正文，费用、使用限制、接收与删除责任仍待确认。**现阶段只评估用户自行收取后在本机选择的文件。** 运营者代收、代申请或对外转发均超出现有边界。

## 合作准入与公开咨询草案

[PlayStation Partners](https://partners.playstation.net/)公开列出游戏开发商、发行商、工具与中间件开发者及学术机构。工具路径面向制作游戏所用的软件，尚未确认接收独立玩家端统计工具。[SIE 2026 年 4 月的游戏合作说明](https://sonyinteractive.com/en/news/blog/showing-your-game-to-playstation/)要求工作室资料、项目计划、注册审核与签署 GDPA，之后可访问开发文档与支持。此为游戏流程，不能直接套用到报告工具。[官方授权计划](https://www.playstation.com/official-licensing-program/)以外设及配件为主。

以下仅供项目负责人本地审核，**未发送、未注册**。依 [SIE 网站条款](https://sonyinteractive.com/en/terms-of-service/)关于主动提案的限制，只咨询公开规则和对应窗口，不递交产品提案、代码、账号、原件、截图或设备编号。

1. **合作资格，提交对象待确认**　请问是否有供独立 Windows 本地工具和纯浏览器个人报告使用的正式申请类别？只读取主动授权的成年人本人数据，不运营转发服务。工具与中间件类别是否适用？如不适用，能否指向正式渠道、申请主体要求、支持地区、费用说明及沙箱条件？
2. **授权范围，向确认接收此类问题的合作窗口咨询**　能否分别申请身份验证、单作或跨发行商游戏列表、分版本累计、带时区会话、逐杯解锁及历史回顾？是否支持无服务端密钥的客户端、一次读取与独立续期选择？请列出可读历史跨度、缓存与离线保留期限、用户撤权及删除义务，以及个人版、便携分发和网页端的差异。
3. **副本字段，亚太隐私窗口**　请问港服 Excel 是否有公开的工作表字典或纯合成样表？`Session Duration` 的单位和舍入规则、`Total Session` 的含义、日期时区、跨日方式、汇总与分项、重复判据、离线记录和版本标识如何解释？是否有仅含游玩或奖杯的精简副本，以及回顾总结卡的结构化下载说明？
4. **欧盟设备数据，公告所列 `SIE-EU-Data-Act@sony.com`**　请问适用用户及设备如何判定？本人收取与授权第三方收取是否提供相同字段？是否可只选本人游玩和奖杯记录，排除其他用户及诊断数据？能否提供公开字段字典、样例、交付频率、费用与现行接收使用条款？

**可立即推进**　只用合成表格和合成截图验证列顺序变化、单位未知、零值、跨月、重复、换人清空与同年修订。取得适用说明后再决定支持哪些字段。任何真实账号、文件、外联、付费、注册或发行许可验证，均先与本人逐项确认。
