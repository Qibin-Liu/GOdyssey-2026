use std::{fs, sync::{Arc, Barrier}, thread};

use super::*;

#[test]
fn failing_after_entry_and_undo_writes_rolls_back_and_retry_still_works() {
    let (root, mut store) = setup();
    let state = save(&mut store, "original", month());
    let mut edit = command(&state, "edit", Action::Update, Some(0));
    edit.entry = Some(state.entries[0].input.clone());
    edit.entry.as_mut().unwrap().minutes = Some(90);
    // 最后一步写回执时强制 ABORT，检查新内容、撤销、版本、回执和校验值一起回滚。
    store.db.execute_batch(
        "CREATE TEMP TRIGGER force_abort BEFORE INSERT ON receipts
         BEGIN SELECT RAISE(ABORT, 'test-only-abort'); END;"
    ).unwrap();
    let error = rejected(store.apply(edit.clone(), None));
    assert_eq!(error, ManualError::Unavailable);
    assert_eq!(serde_json::to_value(&error).unwrap(), json!({"code":"unavailable"}));
    assert!(!error.to_string().contains("test-only-abort"));
    drop(store);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(serde_json::to_value(store.list(None).unwrap()).unwrap(), serde_json::to_value(&state).unwrap());
    let saved = store.apply(edit.clone(), None).unwrap();
    assert_eq!(saved.entries[0].input.minutes, Some(90));
    let undone = store.apply(command(&saved, "undo-edit", Action::Undo, None), None).unwrap();
    assert_eq!(undone.entries[0].input.minutes, Some(135));
    assert_ne!(undone.version, state.version);
    assert!(!undone.can_undo);
    assert_eq!(store.apply(edit, None).unwrap().version, undone.version);
}

#[test]
fn competing_connections_cannot_overwrite_or_duplicate_each_other() {
    for retry in [false, true] {
        let (root, mut first) = setup();
        let state = first.list(None).unwrap();
        let second = ManualStore::open(root.path(), ALIAS).unwrap();
        let request = create(&state, "first", month());
        let other = if retry { request.clone() } else { create(&state, "other", month()) };
        let barrier = Arc::new(Barrier::new(2));
        let tasks = [(first, request), (second, other)].map(|(mut store, request)| {
            let barrier = barrier.clone();
            thread::spawn(move || {
                barrier.wait();
                store.apply(request, None).map(|s| s.version)
            })
        });
        let results = tasks.map(|task| task.join().unwrap());
        if retry {
            assert!(results[0].is_ok());
            assert_eq!(results[0], results[1]);
        } else {
            assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
            assert!(results.contains(&Err(ManualError::VersionConflict)));
        }
        let reopened = ManualStore::open(root.path(), ALIAS).unwrap().list(None).unwrap();
        assert_eq!(reopened.entries.len(), 1);
        assert!(results.contains(&Ok(reopened.version)));
    }
}

#[test]
fn an_open_manual_store_must_stop_if_its_marker_is_removed_or_swapped() {
    let (root, mut store) = setup();
    let first = save(&mut store, "first", month());
    let mut modify = command(&first, "second", Action::Update, Some(0));
    modify.entry = Some(first.entries[0].input.clone());
    modify.entry.as_mut().unwrap().minutes = Some(75);
    let dir = root.path().join("profiles").join(format!("p-{ALIAS}"));
    let file = dir.join("manual.sqlite3");
    let marker = dir.join("manual.id");
    let original = fs::read(&marker).unwrap();
    let bytes = fs::read(&file).unwrap();
    let status = store.backup_status().unwrap();
    let mut other = original.clone();
    other[0] ^= 1;
    for replacement in [None, Some(vec![]), Some(other)] {
        if let Some(content) = replacement {
            fs::write(&marker, content).unwrap();
        } else {
            fs::remove_file(&marker).unwrap();
        }
        assert_eq!(rejected(store.apply(modify.clone(), None)), ManualError::Unavailable);
        assert_eq!(rejected(store.list(None)), ManualError::Unavailable);
        assert_eq!(fs::read(&file).unwrap(), bytes);
        fs::write(&marker, &original).unwrap();
        assert_eq!(store.backup_status().unwrap().version, status.version);
        assert_eq!(store.list(None).unwrap().version, first.version);
    }
    let updated = store.apply(modify, None).unwrap();
    assert_eq!(updated.entries[0].input.minutes, Some(75));
    assert_eq!(store.backup_status().unwrap().automatic, AutomaticState::Current);
}

