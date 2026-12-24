use super::*;
use crate::store::recovery::BACKUP;

#[test]
fn an_open_platform_cache_cannot_expose_or_commit_to_a_profile_that_lost_its_identity() {
    let root = tempdir().unwrap();
    let mut store = open(root.path(), false);
    seed(&mut store);
    let dir = store.directory.clone();
    let marker = dir.join(sql::INSTANCE);
    let identity = fs::read(&marker).unwrap();
    let previous = store.revisions().unwrap();
    let pending = mixed_update(&store);
    let files = [sql::PRIMARY, BACKUP, files::CURRENT].map(|name| dir.join(name));
    let before = files.each_ref().map(|path| fs::read(path).unwrap());
    fs::remove_file(&marker).unwrap();
    assert!(store.begin(clock()).is_err());
    assert!(store.cursor("demo-a").is_err());
    assert!(store.latest().is_err());
    assert!(store.failures().is_err());
    assert!(store.commit(pending).is_err());
    assert!(store.load().is_err());
    assert_eq!(files.each_ref().map(|path| fs::read(path).unwrap()), before);
    assert!(!marker.exists());
    fs::write(&marker, &identity).unwrap();
    assert_eq!(store.revisions().unwrap(), previous);
    assert_eq!(store.load().unwrap().snapshot.unwrap().view(), sample().view());
    drop(store);

    fs::remove_file(dir.join(sql::PRIMARY)).unwrap();
    let mut recovery = open(root.path(), false);
    assert_eq!(recovery.backup_state(), BackupState::ReadOnly);
    let mut foreign = identity.clone();
    foreign[0] ^= 1;
    fs::write(&marker, foreign).unwrap();
    assert!(recovery.restore_primary().is_err());
    assert!(recovery.load().is_err());
    assert!(!dir.join(sql::PRIMARY).exists());
    assert_eq!(fs::read(dir.join(BACKUP)).unwrap(), before[1]);
    fs::write(&marker, identity).unwrap();
    recovery.restore_primary().unwrap();
    assert_eq!(recovery.load().unwrap().snapshot.unwrap().view(), sample().view());
}

fn populated() -> (tempfile::TempDir, PathBuf) {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    store.commit(mixed_update(&store)).unwrap();
    store.publish().unwrap();
    assert_eq!(store.backup_state(), BackupState::Current);
    (temp, store.directory.clone())
}

#[test]
fn missing_empty_or_corrupt_primary_opens_read_only_then_restores() {
    for damaged in [None, Some(&b""[..]), Some(&b"damaged primary bytes"[..])] {
        let (temp, dir) = populated();
        let primary = dir.join(sql::PRIMARY);
        if let Some(bytes) = damaged {
            fs::write(&primary, bytes).unwrap();
        } else {
            fs::remove_file(&primary).unwrap();
        }
        let mut recovery = open(temp.path(), false);
        assert_eq!(recovery.backup_state(), BackupState::ReadOnly);
        assert!(matches!(recovery.begin(clock()), Err(StoreError::ReadOnlyRecovery)));
        assert!(matches!(recovery.publish(), Err(StoreError::ReadOnlyRecovery)));
        let loaded = recovery.load().unwrap();
        assert_eq!(loaded.pending_error, Some(StoreError::ReadOnlyRecovery));
        assert_mixed(&loaded.snapshot.unwrap());
        assert_eq!(recovery.cursor("demo-b").unwrap().unwrap(), b"next");
        assert_eq!(recovery.failures().unwrap()["demo-a"], Failure::Timeout);
        assert_eq!(fs::read(&primary).ok().as_deref(), damaged);

        recovery.restore_primary().unwrap();
        assert_eq!(recovery.backup_state(), BackupState::Current);
        assert_eq!(recovery.restore_primary(), Err(StoreError::NotInRecovery));
        let archived: Vec<_> = fs::read_dir(&dir).unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| path.file_name().unwrap().to_string_lossy().starts_with("library.damaged-"))
            .collect();
        assert_eq!(archived.len(), usize::from(damaged.is_some()));
        if let Some(bytes) = damaged {
            assert_eq!(fs::read(&archived[0]).unwrap(), bytes);
        }
        let mut resumed = recovery.begin(clock() + chrono::Duration::days(2)).unwrap();
        resumed.accept(&sample(), "demo-a", Some(b"resumed")).unwrap();
        recovery.commit(resumed).unwrap();
        recovery.publish().unwrap();
        drop(recovery);
        let mut reopened = open(temp.path(), false);
        assert_eq!(reopened.load().unwrap().snapshot.unwrap().view(), updated().view());
        assert_eq!(reopened.cursor("demo-a").unwrap().unwrap(), b"resumed");
        assert!(reopened.failures().unwrap().is_empty());
    }
}

