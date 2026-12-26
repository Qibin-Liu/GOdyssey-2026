# Nintendo 官方授权与本人数据复核

2026-12-26 · 适用于 GOdyssey 个人桌面版和在自己设备生成报告的网页方案。[既有平台分析](NINTENDO.md) · [官方入口](OFFICIAL_GATES.md) · [网页版边界](WEB_LINKING.md)

**可以先把每款重复录入改成一次核对一页。** 支持地区最实用的来源是手机 Nintendo Store 的近期逐日列表和历史作品列表。欧盟 Nintendo Data Portal 是值得继续核实的个人 JSON 来源。公开资料尚未证实独立 Windows 工具或网站能自行注册、跨发行商同步完整历史。本次只核对公开资料和项目代码，使用隔离合成记录验证本机归并。未登录、注册、请求副本、查看玩家档案或发出合作询问。

| 目标 | 当前结论 | 谁还需要参与 |
| --- | --- | --- |
| 省去手查编号、逐行重复选设备与日期 | 本机已能按名称识别、批量粘贴或选择兼容文件。可继续做按日多作品录入和原文核对。 | 开发和合成验证可自行完成。实际记录仍由本人选取并确认。 |
| 一次取回更多历史 | 支持地区有官方应用的历史列表。欧盟有明确的设备与关联服务数据访问途径。 | 有效个人资料必须由本人取得。字段、单位、个人归属确认后才可做格式适配。 |
| 官方登录后连续读库 | 有合作方信息授权的官方说明，未核实有面向本项目的公开注册、活动权限或持续更新接口。 | 平台确认资格与权限，玩家明确同意，才能讨论真实接入。 |
| 完全无需本人参与取数 | 没有核到符合项目隐私边界的官方路径。 | 不使用其他应用的身份，不借用登录态，不让项目代收个人资料。 |

## 账号、开发者与合作方是三种资格

