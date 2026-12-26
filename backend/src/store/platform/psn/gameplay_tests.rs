//! 只使用合成记录和隔离的临时 SQLite 档案。

use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};
use tempfile::tempdir;

use crate::{
    CheckedV2, Play,
    store::{
        ProfileStore,
        platform::{
            PlatformError, StagedImport, commit_staged, parse_platform_input, preview_import,
        },
    },
};

fn now(step: i64) -> DateTime<Utc> {
    "2026-12-25T04:00:00Z".parse::<DateTime<Utc>>().unwrap() + Duration::minutes(step)
}

fn row(date: &str, seconds: Option<u64>) -> Value {
    json!({"title":"纸船","playedAt":date,"durationSeconds":seconds})
}

fn payload(rows: Vec<Value>) -> Value {
    json!({"kind":"psnGameplay","rows":rows})
}

fn preview(
    input: &Value,
    baseline: Option<&CheckedV2>,
    step: i64,
) -> Result<StagedImport, PlatformError> {
    preview_import(
        &parse_platform_input(input)?,
        baseline,
        None,
        now(step),
        Some("Asia/Hong_Kong"),
    )
}

fn plays(snapshot: &CheckedV2) -> &[Play] {
    snapshot.view().sources[0].games[0].play.as_deref().unwrap()
}

fn review(dates: &[usize], skip: &[usize]) -> PlatformError {
    PlatformError::GameplayReview { dates: dates.to_vec(), skip: skip.to_vec() }
}

#[test]
fn explicit_null_round_trips_and_malformed_or_missing_seconds_are_rejected() {
    for duration in [None, Some(0), Some(86_400)] {
        let data = payload(vec![row("2026-05-20", duration)]);
        let parsed = parse_platform_input(&data).unwrap();
        let serialized = serde_json::to_value(parsed).unwrap();
        assert_eq!(
            serialized["rows"][0].get("durationSeconds"),
            Some(&json!(duration))
        );
    }
    let missing = payload(vec![json!({"title":"纸船","playedAt":"2026-05-20"})]);
    assert_eq!(parse_platform_input(&missing).err(), Some(PlatformError::invalid("payload")));
    for bad in [json!(-1), json!(""), json!("0"), json!(0.5), json!(false)] {
        let mut invalid = row("2026-05-20", None);
        invalid["durationSeconds"] = bad;
        assert_eq!(
            parse_platform_input(&payload(vec![invalid])).err(),
            Some(PlatformError::invalid("payload"))
        );
    }
}

#[test]
fn unknown_dates_zero_and_partial_totals_report_only_available_evidence() {
    let data = payload(vec![
        row("2026-05-20T16:05:00Z", None),
        row("2026-05-20T16:05:00Z", None),
        row("2026-05-22", Some(0)),
        row("2026-05-23 08:30", Some(0)),
        row("2026-05-23 09:30", None),
        row("2026-05-24 09:30", None),
        row("2026-05-24 12:30", Some(1200)),
        row("2026-05-24 12:30", Some(1200)),
        row("2026-05-24 15:00", Some(300)),
    ]);
    let staged = preview(&data, None, 0).unwrap();
    assert_eq!(staged.preview.games[0].active_days, 3);
    assert_eq!(staged.preview.summary.period_play_rows, 4);
    assert!(staged.preview.games[0].lifetime_seconds.is_none());
    assert!(staged.preview.warnings.iter().any(|s| s.contains("3 条")));
    let days = plays(staged.patch.as_ref().unwrap());
    assert_eq!(days[0].seconds, None);
    assert_eq!(days[0].active_dates.as_ref().unwrap(), &["2026-05-21"]);
    assert_eq!(days[1].seconds, Some(0));
    assert!(days[1].active_dates.is_none());
    assert_eq!(days[2].seconds, Some(0));
    assert_eq!(days[2].active_dates.as_ref().unwrap(), &["2026-05-23"]);
    assert_eq!(days[3].seconds, Some(1500));
    assert_eq!(days[3].active_dates.as_ref().unwrap(), &["2026-05-24"]);
}