#[test]
fn stray_file_or_foreign_backup_never_creates_a_report() {
    let (temp, dir) = populated();
    let primary = dir.join(sql::PRIMARY);
    fs::remove_file(&primary).unwrap();
    fs::remove_file(dir.join(BACKUP)).unwrap();
    // 当前与上一版 JSON 都是合法快照，仍不能据此认定档案归属。
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryUnavailable)
    ));
    assert!(!primary.exists());
    let mut foreign = ProfileStore::open_at(temp.path(), "other", Mode::Synthetic, false).unwrap();
    seed(&mut foreign);
    fs::copy(foreign.directory.join(BACKUP), dir.join(BACKUP)).unwrap();
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryUnavailable)
    ));
    assert!(!primary.exists());
}

#[test]
fn valid_sqlite_with_mismatched_confirmation_is_not_a_restore_point() {
    let (temp, dir) = populated();
    let primary = dir.join(sql::PRIMARY);
    let other = fs::read(dir.join(files::PREVIOUS)).unwrap();
    let db = Connection::open(dir.join(BACKUP)).unwrap();
    db.execute("UPDATE profile SET confirmed_json = ?1", [other]).unwrap();
    drop(db);
    fs::write(&primary, b"broken").unwrap();
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryUnavailable)
    ));
    assert_eq!(fs::read(primary).unwrap(), b"broken");
}

#[test]
fn backup_failure_preserves_last_good_copy_and_retries_on_next_load() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let old = fs::read(store.directory.join(BACKUP)).unwrap();
    let blocker = store.directory.join(".library.recovery.tmp");
    fs::create_dir(&blocker).unwrap();
    store.commit(mixed_update(&store)).unwrap();
    assert_mixed(&store.load().unwrap().snapshot.unwrap());
    assert_eq!(store.backup_state(), BackupState::Unavailable);
    assert_eq!(fs::read(store.directory.join(BACKUP)).unwrap(), old);
    fs::remove_dir(blocker).unwrap();
    assert_mixed(&store.load().unwrap().snapshot.unwrap());
    assert_eq!(store.backup_state(), BackupState::Current);
    let dir = store.directory.clone();
    drop(store);
    fs::remove_file(dir.join(sql::PRIMARY)).unwrap();
    assert_mixed(&open(temp.path(), false).load().unwrap().snapshot.unwrap());
}

#[test]
fn restore_does_not_replace_a_reappearing_healthy_database() {
    let (temp, dir) = populated();
    let primary = dir.join(sql::PRIMARY);
    let healthy = fs::read(&primary).unwrap();
    fs::remove_file(&primary).unwrap();
    let mut recovery = open(temp.path(), false);
    fs::write(&primary, &healthy).unwrap();
    assert_eq!(recovery.restore_primary(), Err(StoreError::NotInRecovery));
    assert_eq!(fs::read(primary).unwrap(), healthy);
}

#[test]
fn identical_alias_and_revision_in_another_directory_are_not_the_same_profile() {
    let (root_a, a) = populated();
    let (_root_b, b) = populated();
    let marker = fs::read(a.join(sql::INSTANCE)).unwrap();
    assert_eq!(marker.len(), 16);
    assert_ne!(marker, fs::read(b.join(sql::INSTANCE)).unwrap());
    let foreign = fs::read(b.join(BACKUP)).unwrap();
    fs::write(a.join(BACKUP), &foreign).unwrap();
    let mut store = open(root_a.path(), false);
    assert_mixed(&store.load().unwrap().snapshot.unwrap());
    assert_eq!(store.backup_state(), BackupState::Unavailable);
    assert_eq!(fs::read(a.join(BACKUP)).unwrap(), foreign);
    drop(store);

    fs::remove_file(a.join(sql::PRIMARY)).unwrap();
    assert!(matches!(
        ProfileStore::open_at(root_a.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryUnavailable)
    ));
    fs::copy(b.join(sql::PRIMARY), a.join(sql::PRIMARY)).unwrap();
    assert!(matches!(
        ProfileStore::open_at(root_a.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::IncompatibleDatabase)
    ));
    assert_eq!(fs::read(a.join(sql::INSTANCE)).unwrap(), marker);
}

