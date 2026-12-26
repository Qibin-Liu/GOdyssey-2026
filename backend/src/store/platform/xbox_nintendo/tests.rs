use super::super::{
    PlatformError, StagedImport, commit_staged, parse_platform_input, preview_import,
};
use crate::{
    CheckedV2, Event, Grain, Mode, Window,
    store::{ProfileStore, Refresh},
};
use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};

fn instant(offset: i64) -> DateTime<Utc> {
    "2026-12-22T04:00:00Z".parse::<DateTime<Utc>>().unwrap() + Duration::days(offset)
}

fn preview(
    input: Value,
    prior: Option<&CheckedV2>,
    offset: i64,
) -> Result<StagedImport, PlatformError> {
    preview_import(
        &parse_platform_input(&input)?,
        prior,
        None,
        instant(offset),
        None,
    )
}

fn apply(input: Value, prior: Option<&CheckedV2>, offset: i64) -> CheckedV2 {
    let staged = preview(input, prior, offset).unwrap();
    let mut refresh = Refresh::preview_only(Mode::Personal, instant(offset), prior);
    refresh
        .accept(staged.patch.as_deref().unwrap(), &staged.preview.source_id, None)
        .unwrap();
    refresh.into_proposed().unwrap().unwrap()
}

fn xbox(row: Value) -> Value {
    json!({"kind":"xboxStructured","titles":[row]})
}

fn switch(row: Value) -> Value {
    json!({"kind":"nintendoActivity","titles":[row]})
}

#[test]
fn mixed_identity_rejects_the_full_batch_both_orders_and_preserves_the_original() {
    for (kind, identity, total, devices, field) in [
        ("xboxStructured", "scid", "minutesPlayed", ["PC", "Xbox Series X"], "xboxIdentityConflict"),
        ("xboxStructured", "titleId", "minutesPlayed", ["PC", "Xbox Series X"], "xboxIdentityConflict"),
        ("nintendoActivity", "titleId", "cumulativeMinutes", ["Switch", "Switch 2"], "nintendoIdentityConflict"),
    ] {
        let payload = |titles: Value| json!({"kind":kind, "titles":titles});
        let plain = json!({"title":"纸岛", "device":devices[0], (total):90});
        let marked = json!({"title":"  纸岛  ", "device":devices[1], (total):120, (identity):"paper-id"});
        let extra = json!({"title":"星灯", "device":devices[0], (total):60});
        for (first, other) in [(&plain, &marked), (&marked, &plain)] {
            let combined = payload(json!([extra, first, other]));
            assert_eq!(preview(combined, None, 0).err(), Some(PlatformError::invalid(field)));
            let initial = payload(json!([first]));
            let old = apply(initial.clone(), None, 0);
            let batch = payload(json!([extra, other]));
            assert_eq!(preview(batch, Some(&old), 1).err(), Some(PlatformError::invalid(field)));
            let games = &old.view().sources[0].games;
            assert_eq!(games.len(), 1);
            assert_eq!(games[0].lifetime_seconds, Some(first[total].as_u64().unwrap() * 60));
            assert!(preview(initial, Some(&old), 2).unwrap().patch.is_none());
            // 不同账号槽不互相限制。
            let mut separate = payload(json!([other]));
            separate["slot"] = json!(2);
            assert_eq!(apply(separate, Some(&old), 2).view().sources.len(), 2);
        }
    }
}

#[test]
fn preexisting_mixed_identities_block_only_the_affected_title() {
    for (kind, identity, total, field) in [
        ("xboxStructured", "scid", "minutesPlayed", "xboxIdentityConflict"),
        ("nintendoActivity", "titleId", "cumulativeMinutes", "nintendoIdentityConflict"),
    ] {
        let payload = |row: Value| json!({"kind":kind, "titles":[row]});
        let plain = payload(json!({"title":"纸岛", (total):90}));
        let marked = payload(json!({"title":"纸岛", (identity):"paper", (total):120}));
        let mut original = apply(plain.clone(), None, 0).view().clone();
        let other = apply(marked.clone(), None, 0);
        original.sources[0].games.push(other.view().sources[0].games[0].clone());
        let legacy = crate::build_v2(&original, instant(0)).unwrap();
        for row in [plain, marked] {
            assert_eq!(preview(row, Some(&legacy), 1).err(), Some(PlatformError::invalid(field)));
        }
        let unrelated = payload(json!({"title":"星灯", (total):60}));
        let after = apply(unrelated, Some(&legacy), 1);
        assert_eq!(after.view().sources[0].games.len(), 3);
        assert!(original.sources[0].games.iter()
            .all(|game| after.view().sources[0].games.contains(game)));
    }
}

