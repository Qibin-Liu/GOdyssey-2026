use super::*;
use crate::Play;

fn apply(store: &mut ProfileStore, input: &ReadView) -> CheckedV2 {
    let at = clock() + chrono::Duration::days(2);
    let mut change = store.begin(at).unwrap();
    let data = build_v2(input, at).unwrap();
    change.accept(&data, &input.sources[0].id, Some(CURSOR)).unwrap();
    store.commit(change).unwrap();
    store.publish().unwrap().unwrap()
}

#[test]
fn disjoint_date_rows_survive_repeated_time_updates() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), true);
    let mut input = sample().view().clone();
    input.sources = vec![input.sources.remove(1)];
    let source = &mut input.sources[0];
    source.complete_play_windows = None;
    source.games.truncate(1);
    let plays = source.games[0].play.as_mut().unwrap();
    let mut days = plays[0].active_dates.take().unwrap();
    let rest = days.split_off(6);
    for active_dates in [days, rest] {
        plays.insert(0, Play {
            window: "sep".to_owned(), seconds: None, active_dates: Some(active_dates),
        });
    }
    apply(&mut store, &input);
    let mut patch = input.clone();
    patch.sources[0].games[0].play = Some(vec![Play {
        window: "sep".into(), seconds: Some(72_000), active_dates: None,
    }]);
    let changed = apply(&mut store, &patch);
    let rows = changed.view().sources[0].games[0].play.as_ref().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].seconds, Some(72_000));
    assert_eq!(rows[0].active_dates.as_ref().unwrap().len(), 12);
    let repeat = apply(&mut store, &input);
    let rows = repeat.view().sources[0].games[0].play.as_ref().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].seconds, Some(68_400));
    assert_eq!(rows[0].active_dates.as_ref().unwrap().len(), 12);
}

#[test]
fn partial_replay_retains_the_known_instant_and_other_events() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), true);
    let mut input = sample().view().clone();
    input.sources.truncate(1);
    input.sources[0].complete_play_windows = None;
    input.windows.get_mut("aug").unwrap().coverage = Coverage::Partial;
    apply(&mut store, &input);
    let events = &mut input.sources[0].games[0].unlocks.as_mut().unwrap()[0].events;
    events.truncate(1);
    let original = events[0].at.take();
    events[0].title = Some("已核对".into());
    for _ in 0..2 {
        let output = apply(&mut store, &input);
        let events = &output.view().sources[0].games[0].unlocks.as_ref().unwrap()[0].events;
        assert_eq!(events.len(), 16);
        let event = events.iter().find(|e| e.id == "u01").unwrap();
        assert_eq!(event.at, original);
        assert_eq!(event.title.as_deref(), Some("已核对"));
    }
}

#[test]
fn only_confirmed_play_windows_can_remove_previous_durations() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let mut input = sample().view().clone();
    input.sources.truncate(1);
    let source = &mut input.sources[0];
    source.games.truncate(1);
    source.games[0].unlocks = None;
    source.games[0].play.as_mut().unwrap().remove(0);
    source.complete_play_windows = None;
    let patch = apply(&mut store, &input);
    let games = &patch.view().sources[0].games;
    assert_eq!(games[1].play.as_ref().unwrap().len(), 2);
    assert_eq!(games[2].play.as_ref().unwrap().len(), 1);
    input.sources[0].complete_play_windows = Some(vec!["aug".into()]);
    let complete = apply(&mut store, &input);
    let games = &complete.view().sources[0].games;
    assert_eq!(games[0].unlocks, sample().view().sources[0].games[0].unlocks);
    assert_eq!(games[0].play.as_ref().unwrap()[0].window, "returnDates");
    let clouds = games[1].play.as_ref().unwrap();
    assert_eq!(clouds.len(), 1);
    assert_eq!(clouds[0].window, "sep");
    assert_eq!(clouds[0].seconds, Some(28_800));
    assert!(games[2].play.as_ref().is_none_or(Vec::is_empty));
}

