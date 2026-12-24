# M1 · 在本机生成月报，判定 Steam 接入范围

2026-12-23 · 后端实施计划 · A0 至 A2 已完成本机验证，B1 仅验证模拟来源，C 已验证桌面读取命令和 P0 手动补录

**实施记录**　[后端运行说明](../../backend/README.md)列出构建与复核命令。Rust 已实现 v2 校验、SQLite 存取、按来源更新、原子替换和数据库副本恢复。8 月和 9 月的合成样本已通过往返检查。Windows 上已用临时目录和子进程验证中断、占用、容量不足及档案隔离。C 的[本机读取命令](../../backend/desktop/README.md)已通过 Tauri 2 模拟运行时测试。前端已用共用宿主的隔离程序验证[手填界面](../frontend/manual-entry.md)和[备份与恢复](../frontend/manual-backup.md)，按[共用验收条件](../contracts/manual-entry-p0.md)核对重启和回退。B1 只处理合成数据，真实平台授权、实际文件格式和无开发环境整包测试仍待确认。

**真实平台的确认点**　各平台继续关闭。实际连接前先与用户逐个平台确认本轮目标、官方入口、需要的授权与凭据、允许读取的字段、时间范围、保存在本机的内容、撤销方式和失败后的行为。登录、读取游戏库、读取成就与选择真实导出文件分别确认范围。未经确认不发起请求、登录或读取个人文件。

**P0 新增路径**　[手动补录](../contracts/manual-entry-p0.md)无需平台账号。Rust 在用户请求时打开本机手填库，给前端返回独立的[手填明细与作品关联](manual-ipc.md)。平台快照仍只保存平台事实。桌面宿主只配置手填功能也可以使用个人档案。由消费侧完成月度、年度、生涯、主角、排名与主题派生。详见[后端验收记录与复跑命令](P0_VERIFICATION.md)。

**本期目标**　Windows 断网冷启动能从合成快照生成两个月的报告，重启、切年、切换 A1 沉浸与 A2 典藏均可复算。另交一份按能力划分的 Steam 接入结论。真实来源全部受阻时，离线核心仍可验收。首次生成个人报告若无可用来源，应明确返回该状态。

**当前结论**　Steam 登录先验证系统浏览器回调。获取实际记录则优先调查玩家主动选择的官方数据文件。玩家免 Key、发行包无密钥、无云端中转同时成立时，尚未找到可随包交付的 Steam 游戏库及成就自动同步方案。不能承诺登录即得历年月报。

## 1. 开工顺序

沿用[本地后端与月度数据契约](../BACKEND_ARCHITECTURE.md)、[快照草案](../contracts/library_snapshot.v2.schema.json)与[合成样本](../contracts/example.synthetic.json)。Rust 保证发布的事实和证据有效，TypeScript 按主工程口径派生报告。后端用相同样本做交接测试，不维护另一套生产排名或叙事规则。

| 步骤 | 前置条件 | 工作与完成标志 |
| --- | --- | --- |
| A0 离线输入 | 可立即开始 | 建纯 Rust 测试入口，固定时钟和报告时区。内存构造最小合成输入，接入共享样本后对照第 5 节。结构和语义错误均能定位到字段。 |
| A1 快照 | A0 | 从合成事实发布可读的 v2 快照，重读后核对生涯、年度、指定月的证据。把列表、主角、候选故事依据和题材标签作为消费侧断言。 |
| A2 本机存取 | A0，可与 A1 并行 | 先用内存仓库验证更新，再用临时目录下的 SQLite 跑同一组用例。注入中断，重开仍读到完整的有效版本。 |
| P0 手动补录 | A2，不依赖真实平台 | 在独立 SQLite 库中处理增删改查、单步撤销和重叠确认。桌面命令与平台 v2 读取共用注册入口，分别交付个人明细和平台证据。 |
| B0 来源调查 | 与 A0 同时开始 | 逐项登记官方依据、所需授权、能证明的粒度及失败结果，见第 2 节。无需账号或 Key。 |
| B1 来源验证 | B0，与 A1/A2 并行 | 用合成文件和模拟响应验证可导入、不可用、取消、过期等分支。真实验证须另行授权，缺少官方依据或授权时交付明确阻塞原因。 |
| C 合流 | A1、A2 和 B 的结论 | 用 Tauri 2 命令层读取已发布快照。仅启用已通过验证的来源，在无开发环境的 Windows 上跑完验收。 |

