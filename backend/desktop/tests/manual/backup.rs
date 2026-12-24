use super::*;

fn call(window: &Window, cmd: &str, args: Value) -> Result<Value, Value> {
    invoke(window, cmd, LOCAL, InvokeBody::Json(args))
}

fn status(window: &Window) -> Value {
    read(window, "manual_backup_status")
}

fn restore(point: &Value, slot: &str) -> Value {
    json!({"slot":slot,"expectedVersion":point["version"],"confirm":true})
}

#[test]
fn restore_v1_and_return_to_v2_keep_explicit_null_after_restart_and_undo() {
    let root = tempdir().unwrap();
    let (old, unknown, edit) = {
        let (mut host, _app, window) = setup();
        host.configure_manual(root.path(), ALIAS).unwrap();
        let old = apply(&window, &create(&list(&window), "known", month())).unwrap();
        call(&window, "manual_backup", json!({"expectedVersion":status(&window)["version"]})).unwrap();
        let mut entry = month();
        entry["minutes"] = Value::Null;
        let update = json!({"action":"update","id":old["entries"][0]["id"],
            "expectedVersion":old["version"],"requestId":"unknown","entry":entry});
        let unknown = apply(&window, &update).unwrap();
        assert_eq!(unknown["entries"][0].get("minutes"), Some(&Value::Null));
        assert_eq!(unknown["entries"][0]["days"], 3);
        let mut edit = update;
        edit["expectedVersion"] = unknown["version"].clone();
        edit["requestId"] = json!("fill-90");
        edit["entry"]["minutes"] = json!(90);
        let filled = apply(&window, &edit).unwrap();
        assert_eq!(filled["entries"][0]["minutes"], 90);
        let restored = call(&window, "manual_restore", restore(&status(&window), "saved")).unwrap();
        assert_status_fields(&restored);
        assert_eq!(list(&window)["entries"], old["entries"]);
        (old, unknown, edit)
    };
    {
        let (mut host, _app, window) = setup();
        host.configure_manual(root.path(), ALIAS).unwrap();
        assert_eq!(apply(&window, &edit).unwrap()["entries"], old["entries"]);
        let returned = call(&window, "manual_restore", restore(&status(&window), "beforeRestore")).unwrap();
        assert_status_fields(&returned);
        let current = list(&window);
        assert_eq!(current["entries"][0]["minutes"], 90);
        let undone = apply(&window, &json!({
            "action":"undo","expectedVersion":current["version"],"requestId":"undo-fill"
        })).unwrap();
        assert_eq!(undone["entries"], unknown["entries"]);
        assert_eq!(undone["entries"][0].get("minutes"), Some(&Value::Null));
    }
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    assert_eq!(list(&window)["entries"], unknown["entries"]);
    assert_eq!(read(&window, "read_demo"), serde_json::from_slice::<Value>(DEMO).unwrap());
}

fn assert_status_fields(status: &Value) {
    // 限定整个响应及所有还原点的字段，避免未来误把表单、目录或原始标识传入页面。
    let fields = |value: &Value| {
        let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        keys
    };
    assert_eq!(fields(status), ["automatic", "entries", "points", "primary", "revision", "unusable", "version"]);
    let version = status["version"].as_str().unwrap();
    assert_eq!(version.len(), 64);
    assert!(version.bytes().all(|b| b.is_ascii_hexdigit()));
    for point in status["points"].as_array().unwrap() {
        assert_eq!(fields(point), ["canUndo", "entries", "modifiedAt", "revision", "slot"]);
        assert!(point["canUndo"].is_boolean());
        assert!(point["revision"].as_str().unwrap().parse::<u64>().is_ok());
        assert!(point["entries"].is_u64());
        assert!(point["modifiedAt"].as_str().unwrap().ends_with('Z'));
    }
}

