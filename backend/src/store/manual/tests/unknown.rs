//! 只在临时目录生成虚构 v1 数据。固定实例、请求顺序和旧版摘要，不提交 SQLite 文件。
use super::*;
use std::fs;

fn directory(root: &TempDir) -> std::path::PathBuf {
    root.path().join("profiles").join(format!("p-{ALIAS}"))
}

fn format(path: &Path) -> i64 {
    Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap()
        .query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap()
}

fn legacy() -> (TempDir, ManualList, ManualRequest) {
    let root = tempdir().unwrap();
    let dir = files::profile_directory(root.path(), ALIAS).unwrap();
    let fixture_id = [0x35u8; 16];
    let db = Connection::open(dir.join(db::FILE)).unwrap();
    db.execute_batch(include_str!("../schema.sql")).unwrap();
    db.execute(
        "INSERT INTO manual_profile(singleton, alias, instance) VALUES(1, ?1, ?2)",
        (ALIAS, fixture_id),
    ).unwrap();
    db::update_checksum(&db).unwrap();
    drop(db);
    files::save_marker(&dir, db::MARKER, &fixture_id).unwrap();
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let mut day = input("day", Some("2026-08-03"), 0);
    day["note"] = json!("旧版合成备注");
    let first = save(&mut store, "legacy-zero", day);
    let next = create(&first, "legacy-linked", link(&first, month()));
    let (approved, _, _) = challenge(&mut store, &next, Decision::Independent);
    let linked = store.apply(approved.clone(), None).unwrap();
    let mut edit = command(&linked, "legacy-note", Action::Update, Some(0));
    let mut revised = linked.entries[0].input.clone();
    revised.note = Some("合成修订".into());
    edit.entry = Some(revised);
    let saved = store.apply(edit, None).unwrap();
    let checksum: String = store.db.query_row("SELECT hex(checksum) FROM manual_profile", [], |r| r.get(0)).unwrap();
    // 在 9610a03 的旧整数模型上运行同一生成过程取得。校验值覆盖 JSON 原字节、
    // 旧批准、撤销与两列请求摘要，不能通过改写旧数据来适应新类型。
    assert_eq!(checksum, "DD92D25D2CD0DB938D514ACC9EEB7F2101CB88DD6994A2F0378A6DEA5FE75776");
    assert_eq!(saved.version, "90354465d92a4e2831e485a776ed56186cc2b4d4cdce1fc218330b2a26465746");
    assert_eq!(format(&dir.join(db::FILE)), 1);
    (root, saved, approved)
}

#[test]
fn integer_only_v1_keeps_original_approvals_receipts_and_undo_bytes() {
    let (root, saved, retry) = legacy();
    let main = directory(&root).join(db::FILE);
    let before = fs::read(&main).unwrap();
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(store.apply(retry, None).unwrap().version, saved.version);
    assert!(saved.entries.iter().all(|e| e.counting == Counting::Include));
    assert_eq!(fs::read(&main).unwrap(), before);
    let undo = store.apply(command(&saved, "v1-undo", Action::Undo, None), None).unwrap();
    assert_eq!(undo.entries[0].input.note.as_deref(), Some("旧版合成备注"));
    assert_eq!(format(&main), 1);
}

fn footprint(precision: &str, date: &str) -> Value {
    let mut entry = input(precision, Some(date), 0);
    entry["minutes"] = Value::Null;
    entry
}

fn edit(state: &ManualList, key: &str, index: usize, minutes: Option<u64>) -> ManualRequest {
    let mut request = command(state, key, Action::Update, Some(index));
    let mut entry = state.entries[index].input.clone();
    entry.minutes = minutes;
    request.entry = Some(entry);
    request
}

