//! 所有账号别名和记录都是虚构的。personal 仅用于临时档案中的来源隔离测试。
use super::*;
use serde_json::{Value, json};

fn history() -> Value {
    json!({
        "schemaVersion":2, "mode":"personal", "generatedAt":"2026-09-02T00:00:00Z",
        "reportZone":"Asia/Shanghai",
        "windows":{
            "aug-report":{"origin":"user-import","from":"2026-08-01","until":"2026-09-01",
                "zone":"Asia/Shanghai","grain":"month","coverage":"complete"},
            "report":{"origin":"user-import","from":"2026-01-01","until":"2026-09-01",
                "zone":"Asia/Shanghai","grain":"range","coverage":"partial"}
        },
        "sources":[{
            "id":"test-a","platform":"steam","state":"ok","lastSuccessAt":"2026-09-01T00:00:00Z",
            "games":[{"id":"isle","title":"虚构旧标题"}],
            "timeShares":[{"window":"aug-report","ofWindow":"report","gameId":"isle",
                "fraction":0.23,"denominator":"game"}]
        }]
    })
}

fn timed(seconds: u64) -> Value {
    let mut data = history();
    data["sources"][0]["games"][0]["play"] = json!([
        {"window":"aug-report","seconds":seconds},
        {"window":"aug-report","activeDates":["2026-08-07","2026-08-03"]}
    ]);
    data
}

fn current() -> Value {
    let mut data = history();
    data["generatedAt"] = json!("2026-10-01T00:05:00Z");
    data["windows"] = json!({"api-aug":{
        "origin":"official-api","from":"2026-08-01","until":"2026-09-01",
        "zone":"Asia/Shanghai","grain":"month","coverage":"complete"
    }});
    data["sources"] = json!([{
        "id":"test-a","platform":"steam","state":"ok","lastSuccessAt":"2026-10-01T00:00:00Z",
        "games":[{"id":"isle","title":"虚构现名","workId":"linked","lifetimeSeconds":432000,
            "unlocks":[{"window":"api-aug","events":[{"id":"a","kind":"achievement"}]}]}]
    }]);
    data
}

fn checked(value: &Value) -> CheckedV2 {
    validate_v2(&serde_json::to_vec(value).unwrap(), Mode::Personal).unwrap()
}

fn add(store: &mut ProfileStore, value: &Value) -> HistoryChange {
    let mut refresh = store.begin(clock()).unwrap();
    let change = refresh.supplement_play(&checked(value), "test-a").unwrap();
    if change == HistoryChange::Staged {
        store.commit(refresh).unwrap();
        store.load().unwrap();
    }
    change
}

#[test]
fn earlier_report_preserves_sync_failure_cursor_metadata_and_exact_history_after_restart() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let mut sync = store.begin(clock()).unwrap();
    sync.accept(&checked(&current()), "test-a", Some(CURSOR)).unwrap();
    store.commit(sync).unwrap();
    store.load().unwrap();
    let mut failed = store.begin(clock()).unwrap();
    failed.failed("test-a", Failure::Expired).unwrap();
    store.commit(failed).unwrap();
    assert_eq!(add(&mut store, &history()), HistoryChange::Staged);
    let first = store.latest().unwrap().unwrap();
    let source = &first.view().sources[0];
    assert_eq!(source.games, checked(&current()).view().sources[0].games);
    assert!(source.games[0].play.is_none());
    assert_eq!(source.time_shares.as_ref().unwrap()[0].fraction, 0.23);
    assert_eq!(source.state, "failed");
    assert_eq!(add(&mut store, &timed(18_000)), HistoryChange::Staged);
    drop(store);

    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let before = store.revisions().unwrap();
    let snapshot = store.load().unwrap().snapshot.unwrap();
    let source = &snapshot.view().sources[0];
    assert_eq!(source.state, "failed");
    assert_eq!(source.last_success_at.as_deref(), Some("2026-10-01T00:00:00Z"));
    assert_eq!(store.failures().unwrap()["test-a"], Failure::Expired);
    assert_eq!(store.cursor("test-a").unwrap().as_deref(), Some(CURSOR));
    assert_eq!(source.games.len(), 1);
    let game = &source.games[0];
    assert_eq!(game.title, "虚构现名");
    assert_eq!(game.work_id.as_deref(), Some("linked"));
    assert_eq!(game.lifetime_seconds, Some(120 * 3600));
    assert_eq!(game.unlocks.as_ref().unwrap()[0].events.len(), 1);
    let play = game.play.as_ref().unwrap();
    assert_eq!(play.len(), 1);
    assert_eq!(play[0].seconds, Some(5 * 3600));
    assert_eq!(play[0].active_dates.as_ref().unwrap().len(), 2);
    assert!(source.complete_play_windows.is_none());
    assert_eq!(add(&mut store, &timed(18_000)), HistoryChange::Unchanged);
    assert_eq!(store.revisions().unwrap(), before);

    let mut next = store.begin(clock()).unwrap();
    next.accept(&checked(&current()), "test-a", Some(b"new")).unwrap();
    store.commit(next).unwrap();
    let ready = store.load().unwrap().snapshot.unwrap();
    assert_eq!(ready.view().sources[0].state, "ok");
    assert_eq!(ready.view().sources[0].games, source.games);
    assert_eq!(ready.view().sources[0].time_shares, source.time_shares);
    assert_eq!(store.cursor("test-a").unwrap().unwrap(), b"new");
    assert!(store.failures().unwrap().is_empty());
}

