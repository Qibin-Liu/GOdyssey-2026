//! 无界面的合成联调驱动，仅供开发测试。每行一个 JSON 请求，回复后立即刷新。
//! 启动参数只能是 --synthetic-only。每行上限 1 MiB（不含换行），最多 1024 行，含错误请求。
//! 调用方只能传合成内容。重开后与桌面相同，先 manual_list 再 read_library 取得已存平台快照。
#![forbid(unsafe_code)]

use std::{
    env,
    ffi::OsStr,
    io::{self, BufRead, Read, Write},
    process::ExitCode,
    sync::Arc,
};

use godyssey_core::store::{Failure, platform::PlatformError};
use godyssey_desktop::{DesktopHost, steam_live::SteamTransport};
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::{
    WebviewWindow, WebviewWindowBuilder,
    ipc::{CallbackFn, InvokeBody},
    test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets},
    webview::InvokeRequest,
};
use tempfile::TempDir;

const MAX_LINE: usize = 1024 * 1024;
const MAX_REQUESTS: usize = 1024;
const LOCAL: &str = if cfg!(windows) {
    "http://tauri.localhost/"
} else {
    "tauri://localhost/"
};

// 传输层永不访问网络或凭据库。固定模拟数据只通过 __steamSample 注入。
const SYNTHETIC_ID: u64 = 76_561_199_000_000_001;
const FIRST_TITLE: u32 = 980_001;

struct Disconnected;

impl SteamTransport for Disconnected {
    fn has_saved_key(&self) -> Result<bool, PlatformError> {
        Err(PlatformError::Forbidden)
    }
    fn read_saved_key(&self) -> Result<Option<String>, PlatformError> {
        Err(PlatformError::Forbidden)
    }
    fn save_key(&self, _: &str) -> Result<(), PlatformError> {
        Err(PlatformError::Forbidden)
    }
    fn clear_key(&self) -> Result<(), PlatformError> {
        Err(PlatformError::Forbidden)
    }
    fn fetch_owned_games(&self, key: &str, id: u64, filter: Option<u32>) -> Result<String, Failure> {
        if id != SYNTHETIC_ID || key != "A1".repeat(16) || filter.is_some_and(|v| v != FIRST_TITLE) {
            return Err(Failure::Denied);
        }
        // 主作品 150 分钟，40 款各 1 分钟，另有一款明确为零。
        let games: Vec<_> = (0..if filter.is_some() { 1 } else { 42 })
            .map(|i| json!({
                "appid": FIRST_TITLE + i,
                "name": format!("合成灯塔 {:02}", i + 1),
                "playtime_forever": match i { 0 => 150, 41 => 0, _ => 1 }
            }))
            .collect();
        Ok(json!({"response": {"game_count": games.len(), "games": games}}).to_string())
    }
    fn fetch_player_achievements(
        &self,
        key: &str,
        id: u64,
        app: u32,
    ) -> Result<Option<String>, Failure> {
        if id != SYNTHETIC_ID || key != "A1".repeat(16) || !(FIRST_TITLE..=FIRST_TITLE+40).contains(&app) {
            return Err(Failure::Denied);
        }
        let instant = if app == FIRST_TITLE+40 { 1776236400 } else { 1773558000 };
        Ok(Some(json!({"playerstats": {
            "steamID": id.to_string(), "appid": app, "success": true,
            "achievements": [{"apiname": "FIRST_STEP", "achieved": 1, "unlocktime": instant}]
        }}).to_string()))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    cmd: String,
    args: Value,
}

struct Session {
    _host: DesktopHost,
    window: WebviewWindow<MockRuntime>,
    _app: tauri::App<MockRuntime>,
}

fn unavailable() -> Value {
    json!({"code": "unavailable"})
}

impl Session {
    fn open(root: &TempDir) -> Result<Self, Value> {
        let mut host = DesktopHost::new().map_err(|_| unavailable())?;
        host.set_steam_transport(Arc::new(Disconnected));
        host.enable_diagnostics(root.path());
        host.configure_manual(root.path(), "local").map_err(|_| unavailable())?;
        let app = host.install(mock_builder()).build(mock_context(noop_assets()))
            .map_err(|_| unavailable())?;
        let window = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build().map_err(|_| unavailable())?;
        Ok(Self { _host: host, window, _app: app })
    }

