//! 文档样本只从隔离的合成档案和真实 IPC 命令采集。普通测试只读文档。
use super::*;

const DOCUMENT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../docs/backend/desktop-fixtures.json"
);

fn capture(window: &Window, demo: &Value, state: &str, backup: Option<&str>) -> Value {
    let library = read(window, "read_library");
    let status = read(window, "library_status");
    assert_eq!(status, library["status"]);
    assert_eq!(status["state"], state);
    assert_eq!(status.get("backup"), Some(&json!(backup)));
    assert_eq!(read(window, "read_demo"), *demo);

    let show = matches!(state, "ready" | "stale" | "recovery");
    let snapshot = library.get("snapshot").expect("read_library 必须有 snapshot 字段");
    assert_eq!(!snapshot.is_null(), show);
    if show {
        validate_v2(&serde_json::to_vec(snapshot).unwrap(), Mode::Personal).unwrap();
    }
    json!({
        "expect": { "hasSnapshot": show, "showPersonal": show, "clearPersonal": !show },
        "read_library": library,
        "library_status": status
    })
}

fn collect() -> Value {
    let root = tempdir().unwrap();
    // 固定协议样本和独立声画试演均沿用原始双月快照。
    let (mut host, _app, window) = setup_with(DesktopHost::exhibition().unwrap());
    let demo = read(&window, "read_demo");
    assert_eq!(demo, serde_json::from_slice::<Value>(TWO_MONTHS).unwrap());
    let unbound = capture(&window, &demo, "unbound", None);
    host.bind(root.path(), ALIAS).unwrap();
    let empty = capture(&window, &demo, "empty", Some("empty"));

    // 保留两个月全部证据，标题加标记，便于目视发现误用演示或未清屏。
    let original = personal_fixture();
    let mut view = original.view().clone();
    for game in view.sources.iter_mut().flat_map(|s| &mut s.games) {
        game.title.insert_str(0, "联调·");
    }
    let first = build_v2(&view, original.generated_at().parse().unwrap()).unwrap();
    commit_sources(&mut host, &first, None);
    let ready = capture(&window, &demo, "ready", Some("current"));
    assert_eq!(ready["read_library"]["snapshot"], serde_json::to_value(&first).unwrap());

    // 新修订已提交，阻止文件替换。页面只能看到前一份确认版。
    let dir = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let blocker = dir.join(".library_snapshot.tmp");
    fs::create_dir(&blocker).unwrap();
    for source in &mut view.sources {
        source.last_success_at = None; // 成功时由仓库填入本轮固定时间
    }
    let next = build_v2(&view, "2026-10-02T00:05:00Z".parse().unwrap()).unwrap();
    commit_sources(&mut host, &next, None);
    let stale = capture(&window, &demo, "stale", Some("pending"));
    assert_eq!(stale["read_library"]["snapshot"], ready["read_library"]["snapshot"]);

    // 未完成补发时主库损坏，只能读取已确认的副本。
    host.unbind();
    fs::remove_dir(blocker).unwrap();
    fs::write(dir.join("library.sqlite3"), b"damaged").unwrap();
    host.bind(root.path(), ALIAS).unwrap();
    let recovery = capture(&window, &demo, "recovery", Some("readOnly"));
    assert_eq!(recovery["read_library"]["snapshot"], ready["read_library"]["snapshot"]);

    // 宿主修复后模拟一次混合结果。来源失败不新增库状态。
    host.profile_mut().unwrap().restore_primary().unwrap();
    commit_sources(&mut host, &next, Some("demo-a"));
    let failure = capture(&window, &demo, "ready", Some("current"));
    assert_eq!(failure["library_status"]["failures"], json!([
        { "sourceId": "demo-a", "reason": "timeout" }
    ]));
    let mut expected = first.view().clone();
    for source in &mut expected.sources {
        if source.id == "demo-a" {
            source.state = "failed".into();
        } else {
            source.last_success_at = Some(next.generated_at().into());
        }
    }
    let published = build_v2(&expected, next.generated_at().parse().unwrap()).unwrap();
    assert_eq!(failure["read_library"]["snapshot"], serde_json::to_value(published).unwrap());

    let _occupied = ProfileStore::open(root.path(), "occupied").unwrap();
    assert_eq!(host.bind(root.path(), "occupied"), Err(StoreError::Busy));
    let unavailable = capture(&window, &demo, "unavailable", None);

    let fixtures = json!({
        "_meta": {
            "syntheticOnly": true,
            "testOnly": true,
            "note": "仅供隔离联调。personal 与 user-import 均为合成测试数据。不得随应用发行。"
        },
        "read_demo": demo,
        "cases": {
            "unbound": unbound,
            "empty": empty,
            "ready": ready,
            "sourceFailure": failure,
            "stale": stale,
            "recovery": recovery,
            "unavailable": unavailable
        }
    });
    let text = fixtures.to_string();
    for private in [ALIAS, std::str::from_utf8(CURSOR).unwrap(), "library.sqlite3", "writer.lock", "profile.id"] {
        assert!(!text.contains(private));
    }
    fixtures
}

#[test]
fn desktop_fixtures_match_ipc() {
    let saved: Value = serde_json::from_slice(&fs::read(DOCUMENT).unwrap()).unwrap();
    let live = collect();
    // 只报出需要复核的命令和场景，避免把全部快照写进测试日志。
    assert!(saved["read_demo"] == live["read_demo"], "样本不一致 /read_demo");
    for (name, case) in live["cases"].as_object().unwrap() {
        for key in ["expect", "library_status", "read_library"] {
            assert!(saved["cases"][name][key] == case[key], "样本不一致 /cases/{name}/{key}");
        }
    }
    assert!(saved == live, "请核对 desktop-fixtures.json 的元数据、场景名和附加字段");
}

#[test]
#[ignore = "仅在确认协议或合成样本变更后手动重建文档"]
fn regenerate_desktop_fixtures() {
    let mut bytes = serde_json::to_vec_pretty(&collect()).unwrap();
    bytes.push(b'\n');
    fs::write(DOCUMENT, bytes).unwrap();
}