#[test]
fn equivalent_instants_and_calendar_spellings_count_once_without_losing_distinct_times() {
    let mut data = payload(vec![
        row("2026-05-20T16:05:00Z", Some(900)),
        row("2026-05-21T00:05:00+08:00", Some(900)),
        row("2026-05-21T01:05:00+08:00", Some(300)),
        row("2026/05/22", Some(120)),
        row("2026-05-22", Some(120)),
        row("2026/05/23 08:15", None),
        row("2026-05-23 08:15:00", None),
        row("2026-05-24T00:00", Some(90)),
        row("2026-05-24 00:00:00.000", Some(90)),
        row("2026-05-24T00:00:00.123", Some(50)),
        row("2026-05-23T16:00:00.123Z", Some(50)),
        row("2026-05-24 00:00:00.124", Some(40)),
    ]);
    data["rows"][0]["totalSessions"] = json!(7);
    let staged = preview(&data, None, 0).unwrap();
    let days = plays(staged.patch.as_ref().unwrap());
    assert_eq!(days.len(), 4);
    assert_eq!(days[0].seconds, Some(1200));
    assert_eq!(days[1].seconds, Some(120));
    assert_eq!(days[2].seconds, None);
    assert_eq!(days[3].seconds, Some(180));
    assert!(staged.preview.warnings.iter().any(|s| s.contains("1 条")));
    assert_eq!(staged.preview.warnings.len(), 1);
    assert!(staged.preview.notes.iter().any(|s| s.contains("5 条重复")));
}

#[test]
fn known_and_unknown_on_the_same_date_are_independent_in_either_order() {
    for seconds in [0, 300] {
        let date_only = row("2026-05-20", Some(seconds));
        let mut unknown = row("2026/05/20", None);
        unknown["totalSessions"] = json!(999);
        for batch in [
            vec![unknown.clone(), date_only.clone()],
            vec![date_only, unknown],
        ] {
            let staged = preview(&payload(batch), None, 0).unwrap();
            let days = plays(staged.patch.as_ref().unwrap());
            assert_eq!(days.len(), 1);
            assert_eq!(days[0].seconds, Some(seconds));
            assert_eq!(days[0].active_dates.as_ref().unwrap(), &["2026-05-20"]);
            assert_eq!(staged.preview.warnings.len(), 1);
        }
    }
}

#[test]
fn different_date_formats_replay_against_existing_rows_without_crossing_slots() {
    let original = payload(vec![row("2026/05/21 00:05", Some(720))]);
    let first = preview(&original, None, 0).unwrap();
    let old = first.patch.as_deref();
    for at in [
        "2026-05-20T16:05:00Z",
        "2026-05-21T00:05:00+08:00",
        "2026-05-21T00:05:00",
        "2026-05-21 00:05:00",
        "2026-05-21",
    ] {
        for seconds in [None, Some(720)] {
            let repeated = preview(&payload(vec![row(at, seconds)]), old, 1).unwrap();
            assert!(repeated.preview.summary.unchanged && repeated.patch.is_none());
        }
    }
    let mut other_slot = payload(vec![row("2026-05-21", Some(900))]);
    other_slot["slot"] = json!(2);
    let staged = preview(&other_slot, old, 2).unwrap();
    assert_eq!(staged.preview.summary.new_games, 1);
    assert_eq!(staged.preview.source_id, "psn-local-2");
}

#[test]
fn contradictory_precise_readings_for_one_time_are_not_added_together() {
    for (a, b) in [
        ("2026-05-20T16:05:00Z", "2026-05-21T00:05:00+08:00"),
        ("2026-05-21 00:05", "2026-05-21 00:05:00"),
        ("2026-05-21", "2026/05/21"),
    ] {
        let data = payload(vec![row(a, Some(120)), row(b, Some(30))]);
        assert_eq!(preview(&data, None, 0).err(), Some(review(&[1, 2], &[])));
    }
}

