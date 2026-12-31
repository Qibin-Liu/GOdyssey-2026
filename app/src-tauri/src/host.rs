use godyssey_desktop::DesktopHost;
use std::path::Path;
use tauri::{Url, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};

fn bundled_page(url: &Url) -> bool {
    matches!(
        url.as_str(),
        "http://tauri.localhost/" | "http://tauri.localhost/index.html"
    )
}

pub fn launch(
    mut host: DesktopHost, root: Option<&Path>,
    context: tauri::Context<tauri::Wry>, title: &'static str,
) {
    // 只配置宿主控制的目标。没有可信目录时个人命令拒绝访问。
    if let Some(path) = root {
        host.configure_manual(path, "local").expect("invalid local profile target");
    }
    let diagnostics = host.diagnostics_enabled();
    let personal_only = !host.has_demo();
    host.install(tauri::Builder::default())
        .setup(move |app| {
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
            if diagnostics {
                window = window.initialization_script("window.__GO_LOCAL_DIAGNOSTICS__ = true;");
            }
            if personal_only {
                window = window.initialization_script("window.__GO_PERSONAL_ONLY__ = true;");
            }
            window
                .title(title)
                .inner_size(1280.0, 720.0)
                .min_inner_size(960.0, 600.0)
                .center()
                .devtools(false)
                .disable_drag_drop_handler()
                .on_navigation(bundled_page)
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .run(context)
        .expect("failed to run GOdyssey");
    drop(host);
}

#[cfg(test)]
mod tests {
    use super::*;

    // 用本应用的真实权限清单和模拟运行时检验 IPC。真实 WebView2 测试另由脚本执行。
    #[test]
    fn bundled_capability_is_local_and_lazy() {
        use serde_json::{Value, json};
        use tauri::{
            WebviewWindow,
            ipc::{CallbackFn, InvokeBody},
            test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder},
            webview::InvokeRequest,
        };

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("isolated");
        let mut host = DesktopHost::new().unwrap();
        host.configure_manual(&root, "local").unwrap();
        host.enable_diagnostics(&root);
        let app = host
            .install(mock_builder())
            .build(tauri::generate_context!())
            .unwrap();
        let open = |label| WebviewWindowBuilder::new(&app, label, WebviewUrl::default())
            .build()
            .unwrap();
        let main = open("main");
        let invoke = |view: &WebviewWindow<MockRuntime>, origin: &str, cmd: &str, body: Value| {
            get_ipc_response(view, InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: origin.parse().unwrap(),
                body: InvokeBody::Json(body),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.into(),
            })
        };
        let local = "http://tauri.localhost/";
        let reply = invoke(&main, local, "read_demo", json!({})).unwrap();
        let snapshot: Value = reply.deserialize().unwrap();
        assert_eq!(snapshot["mode"], "synthetic");
        assert_eq!(snapshot["schemaVersion"], 2);
        let annual: Value = serde_json::from_str(include_str!(
            "../../../docs/contracts/annual.synthetic.json"
        )).unwrap();
        assert_eq!(snapshot, annual);
        for cmd in [
            "library_status", "login", "bind", "open_file", "manual_export",
            "manual_import", "restore_file", "export_to", "plugin:fs|read_file", "plugin:sql|execute",
        ] {
            assert!(invoke(&main, local, cmd, json!({})).is_err());
        }
        assert!(invoke(&main, local, "read_demo", json!({"extra":1})).is_err());
        assert!(invoke(&open("other"), local, "read_demo", json!({})).is_err());
        assert!(invoke(&main, "http://localhost:5173/", "read_demo", json!({})).is_err());
        let other = open("secondary");
        for cmd in [
            "manual_list", "manual_apply", "read_library", "private_notebook", "private_profile",
            "manual_backup_status", "manual_backup", "manual_restore",
            "platform_status", "platform_steam_key", "platform_preview", "platform_apply",
            "platform_open", "platform_steam_login", "platform_task", "platform_discard", "local_diagnostics",
        ] {
            assert!(invoke(&other, local, cmd, json!({})).is_err());
            assert!(invoke(&main, "http://localhost:5173/", cmd, json!({})).is_err());
            assert!(invoke(&main, local, cmd, json!({"path":"not-accepted"})).is_err());
        }
        assert!(!root.exists(), "demo and rejected requests must not open a profile");
        let hub0 = invoke(&main, local, "platform_status", json!({})).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(hub0["sources"], json!([]));
        assert!(!root.exists(), "platform_status must stay lazy");
        let diag = |body| invoke(&main, local, "local_diagnostics", body);
        assert!(diag(json!({"action":"write","entry":{"event":"xlsx","result":"ready","path":"never"}})).is_err());
        assert!(diag(json!({"action":"write","entry":{"event":"xlsx","result":"unexpected free text"}})).is_err());
        assert!(diag(json!({"action":"clear","path":"other"})).is_err());
        assert!(invoke(&other, local, "local_diagnostics", json!({"action":"status"})).is_err());
        assert!(!root.exists(), "invalid diagnostics must not touch disk");
        let write = json!({"action":"write","entry":{"event":"xlsx","result":"MISSING_GAMEPLAY_ONLINE_SHEET","ms":5}});
        let reply: Value = diag(write.clone()).unwrap().deserialize().unwrap();
        assert_eq!(reply["slot"],1);
        assert!(!root.join("profiles").exists());
        let log = root.join("diagnostics/session-1.log");
        let first = std::fs::read_to_string(&log).unwrap();
        assert!(first.contains("xlsx") && first.contains("MISSING_GAMEPLAY_ONLINE_SHEET"));
        diag(json!({"action":"pause"})).unwrap();
        let reply: Value = diag(write).unwrap().deserialize().unwrap();
        assert_eq!(reply["paused"],true);
        assert_eq!(std::fs::read_to_string(&log).unwrap(),first);
        diag(json!({"action":"clear"})).unwrap();
        assert!(!log.exists());
        diag(json!({"action":"resume"})).unwrap();
        let status = || {
            invoke(&main, local, "manual_backup_status", json!({}))
                .unwrap().deserialize::<Value>().unwrap()
        };
        let empty = status();
        assert_eq!(empty["primary"], "empty");
        assert!(empty["entries"].is_null());
        assert!(!root.join("profiles/p-local/manual.sqlite3").exists());
        let list = invoke(&main, local, "manual_list", json!({})).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(list["entries"], json!([]));
        let notes = invoke(&main, local, "private_notebook", json!({"action":"read"})).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(notes["pages"], json!([]));
        let add_note = json!({"action":"save","expectedRevision":notes["revision"],
            "content":{"pages":[{"period":"2026-08","text":"仅本人可见","game":"","character":"","completion":"","regret":""}],"links":[]}});
        let saved = invoke(&main, local, "private_notebook", add_note.clone()).unwrap()
            .deserialize::<Value>().unwrap();
        assert_ne!(notes["revision"], saved["revision"]);
        assert!(invoke(&main, local, "private_notebook", add_note).is_err());
        assert!(invoke(&main, local, "private_notebook", json!({"action":"read","path":"x"})).is_err());
        let body = json!({
            "requestId": "isolated-create", "expectedVersion": list["version"], "action": "create",
            "entry": {"title":"测试航线","device":"PC","source":"合成甲","minutes":135,
                      "precision":"month","date":"2026-08","note":"fixture-only"}
        });
        for _ in 0..2 {
            let after = invoke(&main, local, "manual_apply", body.clone()).unwrap()
                .deserialize::<Value>().unwrap();
            assert_eq!(after["entries"].as_array().unwrap().len(), 1);
            assert_eq!(after["entries"][0]["minutes"], 135);
        }
        let current = status();
        assert_eq!(current["automatic"], "current");
        let save = json!({"expectedVersion":current["version"]});
        for (cmd, request) in [
            ("manual_backup_status", json!({})),
            ("manual_backup", save.clone()),
            ("manual_restore", json!({
                "expectedVersion":current["version"], "slot":"autoA", "confirm":true
            })),
        ] {
            assert!(invoke(&other, local, cmd, request.clone()).is_err());
            // ACL 检查请求来源。后端还会独立核对当前文档，模拟运行时需单独设置该地址。
            assert!(invoke(&main, "http://localhost:5173/", cmd, request.clone()).is_err());
            for document in [
                "http://tauri.localhost/untrusted", "http://tauri.localhost/index.html?file=1",
                "http://tauri.localhost/index.html#other",
            ] {
                main.navigate(document.parse().unwrap()).unwrap();
                assert!(invoke(&main, local, cmd, request.clone()).is_err(), "{cmd} {document}");
            }
            main.navigate(local.parse().unwrap()).unwrap();
            for name in ["path", "sql", "file", "alias", "profile"] {
                let mut extra = request.clone();
                extra[name] = json!("not-accepted");
                assert!(invoke(&main, local, cmd, extra).is_err());
            }
        }
        assert_eq!(status(), current);
        let pinned = invoke(&main, local, "manual_backup", save).unwrap()
            .deserialize::<Value>().unwrap();
        assert!(pinned["points"].as_array().unwrap().iter().any(|p| p["slot"] == "saved"));
        let restore = json!({"slot":"saved","expectedVersion":pinned["version"],"confirm":true});
        for bad in [
            json!({"slot":"saved","expectedVersion":pinned["version"],"confirm":false}),
            json!({"slot":"saved","expectedVersion":pinned["version"]}),
            json!({"slot":"file","expectedVersion":pinned["version"],"confirm":true}),
            json!({"slot":"saved","expectedVersion":current["version"],"confirm":true}),
        ] {
            assert!(invoke(&main, local, "manual_restore", bad).is_err());
        }
        assert_eq!(status(), pinned);
        let restored = invoke(&main, local, "manual_restore", restore.clone()).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(restored["primary"], "ready");
        assert_eq!(restored["entries"], 1);
        assert_ne!(restored["version"], pinned["version"]);
        assert!(invoke(&main, local, "manual_restore", restore).is_err());
        let entries = invoke(&main, local, "manual_list", json!({})).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(entries["entries"][0]["minutes"], 135);
        let library = invoke(&main, local, "read_library", json!({})).unwrap()
            .deserialize::<Value>().unwrap();
        assert!(library["snapshot"].is_null());
        let p_prev = invoke(&main, local, "platform_preview", json!({
            "kind": "nintendoActivity",
            "titles": [{"titleId":"0100999000001000","title":"测试果园","device":"Switch 2","activeDates":["2026-09-03"]}]
        })).unwrap().deserialize::<Value>().unwrap();
        assert_eq!(p_prev["platform"], "nintendo");
        let p_done = invoke(&main, local, "platform_apply", json!({
            "previewToken": p_prev["previewToken"],
            "expectedManualVersion": entries["version"]
        })).unwrap().deserialize::<Value>().unwrap();
        assert_eq!(p_done["sources"].as_array().unwrap().len(), 1);
        let library_after = invoke(&main, local, "read_library", json!({})).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(library_after["snapshot"]["mode"], "personal");
        assert_eq!(library_after["snapshot"]["sources"][0]["platform"], "nintendo");
        let action = |body| invoke(&main, local, "private_profile", body);
        let receipt = action(json!({"action":"lastImport"})).unwrap().deserialize::<Value>().unwrap();
        assert_eq!(receipt["receipt"]["platform"], "nintendo");
        assert_eq!(receipt["receipt"]["addedPeriods"], 1);
        assert_eq!(receipt["receipt"]["changes"][0]["title"], "测试果园");
        for bad in [
            json!({"action":"lastImport","alias":"outside"}),
            json!({"action":"undoImport","token":receipt["token"],"confirm":false}),
            json!({"action":"undoImport","token":"stale","confirm":true}),
            json!({"action":"exportTransfer","expectedVersion":p_done["list"]["version"],"confirm":false}),
            json!({"action":"exportTransfer","expectedVersion":p_done["list"]["version"],"confirm":true,"path":"other"}),
        ] { assert!(action(bad).is_err()); }
        let exported = action(json!({"action":"exportTransfer",
            "expectedVersion":p_done["list"]["version"],"confirm":true
        })).unwrap().deserialize::<Value>().unwrap();
        assert_eq!(exported["pages"], 1);
        assert_eq!(exported["sources"], 1);
        assert!(exported.get("path").is_none());
        assert!(action(json!({"action":"inspectTransfer"})).is_err());
        let undo = json!({"action":"undoImport","token":receipt["token"],"confirm":true});
        action(undo.clone()).unwrap();
        assert!(action(undo).is_err());
        let now = invoke(&main, local, "read_library", json!({})).unwrap().deserialize::<Value>().unwrap();
        assert!(now["snapshot"].is_null());
        let fresh = temp.path().join("fresh");
        std::fs::create_dir(&fresh).unwrap();
        std::fs::copy(root.join("GOdyssey.transfer"), fresh.join("GOdyssey.transfer")).unwrap();
        host.configure_manual(&fresh, "local").unwrap();
        assert!(invoke(&main, local, "manual_list", json!({})).is_err());
        assert!(invoke(&main, local, "manual_backup_status", json!({})).is_err());
        assert!(!fresh.join("profiles").exists());
        let review = action(json!({"action":"inspectTransfer"})).unwrap().deserialize::<Value>().unwrap();
        assert!(action(json!({"action":"receiveTransfer","expectedVersion":review["version"],"confirm":false})).is_err());
        assert!(!fresh.join("profiles").exists());
        let accept = json!({"action":"receiveTransfer","expectedVersion":review["version"],"confirm":true});
        action(accept.clone()).unwrap();
        assert!(action(accept).is_err());
        let migrated = invoke(&main, local, "manual_list", json!({})).unwrap().deserialize::<Value>().unwrap();
        assert_eq!(migrated["version"], p_done["list"]["version"]);
        let moved = invoke(&main, local, "read_library", json!({})).unwrap().deserialize::<Value>().unwrap();
        assert_eq!(moved["snapshot"], library_after["snapshot"]);
        let demo = invoke(&main, local, "read_demo", json!({})).unwrap()
            .deserialize::<Value>().unwrap();
        assert_eq!(demo, snapshot);
        host.unbind();
        assert!(invoke(&main, local, "manual_list", json!({})).is_err());
        assert!(invoke(&main, local, "manual_apply", body).is_err());
        assert!(invoke(&main, local, "manual_backup_status", json!({})).is_err());
        assert!(invoke(&main, local, "platform_status", json!({})).is_err());
    }

    #[test]
    fn only_bundled_main_document_can_navigate() {
        for path in ["http://tauri.localhost/", "http://tauri.localhost/index.html"] {
            assert!(bundled_page(&path.parse().unwrap()));
        }
        for path in [
            "file:///index.html",
            "http://localhost:5173/",
            "https://tauri.localhost/",
            "http://tauri.localhost:5000/",
            "http://tauri.localhost.invalid/",
            "http://user@tauri.localhost/",
            "http://tauri.localhost/other.html",
            "http://tauri.localhost/?next=other",
        ] {
            assert!(!bundled_page(&path.parse().unwrap()));
        }
    }
}
