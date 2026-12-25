#![windows_subsystem = "windows"]
// 只绑定本机试演前端与 read_demo 权限。此构建没有手填库目标。
#[allow(dead_code)]
#[path = "../src/host.rs"]
mod host;

fn main() {
    host::launch(
        godyssey_desktop::DesktopHost::exhibition().expect("invalid exhibition demo"),
        None,
        tauri::generate_context!("review/tauri.conf.json"),
        "GOdyssey · 本机声画体验",
    );
}

#[test]
fn exhibit_permission_only_reads_the_demo() {
    use godyssey_desktop::DesktopHost;
    use serde_json::{Value, json};
    use tauri::{
        WebviewUrl, WebviewWindowBuilder,
        ipc::{CallbackFn, InvokeBody},
        test::{INVOKE_KEY, get_ipc_response, mock_builder},
        webview::InvokeRequest,
    };
    let directory = tempfile::tempdir().unwrap();
    let profile = directory.path().join("isolated");
    let mut host = DesktopHost::exhibition().unwrap();
    // 即使意外给宿主预置了目标，试演窗口的权限仍应阻止访问。
    host.configure_manual(&profile, "local").unwrap();
    let app = host
        .install(mock_builder())
        .build(tauri::generate_context!("review/tauri.conf.json"))
        .unwrap();
    let page = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default())
        .build()
        .unwrap();
    let invoke = |cmd: &str, body: Value| {
        get_ipc_response(
            &page,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "http://tauri.localhost/".parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.into(),
            },
        )
    };
    let demo: Value = invoke("read_demo", json!({})).unwrap().deserialize().unwrap();
    assert_eq!(demo["mode"], "synthetic");
    for command in [
        "read_library",
        "manual_list",
        "manual_apply",
        "manual_backup_status",
        "manual_backup",
        "manual_restore",
        "library_status",
        "open_file",
    ] {
        let version = "1".repeat(64);
        let args = match command {
            "manual_backup" => json!({"expectedVersion":version}),
            "manual_restore" => json!({"expectedVersion":version,"slot":"saved","confirm":true}),
            _ => json!({}),
        };
        assert!(invoke(command, args).is_err(), "unexpected command: {command}");
    }
    assert!(!profile.exists());
}
