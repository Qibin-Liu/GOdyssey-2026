# 四平台导入总枢纽（Platform Hub）Tauri IPC 协议

2026-12-25 · 对应后端实现 [`godyssey_core::store::platform`](../../backend/src/store/platform/mod.rs)、[`godyssey_desktop::platform`](../../backend/desktop/src/platform.rs) 与前端面板 [`platform-hub.tsx`](../../app/src/manual/platform-hub.tsx)。

## 一、权限与安全边界

1. **窗口与来源限制**：仅注册在主窗口权限 [`reports.toml`](../../app/src-tauri/permissions/reports.toml)（`main` Webview + `http://tauri.localhost/` 或 `/index.html`，禁止任何查询串、Fragment、外部端口或开发服务器）。
2. **禁止路径与隐私越界**：所有命令均拒绝 `path`、`file`、`filePath`、`sql`、`cookie`、`npsso`；PSN 导入强制拦截 `Transaction Detail` / `Stars` / `purchases`；Nintendo 导入在协议反序列化前即拦截任何 `unlocks` 属性（包括空数组）。
3. **两阶段事务（Preview → Apply）**：
   - `platform_preview` 只在内存中克隆当前确认版快照运行合并（`Refresh::accept` 或 `Refresh::supplement_play`），并用只读事务调用 `ManualStore::list(Some(&proposed))` 核对与手填记录的时长重叠，签发一次性 64 位 SHA-256 `previewToken`。取消或关闭面板零磁盘写入。
   - `platform_apply` 校验 `previewToken`、当前平台快照摘要及 `expectedManualVersion` 三者均未变化后，在同把排他 `writer.lock` 下写入 `library.sqlite3` + `library.recovery.sqlite3` 并原子更新 `library_snapshot.json` 与宿主内存缓存。
4. **个人版 Steam 官方 Key 隔离**：
   - 便携版完全免 Key（可通过 `steamReplay` 导入年度回顾占比与足迹）。
   - 个人版使用官方 `https://api.steampowered.com` 时，通过 `x-webapi-key` 请求头与子进程 `stdin` 传递密钥，绝不出现在命令行参数、URL、SQLite、JSON 快照或错误日志中；用户显式选择保存时存入 Windows 凭据管理器（`Windows.Security.Credentials.PasswordVault` 资源名 `GOdyssey.SteamWebApiKey`），前端仅能查询布尔状态 `steamKeySaved`。

## 二、命令清单

| 命令 | 请求体 | 返回体 | 说明 |
| --- | --- | --- | --- |
| `platform_status` | `{}` | `{ libraryState, sources, hasStagedPreview, steamKeySaved }` | 惰性读取当前已接入平台概览，空档案下不提前建库。 |
| `platform_steam_key` | `{ action: "status" \| "save" \| "clear", apiKey? }` | `{ steamKeySaved: boolean }` | 管理本机 Windows 凭据管理器中的 32 位十六进制官方 Key，从不回显密钥。 |
| `platform_preview` | `PlatformInput` 或 `steamOfficialLive` | `PlatformPreview` | 支持 `steamOfficialLive`、`steamOfficial`、`steamReplay`、`psnGameplay`、`psnWrapUp`、`xboxStructured`、`nintendoActivity`。 |
| `platform_apply` | `{ previewToken, expectedManualVersion }` | `{ list: ManualList, sources: ConnectedSource[] }` | 校验一次性预览令牌并提交入库，返回更新后的手填关联列表与来源清单。 |

## 三、后台静默复跑命令

```powershell
cargo test --frozen -p godyssey-core --lib -- store::platform:: --jobs 2 -- --test-threads=2
cargo test --frozen -p godyssey-desktop --test platform --jobs 2 -- --test-threads=2
cargo test --offline --locked --manifest-path app/src-tauri/Cargo.toml --jobs 2 -- --test-threads=2
./tools/check-quiet.ps1 -Backend -UI
Push-Location app; npm run preview:manual; node scripts/check-platforms.mjs; Pop-Location
```