#[test]
fn required_nullable_minutes_preserve_zero_days_and_calendar_limits() {
    let (root, mut store) = setup();
    let empty = store.list(None).unwrap();
    let mut missing = month();
    missing.as_object_mut().unwrap().remove("minutes");
    assert!(serde_json::from_value::<Input>(missing).is_err());
    for value in [json!(false), json!(-1), json!(""), json!("unknown"), json!(1.5)] {
        let mut data = month();
        data["minutes"] = value;
        assert!(serde_json::from_value::<Input>(data).is_err());
    }
    let mut total = input("lifetime", None, 0);
    total["minutes"] = Value::Null;
    let invalid = create(&empty, "bad-total", total);
    assert_eq!(rejected(store.apply(invalid, None)), ManualError::invalid("minutes"));
    for (precision, date, days) in [
        ("day", "2024-02-29", 1), ("month", "2024-02", 0),
        ("month", "2024-02", 30), ("month", "2026-02", 29),
    ] {
        let mut data = footprint(precision, date);
        data["days"] = json!(days);
        assert_eq!(rejected(store.apply(create(&empty, "invalid", data), None)), ManualError::invalid("days"));
    }
    assert_eq!(format(&directory(&root).join(db::FILE)), 1);
    let mut leap = footprint("month", "2024-02");
    leap["days"] = json!(29);
    save(&mut store, "leap", leap);
    save(&mut store, "no-days", footprint("month", "2025-03"));
    save(&mut store, "known-zero", input("day", Some("2026-08-01"), 0));
    let state = save(&mut store, "unknown", footprint("day", "2026-08-02"));
    let json = serde_json::to_value(&state).unwrap();
    for i in [0, 1, 3] {
        let item = &json["entries"][i];
        assert_eq!(item.get("minutes"), Some(&Value::Null));
        assert_eq!(item["counting"], "include");
    }
    assert_eq!(json["entries"][0]["days"], 29);
    assert!(json["entries"][1].get("days").is_none());
    assert_eq!(json["entries"][2]["minutes"], 0);
    assert_eq!(json["entries"][3]["date"], "2026-08-02");
    assert_eq!(format(&directory(&root).join(db::FILE)), 2);
}

#[test]
fn calendar_and_safe_second_boundaries_use_the_same_rules_for_known_and_unknown() {
    const MAX_MINUTES: u64 = 150_119_987_579_016;
    for (precision, date, minutes, days, error) in [
        ("day", Some("0000-01-01"), None, None, Some("date")),
        ("day", Some("0001-01-01"), None, None, None),
        ("day", Some("1900-02-29"), None, None, Some("date")),
        ("day", Some("2000-02-29"), None, None, None),
        ("month", Some("1900-02"), None, Some(29), Some("days")),
        ("month", Some("2000-02"), None, Some(29), None),
        ("month", Some("2026-04"), None, Some(30), None),
        ("month", Some("2026-04"), None, Some(31), Some("days")),
        ("month", Some("9999-12"), None, Some(0), Some("days")),
        ("month", Some("9999-12"), Some(0), Some(0), None),
        ("lifetime", None, Some(MAX_MINUTES), None, None),
        ("lifetime", None, Some(MAX_MINUTES + 1), None, Some("minutes")),
    ] {
        let mut item = input(precision, date, 0);
        item["minutes"] = json!(minutes);
        if let Some(n) = days { item["days"] = json!(n); }
        let parsed: Input = serde_json::from_value(item.clone()).unwrap();
        assert_eq!(parsed.validate().err(), error.map(ManualError::invalid), "{item}");
        assert_eq!(serde_json::to_value(parsed).unwrap(), item);
    }
}