#[test]
fn unverified_newer_json_is_preserved_when_repairing_from_an_older_backup() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let dir = store.directory.clone();
    let previous = fs::read(dir.join(files::CURRENT)).unwrap();
    drop(store);

    let result = child(temp.path(), "before-backup-rename");
    assert_eq!(result.status.code(), Some(73), "{result:?}");
    let newest = fs::read(dir.join(files::CURRENT)).unwrap();
    assert_mixed(&validate_v2(&newest, Mode::Synthetic).unwrap());
    fs::write(dir.join(sql::PRIMARY), b"broken").unwrap();
    let mut recovered = open(temp.path(), false);
    assert_eq!(recovered.backup_state(), BackupState::ReadOnly);
    // 刚写完的临时副本没有完成替换，恢复只能读上一次成功副本。
    assert_eq!(recovered.load().unwrap().snapshot.unwrap().view(), sample().view());
    assert_eq!(fs::read(dir.join(files::CURRENT)).unwrap(), newest);
    recovered.restore_primary().unwrap();
    recovered.load().unwrap();
    assert_eq!(fs::read(dir.join(files::CURRENT)).unwrap(), previous);
    let saved = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path())
        .find(|p| p.file_name().unwrap().to_string_lossy().starts_with("library.unverified-"))
        .unwrap();
    assert_eq!(fs::read(saved).unwrap(), newest);
    assert_eq!(recovered.cursor("demo-b").unwrap().unwrap(), CURSOR);
}

#[test]
fn legacy_v1_migrates_once_with_published_content_and_cursors_intact() {
    let (root, dir) = populated();
    let bytes = fs::read(dir.join(files::CURRENT)).unwrap();
    let db = Connection::open(dir.join(sql::PRIMARY)).unwrap();
    db.execute_batch("DROP TABLE profile_instance; PRAGMA user_version = 1;").unwrap();
    drop(db);
    fs::remove_file(dir.join(sql::INSTANCE)).unwrap();
    fs::remove_file(dir.join(BACKUP)).unwrap();
    let mut first = open(root.path(), false);
    assert_mixed(&first.load().unwrap().snapshot.unwrap());
    assert_eq!(first.cursor("demo-b").unwrap().unwrap(), b"next");
    assert_eq!(first.revisions().unwrap(), Revisions { committed: 2, published: 2 });
    let marker = fs::read(dir.join(sql::INSTANCE)).unwrap();
    let backup = fs::read(dir.join(BACKUP)).unwrap();
    drop(first);
    let mut again = open(root.path(), false);
    assert_mixed(&again.load().unwrap().snapshot.unwrap());
    assert_eq!(again.backup_state(), BackupState::Current);
    assert_eq!(fs::read(dir.join(sql::INSTANCE)).unwrap(), marker);
    assert_eq!(fs::read(dir.join(files::CURRENT)).unwrap(), bytes);
    assert_eq!(fs::read(dir.join(BACKUP)).unwrap(), backup);
}

#[test]
fn a_newer_backup_is_not_overwritten_by_a_rolled_back_primary() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let dir = store.directory.clone();
    let older = fs::read(dir.join(sql::PRIMARY)).unwrap();
    store.commit(mixed_update(&store)).unwrap();
    store.publish().unwrap();
    drop(store);
    let newest = fs::read(dir.join(BACKUP)).unwrap();
    let json = fs::read(dir.join(files::CURRENT)).unwrap();
    fs::write(dir.join(sql::PRIMARY), older).unwrap();
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryConflict)
    ));
    assert_eq!(fs::read(dir.join(BACKUP)).unwrap(), newest);
    assert_eq!(fs::read(dir.join(files::CURRENT)).unwrap(), json);
}

