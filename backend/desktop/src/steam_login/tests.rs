//! 浏览器由本机 TCP 客户端代替。所有能进入签名核对的测试都注入内存传输。

use super::*;
use godyssey_core::store::platform::utc_now;
use std::collections::BTreeMap;

const STATE: &str = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
const SYNTHETIC_ID: &str = "76561197960265729";
const SIGNED: &str = "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle";
const SUCCESS: &[u8] = b"ns:http://specs.openid.net/auth/2.0\nis_valid:true\n#200";
const REALM: &str = "http://127.0.0.1:12345/";
const CALLBACK: &str = "http://127.0.0.1:12345/steam/openid/synthetic";
const LIMIT: Duration = Duration::from_secs(3);
type Fields = BTreeMap<String, String>;

fn fixture(callback: &str, suffix: &str) -> Fields {
    let id = format!("https://steamcommunity.com/openid/id/{SYNTHETIC_ID}");
    let nonce = format!("{}{suffix}", utc_now().format("%Y-%m-%dT%H:%M:%SZ"));
    [
        ("ns", NS), ("mode", "id_res"), ("op_endpoint", ENDPOINT),
        ("claimed_id", &id), ("identity", &id), ("return_to", callback),
        ("assoc_handle", "synthetic"), ("response_nonce", &nonce),
        ("signed", SIGNED), ("sig", "0123456789abcdefghijklmn+/A="),
    ].into_iter().map(|(k, v)| (format!("openid.{k}"), v.to_owned())).collect()
}

fn form(fields: &Fields) -> String {
    let mut url = Url::parse(REALM).unwrap();
    url.query_pairs_mut().extend_pairs(fields);
    url.query().unwrap().to_owned()
}

fn parameters(url: &Url) -> Fields {
    url.query_pairs().into_owned().collect()
}

fn rejected(fields: &Fields) -> bool {
    matches!(assertion::parse(&form(fields), REALM, CALLBACK), Err(LoginError::InvalidResponse))
}

fn send(port: u16, path: &str, query: &str) -> TcpStream {
    let mut tcp = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    tcp.set_read_timeout(Some(LIMIT)).unwrap();
    write!(tcp, "GET {path}?{query} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").unwrap();
    tcp
}

#[test]
fn one_shot_loopback_requires_valve_and_never_echoes_the_assertion() {
    let mut client = None;
    let mut noise = None;
    let mut sent = Fields::new();
    let mut posted = Fields::new();
    let result = login(STATE, &AtomicBool::new(false), LIMIT, |url| {
        assert_eq!(url.as_str().split_once('?').unwrap().0, ENDPOINT);
        let request = parameters(url);
        assert_eq!(request.len(), 6);
        assert_eq!(request["openid.mode"], "checkid_setup");
        assert_eq!(request["openid.ns"], NS);
        assert_eq!(request["openid.identity"], SELECT);
        assert_eq!(request["openid.claimed_id"], SELECT);
        let target = Url::parse(&request["openid.return_to"]).unwrap();
        let port = target.port().unwrap();
        assert_eq!(request["openid.realm"], format!("http://127.0.0.1:{port}/"));
        assert_eq!(target.as_str(), format!("http://127.0.0.1:{port}/steam/openid/{STATE}"));
        sent = fixture(target.as_str(), "roundtrip+/%");
        noise = Some(send(port, "/unrelated", "ignore=1"));
        client = Some(send(port, target.path(), &form(&sent)));
        true
    }, |body, _| {
        let mut url = Url::parse(REALM).unwrap();
        url.set_query(Some(body));
        posted = parameters(&url);
        Ok(SUCCESS.to_vec())
    });
    assert_eq!(result.as_deref(), Ok(SYNTHETIC_ID));
    sent.insert("openid.mode".into(), "check_authentication".into());
    assert_eq!(posted, sent);
    let mut ignored = String::new();
    noise.unwrap().read_to_string(&mut ignored).unwrap();
    assert!(ignored.starts_with("HTTP/1.1 404"));
    let mut page = String::new();
    client.unwrap().read_to_string(&mut page).unwrap();
    assert!(page.starts_with("HTTP/1.1 200"));
    for part in ["no-store", "no-referrer", "default-src 'none'", "history.replaceState"] {
        assert!(page.contains(part));
    }
    for part in [SYNTHETIC_ID, STATE, "openid.", "synthetic", "https://"] {
        assert!(!page.contains(part));
    }
}