#[test]
fn first_report_needs_no_sync_and_aliases_do_not_duplicate_identical_records() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let mut data = timed(0);
    data["sources"][0]["timeShares"][0]["fraction"] = json!(0);
    data["sources"][0]["games"][0]["play"][1]["activeDates"] = json!([]);
    assert_eq!(add(&mut store, &data), HistoryChange::Staged);
    let before = store.latest().unwrap().unwrap();
    let source = &before.view().sources[0];
    assert!(source.last_success_at.is_none());
    assert!(store.cursor("test-a").unwrap().is_none());
    assert_eq!(source.games[0].play.as_ref().unwrap()[0].seconds, Some(0));
    assert_eq!(source.games[0].play.as_ref().unwrap()[0].active_dates, Some(vec![]));
    let mut alias = data.to_string().replace("aug-report", "alternate");
    alias = alias.replace("\"month\"", "\"range\"");
    let mut duplicate: Value = serde_json::from_str(&alias).unwrap();
    assert_eq!(add(&mut store, &duplicate), HistoryChange::Unchanged);
    assert_eq!(store.revisions().unwrap().committed, 1);
    duplicate["sources"][0]["games"][0]["play"][0]["seconds"] = json!(300);
    let mut trial = store.begin(clock()).unwrap();
    assert_eq!(trial.supplement_play(&checked(&duplicate), "test-a"), Err(StoreError::ConflictingHistory));
    assert_eq!(store.latest().unwrap().unwrap().view(), before.view());
}

#[test]
fn conflicting_batch_contributes_no_rows_windows_or_state_to_an_independent_commit() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    assert_eq!(add(&mut store, &timed(18_000)), HistoryChange::Staged);
    let before = store.latest().unwrap().unwrap();
    let mut attempt = store.begin(clock()).unwrap();
    let mut conflict = timed(18_000);
    conflict["windows"]["new"] = json!({
        "origin":"user-import","from":"2026-08-03","until":"2026-08-04",
        "zone":"Asia/Shanghai","grain":"day","coverage":"complete"
    });
    conflict["sources"][0]["games"][0]["play"].as_array_mut().unwrap()
        .push(json!({"window":"new","seconds":900}));
    conflict["sources"][0]["timeShares"][0]["fraction"] = json!(0.4);
    assert_eq!(attempt.supplement_play(&checked(&conflict), "test-a"), Err(StoreError::ConflictingHistory));
    let mut other = history();
    other["sources"][0]["id"] = json!("test-b");
    other["sources"][0]["platform"] = json!("psn");
    attempt.accept(&checked(&other), "test-b", Some(b"independent")).unwrap();
    store.commit(attempt).unwrap();
    let published = store.load().unwrap().snapshot.unwrap();
    assert_eq!(published.view().windows, before.view().windows);
    assert_eq!(published.view().sources[0], before.view().sources[0]);
    assert_eq!(published.view().sources.len(), 2);
    assert_eq!(store.cursor("test-b").unwrap().unwrap(), b"independent");
    assert!(store.failures().unwrap().is_empty());
}

