//! 个人版 Steam 官方 Web API 只读拉取与 Windows 凭据管理器隔离层。
//!
//! - 零 `unsafe` 代码，密钥与请求 URL 只经子进程标准输入（`stdin`）传递，绝不出现在进程命令行参数、URL 日志或本地快照文件中。
//! - 仅构造固定白名单官方地址 `https://api.steampowered.com/...`，参数全部由已校验整数拼装。
//! - 支持注入内存实现，确保自动化测试完全断网且不触碰开发机真实 Windows 凭据库。

use std::{
    collections::BTreeMap,
    io::{Read, Write},
    process::{Command, Stdio},
};

use godyssey_core::store::{
    Failure,
    platform::{
        PlatformError, SteamOfficialInput, SteamScope, extract_top_played_steam_apps,
    },
};

const MAX_ACHIEVEMENT_APPS_PER_SYNC: usize = 40;
const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const VAULT_RESOURCE: &str = "GOdyssey.SteamWebApiKey";
const VAULT_USER: &str = "local";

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
}

pub fn validate_steam_api_key(raw: &str) -> Result<String, PlatformError> {
    let trimmed = raw.trim();
    if trimmed.len() != 32 || !trimmed.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(PlatformError::invalid("apiKey"));
    }
    Ok(trimmed.to_ascii_uppercase())
}

pub fn validate_live_steam_id(raw: &str) -> Result<u64, PlatformError> {
    let trimmed = raw.trim();
    let id: u64 = trimmed
        .parse()
        .map_err(|_| PlatformError::invalid("steamId"))?;
    if id < 76_561_197_960_265_728 {
        return Err(PlatformError::invalid("steamId"));
    }
    Ok(id)
}

pub fn fetch_live_steam_batch(
    transport: &dyn SteamTransport,
    slot: Option<u16>,
    steam_id_raw: &str,
    api_key: &str,
    scope: SteamScope,
) -> Result<SteamOfficialInput, PlatformError> {
    let steam_id = validate_live_steam_id(steam_id_raw)?;
    let key = validate_steam_api_key(api_key)?;
    let single_filter = match scope {
        SteamScope::SingleOwned { app_id } | SteamScope::SingleWithAchievements { app_id } => {
            if app_id == 0 {
                return Err(PlatformError::invalid("appId"));
            }
            Some(app_id)
        }
        SteamScope::FullLibrary { .. } => None,
    };

    let owned_json = transport
        .fetch_owned_games(&key, steam_id, single_filter)
        .map_err(|reason| PlatformError::RemoteFailed { reason })?;

    let mut achievements_json = BTreeMap::new();
    match scope {
        SteamScope::SingleOwned { .. } => {}
        SteamScope::SingleWithAchievements { app_id } => {
            let apps = extract_top_played_steam_apps(&owned_json, 1)?;
            let exists_in_owned = owned_json.contains(&app_id.to_string()) || !apps.is_empty();
            if exists_in_owned {
                match transport.fetch_player_achievements(&key, steam_id, app_id) {
                    Ok(Some(body)) => {
                        achievements_json.insert(app_id.to_string(), body);
                    }
                    Ok(None) => {}
                    Err(reason) => return Err(PlatformError::RemoteFailed { reason }),
                }
            }
        }
        SteamScope::FullLibrary {
            include_achievements: false,
        } => {}
        SteamScope::FullLibrary {
            include_achievements: true,
        } => {
            let target_apps =
                extract_top_played_steam_apps(&owned_json, MAX_ACHIEVEMENT_APPS_PER_SYNC)?;
            for app_id in target_apps {
                match transport.fetch_player_achievements(&key, steam_id, app_id) {
                    Ok(Some(body)) => {
                        achievements_json.insert(app_id.to_string(), body);
                    }
                    // 部分 Steam 作品本身无成就系统（返回 400 / has no stats），跳过单作不阻断全库。
                    Ok(None) | Err(Failure::Unavailable | Failure::InvalidData) => {}
                    Err(reason @ (Failure::Denied | Failure::RateLimited | Failure::Timeout)) => {
                        return Err(PlatformError::RemoteFailed { reason });
                    }
                    Err(_) => {}
                }
            }
        }
    }

    Ok(SteamOfficialInput {
        slot,
        subject: steam_id.to_string(),
        scope,
        owned_json,
        achievements_json,
    })
}

