//! 个人版 Steam 官方 Web API 只读拉取与 Windows 凭据管理器隔离层。
//!
//! - Rust 宿主禁用 unsafe 代码，密钥与请求 URL 只经子进程标准输入（`stdin`）传递，绝不出现在进程命令行参数、URL 日志或本地快照文件中。
//! - 仅构造固定白名单官方地址 `https://api.steampowered.com/...`，参数全部由已校验整数拼装。
//! - 支持注入内存实现，确保自动化测试完全断网且不触碰开发机真实 Windows 凭据库。

use std::{
    collections::BTreeMap,
    io::{Read, Write},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use godyssey_core::store::{
    Failure,
    platform::{PlatformError, SteamOfficialInput, SteamScope},
};

#[cfg(test)]
mod tests;

const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;

pub trait SteamTransport: Send + Sync {
    fn has_saved_key(&self) -> Result<bool, PlatformError>;
    fn read_saved_key(&self) -> Result<Option<String>, PlatformError>;
    fn save_key(&self, api_key: &str) -> Result<(), PlatformError>;
    fn clear_key(&self) -> Result<(), PlatformError>;
    fn fetch_owned_games(
        &self,
        api_key: &str,
        steam_id: u64,
        single_app_id: Option<u32>,
    ) -> Result<String, Failure>;
    fn fetch_player_achievements(
        &self,
        api_key: &str,
        steam_id: u64,
        app_id: u32,
    ) -> Result<Option<String>, Failure>;

    // 现有合成传输在每次请求前后检查。系统传输还在子进程等待期间检查。
    fn owned_while_active(
        &self, key: &str, id: u64, app: Option<u32>, _active: &dyn Fn() -> bool,
    ) -> Result<String, Failure> {
        self.fetch_owned_games(key, id, app)
    }
    fn achievements_while_active(
        &self, key: &str, id: u64, app: u32, _active: &dyn Fn() -> bool,
    ) -> Result<Option<String>, Failure> {
        self.fetch_player_achievements(key, id, app)
    }
}

pub fn validate_steam_api_key(raw: &str) -> Result<String, PlatformError> {
    let trimmed = raw.trim();
    if trimmed.len() != 32 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(PlatformError::invalid("apiKey"));
    }
    Ok(trimmed.to_ascii_uppercase())
}

pub fn validate_live_steam_id(raw: &str) -> Result<u64, PlatformError> {
    SteamOfficialInput::individual_id(raw).ok_or(PlatformError::invalid("steamId"))
}

pub fn fetch_live_steam_batch(
    transport: &dyn SteamTransport,
    slot: Option<u16>,
    steam_id_raw: &str,
    api_key: &str,
    scope: SteamScope,
) -> Result<SteamOfficialInput, PlatformError> {
    fetch_live_steam_batch_controlled(transport, slot, steam_id_raw, api_key, scope, |_, _| true)
}

/// 第一次回调 (0, 0) 位于游戏库请求前；之后报告已完成与计划查询成就的作品数。
/// 取消后丢弃整个内存批次，不发新请求，也不返回可提交的部分结果。
pub fn fetch_live_steam_batch_controlled(
    transport: &dyn SteamTransport,
    slot: Option<u16>,
    steam_id_raw: &str,
    api_key: &str,
    scope: SteamScope,
    progress: impl Fn(usize, usize) -> bool,
) -> Result<SteamOfficialInput, PlatformError> {
    let steam_id = validate_live_steam_id(steam_id_raw)?;
    let key = validate_steam_api_key(api_key)?;
    if slot.is_some_and(|s| !(1..=64).contains(&s)) {
        return Err(PlatformError::invalid("slot"));
    }
    let single_filter = match scope {
        SteamScope::SingleOwned { app_id } | SteamScope::SingleWithAchievements { app_id } => {
            if app_id == 0 {
                return Err(PlatformError::invalid("appId"));
            }
            Some(app_id)
        }
        SteamScope::AchievementPage { page: 0 } => {
            return Err(PlatformError::invalid("achievementPage"));
        }
        SteamScope::FullLibrary { .. } | SteamScope::AchievementPage { .. } => None,
    };
    let checkpoint = |done, total| {
        if progress(done, total) {
            Ok(())
        } else {
            Err(PlatformError::RemoteFailed { reason: Failure::Cancelled })
        }
    };
    checkpoint(0, 0)?;
    let owned_json = transport
        .owned_while_active(&key, steam_id, single_filter, &|| progress(0, 0))
        .map_err(|reason| PlatformError::RemoteFailed { reason })?;
    let mut batch = SteamOfficialInput {
        slot,
        subject: steam_id.to_string(),
        scope,
        owned_json,
        achievements_json: BTreeMap::new(),
    };
    let apps = batch.live_achievement_targets().map_err(|error| match error {
        PlatformError::Forbidden => PlatformError::RemoteFailed { reason: Failure::InvalidData },
        other => other,
    })?;
    let total = apps.len();
    for (done, &app_id) in apps.iter().enumerate() {
        checkpoint(done, total)?;
        match transport.achievements_while_active(&key, steam_id, app_id, &|| progress(done, total)) {
            Ok(Some(body)) => {
                batch.achievements_json.insert(app_id.to_string(), body);
            }
            Ok(None) => {}
            // 个别作品没有可核验结果时，预览会明确给出覆盖数量和缺失提醒。
            Err(Failure::Unavailable | Failure::InvalidData | Failure::Incomplete)
                if matches!(scope, SteamScope::FullLibrary { .. } | SteamScope::AchievementPage { .. }) => {}
            Err(reason) => return Err(PlatformError::RemoteFailed { reason }),
        }
    }
    checkpoint(total, total)?;
    Ok(batch)
}

