//! 对固定槽位、历史回滚和异常退出的端到端测试。每次仅使用新建的临时合成档案。
use std::fs;

use super::*;

fn archive(root: &TempDir) -> ManualArchive {
    ManualArchive::new(root.path(), ALIAS).unwrap()
}

fn directory(root: &TempDir) -> std::path::PathBuf {
    root.path().join("profiles").join(format!("p-{ALIAS}"))
}

fn point(status: &ArchiveStatus, slot: ArchiveSlot) -> &ArchivePoint {
    status.points.iter().find(|p| p.slot == slot).expect("需要已验证的还原点")
}

fn edit(current: &ManualList, name: &str, minutes: u64) -> ManualRequest {
    let mut change = command(current, name, Action::Update, Some(0));
    change.entry = Some(current.entries[0].input.clone());
    change.entry.as_mut().unwrap().minutes = Some(minutes);
    change
}

#[test]
fn a_newer_or_diverged_copy_arriving_after_open_blocks_stale_reads_and_commits() {
    for same_revision in [false, true] {
        let (root, mut store) = setup();
        let first = save(&mut store, "first", month());
        store.apply(edit(&first, "second", 90), None).unwrap();
        drop(store);
        let dir = directory(&root);
        let main = dir.join("manual.sqlite3");
        let second = dir.join("manual.auto-b.sqlite3");
        let latest = fs::read(&second).unwrap();
        // 用同一临时档案的旧文件模拟只带回部分内容。先打开，稍后才放回新副本。
        fs::remove_file(&second).unwrap();
        fs::copy(dir.join("manual.auto-a.sqlite3"), &main).unwrap();
        let mut live = ManualStore::open(root.path(), ALIAS).unwrap();
        let current = if same_revision {
            live.apply(edit(&first, "branch", 75), None).unwrap()
        } else {
            live.list(None).unwrap()
        };
        let original = fs::read(&main).unwrap();
        let fixed = dir.join("manual.saved.sqlite3");
        fs::write(&fixed, &latest).unwrap();
        let status = live.backup_status().unwrap();
        assert_eq!(status.primary, PrimaryState::Behind);
        assert_eq!(point(&status, ArchiveSlot::Saved).revision, "2");
        assert!(matches!(live.apply(edit(&current, "late", 45), None), Err(ManualError::Unavailable)));
        assert!(matches!(live.list(None), Err(ManualError::Unavailable)));
        assert_eq!(fs::read(&main).unwrap(), original);
        assert_eq!(fs::read(&fixed).unwrap(), latest);
        assert_eq!(live.backup_status().unwrap().version, status.version);
        drop(live);
        let recovered = archive(&root).restore(ArchiveSlot::Saved, &status.version).unwrap();
        assert_eq!(recovered.primary, PrimaryState::Ready);
        let result = ManualStore::open(root.path(), ALIAS).unwrap().list(None).unwrap();
        assert_eq!(result.entries[0].input.minutes, Some(90));
    }
}

#[test]
fn a_corrupt_copy_claiming_a_newer_revision_cannot_block_a_healthy_ledger() {
    let (root, mut store) = setup();
    let first = save(&mut store, "first", month());
    let fixed = directory(&root).join("manual.saved.sqlite3");
    fs::copy(directory(&root).join("manual.auto-a.sqlite3"), &fixed).unwrap();
    Connection::open(&fixed).unwrap().execute("UPDATE manual_profile SET revision = 77", []).unwrap();
    let broken = fs::read(&fixed).unwrap();
    let status = store.backup_status().unwrap();
    assert_eq!(status.primary, PrimaryState::Ready);
    assert_eq!(status.unusable, [ArchiveSlot::Saved]);
    let current = store.list(None).unwrap();
    assert_eq!(current.version, first.version);
    let changed = store.apply(edit(&current, "still-writable", 75), None).unwrap();
    assert_eq!(changed.entries[0].input.minutes, Some(75));
    assert_eq!(fs::read(&fixed).unwrap(), broken);
}