pub struct SystemSteamTransport;

impl SteamTransport for SystemSteamTransport {
    fn has_saved_key(&self) -> Result<bool, PlatformError> {
        Ok(self.read_saved_key()?.is_some())
    }

    fn read_saved_key(&self) -> Result<Option<String>, PlatformError> {
        #[cfg(windows)]
        {
            let script = format!(
                "$ErrorActionPreference='Stop'\n\
                 $v=[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]::new()\n\
                 try {{ $c=$v.Retrieve('{VAULT_RESOURCE}','{VAULT_USER}'); $c.RetrievePassword(); [Console]::Out.Write($c.Password) }} \
                 catch {{ exit 0 }}\n"
            );
            let out = run_hidden_powershell(&script)?;
            let trimmed = out.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            validate_steam_api_key(trimmed).map(Some)
        }
        #[cfg(not(windows))]
        {
            Ok(None)
        }
    }

    fn save_key(&self, api_key: &str) -> Result<(), PlatformError> {
        let key = validate_steam_api_key(api_key)?;
        #[cfg(windows)]
        {
            let payload = format!(
                "{key}\n\
                 $ErrorActionPreference='Stop'\n\
                 $secret=[Console]::In.ReadLine()\n\
                 $v=[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]::new()\n\
                 try {{ $old=$v.Retrieve('{VAULT_RESOURCE}','{VAULT_USER}'); $v.Remove($old) }} catch {{}}\n\
                 $cred=[Windows.Security.Credentials.PasswordCredential,Windows.Security.Credentials,ContentType=WindowsRuntime]::new('{VAULT_RESOURCE}','{VAULT_USER}',$secret)\n\
                 $v.Add($cred)\n"
            );
            let _ = run_hidden_powershell_with_secret_first_line(&payload)?;
            Ok(())
        }
        #[cfg(not(windows))]
        {
            let _ = key;
            Err(PlatformError::Unavailable)
        }
    }

    fn clear_key(&self) -> Result<(), PlatformError> {
        #[cfg(windows)]
        {
            let script = format!(
                "$ErrorActionPreference='Stop'\n\
                 $v=[Windows.Security.Credentials.PasswordVault,Windows.Security.Credentials,ContentType=WindowsRuntime]::new()\n\
                 try {{ $old=$v.Retrieve('{VAULT_RESOURCE}','{VAULT_USER}'); $v.Remove($old) }} catch {{}}\n"
            );
            let _ = run_hidden_powershell(&script)?;
            Ok(())
        }
        #[cfg(not(windows))]
        {
            Ok(())
        }
    }

    fn fetch_owned_games(
        &self,
        api_key: &str,
        steam_id: u64,
        single_app_id: Option<u32>,
    ) -> Result<String, Failure> {
        let mut url = format!(
            "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?steamid={steam_id}&include_appinfo=1&include_played_free_games=1&format=json"
        );
        if let Some(app_id) = single_app_id {
            url.push_str(&format!("&appids_filter[0]={app_id}"));
        }
        let (status, body) = curl_get_official(&url, api_key)?;
        match status {
            200 => Ok(body),
            401 | 403 => Err(Failure::Denied),
            429 => Err(Failure::RateLimited),
            _ => Err(Failure::Unavailable),
        }
    }

    fn fetch_player_achievements(
        &self,
        api_key: &str,
        steam_id: u64,
        app_id: u32,
    ) -> Result<Option<String>, Failure> {
        let url = format!(
            "https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v1/?steamid={steam_id}&appid={app_id}&l=schinese&format=json"
        );
        let (status, body) = curl_get_official(&url, api_key)?;
        match status {
            200 => {
                if body.contains("\"success\":false") || body.contains("\"success\": false") {
                    Ok(None)
                } else {
                    Ok(Some(body))
                }
            }
            // Steam 对无成就统计的作品常返回 HTTP 400 + {"playerstats":{"error":"Requested app has no stats","success":false}}
            400 if body.contains("has no stats") => Ok(None),
            401 | 403 => Err(Failure::Denied),
            429 => Err(Failure::RateLimited),
            _ => Err(Failure::Unavailable),
        }
    }
}

