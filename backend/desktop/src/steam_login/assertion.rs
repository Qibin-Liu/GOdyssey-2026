//! Valve 是唯一可信提供方。声明和回执都不能指定实际请求地址。

use std::{
    collections::{BTreeMap, BTreeSet},
    ops::RangeInclusive,
    str::FromStr,
    sync::Mutex,
    time::{Duration, Instant},
};

use godyssey_core::store::platform::utc_now;
use tauri::Url;

use super::{ENDPOINT, LoginError, NS};
use LoginError::InvalidResponse;

const ID_PREFIX: &str = "https://steamcommunity.com/openid/id/";
const REQUIRED: [&str; 6] = [
    "op_endpoint", "identity", "claimed_id", "return_to", "response_nonce", "assoc_handle",
];
const SKEW: Duration = Duration::from_secs(300);

pub(super) struct Pending {
    pub(super) body: String,
    id: String,
    nonce: String,
}

pub(super) fn parse(query: &str, realm: &str, return_to: &str) -> Result<Pending, LoginError> {
    // 不允许 URL 解析器替我们修正坏转义、丢失重复键，或带入第三方扩展。
    if query.len() > 4096
        || query.split('&').any(|pair| !pair.contains('='))
        || query.split('%').skip(1).any(|s| {
            !s.as_bytes().get(..2).is_some_and(|h| h.iter().all(u8::is_ascii_hexdigit))
        })
    {
        return Err(InvalidResponse);
    }
    let mut url = Url::parse(ENDPOINT).map_err(|_| InvalidResponse)?;
    url.set_query(Some(query));
    let mut fields = BTreeMap::new();
    for (key, value) in url.query_pairs() {
        let name = key.strip_prefix("openid.").ok_or(InvalidResponse)?;
        if !(REQUIRED.contains(&name) || matches!(name, "ns" | "mode" | "signed" | "sig" | "realm"))
            || value.is_empty() || !value.bytes().all(|b| b.is_ascii_graphic())
            || fields.insert(name.to_owned(), value.into_owned()).is_some()
        {
            return Err(InvalidResponse);
        }
    }
    let get = |name: &str| fields.get(name).map(String::as_str).ok_or(InvalidResponse);
    if get("ns")? != NS || fields.get("realm").is_some_and(|r| r != realm) {
        return Err(InvalidResponse);
    }
    match get("mode")? {
        "cancel" => return Err(LoginError::Cancelled),
        "id_res" => {}
        _ => return Err(InvalidResponse),
    }
    let identity = get("identity")?;
    if get("op_endpoint")? != ENDPOINT || get("return_to")? != return_to
        || identity != get("claimed_id")? || get("assoc_handle")?.len() > 255
    {
        return Err(InvalidResponse);
    }
    let id = individual_id(identity).ok_or(InvalidResponse)?;
    let nonce = get("response_nonce")?;
    if !fresh(nonce) {
        return Err(InvalidResponse);
    }
    let mut signed = BTreeSet::new();
    for field in get("signed")?.split(',') {
        if !fields.contains_key(field) || matches!(field, "sig" | "mode") || !signed.insert(field) {
            return Err(InvalidResponse);
        }
    }
    if !REQUIRED.iter().all(|key| signed.contains(key)) {
        return Err(InvalidResponse);
    }
    // 仅检查 OpenID 2.0 两种签名的 Base64 表示。实际签名由 Valve 直接核验。
    let sig = get("sig")?.strip_suffix('=').ok_or(InvalidResponse)?;
    if !matches!(sig.len(), 27 | 43)
        || !sig.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'))
    {
        return Err(InvalidResponse);
    }

    // OpenID 2.0 §11.4.2.1 只替换 mode，其他 OpenID 键值原样转为表单。
    url.set_query(None);
    {
        let mut form = url.query_pairs_mut();
        for (field, value) in &fields {
            let value = if field == "mode" { "check_authentication" } else { value };
            form.append_pair(&format!("openid.{field}"), value);
        }
    }
    let body = url.query().ok_or(InvalidResponse)?;
    if body.len() > 3072 {
        return Err(InvalidResponse);
    }
    Ok(Pending { body: body.to_owned(), id: id.to_owned(), nonce: nonce.to_owned() })
}

fn individual_id(identity: &str) -> Option<&str> {
    // Public 宇宙、Individual、桌面实例 1、非零 32 位账号编号。
    const BASE: u64 = 0x0110_0001_0000_0000;
    let id = identity.strip_prefix(ID_PREFIX)?;
    if id.len() != 17 || !id.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    (BASE + 1..=BASE + u64::from(u32::MAX)).contains(&id.parse::<u64>().ok()?).then_some(id)
}

fn fresh(nonce: &str) -> bool {
    fn in_range<T: FromStr + PartialOrd>(raw: &str, range: RangeInclusive<T>) -> bool {
        raw.parse::<T>().is_ok_and(|value| range.contains(&value))
    }
    if !(20..=255).contains(&nonce.len()) || !nonce.bytes().all(|b| b.is_ascii_graphic()) {
        return false;
    }
    let timestamp = &nonce[..20];
    if !timestamp.bytes().zip(b"0000-00-00T00:00:00Z").all(|(b, &kind)| {
        if kind == b'0' { b.is_ascii_digit() } else { b == kind }
    }) {
        return false;
    }
    let now = utc_now();
    in_range(timestamp, now - SKEW..=now + SKEW)
}

impl Pending {
    pub(super) fn confirm(self, output: &[u8]) -> Result<String, LoginError> {
        // curl 追加的状态码须为 200。只接受无额外字段的两行 OpenID 2.0 回执。
        let body = std::str::from_utf8(output).ok().and_then(|s| s.strip_suffix("#200"))
            .ok_or(LoginError::VerificationFailed)?;
        let mut lines = body.lines();
        const NAMESPACE: &str = "ns:http://specs.openid.net/auth/2.0";
        const VALID: &str = "is_valid:true";
        if !matches!((lines.next(), lines.next(), lines.next()),
            (Some(NAMESPACE), Some(VALID), None) | (Some(VALID), Some(NAMESPACE), None))
        {
            return Err(LoginError::VerificationFailed);
        }

        // 即使并发两个宿主回调，同一个 nonce 在整个新鲜期内也只能被接受一次。
        static USED: Mutex<BTreeMap<String, Instant>> = Mutex::new(BTreeMap::new());
        let mut used = USED.lock().map_err(|_| LoginError::Unavailable)?;
        used.retain(|_, when| when.elapsed() <= SKEW * 2);
        if !fresh(&self.nonce) || used.contains_key(&self.nonce) {
            return Err(InvalidResponse);
        }
        used.insert(self.nonce, Instant::now());
        Ok(self.id)
    }
}