1. **Nintendo Account 信息授权。** [美洲支持页](https://en-americas-support.nintendo.com/app/answers/detail/a_id/27499/p/850/c/737)明确存在合作方游戏、服务和应用获准接收部分账号字段的流程，用户在同意页核对范围，之后可[查看和撤销](https://en-americas-support.nintendo.com/app/answers/detail/a_id/63095/p/850/c/737)。举例包括昵称、生日和邮箱，报告无需索取这些信息。儿童账号另有监护人限制。没有列出跨作品日历、时长或个人库权限。
2. **OIDC 的证据边界。** [Epic 官方身份类型文档](https://dev.epicgames.com/docs/api-ref/enums/eos-e-external-credential-type?lang=en-US)区分了通过网页登录的 Nintendo Account 身份和 Switch 本地身份。这能佐证存在特定合作场景。未在任天堂公开开发者资料核实面向独立桌面或纯前端网站的 OpenID Connect 客户端自助登记、受支持回调、授权范围、刷新及撤销规则。即使能验明身份，也没有因此取得逐作记录。不能从其他厂商的身份接入推导本项目获准。
3. **主机研发。** [注册说明](https://developer.nintendo.com/register)与[费用 FAQ](https://developer.nintendo.com/faq)允许达到所在地法定成年年龄的个人或公司注册，注册和工具下载免费，开发硬件另计。团队申请人负责管理，个人账号无法加成员。按[开发流程](https://developer.nintendo.com/web/development/the-process)另有保密协议及服务条款，Switch 开发与发行资源需单独说明项目和经验。[Switch 2 公开公告](https://developer.nintendo.com/home/developing-for-switch2)在本次查阅时仍称暂不受理该开发环境访问申请。这一公告只涉及主机开发环境，不能据此判定独立应用合作一定获批或不获批。

## 欧盟的两个数据渠道

### 设备和关联服务数据

[任天堂欧洲数据告知及使用条款](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html)已明确列出 Switch、Lite、OLED、Switch 2，以及 Nintendo Switch App、Nintendo Switch Parental Controls 等关联服务。这里不能默认包含 Nintendo Store 展示的全部统计。[英文门户说明](https://www.nintendo.com/en-gb/Legal-information/Data-Access-via-the-Data-Portal-3187296.html)、[法国入口](https://www.nintendo.com/fr-fr/Mentions-legales/Acceder-aux-donnees-via-le-portail-de-donnees-3187296.html)和[德国入口](https://www.nintendo.com/de-de/Rechtliche-Informationen/Datenzugriff-uber-das-Datenportal-3187296.html)都要求设备已关联 Nintendo Account。英文页面采用英国站域名，实际适用资格另按法规与服务核验。

| 路径 | 已明确 | 尚未获证实 |
| --- | --- | --- |
| 本人访问 | 本人经 Data Portal 访问可提供的数据及必要元数据，格式为 **JSON**。设备上的原始存储采用专有二进制格式。 | 公开页没有给出可直接实现的下载样本、压缩包组织、格式版本、统一覆盖年限、下载有效期、更新频次或反复下载规则。 |
| 范围 | 设备使用、设置、状态和统计等可涉及个人与非个人数据，通常限可取得的原始或预处理记录。是否传到服务端受设置、功能和使用情况影响，内部记录可能被覆盖，远端按用途和法律要求保存。 | “使用时长和运行的软件会影响数据量”不能证明实际交付这两个字段。未证实分用户的作品名、稳定标识、时区、开始结束时刻、有效游玩秒数、暂停时间或离线补传。推导指标和商业秘密另有限制。 |
| 第三方直接接收 | 按[条款 1.1–1.6、2.1.5](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html#terms)，本人或受托方经客服表单提出，由本人核验。指定第三方在核验成功后通过邮箱接收。条款明确列出欧盟境内接收方及接受协议要求。 | 公开说明没有提供通用授权回调或周期推送保证。项目不设置代收邮箱、后台转发或集中保存。 |

[欧盟《数据法》](https://eur-lex.europa.eu/eli/reg/2023/2854/oj/eng)第 1、3–6、9、50 条区分欧盟境内用户、数据接收方、按请求获取和产品设计义务。一般自 2025-09-12 适用，第 3 条第 1 款的设计要求针对 2026-09-12 后投放市场的产品和相关服务。不能用后一日期排除所有旧设备的请求，也不能据此推定旧数据会补齐。持续、实时提供有适用性和技术可行性条件。用户免费获取与[企业间可能发生的合理补偿](https://digital-strategy.ec.europa.eu/en/factpages/data-act-explained)应分别判断。

[任天堂条款第 2、3 节](https://www.nintendo.com/en-gb/Legal-information/Data-Act-2913095.html#terms)还约束用途、保密、转交、画像、删除与安全，涉及指定数字市场守门人、竞争产品及技术保护限制。第三方原则上限于与用户约定的用途，不再需要时应删除，非个人数据另有约定的情况除外。项目优先考虑本人设备上处理本人获准保存的文件，不把数据交给开发者、云端识别或模型。正式适配前仍需确认本机留存、转换、生成私人报告及发布软件的适用条件。

### 个人信息副本与可携权

[欧洲回顾网站隐私政策第 7–8 节](https://www.nintendo.com/en-gb/Legal-information/Year-in-Review-Privacy-Policy-2946194.html)另列访问、可携及联络渠道，账号处理另依账号政策。[GDPR 第 20 条](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng/)对用户提供的本人数据、同意或合同依据和自动化处理有条件限制，控制者间直传还要求技术可行，并须顾及他人权利。这不能保证取得推导的年度排名、完整主机日志或第三方长期同步许可。上述内容用于筛选技术路线，具体资格由官方核实。

## 本人可见信息及精度

| 地区与入口 | 可核对的记录 | 报告能保留什么 |
| --- | --- | --- |
| [美洲 Nintendo Store 操作说明](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/p/1122)和[美国应用介绍](https://www.nintendo.com/us/mobile-apps/nintendo-store/) | 手机应用的 User Page → Play Activity 首屏最近 5 款。View More 按时间列出近期每天各作时长。All Activity 可按最近、首玩、累计、系统筛选。历史起点为账号与主机关联日，近期逐日为过去一周。联网休眠后可能延迟一天，新账号可能需数日。 | 近期按日期一次核对多款。历史可留作品、首玩日和显示累计，不能将历史作品列表直接展开成逐日数据。迟到或暂未出现不等于零。 |
| [日区 Nintendo Store](https://www.nintendo.com/jp/mynintendo/app/index.html)与[最近记录说明](https://www.nintendo.com/jp/topics/article/4d112563-0098-4f9e-9594-c1731b0f9c12) | 原 My Nintendo 应用于 2025-11-05 改名。可从「あそんだソフト」「最近のきろく」核对作品、首玩日、最长游玩作品和过去一周逐日记录。可以隐藏作品。 | 历史中最早可见日和最近七天的第一天均不自动视作首玩。只取明确的首玩字段。[日区发行方更新说明](https://apps.apple.com/jp/app/nintendo-store/id1495746988)还提到近期列表可出现活动签到，不能按空白列或图片位置推定为玩过游戏。 |
| [英区 Nintendo Store](https://www.nintendo.com/en-gb/Games/Smart-device-games/Nintendo-Store-2952966.html) | 逐作详情明确列出每日时长、总时长和初次游玩。另有 DLC 信息。 | 英区介绍没有写明每日明细可回溯多少年。DLC、购买日期和愿望单不能充当游玩。2020 年 2 月的显示限制指旧 3DS、Wii U。 |
| [初代 Switch](https://en-americas-support.nintendo.com/app/answers/detail/a_id/22366/p/988/c/950)与[Switch 2](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68301/c/184)的个人档案、Nintendo Switch App | 主机 HOME → 用户头像 → 个人档案，或 Switch App 右上头像。美洲说明为最近最多 20 款累计。联网状态影响刷新。 | 最多 20 款不代表全库。原文是“以上”“不到”“片刻”等就留原文，不能按屏幕上的整数推定精确分钟。官方还列出[显示时间可能变短](https://en-americas-support.nintendo.com/app/answers/detail/a_id/28415/p/988/c/120)的情形，冲突需核对。 |
| [香港 Switch App](https://www.nintendo.com/hk/nintendo-switch-app/index.html) | 官方页介绍朋友状态、扫码添加朋友、Switch 2 相簿媒体分享及支持的单作服务。应用内专属记录只涉及相应作品。 | 早期桌面“游玩记录说明”指向此页。新版入口将商店应用的美洲和日本帮助页分别标明。朋友二维码、在线状态、相簿分享和游戏战绩都不能替代个人跨作品时长。 |

**地区与分享。** [美洲商店应用 FAQ](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68648/p/856)列出阿根廷、巴西、加拿大、智利、哥伦比亚、墨西哥、秘鲁和美国。实物购物另有地区限制。日本、欧美的应用说明不能证明香港账号有相同入口和字段。本次未核实香港独立的 Nintendo Store 个人逐日列表。[主机公开范围](https://en-americas-support.nintendo.com/app/answers/detail/a_id/22332/~/how-to-edit-user-profile-settings-on-nintendo-switch)控制可见人群，不提供第三方授权。项目无需玩家公开档案、加好友、切区或更改隐私设置。

**跨机重报。** [香港](https://support.nintendo.com/hk/switch2/update/index.html)、[日本](https://support.nintendo.com/jp/switch2/update/index.html)和[美洲](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68526/)均记录 Switch 2 系统 23.0.0 的变化。港日公告日期为 2026-09-10，美洲为前一天。更新后再玩到的同一软件，会陆续在个人档案合并多台主机的时长。一台主机上看到的总量可能已含另一台，无法据此确定使用的具体机种，也不能断言所有作品已合并。未分机的约数应保留一次，不和单机数字相加。

**家长监护。** [日本](https://support.nintendo.com/jp/switch/parentalcontrols/app/index.html)可按用户查看游玩软件和时间，也有月总结。设置的每日上限针对全机。[香港](https://support.nintendo.com/hk/switch/support/parentalcontrols/index.html)也有监护与月报。[美洲说明](https://en-americas-support.nintendo.com/app/answers/detail/a_id/68301/c/184)提到日历、用户筛选和游戏聊天详情。监护页可能混有他人、儿童和聊天数据。未证实绑定前回填、统一保留期限、逐人逐作逐月交叉导出或普通玩家无需监护即可调用。项目排除这些记录，不把全机合计归给个人。

## 年度活动与个人副本

- **年度回顾。** [美区 2026 年 1 月公告](https://www.nintendo.com/us/whatsnew/rediscover-your-playful-past-with-the-nintendo-switch-2025-year-in-review/)对应 2025 游戏回顾，涵盖两代主机，可选择喜欢的作品、分享回顾并回看更早的 Switch 经历。分享不等于完整结构化导出，玩家选出的最爱也不代表游玩最久。[英区 2025 说明](https://www.nintendo.com/en-gb/News/2025/December/Personalise-your-Nintendo-experience-2987358.html)关联两项可选设备数据和个性化设置，未承诺更改后补录旧数据。截至核对日没有在所查官方资料中找到 2026 游戏年度回顾可用入口、覆盖期及下载格式。[Nintendo Music 2026](https://www.nintendo.com/en-ca/whatsnew/listen-back-on-2026-with-nintendo-music/)是音乐收听活动。
- **美国。** [个人信息请求](https://www.nintendo.com/us/privacy-request/)有本人数字副本渠道，需要身份核验。45 天为尽可能答复的目标，可延期，与下载期限无关。收集过游戏使用信息不能证明个人副本提供逐作、逐日或统一文件格式。
- **日本。** [个人信息开示说明](https://support.nintendo.com/jp/legal-notes/personal-information-request/index.html)列明邮寄申请和身份证明，每次开示费 500 日元并另有寄送等费用。注册邮箱收到核验邮件后需在两周内回复，结果经注册邮箱答复。两周是本人回复窗口。未见逐作日志或文件格式承诺，项目不代办。
- **香港。** [香港网站条款](https://www.nintendo.com/hk/about_hp.html)列出个人资料查阅、更改和隐私咨询渠道。该页主要涉及网站收集的信息，未确认存在可直接下载的主机历史。不能把网站隐私咨询等同于 Nintendo Account 全库导出。

## 对 GOdyssey 最省输入的方案

1. **已有入口。** [面板](../../app/src/manual/platform-hub.tsx)允许按名称、设备录入多作，TitleID 可选。[CSV](../../app/src/manual/activity-csv.ts)、[批量文本](../../app/src/manual/offline-batch-parsers.ts)和 `nintendoActivity` JSON 均是项目兼容格式。没有证据表明 Nintendo Data Portal 或地区个人副本可原样导入。三个[官网目标](../../backend/desktop/src/access/browser.rs)分别对应 Nintendo Account、美洲英文游玩记录说明、日本 Nintendo Store 应用介绍。在系统浏览器登录不会向项目回传数据。
2. **跨机合计原文。** [私有卡片](../../backend/src/store/platform/switch_notes.rs)沿用 `Switch / Switch 2` 表示跨机合计或设备未分列，由玩家明确选择。缺设备时不自动填这个值。单机卡分别保留，三种口径只记原文，新版能读旧单机卡。旧程序只识别两种单机标签，无法读取含未分机原文的新版卡片集合。精确时长和独立日期继续由[游戏记录适配器](../../backend/src/store/platform/xbox_nintendo.rs)核验。合计约数本身不创建游戏、时间、日期、占比或解锁。
3. **文字核对。** 已实现[单作与同日多款](ASSIST.md)。同一日期和设备只选一次，作品名和精确时长可各占一行，也可用竖线或制表符分列。总计、签到与日历标题不应混入作品。累计、首玩日与约数独立保留，不能从两次累计的差值推算中间月份。玩家可粘贴系统在本机识别的文字，程序不自动截屏、不监视剪贴板、不接收图片或调用云端 OCR。
4. **官方 JSON 的验收门槛。** 优先索取公开字段字典或官方合成样例，先确认来源版本、个人归属、稳定作品标识、时间单位与舍入、时区和跨日、会话或累计、暂停和离线、跨机重报、滚动范围及删除语义。拒绝含混家庭数据，不推断平台成就。合成验证覆盖跨机合计加单机旧卡、重复导入、相邻日期重叠、冲突不覆盖、缺失与零值、未知结构停止、迟到任务和离线重开。只有用户另行批准后才进入本人文件验证。

**已验证的范围。** [私有卡片合成测试](../../backend/src/store/platform/switch_notes/tests.rs)覆盖未分机原文只生成一张卡、重复确认不增加修订、同批冲突拒绝、保留旧单机卡、更新预览、精确时长独立、确认后 SQLite 重开及公开快照隔离。这些用例不验证任天堂授权或文件格式。

## 合作咨询草案（未发送）

[开发者联系页](https://developer.nintendo.com/contact)按地区列开发与发行咨询。独立工具可先询问是否有适合的合作窗口。欧盟产品数据事项另归[任天堂欧洲客户支持](https://www.nintendo.com/en-gb/Support/Contact/Contact-621598.html)，不在开发咨询中提交玩家身份或请求接收数据。

> 您好，我们正在评估一款面向个人玩家的 Windows 及浏览器离线编年史工具。玩家自行核对输入，报告和个人记录仅留在本人设备。项目没有主机发行计划。请问是否有适合此用途的 Nintendo Account 合作或本人数据导入方案？
>
> 如果支持独立应用，可否说明申请主体、适用地区、审核与费用、是否允许桌面公共客户端和纯前端网页、官方授权流程及撤权要求？希望确认能否由用户单独同意只读本人跨发行商的游戏名称、作品标识、设备口径、首玩日、游玩日期和时长。若只能核对身份，也请说明权限边界。
>
> 如果适合采用本人下载的设备数据，可否提供不含个人资料的字段字典或合成样例，说明文件版本、精度、时区、合并与历史覆盖，以及本机转换、私人报告留存、删除及软件分发条件？本次仅咨询可行性，不申请任何账号数据或第三方代收。

部分地区支持页使用官方站点搜索索引正文交叉核对，登录后的实际地区可用性、个人数据格式和保留期限均未实测。