#[test]
fn unknown_seconds_never_bypass_calendar_validation_or_daily_limits() {
    for date in ["", "2026-02-29", "1993-12-31", "2026-12-26"] {
        let data = payload(vec![row(date, None)]);
        assert_eq!(preview(&data, None, 0).err(), Some(PlatformError::GameplayDate { row: 1 }));
    }
    let day = payload(vec![row("2026-05-05", Some(86_400)), row("2026-05-05", None)]);
    let staged = preview(&day, None, 0).unwrap();
    assert_eq!(plays(staged.patch.as_ref().unwrap())[0].seconds, Some(86_400));
    let invalid = payload(vec![row("2026-05-05", Some(86_401))]);
    assert_eq!(preview(&invalid, None, 0).err(), Some(PlatformError::invalid("durationSeconds")));
    let excessive = payload(vec![
        row("2026-05-05 01:00", Some(49_000)),
        row("2026-05-05 11:00", None),
        row("2026-05-05 16:00", Some(38_000)),
        row("2026-05-05 16:00", Some(38_000)),
    ]);
    assert_eq!(preview(&excessive, None, 0).err(), Some(review(&[1, 2, 3, 4], &[])));
}

#[test]
fn ignored_sheet_names_are_never_echoed_in_preview_or_snapshot() {
    let mut data = payload(vec![row("2026-05-21", Some(60))]);
    data["ignoredSheets"] = json!(["Synthetic-Private-Tab", "Synthetic-Other-Tab"]);
    let staged = preview(&data, None, 0).unwrap();
    let result = serde_json::to_string(&staged.preview).unwrap();
    assert!(!result.contains("Synthetic-"));
    assert!(staged.preview.notes.iter().any(|s| s.contains("2 张")));
    let mut bytes = Vec::new();
    staged.patch.as_ref().unwrap().write_to(&mut bytes).unwrap();
    assert!(!String::from_utf8(bytes).unwrap().contains("Synthetic-"));
}

#[test]
fn committing_unknown_then_exact_or_the_reverse_survives_reopen_and_replay() {
    let temp = tempdir().unwrap();
    let path = temp.path().join("gameplay");
    let initial = payload(vec![
        row("2026-05-20", None),
        row("2026-05-21", Some(1200)),
        row("2026-05-22", Some(0)),
        row("2026-05-23", None),
    ]);
    let complement = payload(vec![
        row("2026-05-20", Some(900)),
        row("2026-05-21", None),
        row("2026-05-22", None),
        row("2026-05-23", Some(0)),
    ]);
    for (step, input) in [&initial, &complement, &initial, &complement].into_iter().enumerate() {
        let mut profile = ProfileStore::open(&path, "local").unwrap();
        let prior = profile.load().unwrap().snapshot;
        let staged = preview(input, prior.as_ref(), step as i64).unwrap();
        assert_eq!(staged.preview.summary.unchanged, step >= 2);
        assert_eq!(staged.patch.is_none(), step >= 2);
        let snapshot = commit_staged(
            &mut profile,
            None,
            &staged,
            &staged.preview.preview_token,
            None,
            now(step as i64),
        )
        .unwrap()
        .unwrap();
        if step >= 2 {
            assert_eq!(snapshot.view(), prior.as_ref().unwrap().view());
            assert_eq!(snapshot.generated_at(), prior.as_ref().unwrap().generated_at());
        }
    }
    let mut profile = ProfileStore::open(&path, "local").unwrap();
    let snapshot = profile.load().unwrap().snapshot.unwrap();
    let days = plays(&snapshot);
    assert_eq!(days.len(), 4);
    assert_eq!(days[0].seconds, Some(900));
    assert_eq!(days[1].seconds, Some(1200));
    assert_eq!(days[2].seconds, Some(0));
    assert_eq!(days[3].seconds, Some(0));
    assert!(days.iter().all(|p| p.active_dates.as_ref().unwrap().len() == 1));
    let conflict = payload(vec![row("2026-05-20", Some(1800)), row("2026-05-24", None)]);
    assert_eq!(
        preview(&conflict, Some(&snapshot), 4).err(),
        Some(review(&[], &[1]))
    );
    assert_eq!(snapshot.view(), profile.load().unwrap().snapshot.unwrap().view());
}