#[test]
fn first_open_of_a_pre_backup_profile_preserves_its_bytes_and_undo_history() {
    let (root, mut store) = setup();
    let first = save(&mut store, "first", month());
    let current = store.apply(edit(&first, "edit", 75), None).unwrap();
    drop(store);
    let dir = directory(&root);
    // 初版档案只保留主库和标识。新逻辑不需要修改旧库格式或重放写操作。
    for name in ["manual.auto-a.sqlite3", "manual.auto-b.sqlite3", "manual.backup.lock", "manual.live.lock"] {
        fs::remove_file(dir.join(name)).unwrap();
    }
    let bytes = fs::read(dir.join("manual.sqlite3")).unwrap();
    let owner = archive(&root);
    let legacy = owner.status().unwrap();
    assert_eq!(legacy.primary, PrimaryState::Ready);
    assert_eq!(legacy.automatic, AutomaticState::Unavailable);
    assert!(legacy.points.is_empty());
    let (mut opened, platform) = ManualStore::open_local(root.path(), ALIAS).unwrap();
    assert!(platform.is_none());
    assert_eq!(fs::read(dir.join("manual.sqlite3")).unwrap(), bytes);
    assert_eq!(opened.list(None).unwrap().version, current.version);
    let fresh = owner.status().unwrap();
    assert_eq!(fresh.automatic, AutomaticState::Current);
    assert_eq!(point(&fresh, ArchiveSlot::AutoA).revision, "2");
    let fixed = owner.save(&fresh.version).unwrap();
    assert_eq!(owner.save(&fixed.version).unwrap().version, fixed.version);
    assert_eq!(fs::read(dir.join("manual.sqlite3")).unwrap(), bytes);
    let undo = opened.apply(command(&current, "revert", Action::Undo, None), None).unwrap();
    assert_eq!(undo.entries[0].input.minutes, Some(135));
}

#[test]
fn orphaned_journals_do_not_allow_creation_or_adoption_of_a_different_instance() {
    let (root, mut store) = setup();
    save(&mut store, "first", month());
    let source = archive(&root);
    let file = root.path().join("synthetic.godyssey-backup");
    source.export_to(&file, &source.status().unwrap().version).unwrap();
    for name in [
        "manual.sqlite3-wal", "manual.auto-a.sqlite3-journal", "manual.saved.sqlite3-shm",
        "library.sqlite3-journal", "library.recovery.sqlite3-wal",
    ] {
        let target = tempdir().unwrap();
        let owner = archive(&target);
        let dir = directory(&target);
        fs::write(dir.join(name), b"orphan").unwrap();
        if name.starts_with("manual.") {
            assert!(owner.status().is_err());
        }
        assert!(owner.preview_file(&file).is_err());
        assert!(ManualStore::open_local(target.path(), ALIAS).is_err());
        assert_eq!(fs::read(dir.join(name)).unwrap(), b"orphan");
        assert!(!dir.join("manual.id").exists());
        assert!(!dir.join("manual.sqlite3").exists());
    }
}

#[test]
fn unknown_but_checksummed_data_cannot_be_mistaken_for_a_damaged_primary() {
    let (root, mut store) = setup();
    save(&mut store, "first", month());
    drop(store);
    let dir = directory(&root);
    let owner = archive(&root);
    let known = owner.status().unwrap();
    let main = dir.join("manual.sqlite3");
    let db = Connection::open(&main).unwrap();
    db.execute("UPDATE entries SET body = json_set(body, '$.future_field', 1)", []).unwrap();
    db::update_checksum(&db).unwrap();
    drop(db);
    let original = fs::read(&main).unwrap();
    assert!(matches!(owner.status(), Err(ManualError::Unavailable)));
    assert!(owner.restore(ArchiveSlot::AutoA, &known.version).is_err());
    assert!(ManualStore::open(root.path(), ALIAS).is_err());
    assert_eq!(fs::read(&main).unwrap(), original);
    assert!(!dir.join("manual.before-restore.sqlite3").exists());
}