#[test]
fn first_unknown_preserves_v1_and_old_request_hashes_then_upgrades_only_once() {
    let (root, old, retry) = legacy();
    let dir = directory(&root);
    let main = dir.join(db::FILE);
    let copy = dir.join("manual.before-v2/r3.godyssey-backup");
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    archive.save(&archive.status().unwrap().version).unwrap();
    let fixed = fs::read(dir.join("manual.saved.sqlite3")).unwrap();
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let mut changed = retry.clone();
    changed.entry.as_mut().unwrap().minutes = None;
    assert_eq!(rejected(store.apply(changed.clone(), None)), ManualError::RequestConflict);
    let unknown = edit(&old, "upgrade", 0, None);
    let (commit, _, _) = challenge(&mut store, &unknown, Decision::Independent);
    assert!(!copy.exists());
    assert_eq!(format(&main), 1);
    let now = store.apply(commit.clone(), None).unwrap();
    assert_eq!(format(&main), 2);
    assert_eq!(format(&copy), 1);
    assert_eq!(fs::read(dir.join("manual.saved.sqlite3")).unwrap(), fixed);
    let preview = archive.preview_file(&copy).unwrap();
    assert_eq!(preview.backup_revision, "3");
    assert_eq!(preview.backup_entries, 2);
    assert!(preview.can_undo);
    assert_eq!(store.backup_status().unwrap().automatic, AutomaticState::Current);
    assert_eq!(now.entries[0].input.minutes, None);
    assert_eq!(now.entries[0].id, old.entries[0].id);
    assert!(now.entries.iter().all(|e| e.counting == Counting::Include));
    drop(store);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(store.apply(retry, None).unwrap().version, now.version);
    assert_eq!(store.apply(commit, None).unwrap().version, now.version);
    assert_eq!(rejected(store.apply(changed, None)), ManualError::RequestConflict);
    let undone = store.apply(command(&now, "undo-upgrade", Action::Undo, None), None).unwrap();
    assert_eq!(undone.entries[0].input.minutes, Some(0));
    assert_eq!(undone.entries[0].input.note.as_deref(), Some("合成修订"));
    assert!(undone.entries.iter().all(|e| e.counting == Counting::Include));
    assert_eq!(format(&main), 2);
    save(&mut store, "next", footprint("day", "2026-09-01"));
    assert!(!dir.join("manual.before-v2/r5.godyssey-backup").exists());
}

#[test]
fn failed_preflight_or_aborted_ledger_write_leaves_v1_unchanged_and_retryable() {
    let (root, old, _) = legacy();
    let dir = directory(&root);
    let main = dir.join(db::FILE);
    let before = fs::read(&main).unwrap();
    let copy = dir.join("manual.before-v2/r3.godyssey-backup");
    let request = create(&old, "retry", footprint("month", "2026-09"));
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    fs::create_dir(copy.parent().unwrap()).unwrap();
    fs::write(&copy, b"unrecognized test file").unwrap();
    assert_eq!(rejected(store.apply(request.clone(), None)), ManualError::Unavailable);
    assert_eq!(fs::read(&copy).unwrap(), b"unrecognized test file");
    assert_eq!(fs::read(&main).unwrap(), before);
    fs::remove_file(&copy).unwrap();
    store.db.execute_batch(
        "CREATE TEMP TRIGGER abort_upgrade BEFORE INSERT ON receipts
         BEGIN SELECT RAISE(ABORT, 'abort-only-this-test'); END;"
    ).unwrap();
    assert_eq!(rejected(store.apply(request.clone(), None)), ManualError::Unavailable);
    assert_eq!(fs::read(&main).unwrap(), before);
    assert_eq!(format(&main), 1);
    let protected = fs::read(&copy).unwrap();
    drop(store);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(store.list(None).unwrap().version, old.version);
    assert_eq!(store.apply(request, None).unwrap().entries.len(), 3);
    assert_eq!(format(&main), 2);
    assert_eq!(fs::read(copy).unwrap(), protected);
}

#[test]
fn a_pre_upgrade_copy_alone_prevents_accidental_initialization_and_can_recover_elsewhere() {
    let (root, mut store) = setup();
    save(&mut store, "old", input("day", Some("2026-08-01"), 0));
    save(&mut store, "new", footprint("month", "2026-09"));
    drop(store);
    let dir = directory(&root);
    let copy = dir.join("manual.before-v2/r1.godyssey-backup");
    let bytes = fs::read(&copy).unwrap();
    for name in [db::FILE, db::MARKER, "manual.auto-a.sqlite3", "manual.auto-b.sqlite3"] {
        fs::remove_file(dir.join(name)).unwrap();
    }
    assert!(ManualStore::open(root.path(), ALIAS).is_err());
    assert!(ManualArchive::new(root.path(), ALIAS).unwrap().status().is_err());
    assert!(!dir.join(db::FILE).exists() && !dir.join(db::MARKER).exists());
    let fresh = tempdir().unwrap();
    let archive = ManualArchive::new(fresh.path(), ALIAS).unwrap();
    let checked = archive.preview_file(&copy).unwrap();
    assert_eq!(archive.restore_file(&copy, &checked.version).unwrap().entries, Some(1));
    assert_eq!(format(&directory(&fresh).join(db::FILE)), 1);
    assert_eq!(fs::read(copy).unwrap(), bytes);
}