    fn invoke(&self, request: Request) -> Result<Value, Value> {
        let call = InvokeRequest {
            cmd: request.cmd,
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: LOCAL.parse().map_err(|_| unavailable())?,
            body: InvokeBody::Json(request.args),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        };
        get_ipc_response(&self.window, call)?.deserialize().map_err(|_| unavailable())
    }
}

// 先在测试入口拒绝账号、凭据及路径字段，再由正式命令按各自的严格结构校验。
// 手填确认 token 和平台 previewToken 是临时宿主自己签发的业务票据。
fn forbidden_input(value: &Value) -> bool {
    match value {
        Value::Object(fields) => fields.iter().any(|(name, child)| {
            let key = name.trim().replace(['_', '-'], "").to_ascii_lowercase();
            matches!(key.as_str(),
                "apikey" | "steamapikey" | "steamwebapikey" | "usesavedkey" | "rememberkey"
                | "steamid" | "account" | "accountid" | "cookie" | "npsso" | "password"
                | "authorization" | "accesstoken" | "refreshtoken" | "credentials"
                | "path" | "filepath" | "file" | "url" | "sql" | "ownedjson" | "achievementsjson"
            ) || forbidden_input(child)
        }),
        Value::Array(items) => items.iter().any(forbidden_input),
        _ => false,
    }
}

fn dispatch(
    line: &[u8], root: &TempDir, receiver: &mut Option<TempDir>, session: &mut Option<Session>,
) -> Result<Value, Value> {
    let invalid = || json!({"code": "invalidRequest"});
    if line.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
        return Err(invalid());
    }
    let request: Request = serde_json::from_slice(line).map_err(|_| invalid())?;
    let args = request.args.as_object().ok_or_else(invalid)?;
    match request.cmd.as_str() {
        "__reopen" => {
            if !args.is_empty() {
                return Err(invalid());
            }
            // 先释放旧连接、缓存与预览票据。新宿主只能重新打开相同的临时档案。
            drop(session.take());
            *session = Some(Session::open(receiver.as_ref().unwrap_or(root))?);
            return Ok(Value::Null);
        }
        // 每个合成进程只能换一次设备。复制本次宿主生成的固定文件，拒绝传入路径、文件内容或凭据。
        "__newDevice" => {
            if !args.is_empty() || receiver.is_some() {
                return Err(invalid());
            }
            let file = "GOdyssey.transfer";
            let source = root.path().join(file);
            let info = source.symlink_metadata().map_err(|_| unavailable())?;
            if !info.is_file() || info.len() == 0 || info.len() > 128 * 1024 * 1024 {
                return Err(invalid());
            }
            let target = tempfile::tempdir_in(root.path()).map_err(|_| unavailable())?;
            std::fs::copy(source, target.path().join(file)).map_err(|_| unavailable())?;
            drop(session.take());
            *session = Some(Session::open(&target)?);
            *receiver = Some(target);
            return Ok(Value::Null);
        }
        // 仅测试程序内部替换固定虚拟身份和 Key，不接收任何外部账号、回包、URL 或凭据。
        // 真实入口的命令与参数结构仍由正式 DesktopHost 验证并执行。
        "__steamSample" => {
            let scope = args.get("scope").ok_or_else(invalid)?;
            let job = args.get("jobId").and_then(Value::as_str).ok_or_else(invalid)?;
            if args.len() != 2 || job.len() != 64 || !job.bytes().all(|b| b.is_ascii_hexdigit())
                || ![
                    json!({"mode":"singleOwned","appId":FIRST_TITLE}),
                    json!({"mode":"singleWithAchievements","appId":FIRST_TITLE}),
                    json!({"mode":"fullLibrary","includeAchievements":true}),
                    json!({"mode":"achievementPage","page":2}),
                ].contains(scope)
            {
                return Err(invalid());
            }
            return session.as_ref().ok_or_else(unavailable)?.invoke(Request {
                cmd: "platform_preview".into(),
                args: json!({
                    "kind": "steamOfficialLive", "jobId": job, "scope": scope,
                    "steamId": SYNTHETIC_ID.to_string(), "apiKey": "A1".repeat(16), "rememberKey": false
                }),
            });
        }
        "read_demo" | "read_library" | "local_diagnostics" | "manual_list" | "manual_apply" | "manual_backup_status"
        | "manual_backup" | "manual_restore" | "private_notebook" | "private_profile"
        | "platform_status" | "platform_apply" | "platform_discard" => {}
        "platform_preview" if args.get("kind").and_then(Value::as_str) == Some("steamReplayArchive")
            && args.get("subject").and_then(Value::as_str) == Some(SYNTHETIC_ID.to_string().as_str())
            && args.get("useCatalog").is_none_or(|v| v == false) => {}
        "platform_preview" if matches!(
            args.get("kind").and_then(Value::as_str),
            Some("steamReplay" | "psnGameplay" | "psnWrapUp" | "xboxStructured" | "nintendoActivity")
        ) => {}
        _ => return Err(json!({"code": "forbidden"})),
    }
    if forbidden_input(&request.args) {
        return Err(json!({"code": "forbiddenField", "field": "pathOrSecret"}));
    }
    session.as_ref().ok_or_else(unavailable)?.invoke(request)
}

fn serve(root: &TempDir) -> io::Result<()> {
    let mut receiver = None;
    let mut session = Some(Session::open(root).map_err(|_| io::ErrorKind::Other)?);
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut line = Vec::new();
    for _ in 0..MAX_REQUESTS {
        line.clear();
        // 最多额外读 CRLF 两字节。超长行只丢弃其余字节，下一行仍按原边界解析。
        let count = (&mut input).take((MAX_LINE + 2) as u64).read_until(b'\n', &mut line)?;
        if count == 0 {
            break;
        }
        if line.last() == Some(&b'\n') {
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
        } else if count == MAX_LINE + 2 {
            input.skip_until(b'\n')?;
        }
        let result = if line.len() > MAX_LINE {
            Err(json!({"code": "requestTooLarge"}))
        } else {
            dispatch(&line, root, &mut receiver, &mut session)
        };
        let response = match result {
            Ok(value) => json!({"ok": true, "value": value}),
            Err(error) => json!({"ok": false, "error": error}),
        };
        serde_json::to_writer(&mut output, &response)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}

fn main() -> ExitCode {
    if !env::args_os().skip(1).eq([OsStr::new("--synthetic-only")]) {
        return ExitCode::from(2);
    }
    // 不把输入、临时路径或底层错误打印到日志。先释放整个会话，再显式核对临时目录清理。
    std::panic::set_hook(Box::new(|_| {}));
    let Ok(root) = tempfile::tempdir() else {
        return ExitCode::FAILURE;
    };
    let result = serve(&root);
    if root.close().is_ok() && result.is_ok() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