#[test]
fn two_rotating_copies_an_independent_saved_point_and_reversible_restore() {
    let (root, mut store) = setup();
    let archive = archive(&root);
    let empty = archive.status().unwrap();
    assert_eq!(empty.automatic, AutomaticState::Empty);
    assert_eq!(empty.entries, Some(0));
    assert!(empty.points.is_empty());

    let mut data = month();
    data["note"] = json!("仅临时档案保留的合成记录");
    data["status"] = json!("虚构状态");
    let first = save(&mut store, "create", data);
    let initial = store.backup_status().unwrap();
    assert_eq!(initial.automatic, AutomaticState::Current);
    assert_eq!(point(&initial, ArchiveSlot::AutoA).revision, "1");
    let pinned = archive.save(&initial.version).unwrap();
    assert_eq!(point(&pinned, ArchiveSlot::Saved).entries, 1);
    let saved_again = archive.save(&pinned.version).unwrap();
    assert_eq!(pinned.version, saved_again.version);
    let modify = edit(&first, "edit", 90);
    let edited = store.apply(modify.clone(), None).unwrap();
    let deletion = command(&edited, "delete", Action::Delete, Some(0));
    let deleted = store.apply(deletion.clone(), None).unwrap();
    let again = store.apply(deletion.clone(), None).unwrap();
    assert_eq!(deleted.version, again.version);
    let snapshot = archive.status().unwrap();
    assert_eq!(snapshot.points.len(), 3);
    assert_eq!(point(&snapshot, ArchiveSlot::AutoA).revision, "3");
    assert_eq!(point(&snapshot, ArchiveSlot::AutoB).revision, "2");
    assert_eq!(point(&snapshot, ArchiveSlot::Saved).revision, "1");
    assert_eq!(point(&snapshot, ArchiveSlot::AutoA).entries, 0);
    assert!(point(&snapshot, ArchiveSlot::AutoA).can_undo);
    let wire = serde_json::to_string(&snapshot).unwrap();
    for secret in [ALIAS, "仅临时档案保留的合成记录", "虚构星野", "虚构状态", "manual.sqlite3"] {
        assert!(!wire.contains(secret));
    }
    // 即使同进程，旧句柄也不能跨越主库替换。
    assert!(matches!(archive.restore(ArchiveSlot::Saved, &snapshot.version), Err(ManualError::Unavailable)));
    drop(store);
    assert!(matches!(archive.restore(ArchiveSlot::Saved, &pinned.version), Err(ManualError::VersionConflict)));
    let restored = archive.restore(ArchiveSlot::Saved, &snapshot.version).unwrap();
    assert_eq!(restored.primary, PrimaryState::Ready);
    assert_eq!(restored.automatic, AutomaticState::Current);
    assert_eq!(restored.revision.as_deref(), Some("4"));
    assert_eq!(point(&restored, ArchiveSlot::BeforeRestore).revision, "3");
    assert_eq!(point(&restored, ArchiveSlot::Saved).revision, "1");
    assert!(matches!(archive.restore(ArchiveSlot::Saved, &snapshot.version), Err(ManualError::VersionConflict)));
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let now = store.list(None).unwrap();
    assert_eq!(now.entries[0].input.minutes, Some(135));
    assert_eq!(now.entries[0].input.note, first.entries[0].input.note);
    assert_eq!(now.entries[0].id, first.entries[0].id);
    assert_eq!(now.entries[0].input.work_id, first.entries[0].input.work_id);
    assert_ne!(now.version, first.version);
    assert_ne!(now.version, deleted.version);
    assert_eq!(store.apply(modify, None).unwrap().version, now.version);
    assert_eq!(store.apply(deletion, None).unwrap().version, now.version);
    assert_eq!(rejected(store.apply(edit(&first, "late", 1), None)), ManualError::VersionConflict);
    drop(store);

    let returned = archive.restore(ArchiveSlot::BeforeRestore, &restored.version).unwrap();
    assert_eq!(returned.entries, Some(0));
    assert_eq!(point(&returned, ArchiveSlot::BeforeReturn).revision, "4");
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let empty = store.list(None).unwrap();
    let previous = store.apply(command(&empty, "undo", Action::Undo, None), None).unwrap();
    assert_eq!(previous.entries[0].input.minutes, Some(90));
}

