//! 全程使用 Tauri 模拟运行时和临时档案，无 WebView2 窗口、平台凭据或网络请求。
mod fixtures;
mod manual;

use std::fs;

use godyssey_core::{
    CheckedV2, Mode, build_v2, validate_v2,
    store::{Failure, ProfileStore, StoreError},
};
use godyssey_desktop::DesktopHost;
use serde_json::{Value, json};
use tauri::{
    App, WebviewWindow, WebviewWindowBuilder,
    ipc::{CallbackFn, InvokeBody},
    test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets},
    webview::InvokeRequest,
};
use tempfile::tempdir;

const DEMO: &[u8] = include_bytes!("../../../docs/contracts/annual.synthetic.json");
const TWO_MONTHS: &[u8] = include_bytes!("../../../docs/contracts/example.synthetic.json");
const LOCAL: &str = if cfg!(windows) { "http://tauri.localhost/" } else { "tauri://localhost/" };
const ALIAS: &str = "private-profile";
const CURSOR: &[u8] = b"private-cursor";

type Window = WebviewWindow<MockRuntime>;

fn setup() -> (DesktopHost, App<MockRuntime>, Window) {
    setup_with(DesktopHost::new().unwrap())
}

fn setup_with(host: DesktopHost) -> (DesktopHost, App<MockRuntime>, Window) {
    let app = host.install(mock_builder()).build(mock_context(noop_assets())).unwrap();
    let window = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    (host, app, window)
}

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

fn personal_fixture() -> CheckedV2 {
    // 仅用合成数据覆盖个人模式下的分支，测试目录由 tempfile 自动清理。
    let snapshot = validate_v2(TWO_MONTHS, Mode::Synthetic).unwrap();
    let mut view = snapshot.view().clone();
    view.mode = Mode::Personal;
    for window in view.windows.values_mut() {
        window.origin = "user-import".into();
    }
    build_v2(&view, "2026-10-01T00:05:00Z".parse().unwrap()).unwrap()
}

fn seed(host: &mut DesktopHost, source: &str) {
    let at = "2026-10-01T00:05:00Z".parse().unwrap();
    let input = personal_fixture();
    let store = host.profile_mut().unwrap();
    let mut refresh = store.begin(at).unwrap();
    refresh.accept(&input, source, Some(CURSOR)).unwrap();
    store.commit(refresh).unwrap();
}

fn commit_sources(host: &mut DesktopHost, fixture: &CheckedV2, timeout: Option<&str>) {
    let store = host.profile_mut().unwrap();
    let mut refresh = store.begin(fixture.generated_at().parse().unwrap()).unwrap();
    for source in fixture.view().sources.iter().rev() {
        if timeout == Some(source.id.as_str()) {
            refresh.failed(&source.id, Failure::Timeout).unwrap();
        } else {
            refresh.accept(fixture, &source.id, Some(CURSOR)).unwrap();
        }
    }
    store.commit(refresh).unwrap();
    host.reload().unwrap();
}

#[test]
fn demo_matches_contract_and_never_fills_an_empty_profile() {
    let (mut host, _app, window) = setup();
    let demo: Value = serde_json::from_slice(DEMO).unwrap();
    assert_eq!(read(&window, "read_demo"), demo);
    assert_eq!(read(&window, "read_library"), json!({
        "status": { "state": "unbound", "backup": null, "failures": [] },
        "snapshot": null
    }));
    let root = tempdir().unwrap();
    host.bind(root.path(), ALIAS).unwrap();
    assert_eq!(read(&window, "read_library"), json!({
        "status": { "state": "empty", "backup": "empty", "failures": [] },
        "snapshot": null
    }));
    assert_eq!(read(&window, "read_demo"), demo);
}

#[test]
fn annual_and_exhibition_hosts_keep_their_own_calendar_and_totals() {
    let (_, _annual_app, annual) = setup();
    let (_, _show_app, show) = setup_with(DesktopHost::exhibition().unwrap());
    for (window, minutes) in [
        (
            &annual,
            &[2837, 1666, 4283, 1932, 3273, 1341, 3567, 5160, 2460, 3825, 3088, 2208][..],
        ),
        (&show, &[86 * 60, 41 * 60][..]),
    ] {
        let response = read(window, "read_demo");
        let bytes = serde_json::to_vec(&response).unwrap();
        let demo = validate_v2(&bytes, Mode::Synthetic).unwrap();
        let mut months = std::collections::BTreeMap::new();
        for source in &demo.view().sources {
            for game in &source.games {
                for play in game.play.iter().flatten() {
                    if let Some(seconds) = play.seconds {
                        let span = &demo.view().windows[&play.window];
                        assert_eq!(span.grain, godyssey_core::Grain::Month);
                        *months.entry(&span.from).or_insert(0_u64) += seconds;
                    }
                }
            }
        }
        assert_eq!(
            months.into_values().collect::<Vec<_>>(),
            minutes.iter().map(|m| m * 60_u64).collect::<Vec<_>>()
        );
        assert!(read(window, "read_library")["snapshot"].is_null());
    }
}

