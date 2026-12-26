use std::sync::{Arc, Mutex, mpsc};

use godyssey_core::store::{Failure, platform::PlatformError};
use godyssey_desktop::{DesktopHost, steam_live::SteamTransport};
use serde_json::{Value, json};
use tauri::{
    WebviewWindow, WebviewWindowBuilder,
    ipc::{CallbackFn, InvokeBody},
    test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets},
    webview::InvokeRequest,
};
use tempfile::tempdir;

const LOCAL: &str = if cfg!(windows) {
    "http://tauri.localhost/"
} else {
    "tauri://localhost/"
};

type Window = WebviewWindow<MockRuntime>;

fn invoke(window: &Window, cmd: &str, origin: &str, body: InvokeBody) -> Result<Value, Value> {
    let request = InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: origin.parse().unwrap(),
        body,
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    };
    get_ipc_response(window, request).map(|body| body.deserialize().unwrap())
}

fn read(window: &Window, cmd: &str) -> Value {
    invoke(window, cmd, LOCAL, InvokeBody::Json(json!({}))).unwrap()
}

#[derive(Default)]
struct MemorySteamTransport {
    saved_key: Mutex<Option<String>>,
    deny: Mutex<bool>,
    invalid_owned: Mutex<bool>,
    fail_save: Mutex<bool>,
    wait_for_call: Mutex<Option<(mpsc::Sender<()>, mpsc::Receiver<()>)>>,
    empty: Mutex<bool>,
    calls: Mutex<Vec<&'static str>>,
}

impl SteamTransport for MemorySteamTransport {
    fn has_saved_key(&self) -> Result<bool, PlatformError> {
        Ok(self.saved_key.lock().unwrap().is_some())
    }

    fn read_saved_key(&self) -> Result<Option<String>, PlatformError> {
        Ok(self.saved_key.lock().unwrap().clone())
    }

    fn save_key(&self, api_key: &str) -> Result<(), PlatformError> {
        self.calls.lock().unwrap().push("save");
        if *self.fail_save.lock().unwrap() {
            return Err(PlatformError::Unavailable);
        }
        *self.saved_key.lock().unwrap() = Some(api_key.to_owned());
        Ok(())
    }

    fn clear_key(&self) -> Result<(), PlatformError> {
        *self.saved_key.lock().unwrap() = None;
        Ok(())
    }

    fn fetch_owned_games(
        &self,
        _api_key: &str,
        _steam_id: u64,
        single_app_id: Option<u32>,
    ) -> Result<String, Failure> {
        self.calls.lock().unwrap().push("fetch");
        if let Some((ready, resume)) = self.wait_for_call.lock().unwrap().take() {
            ready.send(()).unwrap();
            resume.recv_timeout(std::time::Duration::from_secs(8)).unwrap();
        }
        if *self.empty.lock().unwrap() {
            return Ok(json!({"response": {"game_count": 0}}).to_string());
        }
        if *self.deny.lock().unwrap() {
            return Err(Failure::Denied);
        }
        if *self.invalid_owned.lock().unwrap() {
            // 传输成功，条数却与明细不符，必须由预览核验拦截。
            return Ok(json!({"response": {"game_count": 1, "games": []}}).to_string());
        }
        let body = match single_app_id {
            Some(app_id) => json!({
                "response": {
                    "game_count": 1,
                    "games": [{
                        "appid": app_id,
                        "name": "Phantom Blade Synthetic",
                        "playtime_forever": 150
                    }]
                }
            }),
            None => json!({
                "response": {
                    "game_count": 2,
                    "games": [
                        { "appid": 4115450, "name": "Phantom Blade Synthetic", "playtime_forever": 150 },
                        { "appid": 990102, "name": "Silent Beacon", "playtime_forever": 0 }
                    ]
                }
            }),
        };
        Ok(serde_json::to_string(&body).unwrap())
    }