#[test]
fn missing_truncated_corrupt_or_valid_but_changed_primary_needs_an_explicit_verified_restore() {
    for failure in ["missing", "truncated", "malformed", "changed"] {
        let (root, mut store) = setup();
        let saved = save(&mut store, "test", month());
        drop(store);
        let dir = directory(&root);
        let main = dir.join("manual.sqlite3");
        match failure {
            "missing" => fs::remove_file(&main).unwrap(),
            "truncated" => fs::write(&main, []).unwrap(),
            "malformed" => fs::write(&main, b"damaged manual test").unwrap(),
            _ => {
                Connection::open(&main).unwrap().execute(
                    "UPDATE entries SET body = replace(body,'135','910')", [],
                ).unwrap();
            }
        }
        let original = fs::read(&main).ok();
        let archive = archive(&root);
        assert!(ManualStore::open(root.path(), ALIAS).is_err());
        let status = archive.status().unwrap();
        assert_eq!(status.automatic, AutomaticState::Recoverable);
        assert_eq!(status.primary, if original.is_some() { PrimaryState::Damaged } else { PrimaryState::Missing });
        assert_eq!(fs::read(&main).ok(), original);
        let repaired = archive.restore(ArchiveSlot::AutoA, &status.version).unwrap();
        assert_eq!(repaired.primary, PrimaryState::Ready);
        let mut live = ManualStore::open(root.path(), ALIAS).unwrap();
        let recovered = live.list(None).unwrap();
        assert_eq!(recovered.entries[0].id, saved.entries[0].id);
        assert_eq!(recovered.entries[0].input.minutes, Some(135));
        assert_ne!(recovered.version, saved.version);
        if let Some(original) = original {
            let copy = fs::read_dir(&dir).unwrap().flatten()
                .find(|f| f.file_name().to_string_lossy().starts_with("manual.damaged-")).unwrap();
            assert_eq!(fs::read(copy.path()).unwrap(), original);
        }
    }
}

#[test]
fn foreign_copies_unknown_versions_and_mismatched_identity_stay_untouched() {
    let (root, mut store) = setup();
    save(&mut store, "first", month());
    let (elsewhere, mut other) = setup();
    save(&mut other, "other", month());
    drop((store, other));
    let dir = directory(&root);
    let main = dir.join("manual.sqlite3");
    let auto = dir.join("manual.auto-a.sqlite3");
    let foreign = directory(&elsewhere).join("manual.auto-a.sqlite3");
    let archive = archive(&root);
    let valid = archive.status().unwrap();
    let original = fs::read(&main).unwrap();
    fs::copy(&foreign, &auto).unwrap();
    let changed = archive.status().unwrap();
    assert_eq!(changed.unusable, [ArchiveSlot::AutoA]);
    assert!(matches!(archive.restore(ArchiveSlot::AutoA, &valid.version), Err(ManualError::VersionConflict)));
    assert!(matches!(archive.restore(ArchiveSlot::AutoA, &changed.version), Err(ManualError::NotFound)));
    let reopened = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(reopened.backup_status().unwrap().automatic, AutomaticState::Current);
    drop(reopened);
    assert_eq!(fs::read(&auto).unwrap(), fs::read(&foreign).unwrap());
    assert_eq!(fs::read(&main).unwrap(), original);
    let old = archive.status().unwrap();
    Connection::open(&main).unwrap().pragma_update(None, "user_version", 999).unwrap();
    let newer = fs::read(&main).unwrap();
    assert!(archive.restore(ArchiveSlot::AutoB, &old.version).is_err());
    assert_eq!(fs::read(&main).unwrap(), newer);
    fs::copy(&foreign, &main).unwrap();
    assert!(archive.status().is_err());
    assert!(ManualStore::open(root.path(), ALIAS).is_err());
    fs::remove_file(&main).unwrap();
    fs::remove_file(dir.join("manual.id")).unwrap();
    assert!(archive.status().is_err());
    assert!(ManualStore::open(root.path(), ALIAS).is_err());
    assert!(!main.exists());
}

