//! 数据层用例全部使用虚构内容、隔离临时目录。没有平台、账号或网络依赖。
use super::*;
use serde_json::{Value, json};
use tempfile::{TempDir, tempdir};

mod backups;
mod evidence;
mod storage;
mod unknown;
mod volume;
mod transfer;

const ALIAS: &str = "manual-test";

fn setup() -> (TempDir, ManualStore) {
    let root = tempdir().unwrap();
    let store = ManualStore::open(root.path(), ALIAS).unwrap();
    (root, store)
}

fn input(precision: &str, date: Option<&str>, minutes: u64) -> Value {
    let mut input = json!({
        "title":"虚构星野","device":"PC","source":"手填甲","precision":precision,"minutes":minutes
    });
    if let Some(date) = date {
        input["date"] = json!(date);
    }
    input
}

fn month() -> Value {
    input("month", Some("2026-08"), 135)
}

fn create(state: &ManualList, id: &str, entry: Value) -> ManualRequest {
    serde_json::from_value(json!({
        "action":"create","entry":entry,"expectedVersion":state.version,"requestId":id
    })).unwrap()
}

fn command(state: &ManualList, id: &str, action: Action, index: Option<usize>) -> ManualRequest {
    ManualRequest {
        action, request_id: id.to_owned(), expected_version: state.version.clone(),
        entry: None, id: index.map(|i| state.entries[i].id.clone()), confirm: None,
    }
}

fn rejected(result: Result<ManualList>) -> ManualError {
    result.err().expect("应当拒绝")
}

fn save(store: &mut ManualStore, id: &str, entry: Value) -> ManualList {
    let current = store.list(None).unwrap();
    store.apply(create(&current, id, entry), None).unwrap()
}

fn link(state: &ManualList, mut entry: Value) -> Value {
    entry["workId"] = json!(state.entries[0].input.work_id);
    entry
}

fn challenge(
    store: &mut ManualStore, request: &ManualRequest, decision: Decision,
) -> (ManualRequest, Vec<Conflict>, Vec<Decision>) {
    let ManualError::Overlap { token, choices, conflicts } =
        rejected(store.apply(request.clone(), None))
    else { panic!("应当核对") };
    let mut confirmed = request.clone();
    confirmed.confirm = Some(Confirmation { token, decision });
    (confirmed, conflicts, choices)
}

#[test]
fn exact_calendar_precision_leap_year_and_zero_are_preserved() {
    let (_root, mut store) = setup();
    for (i, (date, precision, days, minutes)) in [
        (Some("2024-02-29"), "day", None, 40),
        (Some("2026-12-31"), "day", None, 0),
        (Some("2027-01-01"), "day", None, 60),
        (Some("2028-02"), "month", Some(29), 110),
        (Some("2026-02"), "month", Some(0), 0),
        (Some("2026-09"), "month", None, 0),
        (None, "lifetime", None, 90),
    ].into_iter().enumerate() {
        let mut data = input(precision, date, minutes);
        data["title"] = json!(format!("  虚构作品 {i}  "));
        if let Some(value) = days {
            data["days"] = json!(value);
        }
        let state = save(&mut store, &format!("calendar-{i}"), data);
        let entry = &state.entries[i];
        assert_eq!(entry.input.date.as_deref(), date);
        assert_eq!(entry.input.days, days);
        assert_eq!(entry.input.title, format!("虚构作品 {i}"));
        assert_eq!(entry.input.minutes, Some(minutes));
        assert_eq!(entry.counting, Counting::Include);
        assert!(entry.include_lifetime);
    }
    let snapshot = serde_json::to_value(store.list(None).unwrap()).unwrap();
    assert!(snapshot["entries"][5].get("days").is_none());
    assert!(snapshot["entries"][6].get("date").is_none());
    assert_eq!(snapshot["entries"][6]["precision"], "lifetime");
    assert!(snapshot["entries"][6].get("days").is_none());
}