#[test]
fn nintendo_local_name_key_cannot_be_reentered_as_a_title_id() {
    let plain = switch(json!({"title":"纸岛", "cumulativeMinutes":90}));
    let old = apply(plain, None, 0);
    let id = old.view().sources[0].games[0].id.strip_prefix("nsw-").unwrap();
    let copied = switch(json!({"title":"纸岛", "titleId":id, "cumulativeMinutes":120}));
    assert_eq!(
        preview(copied, Some(&old), 1).err(),
        Some(PlatformError::invalid("nintendoIdentityConflict"))
    );
}

#[test]
fn distinct_explicit_ids_never_collapse_by_name_or_device() {
    for (kind, identity, total, device) in [
        ("xboxStructured", "scid", "minutesPlayed", "PC"),
        ("xboxStructured", "titleId", "minutesPlayed", "Xbox Series X"),
        ("nintendoActivity", "titleId", "cumulativeMinutes", "Switch 2"),
    ] {
        let payload = |titles: Value| json!({"kind":kind, "titles":titles});
        let first = json!({"title":"Paper   Island", "device":device, (total):90, (identity):"title-a"});
        let second = json!({"title":"paper island", "device":device, (total):120, (identity):"title-b"});
        let combined = apply(payload(json!([first, second])), None, 0);
        let one = apply(payload(json!([first])), None, 0);
        let two = apply(payload(json!([second])), Some(&one), 1);
        assert_eq!(combined.view().sources[0].games, two.view().sources[0].games);
        assert_eq!(two.view().sources[0].games.len(), 2);
        let changed = json!({"title":"paper island", "device":device, (total):130, (identity):"TITLE-A"});
        let updated = apply(payload(json!([changed])), Some(&two), 2);
        let games = &updated.view().sources[0].games;
        assert_eq!(games.len(), 2);
        assert_eq!(games.iter().filter_map(|g| g.lifetime_seconds).sum::<u64>(), 250 * 60);
        let unnamed = json!({"title":"PAPER ISLAND", "device":device, (total):100});
        assert!(matches!(preview(payload(json!([unnamed])), Some(&two), 2), Err(PlatformError::InvalidInput { .. })));
    }
}

#[test]
fn xbox_notes_name_the_actual_identity_and_distinct_namespaces_are_not_comparable() {
    let pc = json!({"title":"Paper  Island", "device":"PC", "minutesPlayed":90});
    let console = json!({"title":"paper island", "device":"Xbox Series X", "minutesPlayed":120});
    let pair = |a: &Value, b: &Value| json!({"kind":"xboxStructured", "titles":[a, b]});
    for (key, expected) in [("", "同名"), ("scid", "相同 SCID"), ("titleId", "相同 TitleId")] {
        let (mut a, mut b) = (pc.clone(), console.clone());
        if !key.is_empty() {
            a[key] = json!("paper");
            b[key] = json!("PAPER");
        }
        let stage = preview(pair(&a, &b), None, 0).unwrap();
        assert_eq!(stage.preview.games.len(), 1);
        assert_eq!(stage.preview.games[0].lifetime_seconds, Some(120 * 60));
        let notes = stage.preview.notes.join(" ");
        assert!(notes.contains(expected));
        assert_eq!(notes.contains("SCID"), key == "scid");
    }
    let mut a = pc;
    let mut b = console;
    a["titleId"] = json!("paper");
    b["scid"] = json!("paper");
    let conflict = Some(PlatformError::invalid("xboxIdentityConflict"));
    assert_eq!(preview(pair(&a, &b), None, 0).err(), conflict);
    let old = apply(xbox(a), None, 0);
    assert_eq!(preview(xbox(b), Some(&old), 1).err(), conflict);
}