#[test]
fn malformed_minutes_in_entries_or_undo_are_not_trusted_even_with_a_valid_checksum() {
    for (table, column, path) in [
        ("entries", "body", "$.input.minutes"),
        ("manual_profile", "undo", "$.before.input.minutes"),
    ] {
        for (version, op) in [(1, "null"), (1, "missing"), (2, "missing")] {
            let (root, _, _) = legacy();
            let dir = directory(&root);
            let main = dir.join(db::FILE);
            let db = Connection::open(&main).unwrap();
            db.pragma_update(None, "user_version", version).unwrap();
            let replacement = if op == "null" {
                format!("json_set({column}, ?1, NULL)")
            } else {
                format!("json_remove({column}, ?1)")
            };
            db.execute(&format!("UPDATE {table} SET {column}={replacement}"), [path]).unwrap();
            db::update_checksum(&db).unwrap();
            drop(db);
            let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
            let bad = root.path().join("unsupported.godyssey-backup");
            fs::copy(&main, &bad).unwrap();
            assert!(ManualStore::open(root.path(), ALIAS).is_err());
            assert!(archive.status().is_err());
            let fresh = tempdir().unwrap();
            assert!(ManualArchive::new(fresh.path(), ALIAS).unwrap().preview_file(&bad).is_err());
            assert_eq!(fs::read(main).unwrap(), fs::read(bad).unwrap());
        }
    }
}

#[test]
fn header_only_version_changes_fail_even_when_the_last_footprint_was_undone() {
    let (root, mut store) = setup();
    let initial = save(&mut store, "zero", input("day", Some("2026-09-15"), 0));
    let unknown = store.apply(edit(&initial, "add-time", 0, None), None).unwrap();
    let numeric = store.apply(command(&unknown, "undo", Action::Undo, None), None).unwrap();
    assert_eq!(numeric.entries[0].input.minutes, Some(0));
    assert!(!numeric.can_undo);
    drop(store);
    let dir = directory(&root);
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    for (source, changed) in [(dir.join(db::FILE), 1), (dir.join("manual.before-v2/r1.godyssey-backup"), 2)] {
        let copy = root.path().join(format!("changed-{changed}.godyssey-backup"));
        fs::copy(source, &copy).unwrap();
        assert!(archive.preview_file(&copy).is_ok());
        Connection::open(&copy).unwrap().pragma_update(None, "user_version", changed).unwrap();
        assert!(archive.preview_file(&copy).is_err());
    }
    assert_eq!(ManualStore::open(root.path(), ALIAS).unwrap().list(None).unwrap().version, numeric.version);
}