#[test]
fn annual_monthly_and_lifetime_evidence_remain_independent_on_replay() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    let mut input = sample().view().clone();
    input.sources.truncate(1);
    input.sources[0].games.truncate(1);
    let mut year = input.windows["aug"].clone();
    year.grain = crate::Grain::Year;
    year.from = "2026-01-01".into();
    year.until = "2027-01-01".into();
    input.windows.insert("calendar-year".into(), year);
    let game = &mut input.sources[0].games[0];
    game.lifetime_seconds = Some(120 * 3600);
    game.play.as_mut().unwrap().push(Play {
        window: "calendar-year".into(),
        seconds: Some(60 * 3600),
        active_dates: None,
    });
    let at = "2027-01-02T00:00:00Z".parse().unwrap();
    input.sources[0].last_success_at = Some("2027-01-01T23:00:00Z".into());
    let checked = build_v2(&input, at).unwrap();
    for _ in 0..2 {
        let mut refresh = store.begin(at).unwrap();
        refresh.accept(&checked, "demo-a", None).unwrap();
        store.commit(refresh).unwrap();
        store.publish().unwrap();
    }
    drop(store);
    let published = open(temp.path(), false).load().unwrap().snapshot.unwrap();
    let game = &published.view().sources[0].games[0];
    assert_eq!(game.lifetime_seconds, Some(120 * 3600));
    let by_window: BTreeMap<_, _> = game.play.iter().flatten()
        .filter_map(|p| p.seconds.map(|n| (p.window.as_str(), n)))
        .collect();
    assert_eq!(by_window, BTreeMap::from([("aug", 38 * 3600), ("calendar-year", 60 * 3600)]));
    assert_eq!(game.unlocks.as_ref().unwrap()[0].events.len(), 16);
}

#[test]
fn new_game_after_an_incomplete_refresh_retracts_only_the_affected_month_claim() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let mut delta = sample().view().clone();
    delta.sources.truncate(1);
    let source = &mut delta.sources[0];
    source.complete_play_windows = None;
    let mut late = source.games.pop().unwrap();
    late.id = "new-august-game".into();
    late.title = "新发现的合成游戏".into();
    source.games = vec![late];
    let result = apply(&mut store, &delta);
    let source = &result.view().sources[0];
    assert_eq!(source.complete_play_windows, Some(vec!["sep".into()]));
    assert_eq!(source.games.len(), 4);
    assert_eq!(result.view().sources[1], sample().view().sources[1]);
    drop(store);
    let mut reopened = open(temp.path(), false);
    assert_eq!(reopened.load().unwrap().snapshot.unwrap().view(), result.view());
}

#[test]
fn coarser_replay_preserves_an_undated_events_known_month() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), true);
    let mut input = sample().view().clone();
    input.sources.truncate(1);
    input.sources[0].games.truncate(1);
    let batch = &mut input.sources[0].games[0].unlocks.as_mut().unwrap()[0];
    batch.events.truncate(1);
    batch.events[0].at = None;
    apply(&mut store, &input);

    let mut year = input.windows["aug"].clone();
    year.from = "2026-01-01".into();
    year.until = "2027-01-01".into();
    year.grain = crate::Grain::Year;
    year.coverage = Coverage::Partial;
    input.windows.insert("year".into(), year);
    let batch = &mut input.sources[0].games[0].unlocks.as_mut().unwrap()[0];
    batch.window = "year".into();
    batch.events[0].title = Some("年度补充标题".into());
    let at = "2027-01-03T00:00:00Z".parse().unwrap();
    let later = build_v2(&input, at).unwrap();
    for _ in 0..2 {
        let mut change = store.begin(at).unwrap();
        change.accept(&later, "demo-a", None).unwrap();
        store.commit(change).unwrap();
        let published = store.publish().unwrap().unwrap();
        let batches = published.view().sources[0].games[0].unlocks.as_ref().unwrap();
        assert_eq!(batches.len(), 1);
        assert_eq!(batches[0].window, "aug");
        assert_eq!(batches[0].events[0].at, None);
        assert_eq!(batches[0].events[0].title.as_deref(), Some("年度补充标题"));
    }
}

#[test]
fn a_host_clock_rollback_cannot_publish_an_older_revision_timestamp() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let before = store.revisions().unwrap();
    assert!(matches!(
        store.begin(clock() - chrono::Duration::seconds(1)),
        Err(StoreError::StaleRefresh)
    ));
    assert_eq!(store.revisions().unwrap(), before);
    // 同一时间重放允许去重，时钟回正后恢复正常。
    let mut replay = store.begin(clock()).unwrap();
    replay.accept(&sample(), "demo-a", Some(CURSOR)).unwrap();
    store.commit(replay).unwrap();
    assert_eq!(store.publish().unwrap().unwrap().view(), sample().view());
}

fn late_august_day() -> ReadView {
    let mut input = sample().view().clone();
    input.sources.truncate(1);
    let mut day = input.windows["aug"].clone();
    day.from = "2026-08-31".into();
    day.until = "2026-09-01".into();
    day.grain = crate::Grain::Day;
    day.coverage = Coverage::Partial;
    input.windows = BTreeMap::from([("day".into(), day)]);
    let source = &mut input.sources[0];
    source.complete_play_windows = None;
    let mut game = source.games.pop().unwrap();
    game.id = "late".into();
    game.title = "临时合成记录".into();
    game.play = Some(vec![Play { window: "day".into(), seconds: Some(60), active_dates: None }]);
    source.games = vec![game];
    input
}