#[test]
fn mixed_summary_and_timestamp_require_review_but_zeros_stay_zero() {
    let clean = payload(vec![
        row("2026-05-10", Some(0)),
        row("2026-05-10T10:00", Some(0)),
        row("2026-05-10T13:20:04.001", Some(0)),
        row("2026-05-11", None),
        row("2026-05-11T11:00", Some(600)),
        row("2026-05-12", Some(300)),
        row("2026-05-12T11:00", None),
    ]);
    let staged = preview(&clean, None, 0).unwrap();
    let days = plays(staged.patch.as_deref().unwrap());
    assert_eq!(days.len(), 3);
    assert_eq!(days[0].seconds, Some(0));
    assert!(days[0].active_dates.is_none());
    assert_eq!(days[1].seconds, Some(600));
    assert_eq!(days[2].seconds, Some(300));
    assert_eq!(staged.preview.games[0].active_days, 2);
    for (date, timed) in [(300, 300), (0, 180), (300, 0)] {
        let mixed = payload(vec![
            row("2026-05-14", Some(date)),
            row("2026-05-13", Some(0)),
            row("2026-05-13T16:00:00Z", Some(timed)),
            row("2026-05-14 00:00", Some(timed)),
            row("2026-05-14", None),
        ]);
        assert_eq!(preview(&mixed, None, 0).err(), Some(review(&[1, 3, 4, 5], &[])));
    }
}

#[test]
fn first_invalid_date_returns_only_its_input_position_before_any_group_review() {
    for raw in [
        "2026-02-29T12:30", "2026/05/15 25:00:00.005", "2026-05-16T00:00:00.1a",
        "2026-12-25T16:00:00Z", "synthetic-private-text", "2026-05-20\n10:00",
    ] {
        let invalid = payload(vec![
            row("2026-05-14", Some(60)),
            row("2026-05-14 01:01", Some(60)),
            row(raw, None),
            row("2000-13-40", Some(0)),
        ]);
        let err = preview(&invalid, None, 0).err().unwrap();
        assert_eq!(serde_json::to_value(err).unwrap(), json!({"code":"gameplayDate","row":3}));
    }
}