#[test]
fn unknown_and_zero_challenge_each_other_and_previous_confirmations_cannot_be_reused() {
    let (root, mut store) = setup();
    let zero = save(&mut store, "zero", input("day", Some("2026-08-05"), 0));
    let request = create(&zero, "day", link(&zero, footprint("day", "2026-08-05")));
    let (approved, conflicts, _) = challenge(&mut store, &request, Decision::Independent);
    assert!(matches!(conflicts.as_slice(), [Conflict::SamePeriod { .. }]));
    let mut stale = approved.clone();
    stale.entry.as_mut().unwrap().minutes = Some(0);
    let (renewed, _, _) = challenge(&mut store, &stale, Decision::Reference);
    assert_ne!(approved.confirm.as_ref().unwrap().token, renewed.confirm.unwrap().token);
    assert_eq!(format(&directory(&root).join(db::FILE)), 1);
    let two = store.apply(approved.clone(), None).unwrap();
    assert_eq!(store.apply(approved, None).unwrap().version, two.version);
    assert_eq!(rejected(store.apply(stale, None)), ManualError::RequestConflict);
    let next = create(&two, "same-month", link(&two, footprint("month", "2026-08")));
    let (reference, conflicts, _) = challenge(&mut store, &next, Decision::Reference);
    assert_eq!(conflicts.len(), 2);
    assert!(conflicts.iter().all(|c| matches!(c, Conflict::DayMonth { .. })));
    let three = store.apply(reference, None).unwrap();
    assert_eq!(three.entries[2].counting, Counting::Reference);
    assert!(!three.entries[2].include_lifetime);
    assert_eq!(three.entries[0].input.minutes, Some(0));
    assert_eq!(three.entries[1].input.minutes, None);
    let update = edit(&three, "fill", 1, Some(90));
    let (answer, _, _) = challenge(&mut store, &update, Decision::Independent);
    let revised = store.apply(answer, None).unwrap();
    assert_eq!(revised.entries[1].id, two.entries[1].id);
    assert_eq!(revised.entries[1].input.minutes, Some(90));
    drop(store);
    let mut reopened = ManualStore::open(root.path(), ALIAS).unwrap();
    let undo = command(&revised, "back", Action::Undo, None);
    let prior = reopened.apply(undo, None).unwrap();
    assert_eq!(prior.entries[1].input.minutes, None);
    assert_eq!(prior.entries[0].counting, Counting::Include);
    assert_eq!(prior.entries[1].counting, Counting::Include);
}

#[test]
fn a_footprint_does_not_consume_lifetime_minutes_but_a_later_duration_must_fit() {
    for total_first in [false, true] {
        let (_root, mut store) = setup();
        let total = input("lifetime", None, 150);
        let day = footprint("day", "2026-09-03");
        let (first, second) = if total_first { (total, day) } else { (day, total) };
        let one = save(&mut store, "first", first);
        let two = save(&mut store, "second", link(&one, second));
        assert!(two.entries.iter().all(|e| e.counting == Counting::Include));
        let monthly = create(&two, "aug", link(&two, month()));
        let (confirmed, _, _) = challenge(&mut store, &monthly, Decision::Covered);
        let three = store.apply(confirmed, None).unwrap();
        let i = usize::from(total_first);
        let over = edit(&three, "over", i, Some(16));
        assert_eq!(challenge(&mut store, &over, Decision::Covered).2, [Decision::Reference]);
        let exact = edit(&three, "fits", i, Some(15));
        let (approved, conflicts, choices) = challenge(&mut store, &exact, Decision::Covered);
        assert!(matches!(conflicts.as_slice(), [Conflict::Lifetime { .. }]));
        assert_eq!(choices, [Decision::Covered, Decision::Reference]);
        let after = store.apply(approved, None).unwrap();
        assert!(!after.entries[i].include_lifetime);
        assert_eq!(after.entries.iter().filter(|e| e.include_lifetime)
            .map(|e| e.input.minutes).sum::<Option<u64>>(), Some(150));
        let undo = command(&after, "undo-filled", Action::Undo, None);
        let restored = store.apply(undo, None).unwrap();
        assert_eq!(restored.entries[i].input.minutes, None);
        assert_eq!(restored.entries[i].counting, Counting::Include);
        assert!(restored.entries[1 - i].include_lifetime);
    }
}