pub struct SystemSteamTransport;

impl SteamTransport for SystemSteamTransport {
    fn has_saved_key(&self) -> Result<bool, PlatformError> {
        #[cfg(windows)]
        {
            match credential(CredentialAction::Status, "")?.as_str() {
                "PRESENT" => Ok(true),
                "MISSING" => Ok(false),
                _ => Err(PlatformError::Unavailable),
            }
        }
        #[cfg(not(windows))]
        Ok(false)
    }

    fn read_saved_key(&self) -> Result<Option<String>, PlatformError> {
        #[cfg(windows)]
        {
            let response = credential(CredentialAction::Read, "")?;
            if response == "MISSING" {
                return Ok(None);
            }
            validate_steam_api_key(&response).map(Some).map_err(|_| PlatformError::Unavailable)
        }
        #[cfg(not(windows))]
        Ok(None)
    }

    fn save_key(&self, api_key: &str) -> Result<(), PlatformError> {
        let key = validate_steam_api_key(api_key)?;
        #[cfg(windows)]
        if credential(CredentialAction::Save, &key)? == "OK" {
            return Ok(());
        }
        #[cfg(not(windows))]
        let _ = key;
        Err(PlatformError::Unavailable)
    }

    fn clear_key(&self) -> Result<(), PlatformError> {
        #[cfg(windows)]
        if credential(CredentialAction::Clear, "")? != "OK" {
            return Err(PlatformError::Unavailable);
        }
        Ok(())
    }

    fn fetch_owned_games(
        &self,
        api_key: &str,
        steam_id: u64,
        single_app_id: Option<u32>,
    ) -> Result<String, Failure> {
        self.owned_while_active(api_key, steam_id, single_app_id, &|| true)
    }

    fn owned_while_active(
        &self, api_key: &str, steam_id: u64, single_app_id: Option<u32>, active: &dyn Fn() -> bool,
    ) -> Result<String, Failure> {
        let request = OfficialRequest::Owned { steam_id, single_app_id };
        let (status, body) = curl_get_official(request, api_key, active)?;
        match status {
            200 => Ok(body),
            _ => Err(http_failure(status)),
        }
    }

    fn fetch_player_achievements(
        &self,
        api_key: &str,
        steam_id: u64,
        app_id: u32,
    ) -> Result<Option<String>, Failure> {
        self.achievements_while_active(api_key, steam_id, app_id, &|| true)
    }

    fn achievements_while_active(
        &self, api_key: &str, steam_id: u64, app_id: u32, active: &dyn Fn() -> bool,
    ) -> Result<Option<String>, Failure> {
        let request = OfficialRequest::Achievements { steam_id, app_id };
        let (status, body) = curl_get_official(request, api_key, active)?;
        match status {
            200 | 400 => {
                let available = SteamOfficialInput::achievement_available(&body, steam_id, app_id)?;
                match (status, available) {
                    (_, false) => Ok(None),
                    (200, true) => Ok(Some(body)),
                    _ => Err(Failure::InvalidData),
                }
            }
            _ => Err(http_failure(status)),
        }
    }
}

fn http_failure(status: u16) -> Failure {
    match status {
        401 | 403 => Failure::Denied,
        408 | 504 => Failure::Timeout,
        429 => Failure::RateLimited,
        _ => Failure::Unavailable,
    }
}

// 唯一允许的主机和方法写在这里，调用方不能传入 URL、请求头或配置。
#[derive(Clone, Copy)]
enum OfficialRequest {
    Owned { steam_id: u64, single_app_id: Option<u32> },
    Achievements { steam_id: u64, app_id: u32 },
}