#[test]
fn supplemental_dates_keep_partial_days_but_cannot_rewrite_a_complete_set() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let data = timed(18_000);
    assert_eq!(add(&mut store, &data), HistoryChange::Staged);
    let mut different = data.clone();
    different["sources"][0]["games"][0]["play"][1]["activeDates"] = json!(["2026-08-03"]);
    let mut trial = store.begin(clock()).unwrap();
    assert_eq!(trial.supplement_play(&checked(&different), "test-a"), Err(StoreError::ConflictingHistory));
    let mut partial = history();
    for (date, expected) in [
        ("2026-02-07", HistoryChange::Staged),
        ("2026-03-07", HistoryChange::Staged),
        ("2026-02-07", HistoryChange::Unchanged),
    ] {
        partial["sources"][0]["games"][0]["play"] = json!([{"window":"report","activeDates":[date]}]);
        assert_eq!(add(&mut store, &partial), expected);
    }
    let output = store.latest().unwrap().unwrap();
    let play = output.view().sources[0].games[0].play.as_ref().unwrap();
    assert_eq!(play[0].seconds, Some(18_000));
    assert_eq!(play[0].active_dates.as_ref().unwrap().len(), 2);
    assert_eq!(play[1].seconds, None);
    assert_eq!(play[1].active_dates.as_ref().unwrap(), &["2026-02-07","2026-03-07"]);
}

#[test]
fn scope_checks_reject_foreign_or_authoritative_payloads_before_first_write() {
    let temp = tempdir().unwrap();
    let store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let mut trial = store.begin(clock()).unwrap();
    assert_eq!(trial.supplement_play(&sample(), "demo-a"), Err(StoreError::WrongMode));
    assert_eq!(trial.supplement_play(&checked(&history()), "test-b"), Err(StoreError::InvalidSource));
    for (path, value) in [
        ("/sources/0/state", json!("partial")),
        ("/windows/aug-report/origin", json!("official-api")),
        ("/windows/report/origin", json!("local-observation")),
        ("/sources/0/completePlayWindows", json!(["aug-report"])),
        ("/sources/0/games/0/lifetimeSeconds", json!(0)),
        ("/sources/0/games/0/firstPlayedOn", json!("2026-08-01")),
        ("/sources/0/games/0/workId", json!("unverified")),
        ("/sources/0/games/0/unlocks", json!([{"window":"aug-report","events":[]}])),
        ("/sources/1", json!({"id":"test-b","platform":"psn","state":"ok","games":[]})),
    ] {
        let mut data = timed(18_000);
        let (parent, field) = path.rsplit_once('/').unwrap();
        let node = data.pointer_mut(parent).unwrap();
        if let Some(items) = node.as_array_mut() {
            items.push(value);
        } else {
            node[field] = value;
        }
        assert_eq!(trial.supplement_play(&checked(&data), "test-a"), Err(StoreError::InvalidSource), "{path}");
    }
    assert_eq!(trial.supplement_play(&checked(&history()), "test-a"), Ok(HistoryChange::Staged));
    assert_eq!(trial.accept(&checked(&current()), "test-a", None), Err(StoreError::InvalidSource));
    drop(trial);
    assert!(store.latest().unwrap().is_none());
    assert_eq!(store.revisions().unwrap().committed, 0);
}

#[test]
fn stale_attempt_and_sqlite_failure_preserve_the_last_published_snapshot() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let mut initial = store.begin(clock()).unwrap();
    initial.accept(&checked(&current()), "test-a", Some(CURSOR)).unwrap();
    store.commit(initial).unwrap();
    let before = store.load().unwrap().snapshot.unwrap();
    let data = checked(&timed(18_000));
    let mut stale = store.begin(clock()).unwrap();
    stale.supplement_play(&data, "test-a").unwrap();
    let mut parallel = store.begin(clock()).unwrap();
    parallel.failed("test-a", Failure::RateLimited).unwrap();
    store.commit(parallel).unwrap();
    assert_eq!(store.commit(stale), Err(StoreError::StaleRefresh));
    let pages: i64 = store.db.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    store.db.pragma_update(None, "max_page_count", pages).unwrap();
    let mut trial = store.begin(clock()).unwrap();
    trial.supplement_play(&data, "test-a").unwrap();
    let mut other = history();
    other["sources"][0]["id"] = json!("test-b");
    trial.accept(&checked(&other), "test-b", Some(&vec![1; 262_144])).unwrap();
    assert_eq!(store.commit(trial), Err(StoreError::Database(Some(rusqlite::ffi::SQLITE_FULL))));
    drop(store);
    let mut reopened = ProfileStore::open(temp.path(), ALIAS).unwrap();
    assert_eq!(reopened.load().unwrap().snapshot.unwrap().view(), before.view());
    assert_eq!(reopened.cursor("test-a").unwrap().as_deref(), Some(CURSOR));
    assert_eq!(reopened.failures().unwrap()["test-a"], Failure::RateLimited);
    assert_eq!(reopened.revisions().unwrap(), Revisions { committed: 1, published: 1 });
}