#[test]
fn mixed_snapshots_restore_return_and_undo_keep_both_formats_readable() {
    let (root, saved, old_retry) = legacy();
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    let pinned = archive.save(&archive.status().unwrap().version).unwrap();
    let dir = directory(&root);
    let fixed = dir.join("manual.saved.sqlite3");
    let initial = fs::read(&fixed).unwrap();
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let unknown = create(&saved, "newer", footprint("month", "2026-09"));
    let later = store.apply(unknown.clone(), None).unwrap();
    let before = archive.status().unwrap();
    assert_eq!(format(&dir.join("manual.auto-a.sqlite3")), 1);
    assert_eq!(format(&dir.join("manual.auto-b.sqlite3")), 2);
    assert!(before.unusable.is_empty());
    drop(store);
    assert!(matches!(archive.restore(ArchiveSlot::Saved, &pinned.version), Err(ManualError::VersionConflict)));
    let restored = archive.restore(ArchiveSlot::Saved, &before.version).unwrap();
    assert_eq!(format(&dir.join(db::FILE)), 2);
    assert_eq!(format(&dir.join("manual.before-restore.sqlite3")), 2);
    assert_eq!(restored.entries, Some(2));
    assert_eq!(fs::read(&fixed).unwrap(), initial);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let now = store.list(None).unwrap();
    assert_ne!(now.version, saved.version);
    assert!(now.entries.iter().all(|e| e.counting == Counting::Include));
    assert_eq!(store.apply(old_retry, None).unwrap().version, now.version);
    assert_eq!(store.apply(unknown.clone(), None).unwrap().version, now.version);
    assert_eq!(rejected(store.apply(edit(&later, "stale", 2, Some(90)), None)), ManualError::VersionConflict);
    drop(store);

    let returned = archive.restore(ArchiveSlot::BeforeRestore, &restored.version).unwrap();
    assert_eq!(returned.entries, Some(3));
    assert_eq!(format(&dir.join("manual.before-return.sqlite3")), 2);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let three = store.list(None).unwrap();
    assert_eq!(three.entries[2].input.minutes, None);
    assert_eq!(three.entries[2].id, later.entries[2].id);
    assert_eq!(store.apply(unknown, None).unwrap().version, three.version);
    drop(store);
    archive.restore(ArchiveSlot::BeforeReturn, &returned.version).unwrap();
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let again = store.list(None).unwrap();
    assert_eq!(again.entries.len(), 2);
    let undo = command(&again, "undo-old-note", Action::Undo, None);
    let old_note = store.apply(undo, None).unwrap();
    assert_eq!(old_note.entries[0].input.note.as_deref(), Some("旧版合成备注"));
    assert_eq!(old_note.entries[0].input.minutes, Some(0));
    assert_eq!(fs::read(fixed).unwrap(), initial);
}

#[test]
fn retries_across_restore_and_return_leave_an_undo_only_footprint_intact() {
    let (root, mut store) = setup();
    let zero = save(&mut store, "zero", input("day", Some("2026-09-01"), 0));
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    archive.save(&archive.status().unwrap().version).unwrap();
    let unknown = edit(&zero, "unknown-edit", 0, None);
    let played = store.apply(unknown.clone(), None).unwrap();
    let fill = edit(&played, "later-fill", 0, Some(90));
    store.apply(fill.clone(), None).unwrap();
    drop(store);
    let saved = archive.restore(ArchiveSlot::Saved, &archive.status().unwrap().version).unwrap();
    for (slot, minutes) in [(None, 0), (Some(ArchiveSlot::BeforeRestore), 90)] {
        if let Some(slot) = slot { archive.restore(slot, &saved.version).unwrap(); }
        let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
        let state = store.list(None).unwrap();
        assert_eq!(state.entries[0].input.minutes, Some(minutes));
        assert_eq!(format(&directory(&root).join(db::FILE)), 2);
        for retry in [unknown.clone(), fill.clone()] {
            let after = store.apply(retry.clone(), None).unwrap();
            assert_eq!(after.version, state.version);
            assert!(after.can_undo);
            let mut changed = retry;
            changed.entry.as_mut().unwrap().minutes = Some(0);
            assert_eq!(rejected(store.apply(changed, None)), ManualError::RequestConflict);
        }
        if slot.is_some() {
            let undo = command(&state, "undo-filled", Action::Undo, None);
            let earlier = store.apply(undo, None).unwrap();
            assert_eq!(earlier.entries[0].input.minutes, None);
            assert_eq!(earlier.entries[0].id, zero.entries[0].id);
            assert!(!earlier.can_undo);
        }
    }
}