#[test]
fn portable_copy_requires_preview_and_preserves_the_original_instance_in_a_fresh_directory() {
    let (root, mut store) = setup();
    let place = tempdir().unwrap();
    let file = place.path().join("个人档案 合成.godyssey-backup");
    let first = save(&mut store, "first", month());
    let owner = archive(&root);
    let status = owner.status().unwrap();
    owner.export_to(&file, &status.version).unwrap();
    let bytes = fs::read(&file).unwrap();
    assert_eq!(owner.export_to(&file, &status.version), Err(ManualError::invalid("file")));
    assert_eq!(fs::read(&file).unwrap(), bytes);
    let target = tempdir().unwrap();
    let restore = archive(&target);
    let preview = restore.preview_file(&file).unwrap();
    assert_eq!(preview.primary, PrimaryState::Empty);
    assert_eq!(preview.current_entries, None);
    assert_eq!(preview.backup_entries, 1);
    assert!(!directory(&target).join("manual.id").exists());
    assert!(!directory(&target).join("manual.sqlite3").exists());
    // 另一空目录不能接收原目录的确认。
    let elsewhere = tempdir().unwrap();
    assert!(matches!(archive(&elsewhere).restore_file(&file, &preview.version),
        Err(ManualError::VersionConflict)));
    let wrong = ManualArchive::new(target.path(), "another-alias").unwrap();
    assert!(wrong.preview_file(&file).is_err());
    let backed = restore.restore_file(&file, &preview.version).unwrap();
    assert_eq!(backed.entries, Some(1));
    assert_eq!(backed.automatic, AutomaticState::Current);
    assert_eq!(fs::read(directory(&root).join("manual.id")).unwrap(),
               fs::read(directory(&target).join("manual.id")).unwrap());
    let recovered = ManualStore::open(target.path(), ALIAS).unwrap().list(None).unwrap();
    assert_eq!(recovered.entries[0].id, first.entries[0].id);
    assert_eq!(recovered.entries[0].input.minutes, Some(135));
    assert_ne!(recovered.version, first.version);
    assert!(matches!(restore.restore_file(&file, &preview.version), Err(ManualError::VersionConflict)));
    assert_eq!(fs::read(&file).unwrap(), bytes);

    let source_preview = owner.preview_file(&file).unwrap();
    let next = store.apply(edit(&first, "second", 90), None).unwrap();
    drop(store);
    assert!(matches!(owner.restore_file(&file, &source_preview.version), Err(ManualError::VersionConflict)));
    let check = owner.preview_file(&file).unwrap();
    assert_eq!(owner.restore_file(&file, &check.version).unwrap().entries, Some(1));
    let mut back = ManualStore::open(root.path(), ALIAS).unwrap();
    let reverted = back.list(None).unwrap();
    assert_eq!(reverted.entries[0].input.minutes, Some(135));
    assert_ne!(reverted.version, next.version);
    let info = owner.status().unwrap();
    assert_eq!(point(&info, ArchiveSlot::BeforeRestore).revision, "2");
}