#[test]
fn invalid_calendar_text_and_unsafe_integer_are_rejected_without_receipts() {
    let (_root, mut store) = setup();
    let state = store.list(None).unwrap();
    let mut invalid = vec![];
    for date in ["0000-12", "2026-00", "2026-13", "2026-2", "2026-02-01", " 2026-03"] {
        invalid.push((input("month", Some(date), 3), "date"));
    }
    for date in ["2026-02-29", "2100-02-29", "2026-04-31", "2026-12", "2026-01-01Z", "2026-1-01"] {
        invalid.push((input("day", Some(date), 3), "date"));
    }
    invalid.push((input("month", None, 1), "date"));
    invalid.push((input("lifetime", Some("2026-01"), 2), "date"));
    invalid.push((input("month", Some("2026-01"), 9_007_199_254_740_991 / 60 + 1), "minutes"));
    for (precision, date, days) in [
        ("month", Some("2026-02"), 29), ("month", Some("2024-02"), 30),
        ("month", Some("2026-09"), 31), ("month", Some("2026-08"), 0),
        ("day", Some("2026-12-12"), 1), ("lifetime", None, 1),
    ] {
        let mut entry = input(precision, date, 1);
        entry["days"] = json!(days);
        invalid.push((entry, "days"));
    }
    for (field, value) in [
        ("title", "   ".into()), ("device", "".into()), ("source", "\u{3000}".into()),
        ("title", "作".repeat(201)), ("device", "字".repeat(81)), ("source", "X".repeat(81)),
        ("status", "星".repeat(81)), ("note", "测".repeat(2001)), ("note", "\0".into()),
        ("source", "a\nb".into()), ("workId", "foreign".into()),
    ] {
        let mut entry = month();
        entry[field] = json!(value);
        invalid.push((entry, field));
    }
    for (entry, field) in invalid {
        let request = create(&state, "one-id", entry);
        assert_eq!(rejected(store.apply(request, None)), ManualError::invalid(field));
    }
    for (field, value) in [
        ("minutes", json!(-1)), ("minutes", json!(1.5)), ("minutes", json!("23")),
        ("days", json!(null)), ("days", json!(1.5)), ("days", json!(-1)),
        ("date", json!(null)), ("precision", json!("year")), ("unknown", json!(true)),
    ] {
        let mut entry = month();
        entry[field] = value;
        assert!(serde_json::from_value::<Input>(entry).is_err());
    }
    assert_eq!(store.list(None).unwrap().version, state.version);
    assert_eq!(save(&mut store, "one-id", month()).entries.len(), 1);
}

#[test]
fn arbitrary_source_and_note_remain_literal_text_and_do_not_change_platform_shape() {
    let (root, mut store) = setup();
    let mut data = month();
    data["title"] = json!("星旅 '); DROP TABLE entries; -- <标题> 🪐");
    data["source"] = json!("自建 来源 & β");
    data["note"] = json!("首行\n\t下一行 <script>纯文本</script>");
    data["status"] = json!("全成就");
    let saved = save(&mut store, "text", data.clone());
    drop(store);
    let reopened = ManualStore::open(root.path(), ALIAS).unwrap().list(None).unwrap();
    let item = &reopened.entries[0];
    assert_eq!(item.input.title, data["title"]);
    assert_eq!(item.input.note.as_deref(), data["note"].as_str());
    assert_eq!(item.input.status.as_deref(), Some("全成就"));
    assert_eq!(saved.version, reopened.version);
    let value = serde_json::to_value(item).unwrap();
    assert!(value.get("unlocks").is_none() && value.get("events").is_none());
    assert!(reopened.works[0].platform_games.is_empty());
}

