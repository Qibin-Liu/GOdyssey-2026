use super::*;
use serde_json::json;

#[test]
fn action_names_are_the_only_way_to_choose_a_destination() {
    let fixed = [
        ("steamReplay", "store.steampowered.com"), ("steamKey", "steamcommunity.com"),
        ("steamIdHelp", "help.steampowered.com"), ("psnAccount", "www.playstation.com"),
        ("psnExport", "www.playstation.com"), ("psnWrap", "wrapup.playstation.com"),
        ("xboxAccount", "www.xbox.com"), ("xboxStats", "www.xbox.com"),
        ("xboxPrivacy", "account.microsoft.com"), ("nintendoAccount", "accounts.nintendo.com"),
        ("xboxPlayHistory", "news.xbox.com"),
        ("nintendoActivity", "en-americas-support.nintendo.com"),
        ("nintendoActivityJp", "www.nintendo.com"),
    ];
    for (target, host) in fixed {
        let req: OpenRequest = serde_json::from_value(json!({ "target": target })).unwrap();
        let url = tauri::Url::parse(req.target.url()).unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some(host));
        assert!(url.username().is_empty() && url.password().is_none());
        assert!(url.query().is_none() && url.fragment().is_none() && url.port().is_none());
    }
    for input in [
        json!({"target":"https://steamcommunity.com/"}), json!({"target":"file://tmp"}),
        json!({"target":"steamKey","url":"https://example.org/"}), json!({"target":"other"}),
        json!({"target":"nintendoActivity","region":"hk"}),
        json!({"target":"xboxPlayHistory","path":"/profile"}),
    ] {
        assert!(serde_json::from_value::<OpenRequest>(input).is_err());
    }
    let mut runtime = AccessRuntime::default();
    assert_eq!(runtime.require_browser(), Err(PlatformError::Forbidden));
    runtime.enable();
    assert!(runtime.require_browser().is_ok());
}

#[test]
fn player_help_actions_reach_the_intended_product_and_region() {
    let cases = [
        ("psnAccount", "/zh-hant-hk/your-account-for-playstation/"),
        ("psnExport", "/zh-hant-hk/support/account/data-request/"),
        ("xboxAccount", "/zh-hk/live"),
        ("xboxStats", "/zh-HK/apps/xbox-app-on-pc"),
        ("xboxPlayHistory", "/en-us/2025/08/28/xbox-august-update-cross-device-play-history-controller-updates/"),
        ("nintendoActivity", "/app/answers/detail/a_id/68647/p/1122"),
        ("nintendoActivityJp", "/jp/mynintendo/app/index.html"),
    ];
    for (target, path) in cases {
        let req: OpenRequest = serde_json::from_value(json!({ "target": target })).unwrap();
        let url = tauri::Url::parse(req.target.url()).unwrap();
        assert_eq!(url.path(), path, "{target}");
    }
}

#[test]
fn progress_is_private_cancel_rejects_late_completion() {
    let runtime = AccessRuntime::default();
    for id in ["", "42", &"f".repeat(63), &"X".repeat(64), &"A".repeat(64)] {
        assert!(runtime.start(id.to_owned(), Phase::Login).is_err());
    }
    let id = "a".repeat(64);
    let other = "b".repeat(64);
    let job = runtime.start(id.clone(), Phase::Library).unwrap();
    assert_eq!(runtime.start(other.clone(), Phase::Login).err(), Some(PlatformError::TaskBusy));
    assert!(job.progress(12, 39));
    assert_eq!(runtime.task(&other, Action::Cancel).unwrap().state, Phase::Idle);
    let status = runtime.task(&id, Action::Status).unwrap();
    assert_eq!(serde_json::to_value(status).unwrap(),
        json!({"state":"achievements","done":12,"total":39,"cancelled":false}));
    assert!(runtime.task(&id, Action::Cancel).unwrap().cancelled);
    assert!(!job.progress(13, 39));
    assert_eq!(job.finish(), Err(cancelled()));
    drop(job);
    assert_eq!(runtime.task(&id, Action::Status).unwrap().state, Phase::Idle);
}

#[test]
fn switching_profiles_cancels_and_old_jobs_cannot_clear_newer_work() {
    let runtime = AccessRuntime::default();
    let id = "a".repeat(64);
    let old = runtime.start(id.clone(), Phase::Login).unwrap();
    runtime.stop();
    assert_eq!(old.finish(), Err(cancelled()));
    let current = runtime.start(id.clone(), Phase::Login).unwrap();
    drop(old);
    assert_eq!(runtime.task(&id, Action::Status).unwrap().state, Phase::Login);
    current.finish().unwrap();
    let result = runtime.task(&id, Action::Cancel).unwrap();
    assert_eq!(result.state, Phase::Finishing);
    assert!(!result.cancelled);
    drop(current);
    assert_eq!(runtime.task(&id, Action::Status).unwrap().state, Phase::Idle);
}