#[test]
fn restoring_external_data_rejects_swaps_extra_schema_and_preexisting_unrelated_profiles() {
    let (root, mut store) = setup();
    let first = save(&mut store, "first", month());
    let place = tempdir().unwrap();
    let file = place.path().join("file.godyssey-backup");
    let other = place.path().join("other.godyssey-backup");
    let owner = archive(&root);
    owner.export_to(&file, &owner.status().unwrap().version).unwrap();
    store.apply(edit(&first, "update", 50), None).unwrap();
    owner.export_to(&other, &owner.status().unwrap().version).unwrap();
    let target = tempdir().unwrap();
    let restore = archive(&target);
    let preview = restore.preview_file(&file).unwrap();
    fs::copy(&other, &file).unwrap();
    assert!(matches!(restore.restore_file(&file, &preview.version), Err(ManualError::VersionConflict)));
    assert!(!directory(&target).join("manual.sqlite3").exists());
    let (fresh, _different) = setup();
    assert!(archive(&fresh).preview_file(&file).is_err());
    let platform = tempdir().unwrap();
    let _only_platform = ProfileStore::open(platform.path(), ALIAS).unwrap();
    assert!(archive(&platform).preview_file(&file).is_err());
    Connection::open(&file).unwrap().execute_batch("CREATE TABLE extra_untrusted_data(x INTEGER);").unwrap();
    assert!(restore.preview_file(&file).is_err());
    fs::write(&file, b"invalid").unwrap();
    assert!(restore.preview_file(&file).is_err());
    assert!(!directory(&target).join("manual.id").exists());
    assert_eq!(store.list(None).unwrap().entries[0].input.minutes, Some(50));
    let inside = directory(&root).join("forbidden.godyssey-backup");
    assert!(owner.export_to(&inside, &owner.status().unwrap().version).is_err());
    for name in ["file.sqlite3", "relative.godyssey-backup", "..\\file.godyssey-backup"] {
        assert!(restore.preview_file(Path::new(name)).is_err());
    }
    #[cfg(windows)]
    for name in [r"\\server\share\file.godyssey-backup", r"C:\nested\..\outside.godyssey-backup",
                 r"\\?\UNC\server\share\file.godyssey-backup", r"C:\file:data.godyssey-backup"] {
        // 纯路径判断，禁止探测任何网络位置。
        assert!(!files::local_path(Path::new(name)));
    }
}

#[test]
fn failed_backup_keeps_a_successful_commit_and_catches_up_without_losing_the_last_good_copy() {
    let (root, mut store) = setup();
    let state = save(&mut store, "start", month());
    let dir = directory(&root);
    let original = fs::read(dir.join("manual.auto-a.sqlite3")).unwrap();
    let blocker = dir.join(".manual.backup.tmp");
    fs::create_dir(&blocker).unwrap();
    let change = edit(&state, "second", 90);
    let next = store.apply(change.clone(), None).unwrap();
    assert_eq!(next.entries[0].input.minutes, Some(90));
    assert_eq!(store.backup_status().unwrap().automatic, AutomaticState::Outdated);
    assert_eq!(fs::read(dir.join("manual.auto-a.sqlite3")).unwrap(), original);
    drop(store);
    fs::remove_dir(&blocker).unwrap();
    let mut retry = ManualStore::open(root.path(), ALIAS).unwrap();
    let status = retry.backup_status().unwrap();
    assert_eq!(status.automatic, AutomaticState::Current);
    assert_eq!(point(&status, ArchiveSlot::AutoB).revision, "2");
    assert_eq!(retry.apply(change, None).unwrap().version, next.version);
    assert_eq!(fs::read(dir.join("manual.auto-a.sqlite3")).unwrap(), original);
}