#[test]
fn switch_approximation_alone_cannot_supply_a_device_or_title_for_another_row() {
    let note = json!({
        "title":"纸岛", "device":"Switch 2", "titleId":"paper", "displayPlaytimeText":"约 90 分钟",
        "deviceLogs":[{"hardware":"Switch 2","reportedCumulativeMinutes":90}]
    });
    let exact = json!({"title":"Paper Island", "device":"Switch", "titleId":"PAPER", "cumulativeMinutes":30});
    for titles in [json!([note, exact]), json!([exact, note])] {
        let snapshot = apply(json!({"kind":"nintendoActivity", "titles":titles}), None, 0);
        let game = &snapshot.view().sources[0].games[0];
        assert_eq!(game.title, "Paper Island");
        assert_eq!(game.device.as_deref(), Some("Switch"));
        assert_eq!(game.lifetime_seconds, Some(1800));
    }
    let mut bad = note;
    bad["deviceLogs"][0]["hardware"] = json!("unrecognized");
    assert_eq!(preview(switch(bad), None, 0).err(), Some(PlatformError::invalid("device")));
}

fn achievement(entries: Value) -> Value {
    xbox(json!({"title":"纸岛", "scid":"paper", "achievements":entries}))
}

fn only_achievement(snapshot: &CheckedV2) -> (&Window, &Event) {
    let game = &snapshot.view().sources[0].games[0];
    assert!(game.play.is_none() && game.lifetime_seconds.is_none());
    let batches = game.unlocks.as_deref().unwrap();
    assert_eq!(batches.len(), 1);
    assert_eq!(batches[0].events.len(), 1);
    (&snapshot.view().windows[&batches[0].window], &batches[0].events[0])
}

#[test]
fn xbox_date_only_round_trips_without_fabricating_a_time_or_play() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("isolated-date");
    let data = achievement(json!([{"id":"light","title":"点灯","unlockedOn":"2026-09-01"}]));
    let staged = preview_import(
        &parse_platform_input(&data).unwrap(),
        None, None, instant(0), Some("Asia/Hong_Kong"),
    ).unwrap();
    assert!(staged.preview.notes.iter().any(|note| note.contains("仅有日期")));
    assert_eq!(staged.preview.games[0].active_days, 0);
    {
        let mut profile = ProfileStore::open(&root, "local").unwrap();
        commit_staged(&mut profile, None, &staged, &staged.preview.preview_token, None, instant(0)).unwrap();
    }
    let mut profile = ProfileStore::open(&root, "local").unwrap();
    let saved = profile.load().unwrap().snapshot.unwrap();
    let (window, event) = only_achievement(&saved);
    assert_eq!(window.grain, Grain::Day);
    assert_eq!(window.zone, "Asia/Hong_Kong");
    assert_eq!(window.from, "2026-09-01");
    assert_eq!(window.until, "2026-09-02");
    assert_eq!(event.id, "light");
    assert_eq!(event.title.as_deref(), Some("点灯"));
    assert_eq!(event.at, None);
    assert!(preview(data, Some(&saved), 1).unwrap().patch.is_none());
}

#[test]
fn xbox_dates_follow_the_report_zone_across_utc_month_end_in_both_directions() {
    for (zone, day, matching, conflicting) in [
        ("Asia/Hong_Kong", "2026-09-01", "2026-08-31T16:00:00Z", "2026-08-31T15:59:59Z"),
        ("America/Los_Angeles", "2026-08-31", "2026-09-01T06:59:59Z", "2026-09-01T07:00:00Z"),
    ] {
        let input = achievement(json!([{"id":"a", "unlockedOn":day}]));
        let staged = preview_import(
            &parse_platform_input(&input).unwrap(),
            None, None, instant(0), Some(zone),
        ).unwrap();
        let old = staged.patch.as_deref().unwrap();
        let precise = |at: &str| achievement(json!([{"id":"a", "timeUnlocked":at}]));
        assert_eq!(preview(precise(conflicting), Some(old), 1).err(), Some(PlatformError::ConflictingHistory));
        let updated = apply(precise(matching), Some(old), 1);
        let (_, event) = only_achievement(&updated);
        assert_eq!(event.at.as_deref(), Some(matching));
        assert!(preview(input, Some(&updated), 2).unwrap().patch.is_none());
    }
}