#[test]
fn automatic_v1_point_is_not_rewritten_by_a_cross_format_restore() {
    let (root, saved, _) = legacy();
    let dir = directory(&root);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let extra = create(&saved, "auto", footprint("day", "2026-09-01"));
    store.apply(extra, None).unwrap();
    drop(store);
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    let old_auto = dir.join("manual.auto-a.sqlite3");
    let original = fs::read(&old_auto).unwrap();
    let state = archive.status().unwrap();
    let recovered = archive.restore(ArchiveSlot::AutoA, &state.version).unwrap();
    assert_eq!(recovered.entries, Some(2));
    assert_eq!(recovered.automatic, AutomaticState::Current);
    assert_eq!(format(&dir.join(db::FILE)), 2);
    assert!(fs::read(&old_auto).unwrap() == original, "所选 v1 副本被覆盖");
    let returned = archive.restore(ArchiveSlot::BeforeRestore, &recovered.version).unwrap();
    assert_eq!(returned.entries, Some(3));
}

#[test]
fn portable_v1_and_v2_files_and_an_unknown_undo_survive_restore_in_both_directions() {
    let (root, first, _) = legacy();
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    let dir = directory(&root);
    let v1 = dir.join("manual.before-v2/r3.godyssey-backup");
    let v2 = root.path().join("新格式 合成备份.godyssey-backup");
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let item = create(&first, "footprint", footprint("day", "2026-12-31"));
    let added = store.apply(item, None).unwrap();
    store.apply(edit(&added, "fill", 2, Some(90)), None).unwrap();
    drop(store);
    archive.export_to(&v2, &archive.status().unwrap().version).unwrap();
    assert_eq!(format(&v2), 2);
    let bytes = [fs::read(&v1).unwrap(), fs::read(&v2).unwrap()];

    let fresh = tempdir().unwrap();
    let target = ManualArchive::new(fresh.path(), ALIAS).unwrap();
    let database = directory(&fresh).join(db::FILE);
    for (backup, expected) in [(&v1, 1), (&v2, 2), (&v1, 2)] {
        let preview = target.preview_file(backup).unwrap();
        assert_eq!(preview.backup_entries, if backup == &v1 { 2 } else { 3 });
        let restored = target.restore_file(backup, &preview.version).unwrap();
        assert_eq!(format(&database), expected);
        assert!(restored.unusable.is_empty());
        assert!(matches!(target.restore_file(backup, &preview.version), Err(ManualError::VersionConflict)));
        if backup == &v2 {
            let mut opened = ManualStore::open(fresh.path(), ALIAS).unwrap();
            let full = opened.list(None).unwrap();
            assert_eq!(full.entries[2].input.minutes, Some(90));
            let undo = command(&full, "undo-filled", Action::Undo, None);
            let earlier = opened.apply(undo, None).unwrap();
            assert_eq!(earlier.entries[2].input.minutes, None);
            assert_eq!(earlier.entries[2].input.date.as_deref(), Some("2026-12-31"));
        }
    }
    assert!(fs::read(v1).unwrap() == bytes[0]);
    assert!(fs::read(v2).unwrap() == bytes[1]);
}