    fn fetch_player_achievements(
        &self,
        _api_key: &str,
        steam_id: u64,
        app_id: u32,
    ) -> Result<Option<String>, Failure> {
        let body = json!({
            "playerstats": {
                "steamID": steam_id.to_string(),
                "appid": app_id,
                "success": true,
                "achievements": [
                    { "apiname": "FIRST_STEP", "achieved": 1, "unlocktime": 1773558000 },
                    { "apiname": "LEGACY_ZERO", "achieved": 1, "unlocktime": 0 }
                ]
            }
        });
        Ok(Some(serde_json::to_string(&body).unwrap()))
    }
}

fn setup_with_mock_steam() -> (
    DesktopHost,
    tauri::App<tauri::test::MockRuntime>,
    Window,
    Arc<MemorySteamTransport>,
) {
    let mut host = DesktopHost::new().unwrap();
    let transport = Arc::new(MemorySteamTransport::default());
    host.set_steam_transport(transport.clone());
    let app = host
        .install(mock_builder())
        .build(mock_context(noop_assets()))
        .unwrap();
    let window = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    (host, app, window, transport)
}

fn live_request() -> Value {
    json!({
        "kind": "steamOfficialLive",
        "steamId": "76561198000000042",
        "apiKey": "ab".repeat(16),
        "rememberKey": true,
        "scope": { "mode": "singleOwned", "appId": 4115450 }
    })
}

#[test]
fn browser_is_opt_in_and_only_accepts_fixed_requests() {
    let root = tempdir().unwrap();
    let target = root.path().join("empty");
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(&target, "local").unwrap();
    for (cmd, data, code) in [
        ("platform_open", json!({"target": "psnAccount"}), "forbidden"),
        ("platform_open", json!({"target": "https://example.org/"}), "invalidInput"),
        ("platform_open", json!({"target": "steamReplay", "url": "file:///C:/tmp"}), "invalidInput"),
        ("platform_steam_login", json!({"jobId": "9".repeat(64)}), "forbidden"),
        ("platform_steam_login", json!({"jobId": "2".repeat(64), "state": "x"}), "invalidInput"),
        ("platform_task", json!({"action": "status", "jobId": "x"}), "invalidInput"),
        ("platform_discard", json!({"previewToken": "x"}), "invalidInput"),
    ] {
        let error = invoke(&main, cmd, LOCAL, InvokeBody::Json(data)).unwrap_err();
        assert_eq!(error["code"], code);
    }
    assert!(!target.exists());
    assert!(transport.calls.lock().unwrap().is_empty());
}

#[test]
fn cancelling_a_live_fetch_blocks_late_staging_and_key_storage() {
    for fail_after_cancel in [false, true] {
        cancel_during_fetch(fail_after_cancel);
    }
}

fn cancel_during_fetch(fail_after_cancel: bool) {
    use std::time::Duration;
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let (ready, started) = mpsc::channel();
    let (resume, wait) = mpsc::channel();
    *transport.wait_for_call.lock().unwrap() = Some((ready, wait));
    let id = "e".repeat(64);
    let mut req = live_request();
    req["jobId"] = json!(id);
    let window = main.clone();
    let worker = std::thread::spawn(move || invoke(&window, "platform_preview", LOCAL, InvokeBody::Json(req)));
    started.recv_timeout(Duration::from_secs(8)).unwrap();
    let task = |action| invoke(&main, "platform_task", LOCAL,
        InvokeBody::Json(json!({"action": action, "jobId": id}))).unwrap();
    assert_eq!(task("status")["state"], "library");
    assert_eq!(invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(live_request()))
        .unwrap_err()["code"], "taskBusy");
    assert_eq!(task("cancel")["cancelled"], true);
    *transport.deny.lock().unwrap() = fail_after_cancel;
    resume.send(()).unwrap();
    assert_eq!(worker.join().unwrap().unwrap_err(), json!({"code":"remoteFailed","reason":"cancelled"}));
    assert_eq!(task("status")["state"], "idle");
    assert_eq!(read(&main, "platform_status")["hasStagedPreview"], false);
    assert_eq!(*transport.calls.lock().unwrap(), ["fetch"]);
    assert!(transport.read_saved_key().unwrap().is_none());
}