#[test]
fn xbox_lifetime_then_local_day_then_instant_retains_one_strongest_record() {
    let unknown = achievement(json!([{"id":"light","title":"点灯","timeUnlocked":null}]));
    let day = achievement(json!([{"id":"light","unlockedOn":"2026-09-01"}]));
    let precise = achievement(json!([{"id":"light","timeUnlocked":"2026-08-31T16:00:00Z"}]));
    let first = apply(unknown.clone(), None, 0);
    let (span, event) = only_achievement(&first);
    assert_eq!(span.grain, Grain::Range);
    assert_eq!(event.at, None);
    let next = apply(day.clone(), Some(&first), 1);
    let (span, event) = only_achievement(&next);
    assert_eq!(span.grain, Grain::Day);
    assert_eq!(span.from, "2026-09-01");
    assert_eq!(span.zone, next.view().report_zone);
    assert_eq!(event.at, None);
    assert_eq!(event.title.as_deref(), Some("点灯"));
    assert!(preview(unknown.clone(), Some(&next), 2).unwrap().patch.is_none());
    let final_state = apply(precise.clone(), Some(&next), 2);
    let (span, event) = only_achievement(&final_state);
    assert_eq!(span.zone, "UTC");
    assert_eq!(span.from, "2026-08-31");
    assert_eq!(event.at.as_deref(), Some("2026-08-31T16:00:00Z"));
    assert_eq!(event.title.as_deref(), Some("点灯"));
    let equivalent = achievement(json!([{"id":"light","timeUnlocked":"2026-09-01T00:00:00+08:00"}]));
    for repeat in [unknown, day, precise, equivalent] {
        assert!(preview(repeat, Some(&final_state), 3).unwrap().patch.is_none());
    }
    for evidence in [
        json!({"id":"light","unlockedOn":"2026-08-31"}),
        json!({"id":"light","timeUnlocked":"2026-08-31T15:59:59.9999999Z"}),
        json!({"id":"light","title":"另一项"}),
        json!({"id":"light","isRevoked":true}),
    ] {
        for old in [&next, &final_state] {
            assert_eq!(
                preview(achievement(json!([evidence])), Some(old), 3).err(),
                Some(PlatformError::ConflictingHistory)
            );
        }
    }
    let impossible = achievement(json!([{"id":"light","unlockedOn":"2026-12-23"}]));
    assert_eq!(preview(impossible, Some(&first), 2).err(), Some(PlatformError::ConflictingHistory));
}

#[test]
fn xbox_batch_evidence_is_order_independent_and_contradictions_stop_the_batch() {
    let unknown = json!({"id":"a","title":"岛"});
    let date = json!({"id":"a","unlockedOn":"2026-09-01"});
    let instant = json!({"id":"a","timeUnlocked":"2026-08-31T16:00:01Z"});
    for values in [
        json!([unknown,date,instant]), json!([unknown,instant,date]),
        json!([date,unknown,instant]), json!([date,instant,unknown]),
        json!([instant,date,unknown]), json!([instant,unknown,date]),
    ] {
        let saved = apply(achievement(values), None, 0);
        let (_, event) = only_achievement(&saved);
        assert_eq!(event.title.as_deref(), Some("岛"));
        assert_eq!(event.at.as_deref(), Some("2026-08-31T16:00:01Z"));
    }
    for bad in [
        json!({"id":"a","unlockedOn":"2026-08-31"}),
        json!({"id":"a","timeUnlocked":"2026-08-31T15:59:59Z"}),
        json!({"id":"a","isRevoked":true}),
    ] {
        for values in [json!([date,bad]), json!([bad,date])] {
            assert_eq!(preview(achievement(values), None, 0).err(), Some(PlatformError::ConflictingHistory));
        }
    }
}

#[test]
fn xbox_coarser_name_only_update_preserves_day_or_exact_window() {
    for first in [
        json!({"id":"a"}),
        json!({"id":"a","unlockedOn":"2026-09-01"}),
        json!({"id":"a","timeUnlocked":"2026-08-31T16:00:01Z"}),
    ] {
        let old = apply(achievement(json!([first])), None, 0);
        let name = achievement(json!([{"id":"a","title":"纸灯"}]));
        let later = apply(name.clone(), Some(&old), 2);
        let (prior, original) = only_achievement(&old);
        let (window, event) = only_achievement(&later);
        assert_eq!(window, prior);
        assert_eq!(event.at, original.at);
        assert_eq!(event.title.as_deref(), Some("纸灯"));
        assert!(preview(name, Some(&later), 3).unwrap().patch.is_none());
    }
}

