//! 外部浏览器仅接收这里固定的页面或本机登录模块生成的 Valve OpenID URL。
use serde::Deserialize;
use tauri::Url;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Target {
    SteamReplay,
    SteamIdHelp,
    SteamKey,
    PsnAccount,
    PsnExport,
    PsnWrap,
    XboxAccount,
    XboxStats,
    XboxPlayHistory,
    XboxPrivacy,
    NintendoAccount,
    NintendoActivity,
    NintendoActivityJp,
}

impl Target {
    pub(super) fn url(self) -> &'static str {
        match self {
            Self::SteamReplay => "https://store.steampowered.com/replay/",
            Self::SteamIdHelp => "https://help.steampowered.com/zh-cn/faqs/view/2816-BE67-5B69-0FEC",
            Self::SteamKey => "https://steamcommunity.com/dev/apikey",
            Self::PsnAccount => "https://www.playstation.com/zh-hant-hk/your-account-for-playstation/",
            Self::PsnExport => "https://www.playstation.com/zh-hant-hk/support/account/data-request/",
            Self::PsnWrap => "https://wrapup.playstation.com/",
            Self::XboxAccount => "https://www.xbox.com/zh-hk/live",
            Self::XboxStats => "https://www.xbox.com/zh-HK/apps/xbox-app-on-pc",
            Self::XboxPlayHistory => "https://news.xbox.com/en-us/2025/08/28/xbox-august-update-cross-device-play-history-controller-updates/",
            Self::XboxPrivacy => "https://account.microsoft.com/privacy",
            Self::NintendoAccount => "https://accounts.nintendo.com/",
            Self::NintendoActivity => "https://en-americas-support.nintendo.com/app/answers/detail/a_id/68647/p/1122",
            Self::NintendoActivityJp => "https://www.nintendo.com/jp/mynintendo/app/index.html",
        }
    }
}

pub(super) fn open(target: Target) -> bool {
    launch(target.url(), &|| true)
}

fn login_destination(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("steamcommunity.com")
        && url.path() == "/openid/login"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.fragment().is_none()
        && url.query().is_some()
        && url.as_str().len() <= 2048
}

pub(super) fn sign_in(url: &Url, active: &dyn Fn() -> bool) -> bool {
    login_destination(url) && launch(url.as_str(), active)
}

#[cfg(not(windows))]
fn launch(_: &str, _: &dyn Fn() -> bool) -> bool { false }

// 只向 Windows 默认浏览器发出请求。PowerShell 执行固定脚本，不解析输入为命令，
// 不传路径、网页脚本、任意协议或任意 URL，不带入浏览器配置、凭据或用户参数。
#[cfg(windows)]
fn browser_command() -> Option<std::process::Command> {
    use crate::system_tools::{self, Tool};
    use std::process::Stdio;
    const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
try {
    $address = [Console]::In.ReadToEnd()
    if ($address.Length -gt 2048 -or -not $address.StartsWith('https://')) { exit 1 }
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.UseShellExecute = $true
    $info.FileName = $address
    $info.Verb = 'open'
    $null = [System.Diagnostics.Process]::Start($info)
    exit 0
} catch { exit 1 }
"#;
    let mut command = system_tools::command(Tool::Browser)?;
    command.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SCRIPT])
        .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
    Some(command)
}

#[cfg(windows)]
fn launch(address: &str, active: &dyn Fn() -> bool) -> bool {
    use std::{io::Write, thread, time::{Duration, Instant}};
    let Some(mut command) = browser_command() else { return false };
    if !active() { return false; }
    let Ok(mut worker) = command.spawn() else { return false };
    let deadline = Instant::now() + Duration::from_secs(12);
    if active() && worker.stdin.take().is_some_and(|mut s| s.write_all(address.as_bytes()).is_ok()) {
        while active() && Instant::now() < deadline {
            match worker.try_wait() {
                Ok(Some(status)) => return status.success(),
                Ok(None) => thread::sleep(Duration::from_millis(40)),
                Err(_) => break,
            }
        }
    }
    let _ = worker.kill();
    let _ = worker.wait();
    false
}

#[cfg(test)]
#[test]
fn login_destination_and_launcher_are_fixed() {
    assert!(login_destination(&Url::parse("https://steamcommunity.com/openid/login?openid.mode=checkid_setup").unwrap()));
    for url in [
        "https://steamcommunity.com.example/openid/login?x",
        "https://steamcommunity.com:8443/openid/login?x",
        "https://steamcommunity.com/openid/login?x#y",
        "https://user@steamcommunity.com/openid/login?x",
        "http://steamcommunity.com/openid/login?x",
        "https://steamcommunity.com/account?x",
    ] {
        assert!(!login_destination(&Url::parse(url).unwrap()));
    }
    #[cfg(windows)]
    {
        let cmd = browser_command().unwrap();
        let system = cmd.get_current_dir().unwrap();
        assert!(system.is_absolute() && system.ends_with("System32"));
        assert_eq!(cmd.get_program(), system.join(r"WindowsPowerShell\v1.0\powershell.exe"));
        let args = cmd.get_args().map(|v| v.to_string_lossy()).collect::<Vec<_>>();
        assert_eq!(args.len(), 5);
        assert!(args[4].contains("[Console]::In.ReadToEnd()"));
        assert!(!args[4].contains("openid."));
    }
}