impl OfficialRequest {
    fn config(self, api_key: &str) -> Result<String, Failure> {
        if api_key.len() != 32 || !api_key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Failure::Denied);
        }
        let (url, id) = match self {
            Self::Owned { steam_id, single_app_id } => {
                let mut url = tauri::Url::parse(
                    "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/",
                ).map_err(|_| Failure::InvalidData)?;
                let filter = match single_app_id {
                    Some(0) => return Err(Failure::InvalidData),
                    Some(id) => format!(",\"appids_filter\":[{id}]"),
                    None => String::new(),
                };
                // Valve 的 Service 接口使用单个 URL 编码的 input_json，保留整数 SteamID 精度。
                let payload = format!(
                    "{{\"steamid\":{steam_id},\"include_appinfo\":true,\"include_played_free_games\":true{filter}}}"
                );
                url.query_pairs_mut()
                    .append_pair("input_json", &payload)
                    .append_pair("format", "json");
                (url, steam_id)
            }
            Self::Achievements { steam_id, app_id } => {
                if app_id == 0 {
                    return Err(Failure::InvalidData);
                }
                let mut url = tauri::Url::parse(
                    "https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v1/",
                ).map_err(|_| Failure::InvalidData)?;
                url.query_pairs_mut()
                    .append_pair("steamid", &steam_id.to_string())
                    .append_pair("appid", &app_id.to_string())
                    .append_pair("l", "schinese")
                    .append_pair("format", "json");
                (url, steam_id)
            }
        };
        if SteamOfficialInput::individual_id(&id.to_string()).is_none() {
            return Err(Failure::InvalidData);
        }
        Ok(format!(
            "url = \"{url}\"\nheader = \"x-webapi-key: {api_key}\"\nuser-agent = \"GOdyssey-Personal/2.0\"\n"
        ))
    }
}

const HTTP_MARKER: &str = "\n__HTTP_STATUS__:";

fn curl_command() -> Result<Command, Failure> {
    #[cfg(windows)]
    let mut cmd = crate::system_tools::command(crate::system_tools::Tool::Curl)
        .ok_or(Failure::Unavailable)?;
    #[cfg(not(windows))]
    let mut cmd = Command::new("/usr/bin/curl");

    cmd.args([
        "--disable", // 必须是首个参数，禁止自动加载 curlrc 的代理、重定向或日志选项。
        "--silent",
        "--globoff",
        "--no-location",
        "--max-redirs", "0",
        "--proto", "=https",
        "--proto-redir", "=https",
        "--noproxy", "127.0.0.1,localhost,::1",
        "--http1.1",
        "--tlsv1.2",
        "--connect-timeout", "7",
        "--max-time", "15",
        "--max-filesize", &MAX_RESPONSE_BYTES.to_string(),
        "--write-out", &format!("{HTTP_MARKER}%{{http_code}}"),
        "--config", "-",
    ]).env_remove("SSLKEYLOGFILE");
    Ok(cmd)
}

fn curl_get_official(
    request: OfficialRequest, api_key: &str, active: &dyn Fn() -> bool,
) -> Result<(u16, String), Failure> {
    let config = request.config(api_key)?;
    let (code, bytes) = run_while_active(
        curl_command()?, config.as_bytes(), MAX_RESPONSE_BYTES + HTTP_MARKER.len() + 3,
        Duration::from_secs(18), active,
    )?;
    let (status, body) = decode_curl(code, bytes)?;
    // 即使远端意外回显请求头，也不得让密钥进入预览或本地记录。
    if body.contains(api_key) || body.contains(&api_key.to_ascii_lowercase()) {
        return Err(Failure::InvalidData);
    }
    Ok((status, body))
}

fn decode_curl(exit: Option<i32>, mut bytes: Vec<u8>) -> Result<(u16, String), Failure> {
    // 即使已经收到 HTTP 200，超时、截断和超限仍不能当作成功。
    match exit {
        Some(0) => {}
        Some(28) => return Err(Failure::Timeout),
        Some(18) => return Err(Failure::Incomplete),
        Some(63) => return Err(Failure::InvalidData),
        _ => return Err(Failure::Unavailable),
    }
    let body_len = bytes.len().checked_sub(HTTP_MARKER.len() + 3).ok_or(Failure::Unavailable)?;
    let code = bytes[body_len..].strip_prefix(HTTP_MARKER.as_bytes()).ok_or(Failure::Unavailable)?;
    if body_len > MAX_RESPONSE_BYTES || !code.iter().all(u8::is_ascii_digit) {
        return Err(Failure::InvalidData);
    }
    let status = std::str::from_utf8(code).ok().and_then(|n| n.parse().ok())
        .filter(|n| (100..=599).contains(n)).ok_or(Failure::Unavailable)?;
    // 错误页可能采用非 UTF-8 编码。优先保留拒绝、限流等状态，不把错误页带进解析器。
    if !matches!(status, 200 | 400) {
        return Ok((status, String::new()));
    }
    bytes.truncate(body_len);
    Ok((status, String::from_utf8(bytes).map_err(|_| Failure::InvalidData)?))
}

