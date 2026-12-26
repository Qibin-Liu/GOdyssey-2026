//! Steam OpenID 只核对本次浏览器登录的个人身份，不访问游戏库或保存凭据。

mod assertion;
#[cfg(test)]
mod tests;
mod valve;

use std::{
    io::{ErrorKind, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant},
};
use tauri::Url;

const ENDPOINT: &str = "https://steamcommunity.com/openid/login";
const NS: &str = "http://specs.openid.net/auth/2.0";
const SELECT: &str = "http://specs.openid.net/auth/2.0/identifier_select";
const POLL: Duration = Duration::from_millis(40);
const LIFETIME: Duration = Duration::from_secs(180);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum LoginError {
    InvalidState,
    Unavailable,
    Browser,
    Cancelled,
    Timeout,
    InvalidResponse,
    VerificationFailed,
}

impl LoginError {
    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::InvalidState => "invalid_state",
            Self::Unavailable => "unavailable",
            Self::Browser => "browser",
            Self::Cancelled => "cancelled",
            Self::Timeout => "timeout",
            Self::InvalidResponse => "invalid_response",
            Self::VerificationFailed => "verification_failed",
        }
    }
}

/// 宿主在每次明确操作时用 Web Crypto 生成 32 字节，编码为小写十六进制。
/// 登录链接只交给受信任的系统浏览器启动器。本函数在宿主的阻塞线程内运行。
pub(crate) fn sign_in(
    state: &str,
    cancelled: &AtomicBool,
    launch: impl FnOnce(&Url) -> bool,
) -> Result<String, LoginError> {
    login(state, cancelled, LIFETIME, launch, valve::post)
}

struct Session<'a> {
    cancelled: &'a AtomicBool,
    deadline: Instant,
}

impl Session<'_> {
    fn active(&self) -> Result<(), LoginError> {
        if self.cancelled.load(Ordering::Acquire) {
            Err(LoginError::Cancelled)
        } else if Instant::now() >= self.deadline {
            Err(LoginError::Timeout)
        } else {
            Ok(())
        }
    }
}

fn login(
    state: &str,
    cancelled: &AtomicBool,
    lifetime: Duration,
    launch: impl FnOnce(&Url) -> bool,
    post: impl FnOnce(&str, &Session<'_>) -> Result<Vec<u8>, LoginError>,
) -> Result<String, LoginError> {
    if state.len() != 64 || !state.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(LoginError::InvalidState);
    }
    let session = Session { cancelled, deadline: Instant::now() + lifetime };
    session.active()?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .map_err(|_| LoginError::Unavailable)?;
    listener.set_nonblocking(true).map_err(|_| LoginError::Unavailable)?;
    let host = listener.local_addr().map_err(|_| LoginError::Unavailable)?.to_string();
    let path = format!("/steam/openid/{state}");
    let realm = format!("http://{host}/");
    let return_to = format!("http://{host}{path}");
    let mut login_url = Url::parse(ENDPOINT).map_err(|_| LoginError::Unavailable)?;
    login_url.query_pairs_mut().extend_pairs([
        ("openid.ns", NS),
        ("openid.mode", "checkid_setup"),
        ("openid.identity", SELECT),
        ("openid.claimed_id", SELECT),
        ("openid.realm", &realm),
        ("openid.return_to", &return_to),
    ]);
    session.active()?;
    if !launch(&login_url) {
        return Err(LoginError::Browser);
    }

    // 预连接、图标探测或其他本机服务发错端口，不消耗本次登录。
    let query = loop {
        session.active()?;
        match listener.accept() {
            Ok((mut stream, peer)) if peer.ip() == Ipv4Addr::LOCALHOST => {
                if let Some(query) = read_query(&mut stream, &session, &host, &path)? {
                    reply(&mut stream, true);
                    break query;
                }
                reply(&mut stream, false);
            }
            Ok(_) => continue,
            Err(e) if e.kind() == ErrorKind::WouldBlock => thread::sleep(POLL),
            Err(e) if matches!(e.kind(), ErrorKind::Interrupted | ErrorKind::ConnectionAborted) => {
                continue;
            }
            Err(_) => return Err(LoginError::Unavailable),
        }
    };
    drop(listener);
    session.active()?;
    let pending = assertion::parse(&query, &realm, &return_to)?;
    session.active()?;
    let result = post(&pending.body, &session);
    session.active()?;
    let id = pending.confirm(&result?)?;
    session.active()?;
    Ok(id)
}