#[test]
fn later_sync_of_the_same_calendar_month_does_not_double_count_or_silently_correct_it() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    assert_eq!(add(&mut store, &timed(18_000)), HistoryChange::Staged);
    let mut official = current();
    official["sources"][0]["games"][0]["play"] = json!([{"window":"api-aug","seconds":18_000}]);
    let mut wrong = official.clone();
    wrong["sources"][0]["games"][0]["play"][0]["seconds"] = json!(18_001);
    let mut sync = store.begin(clock()).unwrap();
    assert_eq!(sync.accept(&checked(&wrong), "test-a", None), Err(StoreError::ConflictingHistory));
    sync.accept(&checked(&official), "test-a", Some(CURSOR)).unwrap();
    store.commit(sync).unwrap();
    let result = store.load().unwrap().snapshot.unwrap();
    let game = &result.view().sources[0].games[0];
    let play = game.play.as_ref().unwrap();
    assert_eq!(play.iter().filter_map(|p| p.seconds).collect::<Vec<_>>(), [18_000]);
    let days = play.iter().find(|p| p.window == "aug-report").unwrap();
    assert_eq!(days.seconds, None);
    assert_eq!(days.active_dates.as_ref().unwrap().len(), 2);
    assert_eq!(game.lifetime_seconds, Some(432_000));
    assert_eq!(add(&mut store, &timed(18_000)), HistoryChange::Unchanged);
}

#[test]
fn both_orders_keep_the_denominator_and_duplicate_share_is_counted_once() {
    let mut api = current();
    api["windows"]["api-report"] = history()["windows"]["report"].clone();
    api["windows"]["api-report"]["origin"] = json!("official-api");
    api["sources"][0]["timeShares"] = json!([
        {"window":"api-aug","ofWindow":"api-report","gameId":"isle","denominator":"game","fraction":0.23},
        {"window":"api-aug","ofWindow":"api-report","gameId":"isle","denominator":"source","fraction":0.09}
    ]);
    for history_first in [true, false] {
        let temp = tempdir().unwrap();
        let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
        if history_first {
            assert_eq!(add(&mut store, &history()), HistoryChange::Staged);
        }
        let mut sync = store.begin(clock()).unwrap();
        sync.accept(&checked(&api), "test-a", Some(CURSOR)).unwrap();
        store.commit(sync).unwrap();
        let snapshot = store.load().unwrap().snapshot.unwrap();
        assert_eq!(snapshot.view().sources[0].time_shares, checked(&api).view().sources[0].time_shares);
        assert_eq!(add(&mut store, &history()), HistoryChange::Unchanged);
        assert_eq!(snapshot.view().windows.contains_key("aug-report"), history_first);
        let mut distinct = history();
        distinct["windows"]["report"]["from"] = json!("2026-02-01");
        let different = distinct.to_string().replace("\"report\"", "\"shorter\"");
        let mut different: Value = serde_json::from_str(&different).unwrap();
        different["sources"][0]["timeShares"][0]["fraction"] = json!(0.28);
        assert_eq!(add(&mut store, &different), HistoryChange::Staged);
        let snapshot = store.latest().unwrap().unwrap();
        let source = &snapshot.view().sources[0];
        assert_eq!(source.time_shares.as_ref().unwrap().len(), 3);
        assert!(source.games[0].play.is_none());
        assert!(snapshot.view().windows.contains_key("aug-report"));
    }
}