#[test]
fn a_process_exit_during_first_unknown_never_exposes_a_mixed_format() {
    const CHILD: &str = "GODYSSEY_MANUAL_FORMAT_SYNTHETIC_EXIT";
    const STAGES: [&str; 3] = [
        "manual-after-format-upgrade", "manual-before-commit", "manual-after-commit",
    ];
    if let Ok(stage) = std::env::var(CHILD) {
        let root = std::env::current_dir().unwrap();
        assert_eq!(fs::read(root.join("synthetic-only")).unwrap(), b"migration-only");
        let mut store = ManualStore::open(&root, ALIAS).unwrap();
        let request = create(&store.list(None).unwrap(), "atomic", footprint("month", "2026-10"));
        let selected = STAGES.into_iter().find(|s| *s == stage).unwrap();
        crate::store::tests::EXIT_AT.set(Some(selected));
        store.apply(request, None).unwrap();
        panic!("未在升级测试点退出");
    }
    for stage in STAGES {
        let (root, first, _) = legacy();
        fs::write(root.path().join("synthetic-only"), b"migration-only").unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            child.creation_flags(0x08000000);
        }
        let result = child.current_dir(root.path()).env(CHILD, stage)
            .args(["--exact", "store::manual::tests::unknown::a_process_exit_during_first_unknown_never_exposes_a_mixed_format"])
            .output().unwrap();
        assert_eq!(result.status.code(), Some(73), "{stage}: {result:?}");
        let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
        let state = store.list(None).unwrap();
        let committed = stage == "manual-after-commit";
        let dir = directory(&root);
        assert_eq!(format(&dir.join(db::FILE)), if committed { 2 } else { 1 });
        assert_eq!(state.entries.len(), if committed { 3 } else { 2 });
        if !committed {
            assert_eq!(state.version, first.version);
        }
        assert_eq!(format(&dir.join("manual.before-v2/r3.godyssey-backup")), 1);
        let request = create(&first, "atomic", footprint("month", "2026-10"));
        let retried = store.apply(request.clone(), None).unwrap();
        assert_eq!(retried.entries.len(), 3);
        assert_eq!(retried.entries[2].input.minutes, None);
        assert_eq!(store.backup_status().unwrap().revision.as_deref(), Some("4"));
        let undo = command(&retried, "undo-atomic", Action::Undo, None);
        let prior = store.apply(undo, None).unwrap();
        assert_eq!(prior.entries.len(), 2);
        assert_eq!(store.apply(request, None).unwrap().version, prior.version);
    }
}

#[test]
fn concurrent_first_unknown_writes_use_one_verified_copy_and_one_revision() {
    use std::sync::{Arc, Barrier};

    for same in [false, true] {
        let (root, old, _) = legacy();
        let issue = |id| create(&old, id, footprint("month", "2026-11"));
        let barrier = Arc::new(Barrier::new(2));
        let tasks = ["first", if same { "first" } else { "other" }].map(|id| {
            let request = issue(id);
            let barrier = barrier.clone();
            let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
            std::thread::spawn(move || {
                barrier.wait();
                store.apply(request, None).map(|s| s.version)
            })
        });
        let results = tasks.map(|t| t.join().unwrap());
        if same {
            assert!(results[0].is_ok());
            assert_eq!(results[0], results[1]);
        } else {
            assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
            assert!(results.contains(&Err(ManualError::VersionConflict)));
        }
        let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
        assert_eq!(store.list(None).unwrap().entries.len(), 3);
        assert_eq!(store.backup_status().unwrap().revision.as_deref(), Some("4"));
        assert_eq!(format(&directory(&root).join("manual.before-v2/r3.godyssey-backup")), 1);
    }
}

#[test]
fn a_missing_primary_must_not_erase_the_only_newer_backup_when_restoring_an_old_auto() {
    let (root, _, _) = legacy();
    let dir = directory(&root);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    save(&mut store, "missing", footprint("month", "2026-11"));
    drop(store);
    let original = fs::read(dir.join("manual.auto-a.sqlite3")).unwrap();
    let newer = fs::read(dir.join("manual.auto-b.sqlite3")).unwrap();
    fs::remove_file(dir.join(db::FILE)).unwrap();
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    let old = archive.restore(ArchiveSlot::AutoA, &archive.status().unwrap().version).unwrap();
    assert_eq!(old.entries, Some(2));
    assert_eq!(old.automatic, AutomaticState::Outdated);
    assert!(fs::read(dir.join("manual.auto-a.sqlite3")).unwrap() == original);
    assert!(fs::read(dir.join("manual.auto-b.sqlite3")).unwrap() == newer);
    let current = archive.restore(ArchiveSlot::AutoB, &old.version).unwrap();
    assert_eq!(current.entries, Some(3));
}