#[test]
fn xbox_calendar_field_rejects_invalid_dates_and_dual_precision() {
    for day in ["", "1970-01-01", "2005-11-21", "2026-02-29", "2026-12-23", "2026-08-03T00:00:00Z"] {
        let payload = achievement(json!([{"id":"a","unlockedOn":day}]));
        assert_eq!(preview(payload, None, 0).err(), Some(PlatformError::invalid("unlockedOn")));
    }
    let payload = achievement(json!([{
        "id":"a", "unlockedOn":"2026-09-01", "timeUnlocked":"2026-08-31T16:00:00Z"
    }]));
    assert_eq!(preview(payload, None, 0).err(), Some(PlatformError::invalid("unlockedOn")));
}

#[test]
fn xbox_supplements_distinct_days_and_events_without_regressing_the_total_or_device() {
    let first = apply(xbox(json!({
        "scid":"rain", "title":"雨", "device":"PC", "minutesPlayed":100,
        "sessions":[{"date":"2026-10-06","minutes":35}],
        "achievements":[{"id":"a","timeUnlocked":"2026-10-06T11:00:00Z"}]
    })), None, 0);
    let next = apply(xbox(json!({
        "scid":"RAIN", "title":"雨", "device":"Xbox Series X", "minutesPlayed":70,
        "sessions":[{"date":"2026-10-07","minutes":null}],
        "achievements":[{"id":"b","timeUnlocked":"2026-10-07T12:00:00Z"}]
    })), Some(&first), 1);
    let game = &next.view().sources[0].games[0];
    assert_eq!(game.play.as_deref().unwrap().len(), 2);
    assert_eq!(game.unlocks.as_deref().unwrap().len(), 2);
    assert_eq!(game.lifetime_seconds, Some(6000));
    assert_eq!(game.device.as_deref(), Some("PC / Xbox Series X"));
}

#[test]
fn xbox_undated_can_be_supplemented_the_next_day_and_refined_once() {
    let first = apply(xbox(json!({"title":"灯","achievements":[{"id":"a"}]})), None, 0);
    let pair = xbox(json!({"title":"灯","achievements":[{"id":"a"},{"id":"b"}]}));
    let next = apply(pair, Some(&first), 1);
    let precise = xbox(json!({
        "title":"灯","achievements":[{"id":"a","timeUnlocked":"2026-08-31T15:59:59.9999999Z"}]
    }));
    let refined = apply(precise.clone(), Some(&next), 2);
    let events: Vec<_> = refined.view().sources[0].games[0]
        .unlocks
        .iter()
        .flatten()
        .flat_map(|batch| &batch.events)
        .collect();
    assert_eq!(events.len(), 2);
    let event = events.iter().find(|e| e.id == "a").unwrap();
    let at = event.at.as_deref().unwrap().parse::<DateTime<Utc>>().unwrap();
    assert_eq!(at.timestamp_subsec_nanos(), 999_999_900);
    assert!(preview(precise, Some(&refined), 3).unwrap().patch.is_none());
}

#[test]
fn xbox_changed_timestamp_is_not_silently_replaced() {
    let unlock = |time: &str| {
        xbox(json!({"title":"桥","achievements":[{"id":"a","timeUnlocked":time}]}))
    };
    let old = apply(unlock("2026-08-31T15:59:59Z"), None, 0);
    assert_eq!(
        preview(unlock("2026-08-31T16:00:00Z"), Some(&old), 1).err(),
        Some(PlatformError::ConflictingHistory)
    );
}

#[test]
fn switch_same_day_duplicates_do_not_double_or_inflate_lifetime() {
    let log = |hw: &str| json!({
        "hardware":hw, "reportedCumulativeMinutes":40,
        "daily":[{"date":"2026-10-08","minutes":40}]
    });
    let data = switch(json!({
        "title":"船", "deviceLogs":[log("Switch"),log("Switch 2")]
    }));
    let first = apply(data.clone(), None, 0);
    let game = &first.view().sources[0].games[0];
    assert_eq!(game.play.as_deref().unwrap()[0].seconds, Some(2400));
    assert_eq!(game.lifetime_seconds, Some(2400));
    assert!(preview(data, Some(&first), 1).unwrap().patch.is_none());
}

#[test]
fn switch_separate_days_and_generations_preserve_prior_precision() {
    let first = apply(switch(json!({"title":"桥","device":"Switch","cumulativeMinutes":90,
        "daily":[{"date":"2026-10-02","minutes":45}]})), None, 0);
    let next = apply(switch(json!({"title":"桥","device":"Switch 2","cumulativeMinutes":30,
        "daily":[{"date":"2026-10-02"},{"date":"2026-10-03","minutes":0}]})), Some(&first), 1);
    let game = &next.view().sources[0].games[0];
    let plays = game.play.as_deref().unwrap();
    assert_eq!(plays.len(), 2);
    assert_eq!(plays[0].seconds, Some(2700));
    assert_eq!(plays[1].seconds, Some(0));
    assert_eq!(game.lifetime_seconds, Some(5400));
    assert_eq!(game.device.as_deref(), Some("Switch / Switch 2"));
}