#[test]
fn both_months_survive_a_full_sqlite_publication_restart_and_cached_read() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    let fixture = personal_fixture();
    commit_sources(&mut host, &fixture, None);
    let expected = serde_json::to_value(&fixture).unwrap();
    assert_eq!(read(&window, "read_library")["snapshot"], expected);
    let current = root.path().join("profiles")
        .join(format!("p-{ALIAS}")).join("library_snapshot.json");
    fs::write(&current, b"invalid").unwrap();
    // 页面读取缓存，不能隐式改写文件。宿主重新打开档案时才执行补发。
    assert_eq!(read(&window, "read_library")["snapshot"], expected);
    assert_eq!(fs::read(&current).unwrap(), b"invalid");
    host.unbind();
    host.bind(root.path(), ALIAS).unwrap();
    assert_eq!(read(&window, "read_library")["snapshot"], expected);
    assert_eq!(serde_json::from_slice::<Value>(&fs::read(current).unwrap()).unwrap(), expected);
    assert_eq!(read(&window, "read_demo"), serde_json::from_slice::<Value>(DEMO).unwrap());
}

#[test]
fn first_failure_discloses_neither_an_internal_identifier_nor_a_demo_snapshot() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    let store = host.profile_mut().unwrap();
    let mut first = store.begin("2026-10-01T00:05:00Z".parse().unwrap()).unwrap();
    first.failed("unpublished-source", Failure::Denied).unwrap();
    store.commit(first).unwrap();
    host.reload().unwrap();
    assert_eq!(read(&window, "read_library"), json!({
        "snapshot": null,
        "status": { "state": "empty", "backup": "empty", "failures": [{"reason":"denied"}] }
    }));
}

#[test]
fn only_confirmed_personal_content_is_visible_and_failures_are_sanitized() {
    let (mut host, _app, window) = setup();
    let root = tempdir().unwrap();
    host.bind(root.path(), ALIAS).unwrap();
    seed(&mut host, "demo-a");
    assert!(read(&window, "read_library")["snapshot"].is_null());
    host.reload().unwrap();
    let current = read(&window, "read_library");
    assert_eq!(current["status"], read(&window, "library_status"));
    assert_eq!(current["status"]["state"], "ready");
    assert_eq!(current["status"]["backup"], "current");
    let snapshot = &current["snapshot"];
    validate_v2(&serde_json::to_vec(snapshot).unwrap(), Mode::Personal).unwrap();
    assert_eq!(snapshot["sources"].as_array().unwrap().len(), 1);

    let store = host.profile_mut().unwrap();
    let mut failed = store.begin("2026-10-02T00:05:00Z".parse().unwrap()).unwrap();
    failed.failed("demo-a", Failure::Timeout).unwrap();
    failed.failed("internal-source-alias", Failure::RateLimited).unwrap();
    store.commit(failed).unwrap();
    host.reload().unwrap();
    let retry = read(&window, "read_library");
    assert_eq!(retry["snapshot"], *snapshot);
    assert_eq!(retry["status"]["failures"], json!([
        {"sourceId": "demo-a", "reason": "timeout"},
        {"reason": "rateLimited"}
    ]));
    for secret in [ALIAS, "private-cursor", "internal-source-alias", "sqlite3", "writer.lock"] {
        assert!(!retry.to_string().contains(secret));
    }
    assert_eq!(read(&window, "read_demo")["mode"], "synthetic");
}

#[test]
fn switching_or_dropping_the_host_revokes_previous_content_even_on_failure() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    seed(&mut host, "demo-a");
    host.reload().unwrap();
    let _occupied = ProfileStore::open(root.path(), "occupied").unwrap();
    assert_eq!(host.bind(root.path(), "occupied"), Err(StoreError::Busy));
    assert!(read(&window, "read_library")["snapshot"].is_null());
    assert_eq!(read(&window, "library_status")["state"], "unavailable");
    host.bind(root.path(), "another").unwrap();
    assert!(read(&window, "read_library")["snapshot"].is_null());
    host.bind(root.path(), ALIAS).unwrap();
    assert_eq!(read(&window, "read_library")["snapshot"]["mode"], "personal");
    drop(host);
    assert_eq!(read(&window, "library_status")["state"], "unbound");
    assert!(read(&window, "read_library")["snapshot"].is_null());
}