#[test]
fn stale_valid_primary_and_uncommitted_sidecars_cannot_overwrite_a_newer_backup() {
    let (root, mut store) = setup();
    let first = save(&mut store, "one", month());
    let dir = directory(&root);
    let old = fs::read(dir.join("manual.auto-a.sqlite3")).unwrap();
    store.apply(edit(&first, "two", 90), None).unwrap();
    drop(store);
    let latest = dir.join("manual.auto-b.sqlite3");
    let good = fs::read(&latest).unwrap();
    let main = dir.join("manual.sqlite3");
    fs::write(&main, &old).unwrap();
    assert!(ManualStore::open(root.path(), ALIAS).is_err());
    let archive = archive(&root);
    let status = archive.status().unwrap();
    assert_eq!(status.primary, PrimaryState::Behind);
    assert!(archive.save(&status.version).is_err());
    assert_eq!(fs::read(&latest).unwrap(), good);
    let sidecar = dir.join("manual.sqlite3-journal");
    fs::write(&sidecar, b"do not discard").unwrap();
    assert!(archive.restore(ArchiveSlot::AutoB, &status.version).is_err());
    assert_eq!(fs::read(&main).unwrap(), old);
    assert_eq!(fs::read(&sidecar).unwrap(), b"do not discard");
    fs::remove_file(sidecar).unwrap();
    let checked = archive.status().unwrap();
    let fixed = archive.restore(ArchiveSlot::AutoB, &checked.version).unwrap();
    assert_eq!(fixed.primary, PrimaryState::Ready);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(store.list(None).unwrap().entries[0].input.minutes, Some(90));
}

#[test]
fn interrupted_copy_and_restore_never_publish_a_partial_database() {
    const CHILD: &str = "GODYSSEY_BACKUP_TEST_STAGE";
    const STAGES: [&str; 3] = [
        "manual-before-backup-publish", "manual-before-restore-publish", "manual-after-restore-publish",
    ];
    if let Ok(which) = std::env::var(CHILD) {
        let base = std::env::current_dir().unwrap();
        assert_eq!(fs::read(base.join("isolated-backup-test")).unwrap(), b"synthetic-only");
        let stage = STAGES.into_iter().find(|s| *s == which).unwrap();
        let archive = ManualArchive::new(&base, ALIAS).unwrap();
        if stage == STAGES[0] {
            let mut store = ManualStore::open(&base, ALIAS).unwrap();
            let first = store.list(None).unwrap();
            crate::store::tests::EXIT_AT.set(Some(stage));
            store.apply(edit(&first, "edit", 90), None).unwrap();
        } else {
            let status = archive.status().unwrap();
            crate::store::tests::EXIT_AT.set(Some(stage));
            archive.restore(ArchiveSlot::Saved, &status.version).unwrap();
        }
        panic!("预设的退出点未触发");
    }

    for stage in STAGES {
        let (root, mut store) = setup();
        fs::write(root.path().join("isolated-backup-test"), b"synthetic-only").unwrap();
        let first = save(&mut store, "test", month());
        let archive = archive(&root);
        archive.save(&archive.status().unwrap().version).unwrap();
        if stage != STAGES[0] {
            store.apply(edit(&first, "edit", 90), None).unwrap();
        }
        drop(store);
        let mut child = std::process::Command::new(std::env::current_exe().unwrap());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            child.creation_flags(0x08000000);
        }
        let result = child.current_dir(root.path()).env(CHILD, stage)
            .args(["--exact", "store::manual::tests::backups::interrupted_copy_and_restore_never_publish_a_partial_database"])
            .output().unwrap();
        assert_eq!(result.status.code(), Some(73), "{stage}: {result:?}");
        let interrupted = archive.status().unwrap();
        assert_eq!(point(&interrupted, ArchiveSlot::Saved).revision, "1");
        if stage == STAGES[0] {
            assert_eq!(interrupted.automatic, AutomaticState::Outdated);
            assert_eq!(interrupted.revision.as_deref(), Some("2"));
        } else {
            assert_eq!(point(&interrupted, ArchiveSlot::BeforeRestore).revision, "2");
        }
        let mut opened = ManualStore::open(root.path(), ALIAS).unwrap();
        let current = opened.list(None).unwrap();
        let expected = if stage == STAGES[2] { 135 } else { 90 };
        assert_eq!(current.entries.len(), 1);
        assert_eq!(current.entries[0].input.minutes, Some(expected));
        assert_eq!(opened.backup_status().unwrap().automatic, AutomaticState::Current);
        for file in [".manual.backup.tmp", ".manual.restore.tmp"] {
            assert!(!directory(&root).join(file).exists());
        }
    }
}