#[test]
fn a_same_revision_with_diverging_cursors_is_not_reported_as_current() {
    let (temp, dir) = populated();
    let mut store = open(temp.path(), false);
    store.load().unwrap();
    assert_eq!(store.backup_state(), BackupState::Current);
    let backup = Connection::open(dir.join(BACKUP)).unwrap();
    backup.execute("UPDATE sources SET cursor = x'CAFE' WHERE id = 'demo-b'", []).unwrap();
    drop(backup);
    assert_mixed(&store.load().unwrap().snapshot.unwrap());
    assert_eq!(store.backup_state(), BackupState::Unavailable);
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"next");
    drop(store);
    fs::remove_file(dir.join(sql::PRIMARY)).unwrap();
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryUnavailable)
    ));
}

#[test]
fn orphaned_sqlite_sidecar_does_not_initialize_a_fresh_database() {
    let temp = tempdir().unwrap();
    let dir = files::profile_directory(temp.path(), ALIAS).unwrap();
    let orphan = dir.join("library.sqlite3-journal");
    fs::write(&orphan, b"unprocessed").unwrap();
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::Busy)
    ));
    assert!(!dir.join(sql::PRIMARY).exists());
    assert_eq!(fs::read(orphan).unwrap(), b"unprocessed");
}

#[test]
fn a_valid_but_changed_duration_does_not_become_a_new_publication() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let current = store.directory.join(files::CURRENT);
    let original = fs::read(&current).unwrap();
    store.db.execute(
        "UPDATE sources SET facts = replace(facts, '68400', '72000') WHERE id = 'demo-b'", [],
    ).unwrap();
    sql::quick_check(&store.db).unwrap();
    drop(store);
    let mut reopened = open(temp.path(), false);
    let loaded = reopened.load().unwrap();
    assert_eq!(loaded.pending_error, Some(StoreError::ReadOnlyRecovery));
    assert_eq!(loaded.snapshot.unwrap().view(), sample().view());
    assert_eq!(fs::read(current).unwrap(), original);
    assert!(reopened.begin(clock()).is_err());
    reopened.restore_primary().unwrap();
    assert_eq!(reopened.load().unwrap().snapshot.unwrap().view(), sample().view());
    reopened.commit(mixed_update(&reopened)).unwrap();
    assert_mixed(&reopened.publish().unwrap().unwrap());
}

#[test]
fn valid_but_unrelated_confirmation_is_not_returned_by_latest() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let mut bytes = Vec::new();
    updated().write_to(&mut bytes).unwrap();
    store.db.execute("UPDATE profile SET confirmed_json = ?1", [bytes]).unwrap();
    sql::quick_check(&store.db).unwrap();
    assert!(store.latest().is_err());
    assert_eq!(store.load().unwrap().snapshot.unwrap().view(), sample().view());
}

#[test]
fn corrupt_pending_facts_never_advance_a_confirmation_or_a_retry_cursor() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    store.commit(mixed_update(&store)).unwrap();
    store.db.execute(
        "UPDATE sources SET facts = replace(facts, '72000', '76000') WHERE id = 'demo-b'", [],
    ).unwrap();
    let before = store.revisions().unwrap();
    assert!(matches!(store.publish(), Err(StoreError::CorruptDatabase)));
    assert_eq!(store.revisions().unwrap(), before);
    let loaded = store.load().unwrap();
    assert_eq!(loaded.pending_error, Some(StoreError::ReadOnlyRecovery));
    assert_eq!(loaded.snapshot.unwrap().view(), sample().view());
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), CURSOR);
    store.restore_primary().unwrap();
    assert_eq!(store.revisions().unwrap(), Revisions { committed: 1, published: 1 });
    assert!(store.failures().unwrap().is_empty());
}

#[test]
fn a_lagging_backup_does_not_displace_a_newer_valid_confirmation() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let dir = store.directory.clone();
    let old_backup = fs::read(dir.join(BACKUP)).unwrap();
    store.commit(mixed_update(&store)).unwrap();
    store.publish().unwrap();
    let expected = fs::read(dir.join(files::CURRENT)).unwrap();
    fs::write(dir.join(BACKUP), old_backup).unwrap();
    store.db.execute(
        "UPDATE windows SET descriptor = replace(descriptor, 'complete', 'partial') WHERE id = 'returnDates'",
        [],
    ).unwrap();
    drop(store);
    let mut reopened = open(temp.path(), false);
    let result = reopened.load().unwrap();
    assert_eq!(result.pending_error, Some(StoreError::CorruptDatabase));
    assert_mixed(&result.snapshot.unwrap());
    assert_eq!(reopened.backup_state(), BackupState::Unavailable);
    assert_eq!(fs::read(dir.join(files::CURRENT)).unwrap(), expected);
    assert!(matches!(reopened.begin(clock()), Err(StoreError::CorruptDatabase)));
    assert_eq!(reopened.restore_primary(), Err(StoreError::NotInRecovery));
}

