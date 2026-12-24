use super::*;

// 沿用公共合成样本的合法结构，只保留一条虚构的八月游玩证据。
fn platform_fixture(minutes: u64, at: &str) -> CheckedV2 {
    let mut view = personal_fixture().view().clone();
    view.sources.truncate(1);
    view.windows.retain(|id, _| id == "aug");
    let source = &mut view.sources[0];
    source.complete_play_windows = Some(vec!["aug".into()]);
    source.games.truncate(1);
    let game = &mut source.games[0];
    game.title = "合成星旅".into();
    game.unlocks = None;
    let play = game.play.as_mut().unwrap();
    play.retain(|p| p.window == "aug");
    play[0].seconds = Some(minutes * 60);
    build_v2(&view, at.parse().unwrap()).unwrap()
}

fn assert_overlap(window: &Window, request: &Value) -> Value {
    let challenge = apply(window, request).unwrap_err();
    assert_eq!(challenge["code"], "overlap");
    assert_eq!(challenge["choices"], json!(["independent","reference"]));
    assert_eq!(challenge["conflicts"], json!([{
        "kind":"platform","sourceId":"demo-a","gameId":"tides"
    }]));
    assert!(!challenge.to_string().contains("虚构备注"));
    let mut confirmed = request.clone();
    confirmed["confirm"] = json!({"token":challenge["token"],"decision":"independent"});
    confirmed
}

#[test]
fn explicit_link_and_confirmation_yield_one_work_and_two_independent_sources() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    let fixture = platform_fixture(180, "2026-10-01T00:05:00Z");
    commit_sources(&mut host, &fixture, None);
    let platform_before = read(&window, "read_library");
    let state = list(&window);
    assert_eq!(state["entries"], json!([]));
    assert_eq!(state["works"].as_array().unwrap().len(), 1);
    let work = &state["works"][0];
    assert_eq!(work["platformGames"], json!([{
        "sourceId":"demo-a","gameId":"tides","platform":"steam"
    }]));
    let mut entry = month();
    entry["minutes"] = json!(90);
    entry["workId"] = work["id"].clone();
    let request = create(&state, "link", entry.clone());
    let approved = assert_overlap(&window, &request);
    assert_eq!(list(&window), state);
    let saved = apply(&window, &approved).unwrap();
    assert_eq!(saved["works"], state["works"]);
    let record = &saved["entries"][0];
    assert_eq!(record["workId"], work["id"]);
    assert_eq!(record["counting"], "include");
    assert_eq!(record["includeLifetime"], true);
    assert_eq!(record["source"], "自定义甲");
    let play = &platform_before["snapshot"]["sources"][0]["games"][0]["play"][0];
    assert_eq!(record["minutes"].as_u64().unwrap() + play["seconds"].as_u64().unwrap()/60, 270);
    assert_eq!(read(&window, "read_library"), platform_before);
    // 仅重新发布时间、相同证据，保留确认。不同证据必须重新核对。
    commit_sources(&mut host, &platform_fixture(180, "2026-10-02T00:05:00Z"), None);
    let same = list(&window);
    assert_eq!(same["entries"], saved["entries"]);
    assert_ne!(same["version"], saved["version"]);
    let mut edit = json!({
        "action":"update","id":record["id"],"entry":entry,
        "expectedVersion":same["version"],"requestId":"verify"
    });
    commit_sources(&mut host, &platform_fixture(195, "2026-10-03T00:05:00Z"), None);
    let changed = list(&window);
    assert_eq!(apply(&window, &edit), Err(json!({"code":"versionConflict"})));
    assert_eq!(changed["entries"][0]["counting"], "review");
    assert_eq!(changed["entries"][0]["includeLifetime"], false);
    assert_eq!(changed["entries"][0]["note"], month()["note"]);
    assert_eq!(changed["entries"][0]["conflicts"][0]["kind"], "platform");
    assert_eq!(apply(&window, &approved).unwrap(), changed);
    edit["expectedVersion"] = changed["version"].clone();
    let approved_edit = assert_overlap(&window, &edit);
    let verified = apply(&window, &approved_edit).unwrap();
    assert_eq!(verified["entries"][0]["counting"], "include");
    let changed_platform = read(&window, "read_library");
    assert_eq!(changed_platform["snapshot"]["sources"][0]["games"][0]["play"][0]["seconds"], 195 * 60);
    let path = root.path().join("profiles").join(format!("p-{ALIAS}"));
    for file in ["library.sqlite3", "library.recovery.sqlite3", "library_snapshot.json",
                 "library_snapshot.previous.json"] {
        let data = fs::read(path.join(file)).unwrap();
        let text = String::from_utf8_lossy(&data);
        assert!(!text.contains("虚构备注") && !text.contains("自定义甲"));
    }
    assert!(!read(&window, "read_demo").to_string().contains("虚构备注"));
    host.unbind();
    host.configure_manual(root.path(), ALIAS).unwrap();
    assert_eq!(list(&window), verified);
    assert_eq!(read(&window, "read_library"), changed_platform);
}