#[test]
fn invalid_actions_reused_keys_and_wrong_profiles_do_not_mutate_the_ledger() {
    let (root, mut store) = setup();
    let state = store.list(None).unwrap();
    for id in ["", "key with spaces", "a/b", "标识", &"a".repeat(97)] {
        assert_eq!(rejected(store.apply(create(&state, id, month()), None)), ManualError::invalid("requestId"));
    }
    let original = create(&state, "first", month());
    let first = store.apply(original.clone(), None).unwrap();
    let mut invalid = original.clone();
    invalid.entry.as_mut().unwrap().minutes = Some(30);
    assert_eq!(rejected(store.apply(invalid, None)), ManualError::RequestConflict);
    let mut other = ManualStore::open(root.path(), "other").unwrap();
    assert_eq!(rejected(other.apply(original, None)), ManualError::VersionConflict);
    let mut foreign = create(&other.list(None).unwrap(), "foreign", month());
    foreign.entry.as_mut().unwrap().work_id = first.entries[0].input.work_id.clone();
    assert_eq!(rejected(other.apply(foreign, None)), ManualError::invalid("workId"));
    let mut missing = command(&first, "missing", Action::Delete, Some(0));
    missing.id = Some("missing".into());
    assert_eq!(rejected(store.apply(missing, None)), ManualError::NotFound);
    let mut wrong = command(&first, "wrong", Action::Undo, Some(0));
    assert_eq!(rejected(store.apply(wrong.clone(), None)), ManualError::invalid("id"));
    wrong.id = None;
    wrong.confirm = Some(Confirmation { token: "x".into(), decision: Decision::Reference });
    assert_eq!(rejected(store.apply(wrong, None)), ManualError::invalid("confirm"));
    let mut invalid = command(&first, "delete", Action::Delete, Some(0));
    invalid.entry = Some(first.entries[0].input.clone());
    assert_eq!(rejected(store.apply(invalid, None)), ManualError::invalid("entry"));
    let undo = command(&first, "undo", Action::Undo, None);
    let undone = store.apply(undo.clone(), None).unwrap();
    assert!(undone.entries.is_empty() && undone.works.is_empty());
    assert_eq!(store.apply(undo, None).unwrap().version, undone.version);
    assert!(other.list(None).unwrap().entries.is_empty());
}

#[test]
fn missing_replaced_or_damaged_manual_file_never_becomes_a_fresh_empty_ledger() {
    for mode in ["missing", "unrelated", "malformed", "changed", "no-marker"] {
        let (root, mut store) = setup();
        save(&mut store, "first", month());
        let directory = root.path().join("profiles").join(format!("p-{ALIAS}"));
        let path = directory.join("manual.sqlite3");
        if mode == "changed" {
            store.db.execute("UPDATE entries SET body = replace(body, '135', '159')", []).unwrap();
            assert_eq!(rejected(store.list(None)), ManualError::Unavailable);
        }
        drop(store);
        match mode {
            "missing" => fs::remove_file(&path).unwrap(),
            "malformed" => fs::write(&path, b"bad file").unwrap(),
            "no-marker" => fs::remove_file(directory.join("manual.id")).unwrap(),
            "unrelated" => {
                let (other_root, mut other) = setup();
                save(&mut other, "other", month());
                drop(other);
                let other_path = other_root.path().join("profiles").join(format!("p-{ALIAS}"));
                fs::copy(other_path.join("manual.sqlite3"), &path).unwrap();
            }
            _ => {}
        }
        assert!(matches!(ManualStore::open(root.path(), ALIAS), Err(ManualError::Unavailable)));
        assert_eq!(path.exists(), mode != "missing");
    }
}