#[test]
fn wrap_up_only_reopens_privately_without_fake_months_and_retains_revisions() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let ingest = |revision: u32, hours: &str| {
        let input = json!({"kind":"psnWrapUp","annual":[{
            "year": 2025, "viewedOn": "2025-12-20", "revision": revision,
            "duration": {"value":hours, "unit":"hours"},
            "frequentTitles": ["本机合成年度卡"], "trophyMilestones":[{"kind":"all","count":0}]
        }]});
        let version = read(&main, "manual_list")["version"].clone();
        let preview = invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(input))?;
        assert_eq!(preview["summary"]["totalSourceGames"], 0);
        assert_eq!(preview["summary"]["unchanged"], false);
        let token = preview["previewToken"].clone();
        invoke(&main, "platform_apply", LOCAL, InvokeBody::Json(json!({
            "previewToken":token, "expectedManualVersion":version
        })))
    };
    ingest(1,"0").unwrap();
    ingest(2,"71.0").unwrap();
    assert_eq!(ingest(2,"72").unwrap_err()["code"], "conflictingHistory");
    host.unbind();
    host.configure_manual(root.path(), "local").unwrap();
    let list = read(&main, "manual_list");
    assert_eq!(list["entries"], json!([]));
    let library = read(&main, "read_library");
    let cards = library["psnCards"].as_array().unwrap();
    assert_eq!(cards.len(), 2);
    assert_eq!(cards[0]["sourceId"], "psn-local-1");
    assert_eq!(cards[0]["duration"]["value"], "71.0");
    assert_eq!(cards[0]["trophyMilestones"][0]["count"], 0);
    assert_eq!(cards[1]["duration"]["value"], "0");
    assert_eq!(library["snapshot"]["sources"][0]["games"], json!([]));
    assert_eq!(library["snapshot"]["windows"], json!({}));
    assert!(!library["snapshot"].to_string().contains("本机合成年度卡"));
    assert!(!read(&main, "read_demo").to_string().contains("本机合成年度卡"));
    assert!(transport.calls.lock().unwrap().is_empty());
}

#[test]
fn switch_estimates_remain_local_and_do_not_create_playtime_or_a_game() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let submit = |text: &str, apply: bool| {
        let input = json!({"kind":"nintendoActivity","titles":[{
            "title":"私有合成约数", "device":"Switch 2", "displayPlaytimeText":text
        }]});
        let version = read(&main, "manual_list")["version"].clone();
        let preview = invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(input)).unwrap();
        assert_eq!(preview["summary"]["totalSourceGames"], 0);
        assert_eq!(preview["summary"]["unchanged"], false);
        assert!(preview["notes"].to_string().contains(text));
        let token = preview["previewToken"].clone();
        if apply {
            invoke(&main, "platform_apply", LOCAL, InvokeBody::Json(json!({
                "previewToken":token, "expectedManualVersion":version
            }))).unwrap();
        } else {
            invoke(&main, "platform_discard", LOCAL, InvokeBody::Json(json!({"previewToken":token}))).unwrap();
        }
    };
    submit("至少 50 小时", true);
    submit("至少 55 小时", false);
    assert_eq!(read(&main, "read_library")["switchCards"][0]["displayPlaytimeText"], "至少 50 小时");
    submit("至少 60 小时", true);
    host.unbind();
    assert!(read(&main, "read_library").get("switchCards").is_none());
    host.configure_manual(root.path(), "local").unwrap();
    // 与正式入口顺序相同。切换档案后用 manual_list 首次打开本机档案并发布缓存。
    assert_eq!(read(&main, "manual_list")["entries"], json!([]));
    let library = read(&main, "read_library");
    assert_eq!(library["switchCards"], json!([{
        "sourceId":"nintendo-local-1", "title":"私有合成约数", "device":"Switch 2",
        "displayPlaytimeText":"至少 60 小时"
    }]));
    assert_eq!(library["snapshot"]["windows"], json!({}));
    assert_eq!(library["snapshot"]["sources"][0]["games"], json!([]));
    assert!(!library["snapshot"].to_string().contains("私有合成约数"));
    assert!(!read(&main, "read_demo").to_string().contains("私有合成约数"));
    assert!(transport.calls.lock().unwrap().is_empty());
}