#[test]
fn switch_threshold_cannot_write_a_numeric_value_through_a_device_log() {
    let record = switch(json!({
        "title":"雨","displayPlaytimeText":"少於 1 小時","cumulativeMinutes":60,
        "deviceLogs":[{"hardware":"Switch 2","reportedCumulativeMinutes":60}]
    }));
    let staged = preview(record, None, 0).unwrap();
    assert!(!staged.preview.warnings.is_empty());
    assert!(staged.patch.is_none());
}

#[test]
fn zero_daily_duration_is_known_but_does_not_invent_an_active_day() {
    let days = json!([{"date":"2026-10-05","minutes":0},{"date":"2026-10-06","minutes":null}]);
    for payload in [
        xbox(json!({"title":"船","sessions":days})),
        switch(json!({"title":"船","daily":days})),
    ] {
        let staged = preview(payload, None, 0).unwrap();
        assert_eq!(staged.preview.games[0].active_days, 1);
        let game = &staged.patch.as_ref().unwrap().view().sources[0].games[0];
        let plays = game.play.as_deref().unwrap();
        assert_eq!(plays[0].seconds, Some(0));
        assert_eq!(plays[1].seconds, None);
    }
}

#[test]
fn same_day_known_zero_and_separate_activity_agree_in_one_or_two_imports() {
    for (kind, field) in [("xboxStructured", "sessions"), ("nintendoActivity", "daily")] {
        let row = |minutes: Option<u64>| {
            json!({"title":"船",(field):[{"date":"2026-09-03","minutes":minutes}]})
        };
        let payload = |titles: Value| json!({"kind":kind, "titles":titles});
        for (a, b) in [(row(None), row(Some(0))), (row(Some(0)), row(None))] {
            let first = apply(payload(json!([a])), None, 0);
            let next = apply(payload(json!([b])), Some(&first), 1);
            let joined = apply(payload(json!([a, b])), None, 1);
            let expected = &next.view().sources[0].games[0];
            let day = &expected.play.as_ref().unwrap()[0];
            assert_eq!(day.seconds, Some(0));
            assert_eq!(day.active_dates.as_ref().unwrap(), &["2026-09-03"]);
            assert_eq!(&joined.view().sources[0].games[0], expected);
        }
    }
}

#[test]
fn repeated_account_days_across_devices_preserve_one_reading_and_both_devices() {
    for (kind, field, devices) in [
        ("xboxStructured", "sessions", ["PC", "Xbox Series X"]),
        ("nintendoActivity", "daily", ["Switch", "Switch 2"]),
    ] {
        let row = |device: &str, minutes: u64| {
            json!({"title":"船","device":device,(field):[{"date":"2026-09-03","minutes":minutes}]})
        };
        let payload = |titles: Value| json!({"kind":kind, "titles":titles});
        let first = row(devices[0], 15);
        let same_day = row(devices[1], 15);
        let joined = payload(json!([first, same_day]));
        let snapshot = apply(joined.clone(), None, 0);
        let separate = apply(payload(json!([first])), None, 0);
        let combined = apply(payload(json!([same_day])), Some(&separate), 1);
        let expected = &snapshot.view().sources[0].games[0];
        assert_eq!(expected.device.as_ref().unwrap(), &devices.join(" / "));
        assert_eq!(expected.play.as_ref().unwrap().len(), 1);
        assert_eq!(expected.play.as_ref().unwrap()[0].seconds, Some(900));
        assert!(expected.lifetime_seconds.is_none());
        assert_eq!(&combined.view().sources[0].games[0], expected);
        assert!(preview(joined, Some(&combined), 2).unwrap().patch.is_none());
        let ambiguous = payload(json!([first, row(devices[1], 16)]));
        assert_eq!(preview(ambiguous, None, 0).err(), Some(PlatformError::ConflictingHistory));
    }
}