#[test]
fn no_network_for_bad_state_early_cancel_browser_failure_and_timeout() {
    let flag = AtomicBool::new(false);
    for state in ["", &STATE[..63], &STATE.to_uppercase(), &"z".repeat(64)] {
        assert_eq!(sign_in(state, &flag, |_| unreachable!()), Err(LoginError::InvalidState));
    }
    assert_eq!(sign_in(STATE, &AtomicBool::new(true), |_| unreachable!()), Err(LoginError::Cancelled));
    assert_eq!(sign_in(STATE, &flag, |_| false), Err(LoginError::Browser));
    assert_eq!(login(STATE, &flag, POLL, |_| true, |_, _| unreachable!()), Err(LoginError::Timeout));
    assert_eq!(LoginError::Cancelled.code(), "cancelled");
}

#[test]
fn a_stalled_browser_preconnection_cannot_extend_the_login_deadline() {
    let mut idle = None;
    let result = login(STATE, &AtomicBool::new(false), POLL * 3, |url| {
        let target = Url::parse(&parameters(url)["openid.return_to"]).unwrap();
        let port = target.port().unwrap();
        let mut tcp = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        tcp.write_all(b"GET /incomplete").unwrap();
        idle = Some(tcp);
        true
    }, |_, _| unreachable!());
    assert_eq!(result, Err(LoginError::Timeout));
}

#[test]
fn cancelled_or_invalid_callback_cannot_trigger_verification() {
    for (mode, error) in [("cancel", LoginError::Cancelled), ("id_res", LoginError::InvalidResponse)] {
        let mut client = None;
        let result = login(STATE, &AtomicBool::new(false), LIMIT, |url| {
            let target = Url::parse(&parameters(url)["openid.return_to"]).unwrap();
            let partial = format!("openid.ns={NS}&openid.mode={mode}");
            client = Some(send(target.port().unwrap(), target.path(), &partial));
            true
        }, |_, _| unreachable!());
        assert_eq!(result, Err(error));
    }
}

#[test]
fn late_success_after_cancellation_or_transport_failure_never_yields_an_id() {
    for cancel in [true, false] {
        let flag = AtomicBool::new(false);
        let mut client = None;
        let result = login(STATE, &flag, LIMIT, |url| {
            let target = Url::parse(&parameters(url)["openid.return_to"]).unwrap();
            let query = form(&fixture(target.as_str(), "late"));
            client = Some(send(target.port().unwrap(), target.path(), &query));
            true
        }, |_, _| {
            if cancel {
                flag.store(true, Ordering::Release);
                Ok(SUCCESS.to_vec())
            } else {
                Err(LoginError::Unavailable)
            }
        });
        let expected = if cancel { LoginError::Cancelled } else { LoginError::Unavailable };
        assert_eq!(result, Err(expected));
    }
}

#[test]
fn request_requires_origin_form_exact_host_path_and_no_body() {
    let host = "127.0.0.1:12345";
    let good = format!("GET /right?abc=1 HTTP/1.1\r\nHost: {host}\r\n\r\n");
    assert_eq!(callback(&good, host, "/right"), Some("abc=1"));
    let empty = good.replace("Host:", "Content-Length: 0\r\nhOst:");
    assert_eq!(callback(&empty, host, "/right"), Some("abc=1"));
    for bad in [
        good.replace("GET ", "POST "), good.replace("/right", "/wrong"),
        good.replace("/right", "/a/../right"), good.replace("/right", "//example.org/right"),
        good.replace("Host:", "Host :"), good.replace(host, "localhost:12345"),
        good.replace(host, "127.0.0.1:12344"), good.replace(host, "127.0.0.1:12345.example.org"),
        good.replace("Host:", "Host: 127.0.0.1:12345\r\nHost:"),
        good.replace("Host:", "Transfer-Encoding: chunked\r\nHost:"),
        good.replace("Host:", "Content-Length: 1\r\nHost:"),
        empty.replace("hOst:", "Content-Length: 0\r\nHost:"),
        good.replace("abc=1", "abc=1#extra"), good.replace("abc=1", "abc=1 more"),
    ] {
        assert_eq!(callback(&bad, host, "/right"), None);
    }
}