fn curl_get_official(url: &str, api_key: &str) -> Result<(u16, String), Failure> {
    if !url.starts_with("https://api.steampowered.com/")
        || url.bytes().any(|b| matches!(b, b'\r' | b'\n' | b'"' | b'\\'))
        || api_key.len() != 32
        || !api_key.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(Failure::Denied);
    }
    let config = format!(
        "url = \"{url}\"\nheader = \"x-webapi-key: {api_key}\"\nuser-agent = \"GOdyssey-Personal/2.0\"\n"
    );
    let mut cmd = Command::new(if cfg!(windows) {
        r"C:\Windows\System32\curl.exe"
    } else {
        "curl"
    });
    cmd.args([
        "--silent",
        "--show-error",
        "--max-time",
        "15",
        "--max-filesize",
        "8388608",
        "--proto",
        "=https",
        "--tlsv1.2",
        "--write-out",
        "\n__HTTP_STATUS__:%{http_code}",
        "--config",
        "-",
    ])
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    let mut child = cmd.spawn().map_err(|_| Failure::Unavailable)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(config.as_bytes())
            .map_err(|_| Failure::Unavailable)?;
    }
    let mut out = Vec::new();
    if let Some(mut stdout) = child.stdout.take() {
        stdout
            .by_ref()
            .take((MAX_RESPONSE_BYTES + 256) as u64)
            .read_to_end(&mut out)
            .map_err(|_| Failure::Unavailable)?;
    }
    let status_exit = child.wait().map_err(|_| Failure::Unavailable)?;
    if out.len() > MAX_RESPONSE_BYTES + 128 {
        return Err(Failure::InvalidData);
    }
    let text = String::from_utf8(out).map_err(|_| Failure::InvalidData)?;
    let Some((body, code_str)) = text.rsplit_once("\n__HTTP_STATUS__:") else {
        return if status_exit.code() == Some(28) {
            Err(Failure::Timeout)
        } else {
            Err(Failure::Unavailable)
        };
    };
    let code: u16 = code_str
        .trim()
        .parse()
        .map_err(|_| Failure::Unavailable)?;
    if code == 0 {
        return if status_exit.code() == Some(28) {
            Err(Failure::Timeout)
        } else {
            Err(Failure::Unavailable)
        };
    }
    Ok((code, body.to_owned()))
}

#[cfg(windows)]
fn run_hidden_powershell(script: &str) -> Result<String, PlatformError> {
    use std::os::windows::process::CommandExt;
    let mut child = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "-",
        ])
        .creation_flags(0x0800_0000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| PlatformError::Unavailable)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(script.as_bytes())
            .map_err(|_| PlatformError::Unavailable)?;
    }
    let output = child
        .wait_with_output()
        .map_err(|_| PlatformError::Unavailable)?;
    if !output.status.success() {
        return Err(PlatformError::Unavailable);
    }
    String::from_utf8(output.stdout).map_err(|_| PlatformError::Unavailable)
}

#[cfg(windows)]
fn run_hidden_powershell_with_secret_first_line(payload: &str) -> Result<String, PlatformError> {
    // PowerShell `-Command -` 会逐行执行 stdin，故将脚本经环境变量或拆分管道单进程喂入：
    // 采用单次Encoded/stdin双阶段：先由 powershell -Command "$s=[Console]::In.ReadLine(); $code=[Console]::In.ReadToEnd(); & ([ScriptBlock]::Create($code))"
    // 这样第一行为纯密钥文本，后续为脚本，命令行绝无密钥！
    use std::os::windows::process::CommandExt;
    let bootstrap = "$secret=[Console]::In.ReadLine(); $code=[Console]::In.ReadToEnd(); & ([ScriptBlock]::Create($code))";
    let Some((secret_line, rest_script)) = payload.split_once('\n') else {
        return Err(PlatformError::Unavailable);
    };
    let clean_script = rest_script.replace("$secret=[Console]::In.ReadLine()\n", "");
    let mut child = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            bootstrap,
        ])
        .creation_flags(0x0800_0000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| PlatformError::Unavailable)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(secret_line.as_bytes())
            .and_then(|()| stdin.write_all(b"\n"))
            .and_then(|()| stdin.write_all(clean_script.as_bytes()))
            .map_err(|_| PlatformError::Unavailable)?;
    }
    let output = child
        .wait_with_output()
        .map_err(|_| PlatformError::Unavailable)?;
    if !output.status.success() {
        return Err(PlatformError::Unavailable);
    }
    String::from_utf8(output.stdout).map_err(|_| PlatformError::Unavailable)
}