#[test]
fn archive_commands_require_bundled_main_and_cannot_select_a_path_or_skip_confirmation() {
    let (mut host, app, window) = setup();
    let parent = tempdir().unwrap();
    let root = parent.path().join("not-opened");
    let other = WebviewWindowBuilder::new(&app, "another", Default::default()).build().unwrap();
    let version = "1".repeat(64);
    let actions = [
        ("manual_backup_status", json!({})),
        ("manual_backup", json!({"expectedVersion":version})),
        ("manual_restore", json!({"slot":"saved","expectedVersion":version,"confirm":true})),
    ];
    for (name, args) in &actions {
        assert_eq!(call(&window, name, args.clone()), Err(json!({"code":"unbound"})));
    }
    host.configure_manual(&root, ALIAS).unwrap();
    for (name, args) in &actions {
        assert_eq!(call(&other, name, args.clone()), Err(json!({"code":"forbidden"})));
        assert!(invoke(&window, name, "https://example.invalid/", InvokeBody::Json(args.clone())).is_err());
        assert!(invoke(&window, name, LOCAL, InvokeBody::Raw(vec![0])).is_err());
        for key in ["file", "path", "sql", "profile", "alias", "instance"] {
            let mut bad = args.clone();
            bad[key] = json!("forbidden");
            assert_eq!(call(&window, name, bad), Err(json!({"code":"invalidInput","field":"request"})));
        }
    }
    for invalid in [
        json!({"slot":"saved","expectedVersion":version,"confirm":false}),
        json!({"slot":"saved","expectedVersion":version}),
        json!({"slot":"saved","expectedVersion":"bad","confirm":true}),
        json!({"slot":"../unknown","expectedVersion":version,"confirm":true}),
    ] {
        assert!(call(&window, "manual_restore", invalid).is_err());
    }
    for name in ["manual_export", "manual_import", "restore_file", "export_to"] {
        assert!(call(&window, name, json!({})).is_err());
    }
    assert!(!root.exists());
    let empty = status(&window);
    assert_status_fields(&empty);
    assert_eq!(empty["primary"], "empty");
    assert!(empty["entries"].is_null());
    assert!(!root.join("profiles").join(format!("p-{ALIAS}")).join("manual.sqlite3").exists());
}

#[test]
fn a_manual_only_host_will_not_restore_over_another_hosts_writer_lock() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let saved = apply(&window, &create(&list(&window), "create", month())).unwrap();
    let pinned = call(&window, "manual_backup", json!({"expectedVersion":status(&window)["version"]})).unwrap();
    host.unbind();
    let older = godyssey_core::store::ProfileStore::open(root.path(), ALIAS).unwrap();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let args = restore(&pinned, "saved");
    assert_eq!(call(&window, "manual_restore", args.clone()), Err(json!({"code":"unavailable"})));
    assert_eq!(status(&window), pinned);
    drop(older);
    assert_eq!(call(&window, "manual_restore", args).unwrap()["primary"], "ready");
    assert_eq!(list(&window)["entries"], saved["entries"]);
}

#[test]
fn selected_backup_restores_a_lost_ledger_without_a_working_manual_list() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let demo = read(&window, "read_demo");
    let saved = apply(&window, &create(&list(&window), "one", month())).unwrap();
    let initial = status(&window);
    assert_eq!(initial["automatic"], "current");
    assert_eq!(initial["revision"], "1");
    assert_eq!(initial["entries"], 1);
    let pinned = call(&window, "manual_backup", json!({"expectedVersion":initial["version"]})).unwrap();
    assert!(pinned["points"].as_array().unwrap().iter().any(|p| p["slot"] == "saved"));
    host.unbind();
    let dir = root.path().join("profiles").join(format!("p-{ALIAS}"));
    fs::remove_file(dir.join("manual.sqlite3")).unwrap();
    host.configure_manual(root.path(), ALIAS).unwrap();
    assert_eq!(call(&window, "manual_list", json!({})), Err(json!({"code":"unavailable"})));
    let missing = status(&window);
    assert_eq!(missing["primary"], "missing");
    assert_eq!(missing["automatic"], "recoverable");
    let args = restore(&missing, "saved");
    let repaired = call(&window, "manual_restore", args.clone()).unwrap();
    assert_eq!(repaired["primary"], "ready");
    assert_eq!(repaired["automatic"], "current");
    assert_eq!(call(&window, "manual_restore", args), Err(json!({"code":"versionConflict"})));
    let result = list(&window);
    assert_eq!(result["entries"], saved["entries"]);
    assert_ne!(result["version"], saved["version"]);
    for meta in [initial, pinned, missing, repaired] {
        assert_status_fields(&meta);
        let text = meta.to_string();
        for omitted in ["合成星旅", "虚构备注", "自定义甲", ALIAS, "manual.sqlite3"] {
            assert!(!text.contains(omitted));
        }
    }
    assert_eq!(read(&window, "read_demo"), demo);
    assert!(read(&window, "read_library")["snapshot"].is_null());
}