#[test]
fn publication_failure_or_database_recovery_keeps_the_last_confirmed_snapshot() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    seed(&mut host, "demo-a");
    host.reload().unwrap();
    let old = read(&window, "read_library")["snapshot"].clone();
    let dir = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let blocker = dir.join(".library_snapshot.tmp");
    fs::create_dir(&blocker).unwrap();
    seed(&mut host, "demo-b");
    host.reload().unwrap();
    assert_eq!(read(&window, "read_library")["snapshot"], old);
    assert_eq!(read(&window, "library_status")["state"], "stale");
    fs::remove_dir(blocker).unwrap();
    host.reload().unwrap();
    let new = read(&window, "read_library")["snapshot"].clone();
    assert_ne!(new, old);
    host.unbind();
    let primary = dir.join("library.sqlite3");
    fs::write(&primary, b"damaged").unwrap();
    host.bind(root.path(), ALIAS).unwrap();
    let report = read(&window, "read_library");
    assert_eq!(report["snapshot"], new);
    assert_eq!(report["status"]["state"], "recovery");
    assert_eq!(report["status"]["backup"], "readOnly");
    assert_eq!(fs::read(&primary).unwrap(), b"damaged");
    host.profile_mut().unwrap().restore_primary().unwrap();
    host.reload().unwrap();
    assert_eq!(read(&window, "library_status")["state"], "ready");
    assert_eq!(read(&window, "read_library")["snapshot"], new);
}

#[test]
fn read_commands_require_empty_arguments_and_no_platform_writes_or_login_are_exposed() {
    let (_host, _app, window) = setup();
    for cmd in ["read_library", "read_demo", "library_status"] {
        for body in [
            InvokeBody::Json(json!({"path":"private-path"})),
            InvokeBody::Json(json!({"alias":ALIAS})),
            InvokeBody::Json(json!({"url":"https://example.invalid/"})),
            InvokeBody::Json(json!({"sql":"private-statement"})),
            InvokeBody::Json(Value::Null),
            InvokeBody::Raw(vec![0]),
        ] {
            assert_eq!(invoke(&window, cmd, LOCAL, body), Err(json!("invalidRequest")));
        }
    }
    for cmd in ["bind", "restore_primary", "publish", "sync", "import", "login", "open_file"] {
        assert!(invoke(&window, cmd, LOCAL, InvokeBody::default()).is_err());
    }
}

#[test]
fn only_the_bundled_main_view_can_read_the_cache() {
    let (_host, app, window) = setup();
    let other = WebviewWindowBuilder::new(&app, "other", Default::default()).build().unwrap();
    assert_eq!(
        invoke(&other, "read_library", LOCAL, InvokeBody::default()),
        Err(json!("forbidden"))
    );
    let remote = "https://example.invalid/";
    assert!(invoke(&window, "read_library", remote, InvokeBody::default()).is_err());
    // 模拟运行时只更新内存中的 URL，不会真实导航或发包。
    for url in [remote, "http://tauri.localhost:5000/", "http://tauri.localhost.invalid/"] {
        window.navigate(url.parse().unwrap()).unwrap();
        assert_eq!(
            invoke(&window, "read_demo", LOCAL, InvokeBody::default()),
            Err(json!("forbidden"))
        );
    }
}

#[cfg(windows)]
#[test]
fn isolated_windows_test_binary_reads_without_checkout_or_developer_path() {
    use std::{env, os::windows::process::CommandExt, path::PathBuf, process::Command};

    // 复制一个已编译的测试程序。显式选择子用例，避免递归运行本测试。
    let temp = tempdir().unwrap();
    let directory = temp.path().join("离线读取 测试");
    fs::create_dir(&directory).unwrap();
    let exe = directory.join("check.exe");
    fs::copy(env::current_exe().unwrap(), &exe).unwrap();
    let windows = PathBuf::from(env::var_os("SystemRoot").unwrap());
    let cases = [
        "demo_matches_contract_and_never_fills_an_empty_profile",
        "both_months_survive_a_full_sqlite_publication_restart_and_cached_read",
        "publication_failure_or_database_recovery_keeps_the_last_confirmed_snapshot",
        "manual::local_only_round_trip_restart_and_undo_leave_the_demo_untouched",
        "manual::backup::saved_restore_and_return_survive_host_restarts_and_late_edits",
        "manual::platform::explicit_link_and_confirmation_yield_one_work_and_two_independent_sources",
    ];
    let output = Command::new(&exe)
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .current_dir(&directory)
        .env_clear()
        .env("SystemRoot", &windows)
        .env("WINDIR", &windows)
        .env("PATH", windows.join("System32"))
        .env("TEMP", &directory)
        .env("TMP", &directory)
        .env("USERPROFILE", &directory)
        .env("LOCALAPPDATA", &directory)
        .env("APPDATA", &directory)
        .args(["--exact", "--format=pretty", "--test-threads=1"])
        .args(cases)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    let report = String::from_utf8(output.stdout).unwrap();
    for name in cases {
        assert!(report.contains(&format!("{name} ... ok")), "{report}");
    }
}
