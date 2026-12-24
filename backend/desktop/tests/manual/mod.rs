//! 仅合成记录。命令经实际 install 注册，个人模式使用每例独立的临时目录。
use super::*;

mod backup;
mod platform;

fn list(window: &Window) -> Value {
    read(window, "manual_list")
}

fn apply(window: &Window, request: &Value) -> Result<Value, Value> {
    invoke(window, "manual_apply", LOCAL, InvokeBody::Json(request.clone()))
}

fn month() -> Value {
    json!({
        "title":"合成星旅","device":"PC","source":"自定义甲",
        "minutes":135,"precision":"month","date":"2026-08","days":3,
        "status":"通关","note":"仅临时测试档案可见的虚构备注"
    })
}

fn create(state: &Value, key: &str, entry: Value) -> Value {
    json!({"action":"create","expectedVersion":state["version"],"requestId":key,"entry":entry})
}

#[test]
fn only_an_explicit_null_on_a_valid_day_or_month_can_save_unknown_time() {
    let root = tempdir().unwrap();
    let target = root.path().join("isolated");
    let (mut host, _app, window) = setup();
    host.configure_manual(&target, ALIAS).unwrap();
    let blank = json!({"version":"uninitialized"});
    let mut entry = month();
    entry.as_object_mut().unwrap().remove("minutes");
    let invalid = |entry: &Value, field: &str| {
        let request = create(&blank, "invalid", entry.clone());
        assert_eq!(apply(&window, &request), Err(json!({"code":"invalidInput","field":field})));
    };
    invalid(&entry, "request");
    for value in [json!(""), json!(-1), json!(0.5), json!(false)] {
        entry["minutes"] = value;
        invalid(&entry, "request");
    }
    entry["minutes"] = Value::Null;
    entry["days"] = json!(0);
    invalid(&entry, "days");
    entry.as_object_mut().unwrap().remove("days");
    entry.as_object_mut().unwrap().remove("date");
    entry["precision"] = json!("lifetime");
    invalid(&entry, "minutes");
    assert!(!target.exists());
    entry["precision"] = json!("day");
    entry["date"] = json!("2024-02-29");
    let request = create(&list(&window), "unknown-day", entry);
    let saved = apply(&window, &request).unwrap();
    assert_eq!(saved["entries"][0].get("minutes"), Some(&Value::Null));
    assert_eq!(saved["entries"][0]["date"], "2024-02-29");
    assert!(saved["entries"][0].get("days").is_none());
    assert_eq!(apply(&window, &request).unwrap(), saved);
    let mut reused = request;
    reused["entry"]["minutes"] = json!(0);
    assert_eq!(apply(&window, &reused), Err(json!({"code":"requestConflict"})));
    let mut known = reused["entry"].clone();
    known["date"] = json!("2024-02-28");
    let both = apply(&window, &create(&saved, "known-zero", known)).unwrap();
    assert_eq!(both["entries"][0].get("minutes"), Some(&Value::Null));
    assert_eq!(both["entries"][1]["minutes"], 0);
    assert_eq!(read(&window, "library_status")["state"], "unbound");
}

#[test]
fn local_only_round_trip_restart_and_undo_leave_the_demo_untouched() {
    let parent = tempdir().unwrap();
    let root = parent.path().join("合成 测试");
    let demo: Value = serde_json::from_slice(DEMO).unwrap();
    let (saved, original) = {
        let (mut host, _app, window) = setup();
        host.configure_manual(&root, ALIAS).unwrap();
        assert_eq!(read(&window, "read_demo"), demo);
        assert_eq!(read(&window, "library_status")["state"], "unbound");
        assert!(!root.exists());
        let empty = list(&window);
        assert_eq!(empty["canUndo"], false);
        assert_eq!(empty["entries"], json!([]));
        assert_eq!(empty["works"], json!([]));
        let request = create(&empty, "test-1", month());
        let saved = apply(&window, &request).unwrap();
        assert_eq!(apply(&window, &request).unwrap(), saved);
        let entry = &saved["entries"][0];
        assert_eq!(entry["minutes"], 135);
        assert_eq!(entry["counting"], "include");
        assert_eq!(entry["includeLifetime"], true);
        assert_eq!(entry["conflicts"], json!([]));
        assert_eq!(entry["note"], month()["note"]);
        assert_eq!(saved["works"], json!([{
            "id":entry["workId"],"title":"合成星旅","platformGames":[]
        }]));
        assert_eq!(saved["canUndo"], true);
        assert!(read(&window, "read_library")["snapshot"].is_null());
        assert_eq!(read(&window, "read_demo"), demo);
        assert!(host.profile_mut().is_none());
        (saved, request)
    };
    let (mut host, _app, window) = setup();
    host.configure_manual(&root, ALIAS).unwrap();
    assert_eq!(list(&window), saved);
    let mut entry = month();
    entry["minutes"] = json!(90);
    let edit = json!({
        "action":"update","id":saved["entries"][0]["id"],
        "expectedVersion":saved["version"], "requestId":"edit", "entry":entry
    });
    let edited = apply(&window, &edit).unwrap();
    assert_eq!(edited["entries"][0]["workId"], saved["entries"][0]["workId"]);
    let delete = json!({
        "action":"delete","id":edited["entries"][0]["id"],
        "expectedVersion":edited["version"],"requestId":"delete"
    });
    let deleted = apply(&window, &delete).unwrap();
    assert_eq!(deleted["entries"], json!([]));
    assert_eq!(apply(&window, &original).unwrap(), deleted);
    host.unbind();
    assert_eq!(
        invoke(&window, "manual_list", LOCAL, InvokeBody::Json(json!({}))),
        Err(json!({"code":"unbound"}))
    );
    host.configure_manual(&root, ALIAS).unwrap();
    assert_eq!(list(&window), deleted);
    let undo = json!({"action":"undo","expectedVersion":deleted["version"],"requestId":"undo"});
    let restored = apply(&window, &undo).unwrap();
    assert_eq!(restored["entries"], edited["entries"]);
    assert_eq!(restored["entries"][0]["minutes"], 90);
    assert_eq!(restored["canUndo"], false);
    assert_eq!(apply(&window, &undo).unwrap(), restored);
    assert_eq!(apply(&window, &delete).unwrap(), restored);
    assert_eq!(read(&window, "read_demo"), demo);
    let directory = root.join("profiles").join(format!("p-{ALIAS}"));
    assert!(directory.join("manual.sqlite3").is_file());
    for file in ["library.sqlite3", "library_snapshot.json", "library.recovery.sqlite3"] {
        assert!(!directory.join(file).exists());
    }
}

