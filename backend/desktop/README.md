# GOdyssey 本机读取与手动补录命令

`godyssey-desktop` 提供 Tauri 2 命令和内存缓存。依赖的默认特性关闭，窗口、WebView2 运行时和前端由主工程提供。开发期用 [Tauri 模拟运行时](tests/ipc.rs) 测试同一组命令。平台授权、预览与确认写入的边界见[四平台桌面协议](../../docs/backend/PLATFORM_HUB_IPC.md)。合成驱动禁用真实网络与凭据。

## Rust 宿主

下面的注册函数接收主工程的 Builder。宿主需在应用运行期间保留返回的 `DesktopHost`，释放它会撤下个人快照。

```rust
use godyssey_core::DataError;
use godyssey_desktop::DesktopHost;
use tauri::{Builder, Runtime};

fn register<R: Runtime>(builder: Builder<R>) -> Result<(Builder<R>, DesktopHost), DataError> {
    let host = DesktopHost::new()?;
    let builder = host.install(builder);
    Ok((builder, host))
}
```

1. 普通版用 `DesktopHost::new()` 校验内嵌全年合成演示，独立声画试演用 `DesktopHost::exhibition()` 沿用八、九月演示。选择由 Rust 入口完成，页面不能自行更换数据文件。两者默认都没有个人档案。由 `install` 统一注册读取、手填、备份与平台命令，各入口再通过权限清单限制可用命令。
2. 无需账号时，使用 `host.configure_manual(root, alias)?` 指定可信的绝对路径和档案别名。此调用不访问磁盘。用户首次请求手填数据后才在后台打开档案。无平台历史时不会创建平台数据库，三个读取命令仍返回原有的演示或未绑定结果。打开已有平台历史时会加载对应的确认版供用户核对。
3. 宿主需要主动管理平台库时，在 Rust 后台线程调用 `bind(root, alias)`。该方法同时配置同一档案的手填库。切换前撤下旧档案，打开目标失败则页面拿不到上一份数据。仅此模式下宿主可通过 `profile_mut()` 提交已验证的批次或明确执行 `restore_primary()`。变更后调用 `reload()` 发布并整体更新缓存。
4. 退出档案时调用 `unbind()`。后端使旧的排队任务失效，前端应清空已取得的个人快照、手填列表、表单、派生结果并丢弃迟到响应。释放宿主也会解除绑定。

## 手动补录

调用 [`manual_list` 和 `manual_apply`](../../docs/backend/manual-ipc.md) 读取或修改本机独立手填库。只有随包主窗口的 `/` 和 `/index.html` 可用。每次调用只接受文档指定的参数，这两条命令不接受目录、SQL 或任意平台写入请求。

[手填备份命令](../../docs/backend/manual-backup-ipc.md)为 `manual_backup_status`、`manual_backup` 和 `manual_restore`。既有页面权限不会因此自动扩大。恢复只允许当前档案中已核对的固定槽位，需本次状态版本和明确确认。单独的手填备份文件由可信本机工具导入导出。自动副本轮换不要求授予新的页面权限。

[回忆录、回执和换机协议](../../docs/backend/manual-ipc.md#replay-r6-个人档案命令)使用 `private_notebook` 与 `private_profile`。迁移文件仅允许在宿主确定的根目录读写。新目标出现 `transferPending` 时先核对，不能初始化或覆盖旧档案。

`manual_list` 成功时，即使平台库仍为 `unbound` 或 `empty`，也可以按返回的手填记录派生个人报告。平台快照与手填列表按各自可用性处理。当前状态不可用时禁止沿用旧档案的数据。手填库与平台库的[持久化边界](../README.md#p0-本机手填档案)各自独立。

## 读取协议

[前端联调样本与复核方法](../../docs/backend/desktop-fixtures.md)提供七个隔离测试场景。示例中的 `sourceFailure` 对应整体 `ready`，具体失败原因位于 `status.failures`。

仅限标签为 `main` 的随包主页面。Windows 使用默认的 `http://tauri.localhost`，不开放开发服务器或远程页面。三个命令都只接受空 JSON 对象 `{}`。页面不能指定路径、URL、账号、SQL 或筛选条件。发布配置仍需单独核对 Tauri 权限、页面导航与内容安全策略。

| 命令 | 返回值 |
| --- | --- |
| `read_demo` | 经校验的 [2026 全年合成快照](../../docs/contracts/annual.synthetic.json)，共 29 款、594 小时。独立声画试演和旧接口样例沿用[双月基准](../../docs/contracts/example.synthetic.json)，共 10 款、127 小时。两者均与个人档案独立。 |
| `read_library` | 同一次缓存更新的 `{status, snapshot}`。有数据时 `snapshot` 是完整的 [v2](../../docs/contracts/library_snapshot.v2.schema.json) 个人快照，没有数据时为 `null`。 |
| `library_status` | 只返回当前 `status`，适合检查可用性。需要与快照严格一致时使用 `read_library` 的返回值。 |

在项目根目录执行 `node tools/generate-annual.mjs` 可只读复核[生成器](../../tools/generate-annual.mjs)与随包快照一致。若调整了合成内容，显式添加 `--write` 更新全年 JSON，随后重跑桌面与界面用例。原双月基准保留八月 86 小时和九月 41 小时。五月六日与八月八日的重返证据只记日期，不参与时长累加。

首次打开空档案的响应如下。

```json
{
  "status": { "state": "empty", "backup": "empty", "failures": [] },
  "snapshot": null
}
```

| `status.state` | 可用内容与含义 |
| --- | --- |
| `unbound` | 未选择档案。 |
| `empty` | 已打开，没有成功发布记录。可有首次失败原因。 |
| `ready` | 主库确认版。各来源可能有失败或部分覆盖，仍须查看下列状态和 v2 内的证据。 |
| `stale` | 补发遇阻，仍可读上一次确认版。 |
| `recovery` | 主库损坏或丢失，只读最近可验证的数据库副本。该版本可能早于最后一次发布。 |
| `unavailable` | 档案打开或读取失败且无可展示版本。不会自动切回演示数据。 |

`status.backup` 在未绑定或不可用时为 `null`，其他值见[数据库恢复说明](../README.md#本机数据库副本)。`status.failures` 是原因列表。已出现在同一份快照内的来源带展示别名，如 `{"sourceId":"demo-a","reason":"timeout"}`。尚未发布的来源只返回 `{"reason":"denied"}`。原因集合为 `unavailable`、`expired`、`cancelled`、`denied`、`timeout`、`rateLimited`、`incomplete` 和 `invalidData`。日志与响应都不应包含账号、凭据、游标、原始错误、档案路径或本机标识。

三个读取命令自行拒绝请求时仅返回 `forbidden`、`invalidRequest` 或 `unavailable`。手填命令的错误对象见[补录协议](../../docs/backend/manual-ipc.md#冲突与统计)。Tauri 自身还会拒绝未知命令和未获授权的来源。界面需将快照及表单中的字符串按普通文本处理，不解释为 HTML、脚本或媒体地址。