#[test]
fn conflicting_history_isolated_in_a_round_and_only_a_disproved_month_loses_coverage() {
    struct Mock(Value);
    impl Connector for Mock {
        fn read(&self, _: ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure> {
            Ok(CompleteBatch { snapshot: checked(&self.0), next_cursor: Some(b"next".to_vec()) })
        }
    }
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    add(&mut store, &timed(18_000));
    let mut conflict = current();
    conflict["sources"][0]["games"][0]["play"] = json!([{"window":"api-aug","seconds":19_000}]);
    let mut independent = current();
    independent["sources"][0]["id"] = json!("test-b");
    independent["sources"][0]["platform"] = json!("psn");
    independent["sources"][0]["games"][0]["unlocks"][0]["events"][0]["kind"] = json!("bronze");
    independent["windows"]["api-sep"] = json!({
        "origin":"official-api","from":"2026-09-01","until":"2026-10-01",
        "zone":"Asia/Shanghai","grain":"month","coverage":"complete"
    });
    independent["sources"][0]["completePlayWindows"] = json!(["api-aug","api-sep"]);
    independent["sources"][0]["games"][0]["play"] = json!([{"window":"api-aug","seconds":300}]);
    SyncRound::default().run(&mut store, clock(), [
        ("test-a", Access::Granted(&Mock(conflict))),
        ("test-b", Access::Granted(&Mock(independent))),
    ]).unwrap();
    let first = store.load().unwrap().snapshot.unwrap();
    assert_eq!(store.failures().unwrap()["test-a"], Failure::InvalidData);
    assert!(store.cursor("test-a").unwrap().is_none());
    assert_eq!(store.cursor("test-b").unwrap().unwrap(), b"next");
    assert_eq!(first.view().sources[0].games[0].play.as_ref().unwrap()[0].seconds, Some(18_000));
    assert_eq!(first.view().sources[1].complete_play_windows.as_ref().unwrap().len(), 2);

    let mut more = timed(3600);
    more["sources"][0]["id"] = json!("test-b");
    more["sources"][0]["platform"] = json!("psn");
    more["sources"][0]["games"][0]["id"] = json!("other");
    more["sources"][0]["timeShares"][0]["gameId"] = json!("other");
    let mut trial = store.begin(clock()).unwrap();
    trial.supplement_play(&checked(&more), "test-b").unwrap();
    store.commit(trial).unwrap();
    let published = store.load().unwrap().snapshot.unwrap();
    assert_eq!(published.view().sources[0], first.view().sources[0]);
    assert_eq!(published.view().sources[1].complete_play_windows.as_ref().unwrap(), &["api-sep"]);
    assert_eq!(store.cursor("test-b").unwrap().unwrap(), b"next");
}

#[test]
fn confirmed_zero_hours_cannot_support_a_positive_game_share_in_either_order() {
    let mut zero = current();
    zero["sources"][0]["games"][0]["play"] = json!([{"window":"api-aug","seconds":0}]);
    for history_first in [false, true] {
        let temp = tempdir().unwrap();
        let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
        if history_first {
            assert_eq!(add(&mut store, &history()), HistoryChange::Staged);
            let mut later = store.begin(clock()).unwrap();
            assert_eq!(later.accept(&checked(&zero), "test-a", None), Err(StoreError::ConflictingHistory));
        } else {
            let mut initial = store.begin(clock()).unwrap();
            initial.accept(&checked(&zero), "test-a", Some(CURSOR)).unwrap();
            store.commit(initial).unwrap();
            store.load().unwrap();
            let mut later = store.begin(clock()).unwrap();
            assert_eq!(later.supplement_play(&checked(&history()), "test-a"), Err(StoreError::ConflictingHistory));
            // 占比属于整个来源时，不能把它归给某一款零时长的游戏。
            let mut platform = history();
            platform["sources"][0]["games"] = json!([]);
            platform["sources"][0]["timeShares"] = json!([{
                "window":"aug-report","ofWindow":"report","denominator":"source","fraction":0.23
            }]);
            assert_eq!(later.supplement_play(&checked(&platform), "test-a"), Ok(HistoryChange::Staged));
        }
        assert_eq!(store.revisions().unwrap().committed, 1);
    }
}
