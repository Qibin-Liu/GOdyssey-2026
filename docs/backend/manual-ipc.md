# P0 手动补录 · 两端字段约定

2026-12-23 · 字段定稿。仅随包 `main` 页面。沿用 [P0 范围](../contracts/manual-entry-p0.md)。以下均为虚构样例。应用只向窗口授予所需命令，继续使用同一个 `DesktopHost::install`。

**2026-12-24 · M1 后端协议**　按日和按月可显式传 `minutes: null` 表示确认玩过、时长未知。请求和回包的 `minutes` 键始终存在。原整数请求、回包与确认协议继续有效。按[手填兼容计划](../MONTHLY_UPGRADE_PLAN.md)等 M2 和 E2 均支持未知值后再在同一桌面版本启用写入。旧宿主和旧维护工具不能打开已升级的手填库。

本机自动备份独立运行。另见[备份状态、固定还原点和恢复确认协议](manual-backup-ipc.md)及[本机工具说明](MANUAL_BACKUP.md)。备份和手填操作各有自己的版本字段，不能互换。

## 宿主初始化

```rust
let mut host = godyssey_desktop::DesktopHost::new().unwrap();
host.configure_manual(&root, "local").unwrap(); // root 是宿主控制的本机数据根目录
let builder = host.install(builder);
// 保留 host 到事件循环结束
```

`configure_manual(&mut self, root: &Path, alias: &str)` 只设置可信的绝对路径和固定别名。无需账号。演示读取不访问个人目录。联调时由 Rust 传入隔离的临时目录，测试进程重启仍传同一个目录及别名。换档时清空旧的手填列表、表单和迟到响应，调用 `host.unbind()` 后手填命令返回未绑定。页面无权传目录、账号或 SQL。

首次进入个人视图先调用 `manual_list`，由后台打开档案。没有平台历史时不会创建平台库，`read_library` 仍可能是 `unbound`，此时可独立使用手填数据。目录中已有平台历史时，后台会加载对应的确认版。主动管理平台库的 Rust 宿主可直接用 `host.bind(&root, "local")` 代替 `configure_manual`，它同时指定手填目标。宿主提交新的平台事实后调用 `reload()`，页面重新获取两份数据。切换或刷新期间丢弃旧请求的结果。

## 两个手填命令

`invoke("manual_list", {})` 返回 `ManualList`。`invoke("manual_apply", request)` 将下列字段**直接放在参数顶层**，成功返回变更后的同一结构。两端均用 camelCase。可选字段为空时省略。

```ts
type Input = {
  title: string, device: string, source: string, minutes: number | null,
  precision: "day" | "month" | "lifetime",
  date?: string, days?: number, status?: string, note?: string, workId?: string
}
type Conflict = {
  kind: "possibleDuplicate" | "samePeriod" | "dayMonth" | "lifetime" | "platform",
  entryId?: string, sourceId?: string, gameId?: string
}
type Decision = "independent" | "covered" | "reference"
type Request = { requestId: string, expectedVersion: string } & (
  | { action: "create", entry: Input, confirm?: { token: string, decision: Decision } }
  | { action: "update", id: string, entry: Input, confirm?: { token: string, decision: Decision } }
  | { action: "delete", id: string }
  | { action: "undo" }
)
type ManualList = {
  version: string, canUndo: boolean,
  entries: Array<Input & {
    id: string, workId: string, counting: "include" | "reference" | "review",
    includeLifetime: boolean, conflicts: Conflict[]
  }>,
  works: Array<{
    id: string, title: string,
    platformGames: Array<{sourceId: string, gameId: string, platform: string}>
  }>
}
```

空档案示例为 `{"version":"v0","canUndo":false,"entries":[],"works":[]}`。版本、记录 ID、作品 ID 和确认令牌都是不透明字符串。请原样回传实际值。

```json
{"action":"create","requestId":"test-1","expectedVersion":"v0","entry":{"title":"合成星旅","device":"PC","source":"自定义甲","minutes":135,"precision":"month","date":"2026-08","days":3,"status":"通关","note":"虚构备注"}}
```

```json
{"version":"v1","canUndo":true,"entries":[{"id":"e1","workId":"w1","title":"合成星旅","device":"PC","source":"自定义甲","minutes":135,"precision":"month","date":"2026-08","days":3,"status":"通关","note":"虚构备注","counting":"include","includeLifetime":true,"conflicts":[]}],"works":[{"id":"w1","title":"合成星旅","platformGames":[]}]}
```

以下为另一个空档案的未知时长样例。可按月记录，也可改为 `"precision":"day","date":"2026-08-03"`，只计已知日期。

```json
{"action":"create","requestId":"test-unknown","expectedVersion":"v0","entry":{"title":"云屿列车","device":"PC","source":"自定义乙","minutes":null,"precision":"month","date":"2026-08"}}
```

