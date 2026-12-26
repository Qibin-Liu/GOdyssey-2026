//! 只读系统 curl，关闭用户配置、回环代理与重定向。声明只经标准输入传递。

use super::{LoginError, Session};

#[cfg(not(windows))]
pub(super) fn post(_: &str, _: &Session<'_>) -> Result<Vec<u8>, LoginError> {
    Err(LoginError::Unavailable)
}

#[cfg(windows)]
fn command() -> Option<std::process::Command> {
    use crate::system_tools::{self, Tool};
    use std::process::Stdio;

    let mut command = system_tools::command(Tool::Curl)?;
    command
        .args([
            "-q", "--silent", "--proto", "=https", "--tlsv1.2",
            "--noproxy", "127.0.0.1,localhost,::1", "--no-location", "--max-redirs", "0",
            "--connect-timeout", "5", "--max-time", "12", "--max-filesize", "1024",
            "--header", "Content-Type: application/x-www-form-urlencoded",
            "--data-binary", "@-", "--write-out", "#%{http_code}",
            "--url", super::ENDPOINT,
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Some(command)
}

#[cfg(windows)]
pub(super) fn post(body: &str, session: &Session<'_>) -> Result<Vec<u8>, LoginError> {
    use std::{io::{Read, Write}, thread, time::{Duration, Instant}};
    use LoginError::Unavailable;

    session.active()?;
    let mut child = command().ok_or(Unavailable)?.spawn().map_err(|_| Unavailable)?;
    let mut run = || {
        // 表单和预期回执分别限制在 3072 和 1024 字节。状态码在回执之外。
        session.active()?;
        child.stdin.take().ok_or(Unavailable)?.write_all(body.as_bytes()).map_err(|_| Unavailable)?;
        let deadline = Instant::now() + Duration::from_secs(14);
        let status = loop {
            session.active()?;
            if let Some(status) = child.try_wait().map_err(|_| Unavailable)? {
                break status;
            }
            if Instant::now() >= deadline {
                return Err(LoginError::Timeout);
            }
            thread::sleep(super::POLL);
        };
        if !status.success() {
            return Err(if status.code() == Some(28) { LoginError::Timeout } else { Unavailable });
        }
        let mut bytes = Vec::new();
        child.stdout.take().ok_or(Unavailable)?.take(1029).read_to_end(&mut bytes)
            .map_err(|_| Unavailable)?;
        if bytes.len() > 1028 {
            return Err(LoginError::VerificationFailed);
        }
        Ok(bytes)
    };
    let result = run();
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

#[cfg(all(test, windows))]
#[test]
fn windows_transport_uses_only_fixed_arguments_and_stdin() {
    let cmd = command().unwrap();
    let system = cmd.get_current_dir().unwrap();
    assert!(system.is_absolute() && system.ends_with("System32"));
    assert_eq!(cmd.get_program(), system.join("curl.exe"));
    let args: Vec<_> = cmd.get_args().map(|s| s.to_str().unwrap()).collect();
    assert_eq!(args[0], "-q");
    assert!(args.ends_with(&["--url", super::ENDPOINT]));
    for pair in [
        ["--noproxy", "127.0.0.1,localhost,::1"], ["--data-binary", "@-"], ["--proto", "=https"],
        ["--max-redirs", "0"], ["--max-time", "12"], ["--write-out", "#%{http_code}"],
    ] {
        assert!(args.windows(2).any(|p| p == pair));
    }
    assert!(args.contains(&"--no-location"));
    assert!(!args.iter().any(|a| a.contains("cookie") || a.contains("openid.")));
}