#[test]
fn overlapping_dates_need_a_fresh_bound_decision_and_same_titles_never_auto_link() {
    let (_root, mut store) = setup();
    let state = save(&mut store, "first", month());
    let duplicate = create(&state, "duplicate", month());
    let (mut request, conflicts, choices) = challenge(&mut store, &duplicate, Decision::Independent);
    assert!(matches!(conflicts.as_slice(), [Conflict::PossibleDuplicate { .. }]));
    assert_eq!(choices, [Decision::Independent, Decision::Reference]);
    assert_eq!(store.list(None).unwrap().version, state.version);
    request.entry.as_mut().unwrap().minutes = Some(60);
    assert!(matches!(rejected(store.apply(request, None)), ManualError::Overlap { .. }));
    let (mut request, _, _) = challenge(&mut store, &duplicate, Decision::Independent);
    request.request_id = "another-id".into();
    assert!(matches!(rejected(store.apply(request, None)), ManualError::Overlap { .. }));
    let (request, _, _) = challenge(&mut store, &duplicate, Decision::Independent);
    let two = store.apply(request.clone(), None).unwrap();
    assert_eq!(two.works.len(), 2);
    assert_eq!(two.entries.len(), 2);
    assert_eq!(store.apply(request, None).unwrap().version, two.version);
    assert_eq!(rejected(store.apply(duplicate, None)), ManualError::RequestConflict);
    let unlinked = &two.entries[1];
    assert_ne!(unlinked.input.work_id, two.entries[0].input.work_id);
    assert!(two.entries.iter().all(|e| e.counting == Counting::Include));
}

#[test]
fn same_period_and_day_month_block_until_review_and_can_be_reference_only() {
    let (_root, mut store) = setup();
    let first = save(&mut store, "first", month());
    let also = create(&first, "also", link(&first, month()));
    let (confirmed, conflicts, _) = challenge(&mut store, &also, Decision::Reference);
    assert!(matches!(conflicts.as_slice(), [Conflict::SamePeriod { .. }]));
    let next = store.apply(confirmed, None).unwrap();
    assert_eq!(next.entries[1].counting, Counting::Reference);
    assert!(!next.entries[1].include_lifetime);
    let day = link(&next, input("day", Some("2026-08-31"), 30));
    let request = create(&next, "day", day);
    let (confirmed, conflicts, _) = challenge(&mut store, &request, Decision::Independent);
    assert!(matches!(conflicts.as_slice(), [Conflict::DayMonth { .. }]));
    let saved = store.apply(confirmed, None).unwrap();
    assert_eq!(saved.works.len(), 1);
    assert_eq!(saved.entries.iter().filter(|e| e.include_lifetime).count(), 2);
    let day = link(&saved, input("day", Some("2026-09-01"), 5));
    let next = save(&mut store, "next", day);
    assert_eq!(next.entries.len(), 4);
    assert!(next.entries.iter().all(|e| e.conflicts.is_empty()));
}

#[test]
fn lifetime_covers_only_linked_same_source_details_in_both_insert_orders() {
    for lifetime_first in [true, false] {
        let (_root, mut store) = setup();
        let lifetime = input("lifetime", None, 180);
        let detail = month();
        let (first, second) = if lifetime_first { (lifetime, detail) } else { (detail, lifetime) };
        let state = save(&mut store, "first", first);
        let request = create(&state, "second", link(&state, second));
        let (mut approved, conflicts, choices) = challenge(&mut store, &request, Decision::Independent);
        assert!(matches!(conflicts.as_slice(), [Conflict::Lifetime { .. }]));
        assert_eq!(choices, [Decision::Covered, Decision::Reference]);
        assert_eq!(rejected(store.apply(approved.clone(), None)), ManualError::invalid("confirm"));
        approved.confirm.as_mut().unwrap().decision = Decision::Covered;
        let saved = store.apply(approved, None).unwrap();
        assert_eq!(saved.works.len(), 1);
        assert!(saved.entries.iter().all(|e| e.counting == Counting::Include));
        assert_eq!(saved.entries.iter().filter(|e| e.include_lifetime)
            .map(|e| e.input.minutes).sum::<Option<u64>>(), Some(180));
        let index = usize::from(!lifetime_first);
        assert_eq!(saved.entries[index].input.precision, Precision::Lifetime);
        let duplicate = create(&saved, "another", link(&saved, input("lifetime", None, 300)));
        assert_eq!(challenge(&mut store, &duplicate, Decision::Covered).2, [Decision::Reference]);
        let too_big = create(&saved, "bigger", link(&saved, input("day", Some("2026-09-01"), 46)));
        assert_eq!(challenge(&mut store, &too_big, Decision::Covered).2, [Decision::Reference]);
        let deleted = store.apply(command(&saved, "remove", Action::Delete, Some(index)), None).unwrap();
        assert!(deleted.entries[0].include_lifetime);
        let undone = store.apply(command(&deleted, "restore", Action::Undo, None), None).unwrap();
        assert!(undone.entries[index].include_lifetime);
        assert!(!undone.entries[1 - index].include_lifetime);
        assert_eq!(rejected(store.apply(command(&undone, "undo", Action::Undo, None), None)),
            ManualError::NothingToUndo);
    }
}