#[cfg(windows)]
#[test]
fn windows_sharing_violation_keeps_live_and_backup_targets_intact() {
    use std::os::windows::fs::OpenOptionsExt;

    let (root, mut store) = setup();
    let archive = archive(&root);
    let dir = directory(&root);
    let first = save(&mut store, "first", month());
    archive.save(&archive.status().unwrap().version).unwrap();
    let second = store.apply(edit(&first, "second", 90), None).unwrap();
    let oldest = dir.join("manual.auto-a.sqlite3");
    let copy = fs::read(&oldest).unwrap();
    let held = fs::OpenOptions::new().read(true).share_mode(3).open(&oldest).unwrap();
    let request = edit(&second, "third", 45);
    let third = store.apply(request.clone(), None).unwrap();
    assert_eq!(third.entries[0].input.minutes, Some(45));
    assert_eq!(store.backup_status().unwrap().automatic, AutomaticState::Outdated);
    assert_eq!(fs::read(&oldest).unwrap(), copy);
    assert!(!dir.join(".manual.backup.tmp").exists());
    drop(held);
    assert_eq!(store.apply(request, None).unwrap().version, third.version);
    assert_eq!(store.backup_status().unwrap().automatic, AutomaticState::Current);
    drop(store);

    let main = dir.join("manual.sqlite3");
    let bytes = fs::read(&main).unwrap();
    let held = fs::OpenOptions::new().read(true).share_mode(3).open(&main).unwrap();
    let status = archive.status().unwrap();
    assert!(archive.restore(ArchiveSlot::Saved, &status.version).is_err());
    assert_eq!(fs::read(&main).unwrap(), bytes);
    assert!(!dir.join(".manual.restore.tmp").exists());
    drop(held);
    let restored = archive.restore(ArchiveSlot::Saved, &archive.status().unwrap().version).unwrap();
    assert_eq!(restored.automatic, AutomaticState::Current);
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    assert_eq!(store.list(None).unwrap().entries[0].input.minutes, Some(135));
}

#[test]
fn a_closed_archive_with_both_copies_damaged_cannot_be_promoted_or_replaced_silently() {
    let (root, mut store) = setup();
    let first = save(&mut store, "first", month());
    let second = store.apply(edit(&first, "second", 90), None).unwrap();
    let dir = directory(&root);
    for file in ["manual.auto-a.sqlite3", "manual.auto-b.sqlite3"] {
        fs::write(dir.join(file), b"bad backup").unwrap();
    }
    let third = store.apply(edit(&second, "third", 75), None).unwrap();
    assert_eq!(third.entries[0].input.minutes, Some(75));
    let status = store.backup_status().unwrap();
    assert_eq!(status.unusable, [ArchiveSlot::AutoA, ArchiveSlot::AutoB]);
    assert_eq!(status.automatic, AutomaticState::Unavailable);
    let archive = archive(&root);
    let fixed = archive.save(&status.version).unwrap();
    assert_eq!(point(&fixed, ArchiveSlot::Saved).revision, "3");
    drop(store);
    for file in ["manual.auto-a.sqlite3", "manual.auto-b.sqlite3"] {
        assert_eq!(fs::read(dir.join(file)).unwrap(), b"bad backup");
    }
    fs::write(dir.join("manual.sqlite3"), b"lost ledger").unwrap();
    let broken = archive.status().unwrap();
    assert!(archive.restore(ArchiveSlot::AutoA, &broken.version).is_err());
    assert_eq!(fs::read(dir.join("manual.sqlite3")).unwrap(), b"lost ledger");
    assert_eq!(archive.restore(ArchiveSlot::Saved, &broken.version).unwrap().entries, Some(1));
}