#[test]
fn only_matching_provider_signed_fields_and_non_ambiguous_forms_are_accepted() {
    let good = fixture(CALLBACK, "signed");
    assert!(assertion::parse(&form(&good), REALM, CALLBACK).is_ok());
    for key in good.keys() {
        let mut bad = good.clone();
        bad.remove(key);
        assert!(rejected(&bad), "missing {key}");
    }
    for key in SIGNED.split(',').skip(1) {
        let mut bad = good.clone();
        bad.insert("openid.signed".into(), SIGNED.replace(&format!(",{key}"), ""));
        assert!(rejected(&bad), "unsigned {key}");
    }
    for (key, value) in [
        ("ns", "old"), ("mode", "check_authentication"), ("realm", "http://localhost/"),
        ("op_endpoint", "https://steamcommunity.com.example.org/openid/login"),
        ("return_to", "http://127.0.0.1:12345/steam/openid/different"),
        ("identity", "https://steamcommunity.com/openid/id/76561197960265730"),
        ("signed", &format!("{SIGNED},signed")), ("signed", &format!("{SIGNED},unknown")),
        ("assoc_handle", "name\nis_valid:true"), ("sig", "bad!"), ("sig", ""),
        ("unexpected", "secret"),
    ] {
        let mut bad = good.clone();
        bad.insert(format!("openid.{key}"), value.to_owned());
        assert!(rejected(&bad), "{key}");
    }
    for extra in ["&openid.mode=id_res", "&openid.%6dode=cancel", "&item=value", "&", "%ZZ", "%"] {
        assert!(assertion::parse(&(form(&good) + extra), REALM, CALLBACK).is_err());
    }
}

#[test]
fn identity_is_exact_public_individual_steam_id_only() {
    for id in [
        "76561197960265728", "76561202255233024", "076561197960265729",
        "+76561197960265729", "76561197960265729/", "76561197960265729?x=1",
        "76561197960265729#id", "18446744073709551615",
    ] {
        let mut bad = fixture(CALLBACK, "identity");
        for key in ["openid.identity", "openid.claimed_id"] {
            bad.insert(key.to_owned(), format!("https://steamcommunity.com/openid/id/{id}"));
        }
        assert!(rejected(&bad), "{id}");
    }
}

#[test]
fn nonce_has_a_utc_window_a_length_limit_and_is_consumed_once() {
    let at = utc_now();
    let format = "%Y-%m-%dT%H:%M:%SZ";
    let delta = Duration::from_secs(310);
    let good = fixture(CALLBACK, "single-use");
    for nonce in [
        (at - delta).format(format).to_string(), (at + delta).format(format).to_string(),
        at.format("%Y-%m-%dT%H:%M:%S.0Z").to_string(), at.format("%Y-%m-%dT%H:%M:%S+00:00").to_string(),
        format!("{}bad nonce", at.format(format)), format!("{}{}", at.format(format), "n".repeat(236)),
        "invalid".to_owned(),
    ] {
        let mut bad = good.clone();
        bad.insert("openid.response_nonce".into(), nonce);
        assert!(rejected(&bad));
    }
    let pending = || assertion::parse(&form(&good), REALM, CALLBACK).unwrap();
    assert_eq!(pending().confirm(SUCCESS).as_deref(), Ok(SYNTHETIC_ID));
    assert_eq!(pending().confirm(SUCCESS), Err(LoginError::InvalidResponse));
}

#[test]
fn direct_confirmation_requires_a_clean_positive_openid_response_and_http_200() {
    let query = form(&fixture(CALLBACK, "strict"));
    let good = std::str::from_utf8(SUCCESS).unwrap();
    for bad in [
        good.replace("200", "302"), good.replace("200", "500"), good.replace("true", "false"),
        good.replace("true", "true!"), good.replace("true", "true\nis_valid:false"),
        good.replace("true", "true\nis_valid:true"), good.replace("ns:", "different:"),
        good.replace("true", "true\nother:field"), good.replace("true", " true"),
        "is_valid:true\n#200".to_owned(), format!("{good}\n"), String::new(),
    ] {
        let parsed = assertion::parse(&query, REALM, CALLBACK).unwrap();
        assert_eq!(parsed.confirm(bad.as_bytes()), Err(LoginError::VerificationFailed));
    }
}

#[test]
fn optional_realm_full_signature_and_crlf_response_are_accepted_together() {
    let mut fields = fixture(CALLBACK, "alternative");
    fields.insert("openid.realm".into(), REALM.into());
    fields.insert("openid.signed".into(), format!("{SIGNED},realm"));
    fields.insert("openid.sig".into(), format!("{}=", "A".repeat(43)));
    let pending = assertion::parse(&form(&fields), REALM, CALLBACK).unwrap();
    let reply = b"is_valid:true\r\nns:http://specs.openid.net/auth/2.0\r\n#200";
    assert_eq!(pending.confirm(reply).as_deref(), Ok(SYNTHETIC_ID));
}