#[test]
fn rollback_rechecks_platform_overlap_and_never_imports_platform_or_demo_data() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let mut input = month();
    input["title"] = json!("潮汐之外");
    let saved = apply(&window, &create(&list(&window), "off", input)).unwrap();
    let pinned = call(&window, "manual_backup", json!({"expectedVersion":status(&window)["version"]})).unwrap();
    let stale = restore(&pinned, "saved");
    let deleted = apply(&window, &json!({
        "action":"delete","expectedVersion":saved["version"],"id":saved["entries"][0]["id"],
        "requestId":"delete"
    })).unwrap();
    assert_eq!(call(&window, "manual_restore", stale), Err(json!({"code":"versionConflict"})));
    assert_eq!(list(&window), deleted);
    host.bind(root.path(), ALIAS).unwrap();
    seed(&mut host, "demo-a");
    host.reload().unwrap();
    let snapshot = read(&window, "read_library");
    let demo = read(&window, "read_demo");
    let ready = status(&window);
    let restored = call(&window, "manual_restore", restore(&ready, "saved")).unwrap();
    assert!(restored["points"].as_array().unwrap().iter().any(|p| p["slot"] == "beforeRestore"));
    let result = list(&window);
    assert_eq!(result["entries"][0]["counting"], "review");
    assert_eq!(result["entries"][0]["includeLifetime"], false);
    assert_eq!(result["entries"][0]["conflicts"][0]["kind"], "platform");
    assert_eq!(read(&window, "read_library"), snapshot);
    assert_eq!(read(&window, "read_demo"), demo);
    host.configure_manual(root.path(), "different").unwrap();
    assert_eq!(call(&window, "manual_restore", restore(&restored, "saved")),
               Err(json!({"code":"versionConflict"})));
    assert_eq!(list(&window)["entries"], json!([]));
}

#[test]
fn saved_restore_and_return_survive_host_restarts_and_late_edits() {
    let root = tempdir().unwrap();
    let demo: Value = serde_json::from_slice(DEMO).unwrap();
    let (original, edited, edit, restored) = {
        let (mut host, _app, window) = setup();
        host.configure_manual(root.path(), ALIAS).unwrap();
        let original = apply(&window, &create(&list(&window), "create", month())).unwrap();
        assert_eq!(original["entries"][0]["minutes"], 135);
        let saved = call(&window, "manual_backup", json!({
            "expectedVersion":status(&window)["version"]
        })).unwrap();
        let mut entry = month();
        entry["minutes"] = json!(90);
        let edit = json!({
            "action":"update","id":original["entries"][0]["id"],
            "expectedVersion":original["version"], "requestId":"edit", "entry":entry
        });
        let edited = apply(&window, &edit).unwrap();
        assert_eq!(edited["entries"][0]["minutes"], 90);
        assert_eq!(call(&window, "manual_restore", restore(&saved, "saved")),
                   Err(json!({"code":"versionConflict"})));
        assert_eq!(list(&window), edited);
        let latest = status(&window);
        let restored = call(&window, "manual_restore", restore(&latest, "saved")).unwrap();
        assert_eq!(restored["automatic"], "current");
        assert_eq!(list(&window)["entries"], original["entries"]);
        assert_eq!(read(&window, "read_demo"), demo);
        (original, edited, edit, restored)
    };
    let returned = {
        let (mut host, _app, window) = setup();
        host.configure_manual(root.path(), ALIAS).unwrap();
        let result = list(&window);
        assert_eq!(result["entries"], original["entries"]);
        assert_ne!(result["version"], original["version"]);
        assert_ne!(result["version"], edited["version"]);
        // 原请求重放只读。恢复前已编辑但尚未提交的旧表单不能写回。
        assert_eq!(apply(&window, &edit).unwrap(), result);
        let mut late = edit;
        late["requestId"] = json!("late");
        late["expectedVersion"] = edited["version"].clone();
        late["entry"]["minutes"] = json!(45);
        assert_eq!(apply(&window, &late), Err(json!({"code":"versionConflict"})));
        let fresh = status(&window);
        assert_eq!(fresh, restored);
        let returned = call(&window, "manual_restore", restore(&fresh, "beforeRestore")).unwrap();
        assert_eq!(list(&window)["entries"], edited["entries"]);
        assert!(read(&window, "read_library")["snapshot"].is_null());
        assert_eq!(read(&window, "read_demo"), demo);
        returned
    };
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let current = list(&window);
    assert_eq!(current["entries"], edited["entries"]);
    assert_ne!(current["version"], edited["version"]);
    assert_eq!(status(&window), returned);
    // 单步撤销与整库回退各自独立。回到 90 分钟后，仍能撤销那一次手填编辑。
    let undone = apply(&window, &json!({
        "action":"undo","expectedVersion":current["version"],"requestId":"undo"
    })).unwrap();
    assert_eq!(undone["entries"], original["entries"]);
    assert_eq!(undone["canUndo"], false);
    assert_eq!(read(&window, "read_demo"), demo);
}