```json
{"version":"v1","canUndo":true,"entries":[{"id":"e1","workId":"w1","title":"云屿列车","device":"PC","source":"自定义乙","minutes":null,"precision":"month","date":"2026-08","counting":"include","includeLifetime":true,"conflicts":[]}],"works":[{"id":"w1","title":"云屿列车","platformGames":[]}]}
```

- `minutes` 为 0 至 150119987579016 的整数或日、月记录显式选择的 `null`。该上限保证单笔换算为秒后在 JavaScript 安全整数范围内。缺键、空字符串、浮点值、负数和布尔值在反序列化时返回 `invalidInput / request`。仅累计传 `null` 返回 `invalidInput / minutes`。未选择未知时长时，前端必须阻止空表单提交。
- 日用 `YYYY-MM-DD`，月用 `YYYY-MM`，累计省略 `date`。日期不转 UTC。已知 0 分钟不自动增加游玩日。日记录的未知时长计实际日期，月记录可省略天数，不补一天。仅月允许 `days`，若填须为 1 至当月天数，只有明确 0 分钟时也允许 0 天。非法天数返回 `invalidInput / days`。
- 标题、设备、来源去首尾空白后必填，最多 200、80、80 个字符。状态、备注分别最多 80、2000 个字符。使用普通文本显示。
- 新建省略 `workId` 即新作品，选已有作品时传 `works[].id`。更新是完整替换，省略 `workId` 保留原关联，改选已有作品则传新 ID。只传 Input 字段，不回传计数字段。删除用 `{"action":"delete","id":"e1","expectedVersion":"v1","requestId":"test-2"}`，单步撤销用 `{"action":"undo","expectedVersion":"v2","requestId":"test-3"}`。
- 每次操作生成独立 `requestId`，推荐 `crypto.randomUUID()`，限 1 至 96 位 ASCII 字母、数字、下划线、短横线。网络之外的本机重试也须复用原请求。成功重试只返回最新列表，不重做操作。已成功的请求 ID 改传 `0` 或 `null` 会因内容变化返回 `requestConflict`。版本冲突先重新读取列表，用户复核后换新请求 ID。
- [首次保存未知时长](manual-backup-ipc.md#手填库版本与升级)可能需要额外磁盘空间。若返回 `unavailable`，保留表单供复核，重新读取状态。不得自动改传 0 或在旧宿主上重试。

## 冲突与统计

命令失败由 invoke 拒绝，捕获对象 `{code, field?}`。错误码为 `invalidInput`、`unbound`、`unavailable`、`forbidden`、`versionConflict`、`requestConflict`、`notFound`、`nothingToUndo`、`overlap`。Tauri 权限拒绝也可能是框架自己的字符串。

```json
{"code":"overlap","token":"t1","choices":["independent","reference"],"conflicts":[{"kind":"platform","sourceId":"demo-a","gameId":"tides"}]}
```

首次冲突不落记录。按 `choices` 展示允许的操作，取消即放弃。用户确认后在原请求顶层增加 `"confirm":{"token":"t1","decision":"independent"}`，保留原请求 ID 与版本。改动输入后重新检查。`independent` 表示用户确认时长互不包含，`covered` 表示同作品同来源的累计已包含明细，`reference` 仅保留本条备查。

同一笔可能先要求核对日、月等独立记录，再要求确认生涯累计已含明细。收到第二次 `overlap` 时再次展示返回的冲突及选项，替换原 `confirm` 为新令牌和选择，仍使用原请求 ID、版本与表单。两次都确认后才提交。任一步选 `reference` 则整条仅备查。累计小于已知明细总和或同作品同来源已有另一条累计时只能备查，用户也可取消后调整记录。

仅 `counting === "include"` 进入统计。日、月按原日历归属，累计不入年月。`includeLifetime` 表示允许进入生涯视图，仍须先检查 `minutes !== null` 才能换算秒数。未知保留足迹，不显示时长。部分已知显示「已知时长小计」，小计为 0 也保留。按 `workId` 合并款数，用 `platformGames` 关联平台记录。平台事实仍从 `read_library` 取得。手填不可证明整月完整，状态不生成解锁，备注不得进入报告或日志。

仅足迹不与已关联的累计做数值比较，仍核对同名候选、同日同月、日月交叉及相交的平台游玩证据。纯解锁不会触发时长冲突。后补分钟用 `update` 编辑原记录，零和未知会产生不同的确认令牌。时长变化后重核累计和平台证据，旧的确认不能沿用。`review` 通过更新原记录重新核对。累计待核对、删除或改为备查时，未受影响的明细可独立计入生涯。重新确认累计后再去重。

同名只提示核对，不自动归成同一作品。对手填来源去除多余空白并忽略大小写比较，设备名称不改变累计的来源范围。对平台按已关联的游戏或同名候选，核对相交的时长、游玩日期、该游戏的正占比和累计证据。没有任何一步从解锁或占比估算时长。未关联的不同译名需要用户主动选择同一作品。

## Replay R6 个人档案命令

两条新命令沿用随包 `main` 页面和严格的 JSON 字段检查。客户端只能指定操作和本次确认值，不能传入路径、SQL 或远程地址。[桌面适配器](../../app/src/desktop.tsx)连接[宿主](../../backend/desktop/src/manual.rs)。Studio 使用独立的内存适配器，公开分享站没有个人档案调用能力。

### 私人回忆录

`private_notebook` 的 `{action: "read"}` 返回 `{revision, pages, links}`。保存时传 `{action: "save", expectedRevision, content: {pages, links}}`，成功返回新版本和内容。首次读取无文件时返回空本。版本过期、格式错误或校验失败时停止写入，不降级为空白覆盖。

- `pages` 最多 2,048 页，同一 `period` 只出现一次。每页包含 `period, text, game, completion, character, regret`。正文最多 2,000 字符。年页 `YYYY` 的四项心选各限 200 字符，月页 `YYYY-MM` 仅写正文，四项为空字符串。
- `links` 最多 4,096 组，每组 2 至 64 个互不重复的作品标识，同一标识不能跨组。仅用于编年史的关联视图。手记和心选不参与统计，也不传入公开投影。
- [固定文件](../../backend/src/store/manual/notebook.rs)为档案目录下的 `memories.v1.json`，正文对象上限 4 MiB。它与手填还原点、单条撤销各自独立，完整迁移会包含回忆录。

### 回执与整批撤回

`private_profile` 的 `{action: "lastImport"}` 在当前会话没有可撤回批次时返回 `null`，否则返回 `{token, receipt}`。[回执](../../backend/desktop/src/receipt.rs)对比提交前后实际记录，计数与明细分开，明细最多 40 条。撤回用 `{action: "undoImport", token, confirm: true}`，成功后按 `manual_list → read_library → manual_backup_status` 重读。

作用范围为本次打开档案后最近一次导入。下一次写入、编辑手填、保存回忆录、恢复或关闭档案后，旧票据失效。预览尚未处理、版本变化或票据不匹配时拒绝撤回。回顾月卡恢复之前的手填记录和单条撤销历史，平台批次按新修订发布此前的有效记录。首次导入也能撤回到空白档案。无重做入口。

### 档案迁移

同一 `private_profile` 命令固定操作数据根目录中的 `GOdyssey.transfer`，文件上限 128 MiB。只接收自己导出的未加密文件。校验值用于发现文件变化，不证明文件来源。

| 操作 | 输入 | 返回和边界 |
| --- | --- | --- |
| `exportTransfer` | 当前列表的 `expectedVersion` 和 `confirm: true` | 导出前核对手填、平台与还原点，临时重建后再发布文件。已有同名文件时失败。 |
| `inspectTransfer` | 仅 `action` | 仅当目标档案目录尚不存在。读取、校验并在临时目录重建后丢弃，返回摘要。 |
| `receiveTransfer` | 上次预览的 `expectedVersion` 和 `confirm: true` | 重新核对文件和目标后，将重建的档案放入全新目录。保留原迁移文件，不接受覆盖或合并。 |

首次 `manual_list` 在新目标发现迁移文件时返回 `transferPending`，前端进入核对流程，不调用备份或读库命令初始化新档案。接收成功后按正常打开顺序重读。[摘要](../../app/src/manual/profile.ts)为 `{version, createdAt, bytes, entries, sources, games, points, pages, links}`。需区分列表版本、迁移预览版本与回忆录修订号。

[迁移实现](../../backend/src/store/manual/archive/transfer.rs)只序列化可验证的记录与当前有效槽位，不复制数据库页、原始导入文件、登录凭据、诊断日志或升级前副本。未知平台游标、不可用还原点、损坏或过大的文件会中止迁移。原设备请保留到新设备完成核对。

## 本机复核

在项目根目录运行 `cargo test --workspace --frozen -- manual::`。覆盖[本地存储与事务](../../backend/src/store/manual/tests/storage.rs)、[跨版本验证](../../backend/src/store/manual/tests/unknown.rs)、[Tauri 模拟调用](../../backend/desktop/tests/manual/mod.rs)与[平台交叉核对](../../backend/desktop/tests/manual/platform.rs)。其中 `documented_requests_replies_and_overlap_match_the_registered_commands` 读取本文五段 JSON 样例，替换档案专属的不透明值后逐项比对实际命令。