A0 → A1 完成后即可演示快照往返，全程无需登录、素材或任何平台在线。C 结束时分别报告“离线核心是否通过”和“哪些真实字段可交付”，不能用合成用例替代后者。

## 2. Steam 能力与授权判定

以下只核对 Valve 公开资料。每项独立判定，接口存在、调用获准、返回足够的时间证据须分别记录。

| 能力 | 官方已说明 | 待验证与本期处理 |
| --- | --- | --- |
| 浏览器身份 | [Steamworks 身份认证](https://partner.steamgames.com/doc/features/auth#website)与[Steam OpenID](https://steamcommunity.com/dev)描述网站通过 OpenID 2.0 校验返回信息并取得 64 位 SteamID。 | Windows 系统浏览器能否安全回到本机应用仍待验证。成功仅绑定本地身份，SteamID 按字符串处理。不会取得 Web API Key、私密资料读取权或游戏记录。 |
| 游戏库 | [GetOwnedGames](https://partner.steamgames.com/doc/webapi/IPlayerService#GetOwnedGames)要求用户级 Web API Key 和 SteamID，受游戏详情可见性约束，默认排除免费游戏，可请求包含玩过的免费游戏。 | 获准后核验可见性、空结果、免费游戏范围、时长单位和覆盖。拥有不等于玩过，空响应或权限受限不能直接清库。名称和图标之外的题材标签另验。 |
| 游玩时间 | [GetRecentlyPlayedGames 与 GetSingleGamePlaytime](https://partner.steamgames.com/doc/webapi/IPlayerService#GetRecentlyPlayedGames)分别面向最近游玩和单款时长。两者要求 Key，后者还要求 Key 与该 AppID 关联。 | 无法据此保证跨全库、任意自然月的小时或逐日轨迹。累计数只进生涯，近期窗口原样保留，不用两次累计差值补历史。 |
| 成就 | [GetPlayerAchievements](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetPlayerAchievements)按 Key、SteamID 与 AppID 查单款解锁。[GetSchemaForGame](https://partner.steamgames.com/doc/webapi/ISteamUserStats#GetSchemaForGame)描述游戏定义。 | 逐游戏确认解锁状态、时间单位及缺失值。定义数不能算玩家解锁数。时间未知且无可信窗口时不归月，不能把时戳零当成 1970 年事件。 |
| Replay | [Valve 的 Replay 公告](https://steamcommunity.com/games/593110/announcements/detail/641297020996289524)介绍按月回顾。在[公开 Web API 目录](https://partner.steamgames.com/doc/webapi)及上述方法中未找到可读历年 Replay 的受支持接口。 | 年份可得性、截止日、时区、排除项、占比分母和精确时长均不能保证。逐年按来源判定，不抓页面或内部请求，不把某年的截止日套到其他年份。 |
| 玩家自主取数 | [Valve 隐私政策第 6、6.6 节](https://store.steampowered.com/privacy_agreement/)说明玩家可在 Steam 客服的账号数据面板访问结构化 HTML。 | **首查此路。** 尚未证明其中有适用的游玩历史、稳定的离线文件或可复用格式。该说明也不保证 Replay 导出或自动采集许可。未知格式拒绝导入。 |

**自动同步的阻塞项**　[Web API 条款第 2 节](https://steamcommunity.com/dev/apiterms)要求 Key 保密、按玩家请求取数、告知存储内容并公布相应隐私政策。发布前还须核对存储国家披露、免责声明和品牌要求。[密钥说明](https://partner.steamgames.com/doc/webapi_overview/auth)与[主机说明](https://partner.steamgames.com/doc/webapi_overview)区分公开主机与发行商专用主机，后者要求发行商 Key。不能把开发 Key 放进桌面包、让玩家申请 Key 或把身份与请求转交代理。[Valve OAuth 准入](https://partner.steamgames.com/doc/webapi_overview/oauth)要求向 Valve 取得 Client ID，申请项目须计划支持跨平台 Steam Cloud 同步或创意工坊。当前用途不满足条件，不能把 OAuth 作为默认后备。

**后续分项验证**

1. 验证系统浏览器回调。登录和 Steam Guard 留在 Valve 页面。用成熟 OpenID 库核验签名、提供方、返回地址与一次性请求绑定。模拟取消、超时、重放和错误返回地址，均不得绑定或改写快照。若本机回调不获支持则停用，不抓 Cookie 或借用客户端会话。
2. 独立确认官方页面是否允许玩家自行取得所需文件。获准后只在玩家机器核对一个最小样本的字段含义、单位、时区、时间边界、覆盖与重复导入行为。仅将字段说明和独立构造的合成反例带回测试，原件、截图和个人数值不外传。无可用文件则保持关闭。
3. 仅在官方授权和密钥保密方案均满足项目边界后，才评估真实 Web API。开发机能调用也不能作为发行许可。Nintendo、PSN、Xbox 分别登记证据和授权，缺任一项只停该能力。Switch 2 样本只验证消费逻辑。

## 3. 模块与本机读写边界

| 责任方 | 允许的输入与写入 | 失败边界 |
| --- | --- | --- |
| Tauri 命令层 | 默认读随包只读演示。个人模式由 Rust 绑定当前档案，命令仅可读快照、查状态、发起或取消已启用的同步与导入。 | 拒绝前端指定任意路径、URL、SQL 或账号。无有效个人快照时返回空状态，不能混入演示补数。 |
| 身份与来源适配器 | 只有玩家主动发起且能力已开启时才允许直连官方服务。凭据仅交 Windows 凭据库。文件由本机选择器传入只读句柄，限制大小，按数据解析，不运行脚本、不加载外链。 | 每个来源独立超时、取消与限流处理。未获准时不发请求。原文件不复制，原始响应不持久化，日志只记阶段和错误码。 |
| Rust 校验与归一化 | 内存中校验版本、模式、来源、稳定键、窗口引用、时区、日期、单位、占比分母及覆盖。记录指标来自哪个来源、游戏、窗口或事件。 | 未知版本、非法值、无法解释的单位或冲突记录不得覆盖已知事实。缺失、明确为零、不支持分别处理。 |
| SQLite 仓库 | 桌面档案独立存放在 `%LOCALAPPDATA%\GOdyssey\profiles\p-<本地别名>`。按来源把校验过的事实、覆盖、游标和成功时间放在同一事务内提交。 | 仅完整覆盖范围可替换旧集合。分页不全时不推进游标，也不删除本次未返回的记录。失败只更新尝试状态，旧事实和成功时间不变。 |
| 快照发布器 | 从同一数据库修订读取全部选中来源，生成只读 `library_snapshot.json`。同目录写临时文件、刷盘、重读校验、保留上一有效版，再原子替换。 | 数据库提交与文件替换分两步。中断时继续读有效旧版，重启从已提交事实重建。全部来源失败时不发布。 |

每个档案只允许一个发布者。数据库记录已提交及已发布的修订号，替换文件成功后才确认发布。重启发现修订落后、文件缺失或损坏时先校验旧版再补发。个人目录与安装包、仓库、演示目录分离。快照只含展示所需别名与事实，排除账号标识、令牌、游标、本机路径和偏好。导入、离线浏览及验收均禁止遥测、远程资源请求和向模型传输数据。

## 4. Rust 接口草案

以下签名保留设计时的职责划分。实现入口见 [ProfileStore](../../backend/src/store/mod.rs) 和 [Connector](../../backend/src/store/connector.rs)。档案在打开仓库时绑定，`Refresh` 持有基准修订，`load()` 负责启动重验与补发。数据库修订号属于本机控制信息，不能充当 JSON 的 `schemaVersion`。

```rust
trait Connector {
    fn read(&self, req: &ReadRequest, stop: &dyn Cancel) -> Result<Batch, SourceError>;
}

fn prepare(base: &ReadView, batch: Batch) -> Result<CheckedChange, DataError>;
fn build_v2(view: &ReadView, at: UtcInstant) -> Result<CheckedV2, DataError>;
fn validate_v2(bytes: &[u8], expected: Mode) -> Result<CheckedV2, DataError>;

trait Store {
    fn view(&self, profile: &ProfileId) -> Result<ReadView, StoreError>;
    fn commit(&mut self, change: CheckedChange) -> Result<Revision, StoreError>;
    fn mark_published(&mut self, profile: &ProfileId, rev: Revision) -> Result<(), StoreError>;
}

trait SnapshotFiles {
    fn publish(&mut self, draft: PersonalPublication) -> Result<(), PublishError>;
    fn latest(&self, scope: &Scope) -> Result<Option<CheckedV2>, PublishError>;
}
```

- `ReadRequest` 由宿主在授权后构造。用假连接器按顺序返回完整批、重复页、缺页、拒绝或取消。身份校验只产生本地绑定，不能构造数据批。
- `prepare` 仅接受当前档案和来源的批次。`CheckedChange` 绑定档案、来源及基准修订，提交遇到过期修订时重新读库校验。失败状态另记，禁止把失败伪装成空的成功批。
- `build_v2` 注入固定时钟，输出须经 `validate_v2` 往返。只有与档案和修订匹配的个人结果才能生成 `PersonalPublication`。用内存文件替身模拟写入、替换、确认三个阶段的失败，再用 Windows 临时目录复测。

## 5. 验收清单

**现有基线**　在项目根目录用 PowerShell 7.5 或更高版本运行 [`./docs/contracts/check.ps1`](../contracts/check.ps1)。它只校验共享合成样本。下列 Rust、消费侧和 Windows 用例在实现后逐项验收，所有档案和输入均用合成数据，隔离的测试目录不得指向实际个人目录。

### 5.1 发布后重读，与消费侧联调

| 窗口 | 当月游戏列表与总量 | 主角与可追溯依据 |
| --- | --- | --- |
| 2026-08 | 9 款，309600 秒（86 h）。Steam、Nintendo、PSN、Xbox 各 48、6、19、13 h。 | Steam 的 `demo-a/tides` 为 136800 秒（38 h），该作 16 项去重解锁。`returnDates` 内 5 月 6 日与 8 月 8 日相隔 94 天。 |
| 2026-09 | 6 款，147600 秒（41 h）。同序各 8、25、3、5 h。 | Nintendo 的 `demo-b/prairie` 设备为 Switch 2，68400 秒（19 h），12 个不同游玩日期，`firstPlayedOn` 为 9 月 3 日，无成就字段。 |

- [x] 从发布结果定位到来源、游戏、窗口和所用日期或事件。将 `returnDates` 改成部分覆盖，不能再断言相邻两次游玩相隔 94 天。移除首玩字段，不能用第一条观测补首玩。两次变体都不改变月时长。
- [ ] 仅这两个月有完整时长。**127 h 不得作为全年或生涯时长**，不得推导全年平台占比或全库解锁总数。默认 A1，切至 A2 再切回，年份、选月、快照修订和指标一致。改标签只影响本机皮肤匹配，缺标签可回退。

### 5.2 Rust 与存储回归

- [x] **时间归属**　同一游戏跨三个月、两个年份均可追溯。以 `Asia/Shanghai` 为报告时区，`2026-12-31T15:59:59Z` 与后一秒分属 2026 年 12 月和 2027 年 1 月。日期窗口按来源日历左闭右开。跨界汇总不拆分，年度与子月按窗口独立保留，重放不重复累计。
- [x] **证据不足**　生涯 120 h、3 月 5 h 只在相应范围出现。单有 `timeShares` 的 23% 保留分母，不换算成小时。仅有两个当月解锁时保留两项，游玩时长、游玩日期和已证实游玩款数不增加。完整窗口明确的零保留，缺失字段省略，Nintendo 带 `unlocks` 时拒绝。
- [x] **校验与去重**　拒绝悬空引用、无效日期或时区、越界事件、冲突稳定键、非法占比分母、模式混用与未知版本。重复导入、打乱顺序和重试不增加秒数或事件数。同名异作不合并。
- [x] **独立降级**　仅一个可用来源也能发布。模拟 Steam 失败而 Nintendo 成功，前者沿用旧事实和 `lastSuccessAt` 并标明失败，后者更新。首次失败无旧值只给失败状态。全部失败、取消或权限丢失不能清空旧版。
- [x] **批次取消与输入限制**　[模拟读取](../../backend/src/store/tests/connectors.rs)覆盖整轮跨线程取消、单来源取消、重复来源拒绝和提交后的迟到取消。[本机输入](../../backend/tests/input.rs)覆盖 v2 字节上限、截断、取消和非法引用。未涉及实际平台格式。
- [x] **中断恢复**　在事务提交前、提交后但替换前、替换后但确认前分别中断。预期依次为旧版、旧版可读且可补发、新版可重验。另测 SQLite 页数限制造成的容量不足、Windows 文件占用和当前 JSON 损坏。恢复后游标与事实一致，无重复写入。
- [x] **数据库恢复**　[副本测试](../../backend/src/store/tests/recovery.rs)覆盖主库缺失或损坏、暂存副本未完成、相同别名的不同档案、游标损坏和版本迁移。只读备用库，明确修复前保留原件和有差异的 JSON。健康主库与更新的有效副本冲突时停止写入。
- [x] **平台证据修订**　平台主库 v3 分别核对事实、同步状态和确认版。部分更新影响原有完整声明时只撤回相应范围，保留无关月份。拒绝发布时间倒退、成功时间晚于快照，以及同一完整窗口内零时长与正占比等矛盾证据。
- [x] **跨窗口核对**　[本机证据与分页验收](OFFLINE_EVIDENCE.md)覆盖跨年、不同时间窗 ID、相互交叠时长、明确零解锁、无时间戳事件和按日补报。新增证据推翻旧完整声明时保留记录，只撤回不成立的声明。来源新报的数据自身矛盾时，保留上次确认版和进度。
- [x] **合成分页与档案边界**　[分页读取器](../../backend/src/store/pages.rs)用稳定批次和明确页数的合成分批输入验证缺页、循环、限流、重试、取消和末页声明。手填、平台缓存及备份在建档前核对路径，已打开的库继续核对本机实例。已实测 Windows 目录联接点不能重定向档案写入。
- [x] **桌面读取**　[Tauri 模拟调用](../../backend/desktop/tests/ipc.rs)覆盖四个来源倒序提交、确认、重开、缓存读取、首次失败、切换失败、降级和只读恢复。只有随包主页面的空参数读取请求可用。没有通过页面执行登录、直接读写文件或修复数据库的命令。
- [x] **P0 手填存储**　[真实 SQLite 事务与重启](../../backend/src/store/manual/tests/storage.rs)覆盖失败回滚、提交前后突然退出、跨档访问拒绝、两个连接竞争、请求重放与损坏检测。手填独立库和平台恢复副本分开保管。
- [x] **手填备份与恢复**　[独立工具](MANUAL_BACKUP.md)与[桌面后端](manual-backup-ipc.md)支持自动轮换、手动保留、确认恢复和恢复前保全。独立文件只经本机工具读写。已验证跨目录还原、磁盘文件占用、异常退出、损坏副本、同名其他档案拒绝和平台冲突复核。前端已在普通桌面版接入[备份与恢复入口](../../app/src/manual/archive-view.tsx)和专用权限。
- [x] **P0 手填命令**　[桌面模拟运行时](../../backend/desktop/tests/manual/mod.rs)验证免账号补录、135 分钟重启后改为 90 分钟、删除、撤销和演示隔离。[合成平台交叉测试](../../backend/desktop/tests/manual/platform.rs)验证 90 分钟及独立的 180 分钟经关联确认后合计一款、两条来源、270 分钟。刷新出现新重叠时保留记录并转为待核对。

以上勾选以 [Rust 校验](../../backend/tests/validation.rs)、[合成样本往返](../../backend/tests/roundtrip.rs)、[SQLite 与恢复](../../backend/src/store/tests.rs) 及[增量合并](../../backend/src/store/tests/incremental.rs)为准。实际显示、隐藏与重排仍由消费侧验收。

### 5.3 Windows 交付与放行

- [x] 开发机隔离检查通过。测试程序在临时目录独立运行，子进程 PATH 只含 System32，能使用内嵌合成样本、打开临时档案与恢复副本。这一步使用 Tauri 模拟运行时。

- [ ] 在无 Rust、Node.js、Python 的干净 Windows 环境断网双击，先记录 WebView2 是否可用。验证首次演示、离线切年切月、重启和两个临时档案隔离。若运行时缺失导致无法启动，单列为分发阻塞，不能把现场联网安装算作通过。
- [ ] 核对发行清单及运行日志，排除个人库、原始文件、开发凭据、工具和调试记录。断网用例中应用无外发请求，导入包含脚本或远程引用的合成文件不执行也不联网。
- [ ] 后端交付测试结果与来源判定，主会话核对两个月和发布范围。每个真实平台字段须能说明官方入口、授权、可见性、时间粒度、限制和失败行为。证据不足时关闭该字段。离线演示与手动补录可分别验收，手填个人报告不以平台授权为前置条件。