#[test]
fn switch_explicit_date_can_coexist_with_zero_and_an_unspecified_device() {
    let record = switch(json!({
        "title":"风","activeDates":["2026-09-03"],
        "daily":[{"date":"2026-09-03","minutes":0}]
    }));
    let stage = preview(record, None, 0).unwrap();
    assert_eq!(stage.preview.games[0].active_days, 1);
    let game = &stage.patch.as_ref().unwrap().view().sources[0].games[0];
    assert_eq!(game.play.as_ref().unwrap()[0].seconds, Some(0));
    assert!(game.lifetime_seconds.is_none());
    assert!(game.device.is_none());
}

#[test]
fn same_day_ambiguous_minutes_are_rejected_and_unknown_never_erases_a_known_value() {
    for kind in ["xboxStructured", "nintendoActivity"] {
        let field = if kind == "xboxStructured" {
            "sessions"
        } else {
            "daily"
        };
        let reading = |minutes: Option<u64>| json!({"kind":kind, "titles":[{
            "title":"塔", (field):[{"date":"2026-09-07","minutes":minutes}]
        }]});
        let unknown = apply(reading(None), None, 0);
        let known = apply(reading(Some(40)), Some(&unknown), 1);
        assert_eq!(known.view().sources[0].games[0].play.as_ref().unwrap()[0].seconds, Some(2400));
        let repeated = preview(reading(None), Some(&known), 2).unwrap();
        assert!(repeated.preview.summary.unchanged && repeated.patch.is_none());
        assert_eq!(
            preview(reading(Some(30)), Some(&known), 3).err(),
            Some(PlatformError::ConflictingHistory)
        );
        assert!(matches!(
            preview(reading(Some(1441)), None, 0),
            Err(PlatformError::InvalidInput { .. })
        ));
    }
}

#[test]
fn switch_daily_and_device_breakdown_count_once_and_cannot_override_a_measured_zero() {
    let day = |minutes| json!({"date":"2026-09-02", "minutes":minutes});
    let payload = |total| switch(json!({
        "title":"河", "cumulativeMinutes":0, "daily":total,
        "deviceLogs":[
            {"hardware":"Switch", "daily":[day(25)]},
            {"hardware":"Switch 2", "daily":[day(20)]}
        ]
    }));
    for rows in [json!([]), json!([day(45)])] {
        let staged = preview(payload(rows), None, 0).unwrap();
        let game = &staged.patch.as_ref().unwrap().view().sources[0].games[0];
        assert_eq!(game.play.as_ref().unwrap()[0].seconds, Some(2700));
        assert_eq!(game.lifetime_seconds, Some(0));
        assert!(!staged.preview.warnings.is_empty());
    }
    assert_eq!(
        preview(payload(json!([day(10)])), None, 0).err(),
        Some(PlatformError::ConflictingHistory)
    );
    let impossible = switch(json!({"title":"河","deviceLogs":[
        {"hardware":"Switch","daily":[day(1200)]},{"hardware":"Switch 2","daily":[day(300)]}
    ]}));
    assert_eq!(preview(impossible, None, 0).err(), Some(PlatformError::invalid("dailyMinutes")));
}

#[test]
fn switch_approximation_alone_does_not_update_existing_title_or_erase_an_exact_total() {
    let original = switch(json!({"title":"河","device":"Switch 2","cumulativeMinutes":300}));
    let old = apply(original, None, 0);
    for text in ["少於 1 小時", "約30時間", "a few minutes", "至少 60 小时", "1時間未満"] {
        let staged = preview(switch(json!({
            "title":"河","displayPlaytimeText":text,"cumulativeMinutes":3600
        })), Some(&old), 1).unwrap();
        assert!(staged.patch.is_none() && staged.preview.summary.unchanged);
        assert!(!staged.preview.warnings.is_empty());
    }
    let augmented = apply(switch(json!({
        "title":"河","displayPlaytimeText":"約 30 時間","cumulativeMinutes":1800,
        "daily":[{"date":"2026-12-01","minutes":15}]
    })), Some(&old), 1);
    let game = &augmented.view().sources[0].games[0];
    assert_eq!(game.device.as_deref(), Some("Switch 2"));
    assert_eq!(game.lifetime_seconds, Some(18000));
    assert_eq!(game.play.as_ref().unwrap()[0].seconds, Some(900));
    assert!(game.unlocks.is_none());
}

