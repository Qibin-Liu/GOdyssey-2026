#![windows_subsystem = "windows"]
#![forbid(unsafe_code)]

#[allow(dead_code)]
mod host;
mod preflight;

use godyssey_desktop::DesktopHost;

fn main() {
    // 专用便携入口。程序被单独移动时，不能误开 AppData 下另一份个人档案。
    let exe = std::env::current_exe().ok();
    let root = preflight::resolve_data_root(exe.as_deref(), None);
    if preflight::ensure_webview2_ready(root.as_deref()).is_err() {
        std::process::exit(3);
    }
    let mut profile = DesktopHost::personal_only();
    if let Some(path) = root.as_deref() {
        profile.enable_official_actions();
        profile.enable_diagnostics(path);
    }
    host::launch(profile, root.as_deref(), tauri::generate_context!(), "GOdyssey · 我的报告");
}

#[test]
fn personal_window_keeps_demo_unavailable_and_binds_only_the_portable_profile() {
    use serde_json::json;
    use tauri::{
        WebviewWindowBuilder,
        ipc::{CallbackFn, InvokeBody},
        test::{INVOKE_KEY, get_ipc_response, mock_builder},
        webview::InvokeRequest,
    };
    let directory = tempfile::tempdir().unwrap();
    let exe = directory.path().join("GOdyssey.exe");
    assert!(preflight::resolve_data_root(Some(&exe), None).is_none());
    let data = directory.path().join(preflight::PORTABLE_DATA_DIR_NAME);
    std::fs::create_dir(&data).unwrap();
    assert_eq!(preflight::resolve_data_root(Some(&exe), None).as_ref(), Some(&data));
    let mut profile = DesktopHost::personal_only();
    assert!(!profile.has_demo());
    profile.configure_manual(&data, "local").unwrap();
    let app = profile.install(mock_builder()).build(tauri::generate_context!()).unwrap();
    let page = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    let invoke = |cmd: &str| {
        get_ipc_response(&page, InvokeRequest {
            cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1),
            url: "http://tauri.localhost/".parse().unwrap(),
            body: InvokeBody::Json(json!({})), headers: Default::default(),
            invoke_key: INVOKE_KEY.into(),
        })
    };
    assert!(invoke("read_demo").is_err());
    assert!(!data.join("profiles").exists());
    let list: serde_json::Value = invoke("manual_list").unwrap().deserialize().unwrap();
    assert_eq!(list["entries"], json!([]));
    assert_eq!(list["works"], json!([]));
    let library: serde_json::Value = invoke("read_library").unwrap().deserialize().unwrap();
    assert_eq!(library["snapshot"], serde_json::Value::Null);
    assert!(invoke("read_demo").is_err());
    assert!(data.join("profiles/p-local/manual.sqlite3").is_file());
}
