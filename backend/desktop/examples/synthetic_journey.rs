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

// 双保险。即使以后某条离线命令误用传输层，也无法访问网络或凭据库。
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
    fn fetch_owned_games(&self, _: &str, _: u64, _: Option<u32>) -> Result<String, Failure> {
        Err(Failure::Denied)
    }
    fn fetch_player_achievements(
        &self,
        _: &str,
        _: u64,
        _: u32,
    ) -> Result<Option<String>, Failure> {
        Err(Failure::Denied)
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

fn dispatch(line: &[u8], root: &TempDir, session: &mut Option<Session>) -> Result<Value, Value> {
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
            *session = Some(Session::open(root)?);
            return Ok(Value::Null);
        }
        "read_demo" | "read_library" | "manual_list" | "manual_apply" | "manual_backup_status"
        | "manual_backup" | "manual_restore" | "platform_status" | "platform_apply" | "platform_discard" => {}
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
            dispatch(&line, root, &mut session)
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