#[test]
fn a_new_day_must_not_leave_an_unsupported_month_complete_after_restart() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let delta = late_august_day();
    for _ in 0..2 {
        let changed = apply(&mut store, &delta);
        let first = &changed.view().sources[0];
        assert_eq!(first.complete_play_windows, Some(vec!["sep".into()]));
        assert_eq!(first.games.len(), 4);
        assert_eq!(first.games[3].play, delta.sources[0].games[0].play);
        assert_eq!(&first.games[..3], &sample().view().sources[0].games);
        assert_eq!(&changed.view().sources[1..], &sample().view().sources[1..]);
    }
    drop(store);
    let mut reloaded = open(temp.path(), false);
    let snapshot = reloaded.load().unwrap().snapshot.unwrap();
    assert_eq!(snapshot.view().sources[0].complete_play_windows, Some(vec!["sep".into()]));
    assert_eq!(reloaded.backup_state(), BackupState::Current);
    assert_eq!(reloaded.cursor("demo-a").unwrap().as_deref(), Some(CURSOR));
}

#[test]
fn a_complete_partition_can_invalidate_a_month_without_overwriting_its_original_seconds() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let mut patch = sample().view().clone();
    patch.sources.truncate(1);
    patch.sources[0].complete_play_windows = None;
    patch.sources[0].games.truncate(1);
    patch.sources[0].games[0].unlocks = None;
    for (slot, start, end, seconds) in [
        ("first", "2026-08-01", "2026-08-16", 64_800),
        ("last", "2026-08-16", "2026-09-01", 71_999),
    ] {
        let mut span = patch.windows["aug"].clone();
        span.grain = crate::Grain::Range;
        span.from = start.into();
        span.until = end.into();
        patch.windows.insert(slot.into(), span);
        patch.sources[0].games[0].play = Some(vec![Play {
            window: slot.into(), seconds: Some(seconds), active_dates: None,
        }]);
        let latest = apply(&mut store, &patch);
        let source = &latest.view().sources[0];
        let claims = source.complete_play_windows.as_ref().unwrap();
        assert_eq!(claims.iter().any(|s| s == "aug"), slot == "first");
        assert!(claims.iter().any(|s| s == "sep"));
        let rows = source.games[0].play.as_ref().unwrap();
        assert_eq!(rows.iter().find(|p| p.window == "aug").unwrap().seconds, Some(136_800));
    }
    drop(store);
    let mut reopened = open(temp.path(), false);
    let latest = reopened.load().unwrap().snapshot.unwrap();
    assert_eq!(latest.view().sources[0].complete_play_windows, Some(vec!["sep".into()]));
    // 原来合计少一秒。仅修好明细不能代替来源重报整月声明。
    patch.sources[0].games[0].play.as_mut().unwrap()[0].seconds = Some(72_000);
    let corrected = apply(&mut reopened, &patch);
    assert_eq!(corrected.view().sources[0].complete_play_windows, Some(vec!["sep".into()]));
    let confirmed = apply(&mut reopened, sample().view());
    let claims = confirmed.view().sources[0].complete_play_windows.as_ref().unwrap();
    assert!(claims.iter().any(|s| s == "aug"));
    assert!(claims.iter().any(|s| s == "sep"));
}