#[cfg(windows)]
fn run_piped(
    command: Command,
    input: &[u8],
    limit: usize,
    timeout: Duration,
) -> Result<(Option<i32>, Vec<u8>), Failure> {
    run_while_active(command, input, limit, timeout, &|| true)
}

// 读取标准输出时同步看守子进程，旧版 curl 的未知长度响应也有硬上限。
// 子进程仅接收短配置或 32 字节 Key。所有异常路径都回收进程，错误中不附带子进程原文。
fn run_while_active(
    mut command: Command,
    input: &[u8],
    limit: usize,
    timeout: Duration,
    active: &dyn Fn() -> bool,
) -> Result<(Option<i32>, Vec<u8>), Failure> {
    if !active() {
        return Err(Failure::Cancelled);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| Failure::Unavailable)?;
    let result = (|| {
        let deadline = Instant::now() + timeout;
        if !active() {
            return Err(Failure::Cancelled);
        }
        child.stdin.take().ok_or(Failure::Unavailable)?.write_all(input)
            .map_err(|_| Failure::Unavailable)?;
        let output = child.stdout.take().ok_or(Failure::Unavailable)?;
        let reader = std::thread::Builder::new().spawn(move || {
            let mut bytes = Vec::new();
            output.take((limit + 1) as u64).read_to_end(&mut bytes).map_err(|_| Failure::Unavailable)?;
            if bytes.len() > limit {
                return Err(Failure::InvalidData);
            }
            Ok(bytes)
        }).map_err(|_| Failure::Unavailable)?;
        while !reader.is_finished() {
            if !active() {
                return Err(Failure::Cancelled);
            }
            if Instant::now() >= deadline {
                return Err(Failure::Timeout);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let bytes = reader.join().map_err(|_| Failure::Unavailable)??;
        loop {
            if !active() {
                return Err(Failure::Cancelled);
            }
            if let Some(exit) = child.try_wait().map_err(|_| Failure::Unavailable)? {
                return Ok((exit.code(), bytes));
            }
            if Instant::now() >= deadline {
                return Err(Failure::Timeout);
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    })();
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

#[cfg(windows)]
#[derive(Clone, Copy)]
enum CredentialAction {
    Status,
    Read,
    Save,
    Clear,
}

#[cfg(windows)]
impl CredentialAction {
    fn statement(self) -> &'static str {
        match self {
            Self::Status => "[GOdysseyLocalKey]::Read($true)",
            Self::Read => "[GOdysseyLocalKey]::Read($false)",
            Self::Save => "[GOdysseyLocalKey]::Save()",
            Self::Clear => "[GOdysseyLocalKey]::Clear()",
        }
    }
}

#[cfg(windows)]
const CREDENTIAL_SOURCE: &str = include_str!("steam_live/credential.cs");

#[cfg(windows)]
fn powershell_command(source: &str, statement: &'static str) -> Result<Command, PlatformError> {
    // 固定代码和数据完全分离。PowerShell 不会将 stdin 解释为脚本，编译输入不含 Key。
    let script = format!(
        "$ErrorActionPreference='Stop'\ntry {{\nAdd-Type -TypeDefinition @'\n{source}\n'@\n{statement}\n}} catch {{ exit 1 }}"
    );
    let mut command = crate::system_tools::command(crate::system_tools::Tool::Credential)
        .ok_or(PlatformError::Unavailable)?;
    command
        .env("TMP", std::env::temp_dir())
        .env("TEMP", std::env::temp_dir())
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script]);
    Ok(command)
}

#[cfg(windows)]
fn credential(action: CredentialAction, input: &str) -> Result<String, PlatformError> {
    let command = powershell_command(CREDENTIAL_SOURCE, action.statement())?;
    let (exit, bytes) = run_piped(command, input.as_bytes(), 128, Duration::from_secs(15))
        .map_err(|_| PlatformError::Unavailable)?;
    if exit != Some(0) {
        return Err(PlatformError::Unavailable);
    }
    String::from_utf8(bytes).map_err(|_| PlatformError::Unavailable)
}