#[test]
fn documented_backup_scenarios_match_registered_responses_and_recovery_points() {
    let fixtures: Value = serde_json::from_str(include_str!(
        "../../../../docs/backend/manual-backup-fixtures.json"
    )).unwrap();
    let mut seen = std::collections::BTreeSet::new();
    let mut compare = |name: &str, actual: &Value| {
        assert_status_fields(actual);
        assert!(seen.insert(name.to_owned()));
        // 只替换每个临时目录专属的状态令牌和文件系统修改时间。其他值逐字段比较。
        let mut normalized = actual.clone();
        normalized["version"] = json!(format!("{:064x}", seen.len()));
        for point in normalized["points"].as_array_mut().unwrap() {
            point["modifiedAt"] = json!("2026-12-23T00:00:00Z");
        }
        assert_eq!(normalized, fixtures[name], "{name}");
    };
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    compare("uninitialized", &status(&window));
    let empty = list(&window);
    compare("initialized", &status(&window));
    let written = apply(&window, &create(&empty, "create", month())).unwrap();
    let saved = call(&window, "manual_backup", json!({"expectedVersion":status(&window)["version"]})).unwrap();
    compare("saved", &saved);
    apply(&window, &json!({
        "action":"delete","expectedVersion":written["version"],"id":written["entries"][0]["id"],
        "requestId":"remove"
    })).unwrap();
    let deleted = status(&window);
    compare("afterDelete", &deleted);
    let restored = call(&window, "manual_restore", restore(&deleted, "saved")).unwrap();
    compare("restored", &restored);
    assert_eq!(list(&window)["entries"], written["entries"]);
    let returned = call(&window, "manual_restore", restore(&restored, "beforeRestore")).unwrap();
    compare("returned", &returned);
    assert_eq!(list(&window)["entries"], json!([]));
    host.unbind();

    // 在关闭的临时合成档案上制造故障。状态查询不能擅自打开并修复主库。
    let dir = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let file = dir.join("manual.sqlite3");
    let current = fs::read(&file).unwrap();
    let a = dir.join("manual.auto-a.sqlite3");
    let b = dir.join("manual.auto-b.sqlite3");
    fs::remove_file(&file).unwrap();
    host.configure_manual(root.path(), ALIAS).unwrap();
    compare("missing", &status(&window));
    assert!(!file.exists());
    fs::write(&file, b"damaged").unwrap();
    compare("damaged", &status(&window));
    assert_eq!(fs::read(&file).unwrap(), b"damaged");
    fs::copy(&a, &file).unwrap();
    compare("behind", &status(&window));
    fs::write(&file, &current).unwrap();
    fs::write(&b, b"damaged").unwrap();
    compare("outdated", &status(&window));
    fs::write(&a, b"damaged").unwrap();
    compare("bothAutosUnusable", &status(&window));
    assert_eq!(fs::read(&file).unwrap(), current);
    assert_eq!(seen.len(), fixtures.as_object().unwrap().len());
}