#[test]
fn preview_separates_day_only_achievements_from_undated_career_counts() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let input = json!({"kind":"xboxStructured","titles":[{
        "title":"日与时分","achievements":[
            {"id":"甲", "unlockedOn":"2024-03-11"},
            {"id":"乙", "timeUnlocked":null},
            {"id":"丙", "timeUnlocked":"2024-04-02T08:15:00+08:00"}
        ]
    }]});
    let preview = invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(input)).unwrap();
    for counts in [&preview["summary"], &preview["games"][0]] {
        assert_eq!(counts["datedUnlocks"], 1);
        assert_eq!(counts["undatedUnlocks"], 2);
        assert_eq!(counts["dayOnlyUnlocks"], 1);
    }
    assert!(transport.calls.lock().unwrap().is_empty());
}

#[test]
fn empty_results_do_not_replace_the_previous_key() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    *transport.empty.lock().unwrap() = true;
    *transport.saved_key.lock().unwrap() = Some("1".repeat(32));
    let mut input = live_request();
    input["scope"] = json!({"mode": "fullLibrary", "includeAchievements":false});
    let response = invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(input)).unwrap();
    assert_eq!(response["rememberedKey"], false);
    assert_eq!(transport.read_saved_key().unwrap(), Some("1".repeat(32)));
}

#[test]
fn discarded_and_replaced_previews_are_invalid_and_account_is_checked_before_contacts() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let version = read(&main, "manual_list")["version"].clone();
    let request = |command, payload| invoke(&main, command, LOCAL, InvokeBody::Json(payload));
    let apply = |preview: &Value| request("platform_apply", json!({
        "previewToken": preview["previewToken"], "expectedManualVersion": version
    }));
    let drop_preview = |preview: &Value| request("platform_discard", json!({
        "previewToken": preview["previewToken"]
    })).unwrap();
    let first = request("platform_preview", live_request()).unwrap();
    assert_eq!(first["rememberedKey"], true);
    assert_eq!(drop_preview(&first), true);
    assert_eq!(read(&main, "platform_status")["hasStagedPreview"], false);
    let second = request("platform_preview", live_request()).unwrap();
    assert_ne!(first["previewToken"], second["previewToken"]);
    assert_eq!(drop_preview(&first), false);
    assert_eq!(apply(&first).unwrap_err()["code"], "stalePreview");
    apply(&second).unwrap();
    assert_eq!(read(&main, "platform_status")["hasStagedPreview"], false);
    host.unbind();
    host.configure_manual(root.path(), "local").unwrap();
    transport.calls.lock().unwrap().clear();
    let mut other = live_request();
    other["steamId"] = json!("76561198000000043");
    other.as_object_mut().unwrap().remove("apiKey");
    // 即使请求中没有 Key，先后顺序也必须是账号归属、凭据再网络。
    assert_eq!(request("platform_preview", other).unwrap_err()["code"], "accountMismatch");
    assert!(transport.calls.lock().unwrap().is_empty());
    let report = read(&main, "read_library").to_string();
    assert!(!report.contains("76561198000000042") && !report.contains("steam-account-v1"));
    assert!(request("platform_preview", live_request()).is_ok());
}

#[test]
fn live_key_replacement_waits_for_fetch_and_validated_preview() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let old = "1".repeat(32);
    *transport.saved_key.lock().unwrap() = Some(old.clone());
    let preview = |body| invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(body));

    *transport.deny.lock().unwrap() = true;
    assert_eq!(preview(live_request()).unwrap_err()["code"], "remoteFailed");
    assert_eq!(transport.read_saved_key().unwrap().as_ref(), Some(&old));
    *transport.deny.lock().unwrap() = false;
    *transport.invalid_owned.lock().unwrap() = true;
    assert_eq!(
        preview(live_request()).unwrap_err(),
        json!({"code": "invalidInput", "field": "gameCount"})
    );
    assert_eq!(transport.read_saved_key().unwrap().as_ref(), Some(&old));
    assert_eq!(*transport.calls.lock().unwrap(), ["fetch", "fetch"]);
    let status = read(&main, "platform_status");
    assert!(status["steamKeySaved"].is_null());
    assert_eq!(status["hasStagedPreview"], false);

    *transport.invalid_owned.lock().unwrap() = false;
    let result = preview(live_request()).unwrap();
    assert_eq!(*transport.calls.lock().unwrap(), ["fetch", "fetch", "fetch", "save"]);
    let normalized = "AB".repeat(16);
    assert_eq!(transport.read_saved_key().unwrap().as_ref(), Some(&normalized));
    assert!(!result.to_string().to_ascii_uppercase().contains(&normalized));
    let status = read(&main, "platform_status");
    assert_eq!(status["steamKeySaved"], true);
    assert_eq!(status["hasStagedPreview"], true);

    // 复用已存值不应再写一次，即使表单保留了记住选项。
    transport.calls.lock().unwrap().clear();
    let mut saved = live_request();
    saved.as_object_mut().unwrap().remove("apiKey");
    saved["useSavedKey"] = json!(true);
    preview(saved).unwrap();
    assert_eq!(*transport.calls.lock().unwrap(), ["fetch"]);
}