#[test]
fn mixed_day_month_and_lifetime_require_two_distinct_decisions_without_partial_writes() {
    let (_root, mut store) = setup();
    let state = save(&mut store, "total", input("lifetime", None, 200));
    let monthly = create(&state, "month", link(&state, month()));
    let (covered, _, _) = challenge(&mut store, &monthly, Decision::Covered);
    let state = store.apply(covered, None).unwrap();
    let day = create(&state, "day", link(&state, input("day", Some("2026-08-08"), 30)));
    let (independent, related, choices) = challenge(&mut store, &day, Decision::Independent);
    assert_eq!(choices, [Decision::Independent, Decision::Reference]);
    assert!(matches!(related.as_slice(), [Conflict::DayMonth { .. }]));
    let (both, related, choices) = challenge(&mut store, &independent, Decision::Covered);
    assert_eq!(choices, [Decision::Covered, Decision::Reference]);
    assert!(matches!(related.as_slice(), [Conflict::Lifetime { .. }]));
    assert_ne!(independent.confirm.unwrap().token, both.confirm.as_ref().unwrap().token);
    assert_eq!(store.list(None).unwrap().version, state.version);
    let final_state = store.apply(both.clone(), None).unwrap();
    assert_eq!(final_state.entries.len(), 3);
    assert!(final_state.entries.iter().all(|e| e.counting == Counting::Include));
    assert_eq!(final_state.entries.iter().filter(|e| e.include_lifetime)
        .map(|e| e.input.minutes).sum::<Option<u64>>(), Some(200));
    assert_eq!(store.apply(both, None).unwrap().version, final_state.version);
}

#[test]
fn a_material_change_cannot_reuse_an_old_coverage_approval_when_time_changes_back() {
    let (_root, mut store) = setup();
    let one = save(&mut store, "one", month());
    let request = create(&one, "total", link(&one, input("lifetime", None, 160)));
    let (confirmed, _, _) = challenge(&mut store, &request, Decision::Covered);
    let two = store.apply(confirmed, None).unwrap();
    let mut edit = command(&two, "reduce", Action::Update, Some(0));
    edit.entry = Some(two.entries[0].input.clone());
    edit.entry.as_mut().unwrap().minutes = Some(50);
    let (confirmed, _, _) = challenge(&mut store, &edit, Decision::Covered);
    let reduced = store.apply(confirmed, None).unwrap();
    let another = create(&reduced, "another", link(&reduced, input("month", Some("2026-09"), 70)));
    let (confirmed, _, _) = challenge(&mut store, &another, Decision::Covered);
    let changed = store.apply(confirmed, None).unwrap();
    let mut restore = command(&changed, "restore", Action::Update, Some(0));
    restore.entry = Some(two.entries[0].input.clone());
    let (_, _, choices) = challenge(&mut store, &restore, Decision::Covered);
    assert_eq!(choices, [Decision::Reference]);
    assert_eq!(store.list(None).unwrap().version, changed.version);
}