#[test]
fn altered_cursor_or_failure_cannot_be_reused_or_signed_off_by_another_commit() {
    for mutation in [
        "UPDATE sources SET cursor = x'01' WHERE id = 'demo-b'",
        "UPDATE failures SET reason = 'denied' WHERE source_id = 'demo-a'",
    ] {
        let (root, dir) = populated();
        let mut store = open(root.path(), false);
        let mut attempt = store.begin(clock() + chrono::Duration::days(2)).unwrap();
        attempt.failed("demo-d", Failure::Unavailable).unwrap();
        let old = fs::read(dir.join(BACKUP)).unwrap();
        assert_eq!(store.db.execute(mutation, []).unwrap(), 1);
        assert_eq!(store.cursor("demo-b"), Err(StoreError::CorruptDatabase));
        assert_eq!(store.failures(), Err(StoreError::CorruptDatabase));
        assert_eq!(store.commit(attempt), Err(StoreError::CorruptDatabase));
        assert_eq!(store.load().unwrap().pending_error, Some(StoreError::ReadOnlyRecovery));
        assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"next");
        assert_eq!(store.failures().unwrap()["demo-a"], Failure::Timeout);
        assert_eq!(fs::read(dir.join(BACKUP)).unwrap(), old);
    }
}

// 从合成库移除本轮新增列，得到上版的真实表结构和副本校验格式。
fn simulate_v2(path: &Path) {
    let db = Connection::open(path).unwrap();
    db.execute_batch(
        "ALTER TABLE profile_instance DROP COLUMN facts_checksum;
         ALTER TABLE profile_instance DROP COLUMN sync_checksum;
         ALTER TABLE profile_instance DROP COLUMN publication_checksum;
         PRAGMA user_version = 2;",
    ).unwrap();
}

#[test]
fn v2_pending_changes_and_v2_recovery_copies_survive_migration() {
    for lost in [false, true] {
        let temp = tempdir().unwrap();
        let mut store = open(temp.path(), false);
        seed(&mut store);
        let dir = store.directory.clone();
        store.commit(mixed_update(&store)).unwrap();
        drop(store);
        simulate_v2(&dir.join(BACKUP));
        if lost {
            fs::remove_file(dir.join(sql::PRIMARY)).unwrap();
        } else {
            simulate_v2(&dir.join(sql::PRIMARY));
        }
        let mut fresh = open(temp.path(), false);
        assert_eq!(fresh.latest().unwrap().unwrap().view(), sample().view());
        if lost {
            assert_eq!(fresh.backup_state(), BackupState::ReadOnly);
            fresh.restore_primary().unwrap();
            fresh.commit(mixed_update(&fresh)).unwrap();
        }
        assert_eq!(fresh.db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), 3);
        assert_mixed(&fresh.load().unwrap().snapshot.unwrap());
        assert_eq!(fresh.cursor("demo-b").unwrap().unwrap(), b"next");
        assert_eq!(fresh.backup_state(), BackupState::Current);
        drop(fresh);
        assert_mixed(&open(temp.path(), false).load().unwrap().snapshot.unwrap());
    }
}

#[test]
fn v2_migration_cannot_turn_a_same_revision_conflict_into_a_trusted_baseline() {
    let (root, dir) = populated();
    let primary = dir.join(sql::PRIMARY);
    simulate_v2(&primary);
    let db = Connection::open(&primary).unwrap();
    db.execute("UPDATE sources SET facts = replace(facts, '72000', '74000')", []).unwrap();
    drop(db);
    let bytes = fs::read(&primary).unwrap();
    assert!(matches!(
        ProfileStore::open_at(root.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::RecoveryConflict)
    ));
    assert_eq!(fs::read(&primary).unwrap(), bytes);
}