#[test]
fn failed_live_save_blocks_apply_until_a_successful_new_preview() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let version = read(&main, "manual_list")["version"].clone();
    let preview = |body| invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(body));
    let apply = |ticket: &Value| {
        invoke(
            &main,
            "platform_apply",
            LOCAL,
            InvokeBody::Json(json!({
                "previewToken": ticket["previewToken"], "expectedManualVersion": version
            })),
        )
    };
    let mut once = live_request();
    once["rememberKey"] = json!(false);
    let earlier = preview(once.clone()).unwrap();
    assert_eq!(*transport.calls.lock().unwrap(), ["fetch"]);
    *transport.fail_save.lock().unwrap() = true;
    assert_eq!(preview(live_request()).unwrap_err(), json!({"code": "unavailable"}));
    assert_eq!(*transport.calls.lock().unwrap(), ["fetch", "fetch", "save"]);
    assert!(transport.read_saved_key().unwrap().is_none());
    let status = read(&main, "platform_status");
    assert!(status["steamKeySaved"].is_null());
    assert_eq!(status["hasStagedPreview"], false);
    assert_eq!(apply(&earlier).unwrap_err()["code"], "stalePreview");
    assert!(read(&main, "read_library")["snapshot"].is_null());

    let retry = preview(once).unwrap();
    assert_eq!(apply(&retry).unwrap()["sources"][0]["platform"], "steam");
    assert_eq!(apply(&retry).unwrap_err()["code"], "stalePreview");
    assert!(transport.read_saved_key().unwrap().is_none());
}