#[test]
fn grouped_review_keeps_clean_rows_and_prior_readings_after_an_explicit_retry_and_reopen() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let first = payload(vec![
        row("2026-05-01", Some(900)),
        row("2026-05-03", Some(0)),
        row("2026-05-04", None),
    ]);
    let initial = preview(&first, None, 0).unwrap();
    let prior = commit_staged(
        &mut profile, None, &initial, &initial.preview.preview_token, None, now(0),
    ).unwrap().unwrap();
    let revision = profile.revisions().unwrap();
    let rows = vec![
        row("2026-05-02", Some(1200)),                            //  1 同日汇总和明细
        row("2026-05-01T08:00", Some(300)),                      //  2 与已有 900 秒冲突
        row("2026-05-05T03:00", Some(500)),                      //  3 新日期
        json!({"title":"合成岛","playedAt":"2026-05-01","durationSeconds":200}),
        row("2026-05-01T09:00", Some(300)),                      //  5
        row("2026-05-02T13:00", Some(1200)),                     //  6
        row("2026-05-03", Some(0)),                              //  7 既有 0 秒，整组跳过
        row("2026-05-03T10:00", Some(300)),                      //  8
        row("2026-05-04", Some(10)),                             //  9 原有日期无秒值
        row("2026-05-04", Some(20)),                             // 10
        row("2026-05-01T00:00:00Z", Some(300)),                  // 11 重复行也随组处理
        row("2026-05-02", None),                                 // 12
        row("2026-05-06", None),                                 // 13 独立日期
        row("2026-05-05T03:00", Some(500)),                      // 14 重放
        row("2026-05-04", Some(20)),                             // 15
        row("2026-05-02", Some(1200)),                           // 16
        row("2026-05-01", None),                                 // 17
        row("2026-05-07", Some(0)),                              // 18 纯零
        row("2026-05-07T13:00", Some(0)),                        // 19
    ];
    let answer = preview(&payload(rows.clone()), Some(&prior), 1).err().unwrap();
    assert_eq!(serde_json::to_value(&answer).unwrap(), json!({
        "code":"gameplayReview", "dates":[1,6,9,10,12,15,16], "skip":[2,5,7,8,11,17]
    }));
    assert_eq!(profile.revisions().unwrap(), revision);
    assert_eq!(profile.latest().unwrap().unwrap().view(), prior.view());

    // 模拟玩家明确选择核对后再预览。未提交这一步之前，不改动档案。
    let PlatformError::GameplayReview { dates, skip } = answer else { unreachable!() };
    let retry = payload(rows.into_iter().enumerate().filter_map(|(i, mut r)| {
        if skip.contains(&(i + 1)) {
            return None;
        }
        if dates.contains(&(i + 1)) {
            r["durationSeconds"] = Value::Null;
        }
        Some(r)
    }).collect());
    let checked = preview(&retry, Some(&prior), 2).unwrap();
    assert_eq!(profile.revisions().unwrap(), revision);
    commit_staged(&mut profile, None, &checked, &checked.preview.preview_token, None, now(2)).unwrap();
    drop(profile);
    let reopened = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let result = reopened.latest().unwrap().unwrap();
    let source = &result.view().sources[0];
    assert_eq!(source.games.len(), 2);
    let island = source.games.iter().find(|g| g.title == "合成岛").unwrap();
    assert_eq!(island.play.as_ref().unwrap()[0].seconds, Some(200));
    let boat = source.games.iter().find(|g| g.title == "纸船").unwrap();
    let days = boat.play.as_ref().unwrap();
    assert_eq!(days.len(), 7);
    for (d, seconds, active) in [
        (1, Some(900), true), (2, None, true), (3, Some(0), false), (4, None, true),
        (5, Some(500), true), (6, None, true), (7, Some(0), false),
    ] {
        let id = format!("psn-day-2026-05-{d:02}");
        let record = days.iter().find(|p| p.window == id).unwrap();
        assert_eq!(record.seconds, seconds, "{id}");
        assert_eq!(record.active_dates.is_some(), active, "{id}");
    }
    assert!(preview(&retry, Some(&result), 3).unwrap().preview.summary.unchanged);
}

#[test]
fn large_interleaved_sheet_reports_each_index_once_even_when_the_last_row_changes_the_day() {
    use super::{PsnGameplayInput, PsnGameplayRow, normalize_gameplay};

    let prior_data = payload(vec![row("2026-05-11", Some(900))]);
    let original = preview(&prior_data, None, 0).unwrap();
    let mut input = PsnGameplayInput { slot: None, ignored_sheets: Vec::new(), rows: Vec::new() };
    let mut expected_dates = Vec::new();
    let mut expected_skip = Vec::new();
    let mut add = |at: &str, seconds: u64| {
        input.rows.push(PsnGameplayRow {
            title: "纸船".into(), played_at: at.into(),
            duration_seconds: Some(seconds), total_sessions: None,
        });
        input.rows.len()
    };
    for _ in 0..4_000 {
        expected_dates.push(add("2026-05-09T16:00:00Z", 600));
        expected_skip.push(add("2026-05-11T09:00:00+08:00", 800));
        add("2026-05-12T09:00:00+08:00", 300);
    }
    // 最后一行才出现第一个重复组的异值，前面全部重复行也必须按原序号列出。
    expected_dates.push(add("2026-05-10T00:00", 601));
    let error = normalize_gameplay(
        &input, original.patch.as_deref(), now(1), chrono_tz::Asia::Hong_Kong,
    ).err().unwrap();
    let PlatformError::GameplayReview { dates, skip } = error else { unreachable!() };
    assert_eq!(dates, expected_dates);
    assert_eq!(skip, expected_skip);
}