#[test]
fn later_platform_evidence_cannot_silently_merge_or_double_count_an_offline_entry() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let original = apply(&window, &create(&list(&window), "local", month())).unwrap();
    assert_eq!(original["entries"][0]["counting"], "include");
    host.bind(root.path(), ALIAS).unwrap();
    commit_sources(&mut host, &platform_fixture(180, "2026-10-01T00:05:00Z"), None);
    let review = list(&window);
    assert_eq!(review["entries"][0]["counting"], "review");
    assert_eq!(review["entries"][0]["includeLifetime"], false);
    assert_eq!(review["entries"][0]["workId"], original["entries"][0]["workId"]);
    assert_eq!(review["works"].as_array().unwrap().len(), 2);
    let mut request = json!({
        "action":"update","id":review["entries"][0]["id"],"entry":month(),
        "expectedVersion":review["version"],"requestId":"reference"
    });
    request = assert_overlap(&window, &request);
    request["confirm"]["decision"] = json!("reference");
    let reference = apply(&window, &request).unwrap();
    assert_eq!(reference["entries"][0]["counting"], "reference");
    let undo = json!({"action":"undo","expectedVersion":reference["version"],"requestId":"undo"});
    let reverted = apply(&window, &undo).unwrap();
    assert_eq!(reverted["entries"], review["entries"]);
    assert!(reverted["entries"][0]["conflicts"].as_array().unwrap().len() == 1);
}

#[test]
fn a_renamed_platform_game_keeps_its_link_when_a_shared_work_id_arrives() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    let first = platform_fixture(180, "2026-10-01T00:05:00Z");
    commit_sources(&mut host, &first, None);
    let current = list(&window);
    let mut record = month();
    record["title"] = json!("虚构的另一个译名");
    record["workId"] = current["works"][0]["id"].clone();
    let request = create(&current, "link", record);
    let saved = apply(&window, &assert_overlap(&window, &request)).unwrap();
    for (index, name) in ["linked-work", "reassigned-work"].into_iter().enumerate() {
        let mut view = first.view().clone();
        let game = &mut view.sources[0].games[0];
        game.title = format!("合成新标题 {index}");
        game.work_id = Some(name.into());
        game.play.as_mut().unwrap()[0].seconds = Some((200 + index as u64) * 60);
        let now = format!("2026-10-0{}T00:05:00Z", index + 2).parse().unwrap();
        commit_sources(&mut host, &build_v2(&view, now).unwrap(), None);
        let changed = list(&window);
        assert_eq!(changed["entries"][0]["id"], saved["entries"][0]["id"]);
        assert_eq!(changed["entries"][0]["counting"], "review");
        assert_eq!(changed["works"].as_array().unwrap().len(), 1);
        assert_eq!(changed["works"][0]["id"], changed["entries"][0]["workId"]);
        assert_eq!(changed["works"][0]["platformGames"][0]["gameId"], "tides");
        assert_eq!(changed["entries"][0]["conflicts"][0]["kind"], "platform");
    }
}

#[test]
fn documented_requests_replies_and_overlap_match_the_registered_commands() {
    let doc = include_str!("../../../../docs/backend/manual-ipc.md");
    let samples: Vec<Value> = doc.split("```json").skip(1)
        .map(|block| serde_json::from_str(block.split("```").next().unwrap()).unwrap())
        .collect();
    let [request, success, unknown, unknown_reply, overlap] = samples.as_slice() else {
        panic!("手填协议中的 JSON 示例数量已变化，请补充联调检查");
    };
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    for (alias, input, reply) in [(ALIAS, request, success), ("unknown", unknown, unknown_reply)] {
        host.configure_manual(root.path(), alias).unwrap();
        let mut input = input.clone();
        input["expectedVersion"] = list(&window)["version"].clone();
        let delivered = apply(&window, &input).unwrap();
        let mut expected = reply.clone();
        expected["version"] = delivered["version"].clone();
        expected["entries"][0]["id"] = delivered["entries"][0]["id"].clone();
        expected["entries"][0]["workId"] = delivered["entries"][0]["workId"].clone();
        expected["works"][0]["id"] = delivered["entries"][0]["workId"].clone();
        assert_eq!(delivered, expected);
        assert_eq!(list(&window), delivered);
    }
    let mut request = request.clone();
    host.bind(root.path(), "linked").unwrap();
    commit_sources(&mut host, &platform_fixture(180, "2026-10-01T00:05:00Z"), None);
    let ready = list(&window);
    request["expectedVersion"] = ready["version"].clone();
    request["entry"]["workId"] = ready["works"][0]["id"].clone();
    let challenge = apply(&window, &request).unwrap_err();
    let mut expected = overlap.clone();
    expected["token"] = challenge["token"].clone();
    assert_eq!(challenge, expected);
}