#[test]
fn failed_publication_discards_the_preview_and_reloads_the_committed_revision() {
    let root = tempdir().unwrap();
    let (mut host, _app, main, _transport) = setup_with_mock_steam();
    host.configure_manual(root.path(), "local").unwrap();
    let preview = |minutes| {
        invoke(
            &main,
            "platform_preview",
            LOCAL,
            InvokeBody::Json(json!({
                "kind": "xboxStructured",
                "titles": [{ "scid": "scid-1", "title": "Driftwood Signal", "minutesPlayed": minutes }]
            })),
        )
    };
    let apply = |ticket: &Value, version: &Value| {
        invoke(
            &main,
            "platform_apply",
            LOCAL,
            InvokeBody::Json(json!({
                "previewToken": ticket["previewToken"], "expectedManualVersion": version
            })),
        )
    };
    let initial = read(&main, "manual_list");
    let first = apply(&preview(60).unwrap(), &initial["version"]).unwrap();
    let version = &first["list"]["version"];
    let ticket = preview(90).unwrap();
    // 版本冲突发生在写入前，仍能使用原来的票据和正确版本。
    assert_eq!(apply(&ticket, &initial["version"]).unwrap_err()["code"], "versionConflict");
    assert_eq!(read(&main, "platform_status")["hasStagedPreview"], true);
    assert_eq!(read(&main, "read_library")["status"]["state"], "ready");

    // 旧版 JSON 已匹配。只阻塞第二次 SQLite 提交后的 JSON 替换。
    let blocked = root.path().join("profiles/p-local/.library_snapshot.tmp");
    std::fs::create_dir(&blocked).unwrap();
    assert_eq!(apply(&ticket, version), Err(json!({"code": "unavailable"})));
    let report = read(&main, "read_library");
    assert_eq!(report["status"]["state"], "unavailable");
    assert!(report["snapshot"].is_null());
    assert_eq!(read(&main, "platform_status")["hasStagedPreview"], false);
    assert_eq!(apply(&ticket, version).unwrap_err()["code"], "stalePreview");

    // 阻塞未解除时不能把旧确认版当成当前基线，也不能让下一次重试卡在旧句柄。
    assert_eq!(
        invoke(&main, "manual_list", LOCAL, InvokeBody::Json(json!({}))),
        Err(json!({"code": "unavailable"}))
    );
    assert_eq!(preview(120), Err(json!({"code": "unavailable"})));
    assert!(read(&main, "read_library")["snapshot"].is_null());
    {
        let profile = godyssey_core::store::ProfileStore::open(root.path(), "local").unwrap();
        let revisions = profile.revisions().unwrap();
        assert_eq!((revisions.committed, revisions.published), (2, 1));
    }
    std::fs::remove_dir(blocked).unwrap();
    let refreshed = read(&main, "manual_list");
    assert_ne!(refreshed["version"], *version);
    let report = read(&main, "read_library");
    assert_eq!(report["status"]["state"], "ready");
    assert_eq!(report["snapshot"]["sources"][0]["games"][0]["lifetimeSeconds"], 5400);
    assert_eq!(apply(&ticket, &refreshed["version"]).unwrap_err()["code"], "stalePreview");
    host.unbind();
    let profile = godyssey_core::store::ProfileStore::open(root.path(), "local").unwrap();
    let revisions = profile.revisions().unwrap();
    assert_eq!((revisions.committed, revisions.published), (2, 2));
}

#[test]
fn platform_commands_enforce_main_window_bundled_origin_and_forbid_path_or_secret_fields() {
    let root = tempdir().unwrap();
    let target = root.path().join("isolated");
    let (mut host, app, main, _transport) = setup_with_mock_steam();
    host.configure_manual(&target, "local").unwrap();
    let other = WebviewWindowBuilder::new(&app, "other", Default::default())
        .build()
        .unwrap();

    for (cmd, body) in [
        ("platform_status", json!({})),
        ("platform_open", json!({ "target": "psnExport" })),
        ("platform_steam_login", json!({ "jobId": "b".repeat(64) })),
        ("platform_task", json!({ "action": "status", "jobId": "a".repeat(64) })),
        ("platform_discard", json!({ "previewToken": "a".repeat(64) })),
        ("platform_steam_key", json!({ "action": "status" })),
        (
            "platform_preview",
            json!({
                "kind": "xboxStructured",
                "titles": [{ "scid": "scid-1", "title": "Driftwood Signal", "minutesPlayed": 60 }]
            }),
        ),
        (
            "platform_apply",
            json!({
                "previewToken": "a".repeat(64),
                "expectedManualVersion": "b".repeat(64)
            }),
        ),
    ] {
        assert_eq!(
            invoke(&other, cmd, LOCAL, InvokeBody::Json(body.clone()))
                .unwrap_err()["code"],
            "forbidden"
        );
        assert!(
            invoke(
                &main,
                cmd,
                "http://localhost:5173/",
                InvokeBody::Json(body.clone())
            )
            .is_err()
        );
        main.navigate("http://tauri.localhost/index.html?x=1".parse().unwrap())
            .unwrap();
        assert_eq!(
            invoke(&main, cmd, LOCAL, InvokeBody::Json(body.clone()))
                .unwrap_err()["code"],
            "forbidden"
        );
        main.navigate(LOCAL.parse().unwrap()).unwrap();
    }

    // 平台预览与状态不会在未打开档案时提前建库（platform_status 保持惰性）
    let status = read(&main, "platform_status");
    assert_eq!(status["sources"], json!([]));
    assert!(!target.exists());

    // 禁止路径、Cookie、PSN 财务表及 Nintendo 成就字段
    for bad in [
        json!({
            "kind": "psnGameplay",
            "path": "C:/private/export.xlsx",
            "rows": [{ "title": "Glass Harbor", "playedAt": "2026-08-01", "durationSeconds": 600 }]
        }),
        json!({
            "kind": "psnGameplay",
            "Transaction Detail": [],
            "rows": [{ "title": "Glass Harbor", "playedAt": "2026-08-01", "durationSeconds": 600 }]
        }),
        json!({
            "kind": "nintendoActivity",
            "titles": [{ "title": "Clockwork Orchard", "activeDates": ["2026-08-01"], "unlocks": [] }]
        }),
    ] {
        assert_eq!(
            invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(bad))
                .unwrap_err()["code"],
            "forbiddenField"
        );
    }
}

