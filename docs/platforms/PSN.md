# PlayStation 取数依据

[回到决策表](FEASIBILITY.md) · 首查 **2026-12-23**，**2026-12-24** 复核活动与奖杯说明。下文区分站点语言、账号地区和活动资格。未标年份的常设支持页按查证日计，未公布统一下线日。只核对公开说明，未打开活动个人页、账号或文件。

**先留年度回顾，再核单作和奖杯。** [首轮核验卡](FIRST_CHECK.md)给出二次查看同一年、保留显示精度、单杯只有日期的例子。在「平台与导入 → PSN」可保存年度卡及修订、分版累计和单杯。只有日期的奖杯按日期归月，不补解锁时刻。确认某月玩过一款游戏但时长未知，可按月手填足迹。

**2026-12-24 补查与表头纠偏**　原会话获准做过一次本机只读表结构核验：官方个人导出 Excel 除 `Transaction Detail`（仅作购买/入库候选，不计游玩，Stars 收藏品不等于奖杯）外，亦可包含 `Gameplay Online`（列含 `Name`、`Date Of Play`、`Session Duration`、`Total Session`，单位、离线覆盖与去重键仍待核实，不以真实原表作测试夹具）。第三方另提部分地区资料可能有 `Gameplay Detail`，TrueTrophies 的奖杯 CSV 另作事件候选。见[个人版 PSN 分册](PSN_PERSONAL.md)与[第三方方案](THIRD_PARTY.md)。

**个人版民间库。** [PSNAWP 与 psn-api 身份与归属复核](PSN_PERSONAL.md)确认两库均硬编码索尼 PlayStation Android 应用 `CLIENT_ID` 并提取 `npsso` 会话 Cookie，个人版与便携版均不调用，仅保留 PS4 前统计缺口、五元组奖杯集合归属及 3.1.0 缺值转零反例作静态对照。

**已按旧项目修订优先级。** 用户确认以前已导出 Excel，无需重复申请。旧工程当时实际落地的可核实成果限于港服商店购买与入库记录；新增获知的 `Gameplay Online` 须在纯合成夹具跑通缺表、空表、未知单位、重复行和取消判据并另行确认范围后，才谈离线只读验证。见[旧版证据分级](PRIOR_FINDINGS.md)。

## Replay R2 的本机核对

在「平台与导入 → PSN → 官方个人导出 Excel」勾选「仅核对 Excel 表结构，不导入」，再选择自己的原始文件。这个模式只在本机内存读取，跳过无关工作表，不创建待确认预览，不向宿主传送原始行。取消勾选后重新选择文件，才能进入正常导入流程。普通导入也可在预览中展开「本机表结构核对」。

| 核对项 | 看到什么 | 仍需确认什么 |
| --- | --- | --- |
| 作品代号 | 已识别的 titleId、conceptId、NPWR 列是否有值，同名同号是否跨月出现 | 同名多号、同号多名和重复列要另查。跨月重复不能证明代号在别的地区、版本或玩家间通用 |
| 区间和时区 | 是否有明确的报告起止列、时区列，游玩时刻是否带时差 | 首末游玩日期不能充当官方统计区间。按上海日历核对跨月时刻不代表提供方声明了上海时区 |
| 分版和口径 | 识别版本栏的 PS4、PS5，提示累计和年度字段是否同时出现 | 两列有值不能证明可相加。保留年度卡，分版和合计互斥，奖杯不能推算游玩时长 |

只识别明确的列名。“未识别列”也可能表示文件使用其他语言或列名。结果不列出任何代号、作品、日期、时长、具体行数、路径或其他表名。本轮只用合成工作簿验收，没有核对新的私人样本。

开发机也可用 Node.js 24 运行 `node tools/verify-psn-xlsx-local.mjs --file "<本机工作簿.xlsx>" --structure-only --json`。不加 `--structure-only` 时沿用旧版行数、月份、时长体检。该统计反映原表行，不能替代去重后的导入预览。

## 2026 Wrap-Up 的时间窗口