#[test]
fn local_target_has_no_account_dependency_and_never_accepts_a_demo_as_platform_history() {
    let root = tempdir().unwrap();
    assert_eq!(ManualStore::validate_target(Path::new("relative"), ALIAS), Err(StoreError::InvalidProfile));
    for alias in ["..", "a/b", "d:\\x", " ", "MixedCase", "."] {
        assert!(ManualStore::open(root.path(), alias).is_err());
    }
    assert!(fs::read_dir(root.path()).unwrap().next().is_none());
    let (mut manual, profile) = ManualStore::open_local(root.path(), ALIAS).unwrap();
    assert!(profile.is_none());
    assert!(matches!(ProfileStore::open(root.path(), ALIAS), Err(StoreError::Busy)));
    let sample = crate::validate_v2(
        include_bytes!("../../../../../docs/contracts/example.synthetic.json"), Mode::Synthetic,
    ).unwrap();
    let state = manual.list(None).unwrap();
    assert_eq!(rejected(manual.list(Some(&sample))), ManualError::Forbidden);
    assert_eq!(rejected(manual.apply(create(&state, "bad", month()), Some(&sample))), ManualError::Forbidden);
    assert_eq!(manual.list(None).unwrap().version, state.version);
}

#[test]
fn crash_replay_recovers_exactly_one_committed_operation() {
    const CHILD: &str = "GODYSSEY_TEST_MANUAL_EXIT_AT";
    const STAGES: [&str; 2] = ["manual-before-commit", "manual-after-commit"];
    if let Ok(stage) = std::env::var(CHILD) {
        let root = std::env::current_dir().unwrap();
        assert_eq!(fs::read(root.join("synthetic-only")).unwrap(), b"manual-test");
        let mut store = ManualStore::open(&root, ALIAS).unwrap();
        let state = store.list(None).unwrap();
        assert!(state.entries.is_empty());
        let request = create(&state, "crash", month());
        let stage = STAGES.into_iter().find(|&s| s == stage).unwrap();
        crate::store::tests::EXIT_AT.set(Some(stage));
        store.apply(request, None).unwrap();
        panic!("未在测试点退出");
    }
    for stage in STAGES {
        let (temp, mut store) = setup();
        fs::write(temp.path().join("synthetic-only"), b"manual-test").unwrap();
        let request = create(&store.list(None).unwrap(), "crash", month());
        drop(store);
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            child.creation_flags(0x08000000);
        }
        let result = child.current_dir(temp.path()).env(CHILD, stage)
            .args(["--exact", "store::manual::tests::storage::crash_replay_recovers_exactly_one_committed_operation"])
            .output().unwrap();
        assert_eq!(result.status.code(), Some(73), "{stage}: {result:?}");
        let mut store = ManualStore::open(temp.path(), ALIAS).unwrap();
        let recovered = store.list(None).unwrap();
        assert_eq!(recovered.entries.len(), usize::from(stage == "manual-after-commit"));
        let saved = store.apply(request.clone(), None).unwrap();
        assert_eq!(saved.entries.len(), 1);
        assert_eq!(saved.entries[0].input.minutes, Some(135));
        let erased = store.apply(command(&saved, "undo", Action::Undo, None), None).unwrap();
        assert!(erased.entries.is_empty());
        assert_eq!(store.apply(request, None).unwrap().version, erased.version);
    }
}

#[test]
fn a_full_sqlite_file_preserves_the_last_record_receipt_and_undo() {
    let (root, mut store) = setup();
    store.db.execute_batch("PRAGMA page_size=1024; VACUUM;").unwrap();
    let initial = store.list(None).unwrap();
    let create = create(&initial, "first", month());
    let current = store.apply(create.clone(), None).unwrap();
    let pages: i64 = store.db.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    store.db.pragma_update(None, "max_page_count", pages).unwrap();
    let mut edit = command(&current, "large-note", Action::Update, Some(0));
    let mut input = current.entries[0].input.clone();
    input.note = Some("星".repeat(2000));
    edit.entry = Some(input);
    assert_eq!(rejected(store.apply(edit.clone(), None)), ManualError::Unavailable);
    assert_eq!(store.list(None).unwrap().version, current.version);
    assert_eq!(store.apply(create, None).unwrap().version, current.version);
    assert!(store.list(None).unwrap().entries[0].input.note.is_none());
    drop(store);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let saved = store.apply(edit, None).unwrap();
    assert_eq!(saved.entries[0].input.note.as_ref().unwrap().chars().count(), 2000);
    let undone = store.apply(command(&saved, "undo", Action::Undo, None), None).unwrap();
    assert!(undone.entries[0].input.note.is_none());
    assert_eq!(undone.entries[0].input.minutes, Some(135));
}
