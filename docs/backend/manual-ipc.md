# P0 手动补录 · 两端字段约定

2026-12-23 · 字段定稿。仅随包 `main` 页面。沿用 [P0 范围](../contracts/manual-entry-p0.md)。以下均为虚构样例。应用只向窗口授予所需命令，继续使用同一个 `DesktopHost::install`。

**2026-12-24 变更预告**　下文描述已实现的整数分钟协议。[手填兼容计划](../MONTHLY_UPGRADE_PLAN.md)建议仅对按日和按月的记录接受显式 `minutes: null`，与 `0` 及缺键区分。待旧库、撤销历史、备份恢复与两端验证通过后再启用。当前客户端仍须发送整数。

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

## 两个命令

`invoke("manual_list", {})` 返回 `ManualList`。`invoke("manual_apply", request)` 将下列字段**直接放在参数顶层**，成功返回变更后的同一结构。两端均用 camelCase。可选字段为空时省略。

```ts
type Input = {
  title: string, device: string, source: string, minutes: number,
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

- `minutes` 为非负整数，零值保留。小时和分钟在页面换算。日用 `YYYY-MM-DD`、月用 `YYYY-MM`，累计省略 `date`。仅月允许 `days`，整数 0 至当月天数，有正时长时天数若填写需至少 1。日期不转 UTC。标题、设备、来源去首尾空白后必填，最多 200、80、80 个字符。状态、备注分别最多 80、2000 个字符。使用普通文本显示。
- 新建省略 `workId` 即新作品，选已有作品时传 `works[].id`。更新是完整替换，省略 `workId` 保留原关联，改选已有作品则传新 ID。只传 Input 字段，不回传计数字段。删除用 `{"action":"delete","id":"e1","expectedVersion":"v1","requestId":"test-2"}`，单步撤销用 `{"action":"undo","expectedVersion":"v2","requestId":"test-3"}`。
- 每次操作生成独立 `requestId`，推荐 `crypto.randomUUID()`，限 1 至 96 位 ASCII 字母、数字、下划线、短横线。网络之外的本机重试也须复用原请求。成功重试只返回最新列表，不重做操作。版本冲突先重新读取列表，用户复核后换新请求 ID。

## 冲突与统计

命令失败由 invoke 拒绝，捕获对象 `{code, field?}`。错误码为 `invalidInput`、`unbound`、`unavailable`、`forbidden`、`versionConflict`、`requestConflict`、`notFound`、`nothingToUndo`、`overlap`。Tauri 权限拒绝也可能是框架自己的字符串。

```json
{"code":"overlap","token":"t1","choices":["independent","reference"],"conflicts":[{"kind":"platform","sourceId":"demo-a","gameId":"tides"}]}
```

首次冲突不落记录。按 `choices` 展示允许的操作，取消即放弃。用户确认后在原请求顶层增加 `"confirm":{"token":"t1","decision":"independent"}`，保留原请求 ID 与版本。改动输入后重新检查。`independent` 表示用户确认时长互不包含，`covered` 表示同作品同来源的累计已包含明细，`reference` 仅保留本条备查。

同一笔可能先要求核对日、月等独立记录，再要求确认生涯累计已含明细。收到第二次 `overlap` 时再次展示返回的冲突及选项，替换原 `confirm` 为新令牌和选择，仍使用原请求 ID、版本与表单。两次都确认后才提交。任一步选 `reference` 则整条仅备查。累计小于已知明细总和或同作品同来源已有另一条累计时只能备查，用户也可取消后调整记录。

仅 `counting === "include"` 进入统计。日、月按原日历归属，累计不入年月。生涯只加 `includeLifetime === true` 的项。`review` 表示后续出现了新重叠，通过更新原记录重新确认。累计待核对、删除或改为备查时，未受影响的明细可独立计入生涯。重新确认累计后再去重。按 `workId` 合并款数，用 `platformGames` 关联平台记录。平台事实仍从 `read_library` 取得。手填不可证明整月完整，状态不生成解锁，备注不得进入报告或日志。

同名只提示核对，不自动归成同一作品。对手填来源去除多余空白并忽略大小写比较，设备名称不改变累计的来源范围。对平台按已关联的游戏或同名候选，核对相交的时长、游玩日期、该游戏的正占比和累计证据。没有任何一步从解锁或占比估算时长。未关联的不同译名需要用户主动选择同一作品。

## 本机复核

在项目根目录运行 `cargo test --workspace --frozen -- manual::`。覆盖[本地存储与事务](../../backend/src/store/manual/tests/storage.rs)、[Tauri 模拟调用](../../backend/desktop/tests/manual/mod.rs)与[平台交叉核对](../../backend/desktop/tests/manual/platform.rs)。其中 `documented_requests_replies_and_overlap_match_the_registered_commands` 读取本文三段 JSON 样例，替换档案专属的不透明值后逐项比对实际命令。