fn read_query(
    stream: &mut TcpStream,
    session: &Session<'_>,
    host: &str,
    path: &str,
) -> Result<Option<String>, LoginError> {
    // 同时限制单次读取和整条连接。浏览器可能预开一个不发送任何内容的连接。
    stream.set_nonblocking(false).map_err(|_| LoginError::Unavailable)?;
    stream.set_read_timeout(Some(POLL)).map_err(|_| LoginError::Unavailable)?;
    stream.set_write_timeout(Some(POLL)).map_err(|_| LoginError::Unavailable)?;
    let until = Instant::now() + Duration::from_millis(750);
    let mut buf = [0; 16 * 1024];
    let mut used = 0;
    while used < buf.len() && Instant::now() < until {
        session.active()?;
        match stream.read(&mut buf[used..]) {
            Ok(0) => break,
            Ok(n) => {
                used += n;
                if buf[..used].ends_with(b"\r\n\r\n") {
                    let query = std::str::from_utf8(&buf[..used])
                        .ok()
                        .and_then(|request| callback(request, host, path));
                    return Ok(query.map(str::to_owned));
                }
            }
            Err(e) if matches!(
                e.kind(),
                ErrorKind::Interrupted | ErrorKind::WouldBlock | ErrorKind::TimedOut
            ) => continue,
            Err(_) => break,
        }
    }
    Ok(None)
}

fn callback<'a>(request: &'a str, host: &str, path: &str) -> Option<&'a str> {
    let mut lines = request.strip_suffix("\r\n\r\n")?.split("\r\n");
    let target = lines.next()?.strip_prefix("GET ")?.strip_suffix(" HTTP/1.1")?;
    if !target.bytes().all(|b| b.is_ascii_graphic() && b != b'#') {
        return None;
    }
    let query = target.strip_prefix(path)?.strip_prefix('?')?;
    let mut seen_host = false;
    let mut seen_length = false;
    for line in lines {
        let (name, value) = line.split_once(':')?;
        if !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || name.is_empty() || value.contains(['\r', '\n', '\0'])
            || name.eq_ignore_ascii_case("transfer-encoding")
        {
            return None;
        }
        let value = value.trim_matches([' ', '\t']);
        if name.eq_ignore_ascii_case("host") {
            if seen_host || value != host {
                return None;
            }
            seen_host = true;
        } else if name.eq_ignore_ascii_case("content-length") {
            if seen_length || value != "0" {
                return None;
            }
            seen_length = true;
        }
    }
    seen_host.then_some(query)
}

fn reply(stream: &mut TcpStream, received: bool) {
    // 唯一的静态脚本清除地址栏中的声明。页面不包含请求内容，也不宣布核验成功。
    const PAGE: &str = concat!(
        "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>GOdyssey</title>",
        "<script>history.replaceState(null,\"\",\"/\");</script>",
        "<h1>已收到 Steam 的返回信息</h1><p>请回到 GOdyssey 查看核对结果。可以关闭本页。</p></html>"
    );
    let (status, page) = if received { ("200 OK", PAGE) } else { ("404 Not Found", "") };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nConnection: close\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
         X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; \
         base-uri 'none'; form-action 'none'; frame-ancestors 'none'; \
         script-src 'sha256-6WBFjYLCKl4KY1+Jlv3zS070QLtF9Gt4OU5pdzNkjXk='\r\n\r\n{page}",
        page.len()
    );
}