#[test]
fn a_lifetime_under_review_no_longer_hides_uncontested_monthly_details() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.configure_manual(root.path(), ALIAS).unwrap();
    let mut september = month();
    september["date"] = json!("2026-09");
    let detail = apply(&window, &create(&list(&window), "detail", september)).unwrap();
    let lifetime = json!({
        "title":"合成星旅","device":"PC","source":"自定义甲","minutes":300,
        "precision":"lifetime","workId":detail["works"][0]["id"]
    });
    let mut request = create(&detail, "total", lifetime);
    let pending = apply(&window, &request).unwrap_err();
    assert_eq!(pending["choices"], json!(["covered","reference"]));
    request["confirm"] = json!({"token":pending["token"],"decision":"covered"});
    let saved = apply(&window, &request).unwrap();
    assert_eq!(saved["entries"][0]["includeLifetime"], false);
    host.bind(root.path(), ALIAS).unwrap();
    commit_sources(&mut host, &platform_fixture(180, "2026-10-01T00:05:00Z"), None);
    let changed = list(&window);
    assert_eq!(changed["entries"][1]["counting"], "review");
    assert_eq!(changed["entries"][1]["includeLifetime"], false);
    assert_eq!(changed["entries"][0]["counting"], "include");
    assert_eq!(changed["entries"][0]["includeLifetime"], true);
    let edit = json!({
        "action":"update","expectedVersion":changed["version"],"requestId":"ack",
        "id":changed["entries"][1]["id"],"entry":request["entry"]
    });
    let confirmed = apply(&window, &assert_overlap(&window, &edit)).unwrap();
    assert_eq!(confirmed["entries"][1]["includeLifetime"], true);
    assert_eq!(confirmed["entries"][0]["includeLifetime"], false);
}

#[test]
fn stale_publication_and_platform_recovery_preserve_the_manual_ledger_and_its_undo() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    seed(&mut host, "demo-a");
    host.reload().unwrap();
    let first = apply(&window, &create(&list(&window), "manual", month())).unwrap();
    let directory = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let blocked = directory.join(".library_snapshot.tmp");
    fs::create_dir(&blocked).unwrap();
    seed(&mut host, "demo-b");
    host.reload().unwrap();
    assert_eq!(read(&window, "library_status")["state"], "stale");
    assert_eq!(list(&window)["entries"], first["entries"]);
    fs::remove_dir(blocked).unwrap();
    host.reload().unwrap();
    let ready = list(&window);
    assert_eq!(ready["entries"], first["entries"]);
    host.unbind();
    let primary = directory.join("library.sqlite3");
    fs::write(&primary, b"corrupt platform test").unwrap();
    host.bind(root.path(), ALIAS).unwrap();
    assert_eq!(read(&window, "library_status")["state"], "recovery");
    assert_eq!(list(&window), ready);
    let undo = json!({"action":"undo","requestId":"undo","expectedVersion":ready["version"]});
    assert_eq!(apply(&window, &undo).unwrap()["entries"], json!([]));
    assert_eq!(fs::read(&primary).unwrap(), b"corrupt platform test");
    host.profile_mut().unwrap().restore_primary().unwrap();
    host.reload().unwrap();
    assert_eq!(list(&window)["entries"], json!([]));
    assert_eq!(read(&window, "library_status")["state"], "ready");
}

#[test]
fn a_failed_first_publication_can_be_retried_without_rebinding_or_opening_an_unchecked_ledger() {
    let root = tempdir().unwrap();
    let (mut host, _app, window) = setup();
    host.bind(root.path(), ALIAS).unwrap();
    seed(&mut host, "demo-a");
    host.unbind();
    let directory = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let blocked = directory.join(".library_snapshot.tmp");
    fs::create_dir(&blocked).unwrap();
    assert!(host.bind(root.path(), ALIAS).is_err());
    assert_eq!(read(&window, "library_status")["state"], "unavailable");
    assert!(read(&window, "read_library")["snapshot"].is_null());
    assert_eq!(
        invoke(&window, "manual_list", LOCAL, InvokeBody::Json(json!({}))),
        Err(json!({"code":"unavailable"}))
    );
    assert!(!directory.join("manual.sqlite3").exists());
    fs::remove_dir(blocked).unwrap();
    host.reload().unwrap();
    assert_eq!(read(&window, "library_status")["state"], "ready");
    let state = list(&window);
    assert!(state["entries"].as_array().unwrap().is_empty());
    assert!(!state["works"].as_array().unwrap().is_empty());
}