#[test]
fn a_new_contradictory_claim_cannot_advance_its_cursor_or_block_an_independent_source() {
    struct Replay;
    impl Connector for Replay {
        fn read(&self, req: ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure> {
            assert_eq!(req.cursor, Some(CURSOR));
            Ok(CompleteBatch { snapshot: updated(), next_cursor: Some(b"next-page".to_vec()) })
        }
    }

    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let previous = apply(&mut store, &late_august_day());
    let at = clock() + chrono::Duration::days(3);
    let result = SyncRound::default().run(&mut store, at, [
        ("demo-a", Access::Granted(&Replay)), ("demo-b", Access::Granted(&Replay)),
    ]).unwrap();
    assert!(matches!(result, RoundOutcome::Committed(_)));
    let after = store.load().unwrap().snapshot.unwrap();
    let a = &after.view().sources[0];
    assert_eq!(a.state, "failed");
    assert_eq!(a.games, previous.view().sources[0].games);
    assert_eq!(a.complete_play_windows, Some(vec!["sep".into()]));
    assert_eq!(a.last_success_at, previous.view().sources[0].last_success_at);
    assert_eq!(after.view().sources[1], updated().view().sources[1]);
    assert_eq!(store.failures().unwrap()["demo-a"], Failure::InvalidData);
    assert_eq!(store.cursor("demo-a").unwrap().as_deref(), Some(CURSOR));
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"next-page");

    // 明确补齐之前漏报的游戏，完整月才可恢复。旧的按日证据仍然保留。
    let mut full = sample().view().clone();
    let mut game = late_august_day().sources.remove(0).games.remove(0);
    game.play.as_mut().unwrap()[0].window = "aug".into();
    full.sources[0].games.push(game);
    let mut retry = store.begin(at).unwrap();
    retry.accept(&build_v2(&full, at).unwrap(), "demo-a", Some(b"consistent")).unwrap();
    store.commit(retry).unwrap();
    store.publish().unwrap();
    drop(store);
    let mut reopened = open(temp.path(), false);
    let good = reopened.load().unwrap().snapshot.unwrap();
    let source = &good.view().sources[0];
    assert_eq!(source.state, "ok");
    let mut complete = source.complete_play_windows.clone().unwrap();
    complete.sort();
    assert_eq!(complete, ["aug", "sep"]);
    let late = source.games.iter().find(|g| g.id == "late").unwrap();
    assert_eq!(late.play.as_ref().unwrap().len(), 2);
    assert_eq!(reopened.cursor("demo-a").unwrap().unwrap(), b"consistent");
    assert!(reopened.failures().unwrap().is_empty());
}

fn undated_unlock() -> ReadView {
    let mut doc = sample().view().clone();
    doc.sources.truncate(1);
    let source = &mut doc.sources[0];
    source.complete_play_windows = None;
    source.games.truncate(1);
    let game = &mut source.games[0];
    game.play = None;
    let events = &mut game.unlocks.as_mut().unwrap()[0].events;
    events.truncate(1);
    events[0].at = None;
    doc
}

#[test]
fn an_undated_replay_without_a_common_calendar_or_nested_range_cannot_move_an_event() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    let mut doc = undated_unlock();
    let initial = apply(&mut store, &doc);
    let at = clock() + chrono::Duration::days(3);
    let version = store.revisions().unwrap();
    let mut later = doc.windows["sep"].clone();
    later.coverage = Coverage::Partial;
    later.grain = crate::Grain::Range;
    doc.sources[0].games[0].unlocks.as_mut().unwrap()[0].window = "incoming".into();
    for (from, until, zone) in [
        ("2026-09-01", "2026-10-01", "Asia/Shanghai"),
        ("2026-08-20", "2026-09-05", "Asia/Shanghai"),
        ("2026-08-01", "2026-09-01", "UTC"),
    ] {
        later.from = from.into();
        later.until = until.into();
        later.zone = zone.into();
        doc.windows.insert("incoming".into(), later.clone());
        let mut round = store.begin(at).unwrap();
        let payload = build_v2(&doc, at).unwrap();
        assert_eq!(round.accept(&payload, "demo-a", Some(b"discard")), Err(StoreError::ConflictingWindow));
        assert_eq!(store.latest().unwrap().unwrap().view(), initial.view());
        assert_eq!(store.revisions().unwrap(), version);
        assert_eq!(store.cursor("demo-a").unwrap().as_deref(), Some(CURSOR));
    }
    // 有同一日历中的更窄证据可以定位到日，无需补造时间戳。
    later.zone = "Asia/Shanghai".into();
    later.from = "2026-08-20".into();
    later.until = "2026-08-21".into();
    doc.windows.insert("incoming".into(), later);
    let current = apply(&mut store, &doc);
    let events = current.view().sources[0].games[0].unlocks.as_ref().unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].window, "incoming");
    assert!(events[0].events[0].at.is_none());
}

#[test]
fn complete_withdrawal_and_replacement_can_correct_an_undated_month() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    let mut doc = undated_unlock();
    apply(&mut store, &doc);
    let batches = doc.sources[0].games[0].unlocks.as_mut().unwrap();
    let corrected = crate::UnlockBatch { window: "sep".into(), events: std::mem::take(&mut batches[0].events) };
    batches.push(corrected);
    let published = apply(&mut store, &doc);
    let updated = published.view().sources[0].games[0].unlocks.as_ref().unwrap();
    assert_eq!(updated.len(), 2);
    assert!(updated[0].events.is_empty());
    assert_eq!(updated[1].window, "sep");
    assert_eq!(updated[1].events[0].id, "u01");
    assert!(updated[1].events[0].at.is_none());
}
