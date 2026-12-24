# 桌面命令联调样本

[desktop-fixtures.json](desktop-fixtures.json) **只供隔离测试，不随应用发行**。所有记录来自[共享合成样本](../contracts/example.synthetic.json)。为覆盖个人档案分支，临时库使用 `personal` 和 `user-import`，游戏名加“联调·”前缀。未读取真实账号或导出文件。

在前端测试中将 JSON 解析为 `fixtures`，用场景名选择返回值。三个[只读命令](../../backend/desktop/README.md#读取协议)均传 `{}`。所有场景共用顶层 `read_demo`。示例模拟一个来源超时。

这些场景只描述平台快照。P0 [手填档案](manual-ipc.md)有独立的返回值。`clearPersonal` 在本表中指清除旧平台快照和依赖它的结果。未绑定平台或平台库为空时，当前档案仍可使用 `manual_list` 成功返回的手填数据。换档、退出或个人档案授权失效时必须同时清空两侧内容。

```js
const scenario = fixtures.cases.sourceFailure
const responses = {
  read_demo: fixtures.read_demo,
  read_library: scenario.read_library,
  library_status: scenario.library_status,
}
const result = structuredClone(responses.read_library)
```

| 场景名 | `state` / `backup` | 个人快照 | 页面预期 |
| --- | --- | --- | --- |
| `unbound` | `unbound` / `null` | 无 | 清屏，未选择档案 |
| `empty` | `empty` / `empty` | 无 | 清屏，尚无确认版 |
| `ready` | `ready` / `current` | 有 | 展示本次确认版 |
| `sourceFailure` | `ready` / `current` | 有 | 展示确认版。提示 `demo-a` 超时，保留其上次事实和成功时间，其余三项正常更新 |
| `stale` | `stale` / `pending` | 有 | 展示上次确认版，提示本次发布受阻 |
| `recovery` | `recovery` / `readOnly` | 有 | 展示只读副本，提示可能落后 |
| `unavailable` | `unavailable` / `null` | 无 | 清屏，档案打开失败 |

`_meta`、`cases` 和 `expect` 只供测试使用。`expect.hasSnapshot`、`showPersonal`、`clearPersonal` 分别表示有快照、可展示当前个人报告和应清除个人视图。清屏时一并清掉旧派生数据，不自动填入演示。切换档案时先清屏并丢弃迟到响应。用 `read_library.status` 与同一响应中的 `snapshot` 一起渲染，单独的 `library_status` 只代表查询当时的状态。

在项目根目录运行防漂移检查。测试用临时 SQLite 档案和 Tauri 模拟运行时逐项比对返回值，正常运行不会改写样本。

```powershell
cargo test --frozen -p godyssey-desktop --test ipc -- --exact fixtures::desktop_fixtures_match_ipc
```

只有确认协议或合成数据需要变更时，才执行 `cargo test --frozen -p godyssey-desktop --test ipc -- --ignored --exact fixtures::regenerate_desktop_fixtures`。复核生成的差异后重新运行上面的检查。