#[test]
fn switch_preserves_outer_dates_across_older_extract_and_later_play() {
    let first = apply(switch(json!({
        "title":"桥","firstPlayedOn":"2026-08-02","lastPlayedOn":"2026-11-09"
    })), None, 0);
    let older = switch(json!({
        "title":"桥","firstPlayedOn":"2026-09-01","lastPlayedOn":"2026-10-06"
    }));
    assert!(preview(older, Some(&first), 1).unwrap().patch.is_none());
    let next = apply(switch(json!({"title":"桥","activeDates":["2026-11-10"]})), Some(&first), 1);
    let game = &next.view().sources[0].games[0];
    assert_eq!(game.first_played_on.as_deref(), Some("2026-08-02"));
    assert_eq!(game.last_played_on.as_deref(), Some("2026-11-10"));
    assert_eq!(game.lifetime_seconds, None);
}

#[test]
fn xbox_timed_achievement_survives_coarse_repeat_and_conflicting_revocation_is_not_silent() {
    let original = xbox(json!({
        "title":"灯","achievements":[{"id":"a","timeUnlocked":"2026-08-31T16:00:00Z"}]
    }));
    let old = apply(original, None, 0);
    let coarse = xbox(json!({"title":"灯","achievements":[{"id":"a"}]}));
    assert!(preview(coarse, Some(&old), 1).unwrap().patch.is_none());
    let revoked = xbox(json!({"title":"灯","achievements":[{"id":"a","isRevoked":true}]}));
    assert_eq!(preview(revoked, Some(&old), 2).err(), Some(PlatformError::ConflictingHistory));
    let precise = xbox(json!({
        "title":"灯","achievements":[{"id":"a","timeUnlocked":"2026-09-01T00:00:00+08:00"}]
    }));
    assert!(preview(precise, Some(&old), 2).unwrap().patch.is_none());
}

#[test]
fn xbox_switch_commit_reopen_and_replay_are_isolated_by_slot() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().join("isolated");
    let rows = [
        xbox(json!({
            "title":"羽","scid":"wind","device":"PC","minutesPlayed":0,
            "achievements":[{"id":"a"}]
        })),
        switch(json!({
            "title":"船","titleId":"boat","device":"Switch",
            "daily":[{"date":"2026-10-06","minutes":30}]
        })),
        xbox(json!({
            "title":"羽","scid":"wind","device":"Xbox Series X","minutesPlayed":45,
            "achievements":[{"id":"b"}]
        })),
        switch(json!({
            "title":"船","titleId":"boat","device":"Switch 2",
            "activeDates":["2026-10-07"],"cumulativeMinutes":70
        })),
        json!({
            "kind":"xboxStructured","slot":2,
            "titles":[{"title":"羽","scid":"wind","minutesPlayed":5}]
        }),
    ];
    for (index, row) in rows.iter().enumerate() {
        let mut profile = ProfileStore::open(&root, "local").unwrap();
        let old = profile.load().unwrap().snapshot;
        let staged = preview(row.clone(), old.as_ref(), index as i64).unwrap();
        assert!(!staged.preview.summary.unchanged);
        commit_staged(
            &mut profile,
            None,
            &staged,
            &staged.preview.preview_token,
            None,
            instant(index as i64),
        )
        .unwrap();
    }
    let mut profile = ProfileStore::open(&root, "local").unwrap();
    let snap = profile.load().unwrap().snapshot.unwrap();
    let sources = &snap.view().sources;
    let game = |id: &str| &sources.iter().find(|s| s.id == id).unwrap().games[0];
    assert_eq!(sources.len(), 3);
    assert_eq!(game("xbox-local-1").lifetime_seconds, Some(2700));
    assert_eq!(game("xbox-local-1").unlocks.as_ref().unwrap().len(), 2);
    assert_eq!(game("xbox-local-2").lifetime_seconds, Some(300));
    assert_eq!(game("nintendo-local-1").lifetime_seconds, Some(4200));
    assert_eq!(game("nintendo-local-1").play.as_ref().unwrap().len(), 2);
    for row in rows {
        let repeated = preview(row, Some(&snap), 6).unwrap();
        assert!(repeated.preview.summary.unchanged && repeated.patch.is_none());
        let after = commit_staged(
            &mut profile,
            None,
            &repeated,
            &repeated.preview.preview_token,
            None,
            instant(6),
        )
        .unwrap()
        .unwrap();
        assert_eq!(snap.generated_at(), after.generated_at());
        assert_eq!(snap.view(), after.view());
    }
}