**活动截至 2027-01-08。** [SIE 繁中公告，2026-12-09](https://blog.zh-hant.playstation.com/2026/12/09/20261209-wrapup/)和[英文公告，2026-12-08](https://blog.playstation.com/2026/12/08/relive-your-year-of-gaming-with-playstation-wrap-up-2026-available-starting-this-week/)写明 1 月 8 日。[日本公告，2026-12-09](https://blog.ja.playstation.com/2026/12/09/20261209-playstation-wrap-up-2026-o)的官方检索正文明确为 2027 年 1 月 8 日，直开该文受检索工具限制。三处均未核得统一关闭时刻和时区。建议符合条件且有意查看的玩家在 **2027-01-06 或更早**自行复看。这是预留余量，未设置提醒、申请资料或代为查看。

| 分区 | 官方公布的 2026 开放时刻 | 地区边界 |
| --- | --- | --- |
| 亚洲 | 12-09 07:00 香港、台湾时间，08:00 日本、韩国时间 | 繁中公告列港台时刻，日本站和[韩国站，12-09](https://blog.ko.playstation.com/2026/12/09/20261209-wrapup/)有单独公告。不能由亚洲时段推定中国大陆及亚洲每个账号区都支持。 |
| 欧洲、中东、非洲、澳大利亚、新西兰 | 12-09 16:00 GMT | 资格以账号地区和设置为准。 |
| 美洲 | 12-10 09:00 PT，英文稿为 17:00 GMT | 繁中稿的 GMT 写作零时，与同条 PT、JST 不一致。本表采用英文稿和两文一致的 PT 时刻。 |

- **资格**　所属地区的 PlayStation 账号、达到当地成年年龄，2026-01-01 至 12-31 在 PS4 或 PS5 主机玩游戏累计至少 10 小时。英文、繁中与韩国稿要求 PS5 在 2026 年同意收集完整资料。日本和韩国稿均明确 18 岁以上。日本稿称未同意 PS5「追加データ」收集可能无法参加，具体选项按当地说明核实。欧洲、中东、非洲、澳大拉西亚、印度、俄罗斯的 PS4 用户还涉及同意收集额外资料。此列是设置条件，不能据此推定各区实际开放。不能保证事后变更隐私设置可以补记，项目不代改。
- **统计范围**　活动持续更新，年末前所见可能变化。公告给的是资格日期和开放期，未给出逐项结算时区、离线补记期限或最后一批写入时间。常玩作品与类型、单人及多人总时数、奖杯里程碑、游戏库增长及总结卡均属于年度展示。热门游戏名人堂最早追溯到 **2019**，只能按有证据的年份记热门作品。未证明每年都有、列出每款、逐月可查，或有可导入文件和逐杯时间。
- **旧年对照**　[2025 活动英文原文，2025-12-09](https://blog.playstation.com/2025/12/09/playstation-2025-wrap-up-launches-starting-today-explore-your-personalized-gaming-recap-for-2025/)的结束日为 **2026-01-08**，已过。活动之间、活动和 Excel 之间不能共用截止日。年度总时长没有游戏归属时不得填为某作的累计，排行榜不能生成月记录。

## 个人数据和设备数据

| 官方渠道与地区 | 用户本人可取得什么 | 有效期、阻塞和下一步 |
| --- | --- | --- |
| 个人数据请求，常设支持页分别核对[香港](https://www.playstation.com/zh-hant-hk/support/account/data-request/)、[台湾](https://www.playstation.com/zh-hant-tw/support/account/data-request/)、[中国大陆](https://www.playstation.com/zh-hans-cn/support/account/data-request/)、[美国](https://www.playstation.com/en-us/support/account/data-request/)、[爱尔兰](https://www.playstation.com/en-ie/support/account/data-request/) | 官方账号管理中的隐私设置可申请关键个人信息副本。第一封邮件确认请求，第二封通知可下载，按邮件说明必要时重新登录，官方提供 **Excel 文件**。 | 第二封可等至多七天。**收到第二封后有七天可下载**。未规定统一年限、常规刷新频率、固定扩展名、工作表或字段。账号所属区实际入口和文件版本仍须逐一验证。现阶段只作为个人信息或交易核对参考。用户不需要为本轮研究再申请。 |
| 欧盟适用用户，[SIE 爱尔兰站 EU Data Act 公告](https://www.playstation.com/en-ie/legal/eu-data-act/) · [斯洛文尼亚站请求说明](https://www.playstation.com/en-si/support/account/data-request/) | 设备使用、状态、系统或事件日志另有申请。需关联设备的账号，视设备、版本和设置而变。原生通常为 JSON，交付可能是 CSV 或 TSV。可能有商业秘密限制。 | 与账号 Excel 分开。斯洛文尼亚站较新索引区分两类请求，较旧抓取仅出现 Excel，具体入口复核当地页面。未证实固定下载期、具体游戏字段、逐月秒数或保留年限。只考虑本人申请本人接收。 |

**何时值得重新评估文件**　下表列出重新评估的字段条件。当前已知的购买、入库证据不满足逐作游玩要求。SIE 在[港区隐私政策，自动收集一节](https://www.playstation.com/zh-hant-hk/legal/privacy-policy/)和[美国隐私政策，2026-08 第 10 版](https://www.playstation.com/en-us/legal/privacy-policy/)描述可能收集的游戏、使用日期和时间、持续长度、离线后补送及奖杯等。收集范围和个人副本所含字段没有一一对应的公开保证。

| 要求 | 可以独立确认的官方展示 | 只有文件满足哪些条件才可采用 |
| --- | --- | --- |
| 游戏清单 | [港区游戏保存库说明](https://www.playstation.com/zh-hant-hk/support/games/find-download-games-ps-store/)提供已购买和收藏入口。美区 [PS5 统计面板说明](https://www.playstation.com/en-us/ps5/)有已玩正式游戏数、数字游戏数等，相关数量排除试玩、演示和测试版。 | 分清持有、下载、启动和实际游玩。核对游戏稳定 ID、地区版本、PS4 与 PS5 同作、实体盘、会员访问和离线缺口。购买记录不证明游玩。 |
| 时长 | 上述 PS5 页面列 PS5 总小时，包括 Portal 远程游玩。2026 Wrap-Up 有年总小时。 | 看是否有单作累计、精确单位、四舍五入与重复统计说明。平台总数、年度数字不写作单作 `lifetimeSeconds`，PS5 和 Portal 不双计。 |
| 按月 | [美国 PlayStation Family 支持页](https://www.playstation.com/en-us/support/account/ps-family-app/)说明监护人可看儿童近七天摘要和常玩游戏及应用。该场景排除。 | 需有每款实际日历月的明确时长，或可证明不重叠的对应日明细。另核时区、切月规则、最早日期、空月份、漏记和全量范围。没有证据的月份保持空白。 |
| 历史奖杯 | [美区 PS4、PS5 奖杯说明](https://www.playstation.com/en-us/support/games/how-to-earn-trophies-on-playstation--consoles/)支持逐作查看和手动同步奖杯。年度里程碑只作汇总。 | 核对逐杯稳定 ID、游戏和奖杯组、等级、已获得标志、是否含旧机型及离线未同步奖杯。个数不足以生成 `events`。 |
| 解锁时间 | [香港奖杯支持页](https://www.playstation.com/zh-hant-hk/support/games/how-to-earn-trophies-on-playstation--consoles/)的 PS4 段明确可按获得日期排序，PS5 段说明逐杯查看详情。两点均不能保证每杯有 UTC 时刻或可导出。 | 必须区分获得、同步、修改时间及仅日期。有效绝对时刻按报告时区归月。缺时刻只保留有证明的窗口，缺窗口则不写月度事件。单杯事件不能生成时长、天数或游玩款数。 |

## 桌面授权和分发

- [香港条款第 10.6 条](https://www.playstation.com/zh-hant-hk/legal/terms-of-service/)和[大陆条款第 10.6 条](https://www.playstation.com/zh-hans-cn/legal/terms-of-service/)为 2026 年 4 月版。[港区通知](https://www.playstation.com/zh-hant-hk/legal/update-notice/)与[大陆通知](https://www.playstation.com/zh-hans-cn/legal/changes-to-terms/)均列 2026-04-23 生效。[美国条款第 10.7 条，2026-04 修订](https://www.playstation.com/en-us/legal/terms-of-service/)也限制机器人或脚本与内容或账户交互。禁止程序登录、代申请、抓网页、读取会话或轮询活动。个人查看和本机文件处理分开审查。
- [SIE 合作方说明，2026-04-07](https://sonyinteractive.com/en/news/blog/showing-your-game-to-playstation/)描述合作方注册、项目审核及签署 GDPA 后的开发资源。未在这些公开资料中查到普通 Windows 编年史可自助获取的跨游戏读取授权、可嵌入的凭据或发行许可。通过官方账号验证本人、获批某款游戏、可以发布含该读取功能的软件须各自证明。
- **先核对限时年度展示，再看常设的单作统计和奖杯详情。** 分清单作累计、解锁日、时间戳和设备范围。只允许在本人授权后由本人查看指定信息。只有明确出现包含游戏标识、发生日期和可解释时长的新文件证据，才重排本机导入优先级。不同区或不同用途的设备数据单独审查。