#[test]
fn unauthorized_requests_cannot_even_initialize_a_profile() {
    let parent = tempdir().unwrap();
    let root = parent.path().join("lazy");
    let (mut host, app, window) = setup();
    let other = WebviewWindowBuilder::new(&app, "other", Default::default()).build().unwrap();
    let input = create(&json!({"version":"v0"}), "test", month());
    assert_eq!(apply(&window, &input), Err(json!({"code":"unbound"})));
    host.configure_manual(&root, ALIAS).unwrap();
    for (command, body) in [("manual_list", json!({})), ("manual_apply", input.clone())] {
        assert_eq!(
            invoke(&other, command, LOCAL, InvokeBody::Json(body.clone())),
            Err(json!({"code":"forbidden"}))
        );
        assert!(invoke(&window, command, "https://example.invalid/", InvokeBody::Json(body)).is_err());
        assert_eq!(
            invoke(&window, command, LOCAL, InvokeBody::Raw(vec![1])),
            Err(json!({"code":"invalidInput","field":"request"}))
        );
    }
    for field in ["path","alias","url","account","sql","profile","sourceId","counting","includeLifetime"] {
        let mut request = input.clone();
        request[field] = json!("denied");
        let mut nested = input.clone();
        nested["entry"][field] = json!("denied");
        for invalid in [request, nested, json!({"request":input})] {
            assert_eq!(apply(&window, &invalid), Err(json!({"code":"invalidInput","field":"request"})));
        }
        assert!(invoke(&window, "manual_list", LOCAL, InvokeBody::Json(json!({(field):"denied"}))).is_err());
    }
    let mut invalid = input.clone();
    invalid["entry"]["date"] = json!("2026-19");
    assert_eq!(apply(&window, &invalid), Err(json!({"code":"invalidInput","field":"date"})));
    for page in ["other.html", "?next=other", "#fragment"] {
        window.navigate(format!("{LOCAL}{page}").parse().unwrap()).unwrap();
        assert_eq!(apply(&window, &input), Err(json!({"code":"forbidden"})));
        assert_eq!(
            invoke(&window, "manual_list", LOCAL, InvokeBody::Json(json!({}))),
            Err(json!({"code":"forbidden"}))
        );
    }
    window.navigate("http://tauri.localhost:5000/".parse().unwrap()).unwrap();
    assert_eq!(apply(&window, &input), Err(json!({"code":"forbidden"})));
    assert!(!root.exists());
}

#[test]
fn invalid_configuration_wrong_version_and_host_drop_never_expose_the_previous_profile() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let state = list(&window);
    let request = create(&state, "save", month());
    let original = apply(&window, &request).unwrap();
    host.configure_manual(root.path(), "other").unwrap();
    let fresh = list(&window);
    assert_eq!(fresh["entries"], json!([]));
    assert_ne!(state["version"], fresh["version"]);
    assert_eq!(apply(&window, &request), Err(json!({"code":"versionConflict"})));
    assert_eq!(list(&window), fresh);
    assert_eq!(host.configure_manual(root.path(), "../escape"), Err(StoreError::InvalidProfile));
    assert_eq!(apply(&window, &request), Err(json!({"code":"unbound"})));
    let occupied = ProfileStore::open(root.path(), "busy").unwrap();
    host.configure_manual(root.path(), "busy").unwrap();
    let attempt = || invoke(&window, "manual_list", LOCAL, InvokeBody::Json(json!({})));
    assert_eq!(attempt(), Err(json!({"code":"unavailable"})));
    drop(occupied);
    assert_eq!(attempt().unwrap()["entries"], json!([]));
    host.configure_manual(root.path(), ALIAS).unwrap();
    assert_eq!(list(&window), original);
    drop(host);
    assert_eq!(attempt(), Err(json!({"code":"unbound"})));
    assert_eq!(apply(&window, &request), Err(json!({"code":"unbound"})));
}

#[test]
fn malformed_database_fails_closed_without_exposing_paths_or_affecting_demo() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let _saved = apply(&window, &create(&list(&window), "save", month())).unwrap();
    host.unbind();
    let directory = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let target = directory.join("manual.sqlite3");
    fs::write(&target, b"unreadable synthetic data").unwrap();
    host.configure_manual(root.path(), ALIAS).unwrap();
    assert_eq!(
        invoke(&window, "manual_list", LOCAL, InvokeBody::Json(json!({}))),
        Err(json!({"code":"unavailable"}))
    );
    assert_eq!(fs::read(&target).unwrap(), b"unreadable synthetic data");
    assert_eq!(read(&window, "read_demo"), serde_json::from_slice::<Value>(DEMO).unwrap());
}