#[test]
fn end_to_end_four_platforms_preview_commit_key_vault_and_manual_overlap_via_ipc() {
    let root = tempdir().unwrap();
    let target = root.path().join("isolated");
    let (mut host, _app, main, transport) = setup_with_mock_steam();
    host.configure_manual(&target, "local").unwrap();

    // 1. 先创建一条同名手填记录（用于验证平台预览与入库后的重叠核对）
    let list0 = read(&main, "manual_list");
    let list1 = invoke(
        &main,
        "manual_apply",
        LOCAL,
        InvokeBody::Json(json!({
            "requestId": "manual-1",
            "expectedVersion": list0["version"],
            "action": "create",
            "entry": {
                "title": "Phantom Blade Synthetic",
                "device": "PC",
                "source": "Steam",
                "minutes": 60,
                "precision": "month",
                "date": "2026-08"
            }
        })),
    )
    .unwrap();
    let mut manual_ver = list1["version"].as_str().unwrap().to_owned();

    // 2. Steam 官方 Key 保管：保存合法 32 位 Hex，不回显密钥，只返回布尔状态
    assert_eq!(
        invoke(
            &main,
            "platform_steam_key",
            LOCAL,
            InvokeBody::Json(json!({ "action": "save", "apiKey": "not-32-hex" }))
        )
        .unwrap_err()["code"],
        "invalidInput"
    );
    let key_hex = "0123456789ABCDEF0123456789ABCDEF";
    let key_saved = invoke(
        &main,
        "platform_steam_key",
        LOCAL,
        InvokeBody::Json(json!({ "action": "save", "apiKey": key_hex })),
    )
    .unwrap();
    assert_eq!(key_saved, json!({ "steamKeySaved": true }));
    assert!(!key_saved.to_string().contains(key_hex));

    // 3. Steam 单作官方 API 预览（使用已存 Key，单 AppID 4115450）-> 此时未写盘，read_library 仍无平台快照
    let steam_preview = invoke(
        &main,
        "platform_preview",
        LOCAL,
        InvokeBody::Json(json!({
            "kind": "steamOfficialLive",
            "steamId": "76561198000000042",
            "useSavedKey": true,
            "scope": { "mode": "singleWithAchievements", "appId": 4115450 }
        })),
    )
    .unwrap();
    assert_eq!(steam_preview["platform"], "steam");
    assert_eq!(steam_preview["summary"]["newGames"], 1);
    assert_eq!(steam_preview["summary"]["manualOverlaps"], 1);
    assert!(read(&main, "read_library")["snapshot"].is_null());

    // 确认入库 Steam 官方单作
    let applied_steam = invoke(
        &main,
        "platform_apply",
        LOCAL,
        InvokeBody::Json(json!({
            "previewToken": steam_preview["previewToken"],
            "expectedManualVersion": manual_ver
        })),
    )
    .unwrap();
    assert_eq!(applied_steam["sources"].as_array().unwrap().len(), 1);
    assert_eq!(applied_steam["list"]["entries"][0]["counting"], "review");
    manual_ver = applied_steam["list"]["version"].as_str().unwrap().to_owned();

    // 同一预览令牌不可重放
    assert_eq!(
        invoke(
            &main,
            "platform_apply",
            LOCAL,
            InvokeBody::Json(json!({
                "previewToken": steam_preview["previewToken"],
                "expectedManualVersion": manual_ver
            }))
        )
        .unwrap_err()["code"],
        "stalePreview"
    );

    // 4. 继续接入 Steam Replay（免 Key 补充占比）+ PSN + Xbox + Nintendo
    for payload in [
        json!({
            "kind": "steamReplay",
            "year": 2026,
            "decemberPartial": true,
            "cutoffDate": "2026-12-14",
            "monthlyShares": [
                { "month": "2026-08", "fraction": 0.6 },
                { "month": "2026-12", "fraction": 0.4 }
            ]
        }),
        json!({
            "kind": "psnGameplay",
            "ignoredSheets": ["Transaction Detail", "Stars"],
            "rows": [
                { "title": "Glass Harbor", "playedAt": "2026-08-19T20:00:00+08:00", "durationSeconds": 5400 }
            ]
        }),
        json!({
            "kind": "xboxStructured",
            "titles": [
                {
                    "scid": "00000000-0000-4000-a000-000000000401",
                    "title": "Driftwood Signal",
                    "device": "Xbox Series X",
                    "minutesPlayed": 240,
                    "achievements": [
                        { "id": "ach-1", "timeUnlocked": "2026-08-21T10:00:00Z" },
                        { "id": "ach-360", "timeUnlocked": null }
                    ]
                }
            ]
        }),
        json!({
            "kind": "nintendoActivity",
            "titles": [
                {
                    "titleId": "0100999000001000",
                    "title": "Clockwork Orchard",
                    "device": "Switch 2",
                    "cumulativeMinutes": 180,
                    "daily": [{ "date": "2026-09-05", "minutes": 45 }]
                }
            ]
        }),
    ] {
        let prev = invoke(&main, "platform_preview", LOCAL, InvokeBody::Json(payload)).unwrap();
        let res = invoke(
            &main,
            "platform_apply",
            LOCAL,
            InvokeBody::Json(json!({
                "previewToken": prev["previewToken"],
                "expectedManualVersion": manual_ver
            })),
        )
        .unwrap();
        manual_ver = res["list"]["version"].as_str().unwrap().to_owned();
    }

    // 5. 核对最终 read_library 快照与 platform_status：4 大平台全部就绪且持久化到 SQLite
    let lib = read(&main, "read_library");
    assert_eq!(lib["status"]["state"], "ready");
    let sources = lib["snapshot"]["sources"].as_array().unwrap();
    assert_eq!(sources.len(), 4);
    let hub = read(&main, "platform_status");
    assert_eq!(hub["sources"].as_array().unwrap().len(), 4);

    // 模拟远端 403 拒绝时不会破坏已确认的四平台快照
    *transport.deny.lock().unwrap() = true;
    assert_eq!(
        invoke(
            &main,
            "platform_preview",
            LOCAL,
            InvokeBody::Json(json!({
                "kind": "steamOfficialLive",
                "steamId": "76561198000000042",
                "useSavedKey": true,
                "scope": { "mode": "singleOwned", "appId": 4115450 }
            }))
        )
        .unwrap_err()["code"],
        "remoteFailed"
    );
    assert_eq!(
        read(&main, "read_library")["snapshot"]["sources"]
            .as_array()
            .unwrap()
            .len(),
        4
    );

    // 清除已存 Key 后再次要求 useSavedKey 返回 missingApiKey
    let cleared = invoke(
        &main,
        "platform_steam_key",
        LOCAL,
        InvokeBody::Json(json!({ "action": "clear" })),
    )
    .unwrap();
    assert_eq!(cleared, json!({ "steamKeySaved": false }));
    assert_eq!(
        invoke(
            &main,
            "platform_preview",
            LOCAL,
            InvokeBody::Json(json!({
                "kind": "steamOfficialLive",
                "steamId": "76561198000000042",
                "useSavedKey": true,
                "scope": { "mode": "singleOwned", "appId": 4115450 }
            }))
        )
        .unwrap_err()["code"],
        "missingApiKey"
    );

    // 重启绑定后四平台数据完整恢复，合成演示不受污染
    host.configure_manual(&target, "local").unwrap();
    let _ = read(&main, "manual_list");
    assert_eq!(
        read(&main, "read_library")["snapshot"]["sources"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
    assert_eq!(read(&main, "read_demo")["mode"], "synthetic");
}
