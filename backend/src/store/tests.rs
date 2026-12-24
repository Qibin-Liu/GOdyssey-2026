use super::*;
use crate::{Coverage, build_v2, validate_v2};
use tempfile::tempdir;

mod connectors;
mod history;
mod incremental;
mod local_paths;
mod paginated;
mod recovery;
mod volume;

const SAMPLE: &[u8] = include_bytes!("../../../docs/contracts/example.synthetic.json");
const ALIAS: &str = "test-a";
const CURSOR: &[u8] = b"only-in-sqlite";

fn clock() -> DateTime<Utc> {
    "2026-10-01T00:05:00Z".parse().unwrap()
}

fn sample() -> CheckedV2 {
    validate_v2(SAMPLE, Mode::Synthetic).unwrap()
}

fn updated() -> CheckedV2 {
    let mut view = sample().view().clone();
    let nintendo = &mut view.sources[1];
    nintendo.last_success_at = Some("2026-10-02T00:00:00Z".into());
    nintendo.games[0].play.as_mut().unwrap()[0].seconds = Some(72_000);
    build_v2(&view, clock() + chrono::Duration::days(1)).unwrap()
}

fn open(root: &Path, memory: bool) -> ProfileStore {
    ProfileStore::open_at(root, ALIAS, Mode::Synthetic, memory).unwrap()
}

fn seed(store: &mut ProfileStore) {
    let input = sample();
    let mut refresh = store.begin(clock()).unwrap();
    for source in &input.view().sources {
        refresh.accept(&input, &source.id, Some(CURSOR)).unwrap();
    }
    assert_eq!(
        store.commit(refresh).unwrap(),
        Revisions { committed: 1, published: 0 },
    );
    assert!(store.latest().unwrap().is_none());
    let published = store.publish().unwrap().unwrap();
    assert_eq!(published.view(), input.view());
    assert_eq!(store.revisions().unwrap().published, 1);
}

fn mixed_update(store: &ProfileStore) -> Refresh {
    let mut refresh = store.begin(clock() + chrono::Duration::days(1)).unwrap();
    refresh.failed("demo-a", Failure::Timeout).unwrap();
    refresh.accept(&updated(), "demo-b", Some(b"next")).unwrap();
    refresh
}

fn assert_mixed(output: &CheckedV2) {
    let sources = &output.view().sources;
    let original = sample();
    assert_eq!(sources[0].state, "failed");
    assert_eq!(sources[0].games, original.view().sources[0].games);
    assert_eq!(sources[0].last_success_at, original.view().sources[0].last_success_at);
    assert_eq!(sources[1], updated().view().sources[1]);
    assert_eq!(&sources[2..], &original.view().sources[2..]);
}

// 同一套状态和游标断言分别走 SQLite 内存库和本机临时数据库。
fn store_contract(memory: bool) {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), memory);
    assert!(store.load().unwrap().snapshot.is_none());
    let mut first = store.begin(clock()).unwrap();
    first.failed("demo-a", Failure::Denied).unwrap();
    assert_eq!(store.commit(first).unwrap().committed, 0);
    assert_eq!(store.failures().unwrap()["demo-a"], Failure::Denied);
    assert!(store.publish().unwrap().is_none());
    let current = store.directory.join(files::CURRENT);
    assert!(!current.exists());

    seed(&mut store);
    assert!(store.failures().unwrap().is_empty());
    let initial = fs::read(&current).unwrap();
    assert!(!initial.windows(CURSOR.len()).any(|bytes| bytes == CURSOR));
    let mut stale = store.begin(clock()).unwrap();
    stale.accept(&sample(), "demo-a", None).unwrap();
    for failure in [Failure::Incomplete, Failure::Cancelled, Failure::RateLimited, Failure::Denied] {
        let mut attempt = store.begin(clock()).unwrap();
        attempt.failed("demo-a", failure).unwrap();
        assert_eq!(store.commit(attempt).unwrap().committed, 1);
        assert_eq!(store.failures().unwrap()["demo-a"], failure);
        assert_eq!(store.cursor("demo-a").unwrap().as_deref(), Some(CURSOR));
        assert_eq!(store.publish().unwrap().unwrap().view(), sample().view());
        assert_eq!(fs::read(&current).unwrap(), initial);
    }
    assert_eq!(store.commit(stale), Err(StoreError::StaleRefresh));
    let change = mixed_update(&store);
    assert_eq!(
        store.commit(change).unwrap(),
        Revisions { committed: 2, published: 1 },
    );
    assert_eq!(store.latest().unwrap().unwrap().view(), sample().view());
    assert_eq!(store.cursor("demo-a").unwrap().as_deref(), Some(CURSOR));
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"next");
    assert_mixed(&store.publish().unwrap().unwrap());
    assert_eq!(fs::read(store.directory.join(files::PREVIOUS)).unwrap(), initial);
    assert_eq!(store.revisions().unwrap().published, 2);
    let mut retry = store.begin(clock() + chrono::Duration::days(1)).unwrap();
    retry.accept(&updated(), "demo-b", Some(b"next")).unwrap();
    retry.accept(&sample(), "demo-a", Some(CURSOR)).unwrap();
    store.commit(retry).unwrap();
    let output = store.publish().unwrap().unwrap();
    assert_eq!(output.view(), updated().view());
    assert!(store.failures().unwrap().is_empty());
}

#[test]
fn memory_store_contract() {
    store_contract(true);
}

#[test]
fn disk_store_contract() {
    store_contract(false);
}

#[test]
fn one_source_only_publishes_its_own_windows() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), true);
    let mut refresh = store.begin(clock()).unwrap();
    refresh.failed("demo-a", Failure::InvalidData).unwrap();
    refresh.accept(&sample(), "demo-b", None).unwrap();
    store.commit(refresh).unwrap();
    let output = store.publish().unwrap().unwrap();
    assert_eq!(output.view().sources.len(), 1);
    assert_eq!(output.view().sources[0].id, "demo-b");
    assert!(!output.view().windows.contains_key("returnDates"));
    assert_eq!(store.failures().unwrap()["demo-a"], Failure::InvalidData);
}

#[test]
fn bad_window_and_older_payload_do_not_block_an_independent_success() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), true);
    seed(&mut store);
    let mut bad = sample().view().clone();
    bad.windows.get_mut("aug").unwrap().coverage = Coverage::Partial;
    for source in &mut bad.sources {
        source.complete_play_windows = Some(vec!["sep".to_owned()]);
    }
    let mut batch = store.begin(clock() + chrono::Duration::days(1)).unwrap();
    let conflict = build_v2(&bad, clock()).unwrap();
    assert_eq!(batch.accept(&conflict, "demo-a", None), Err(StoreError::ConflictingWindow));
    batch.failed("demo-a", Failure::Incomplete).unwrap();
    batch.accept(&updated(), "demo-b", Some(b"next")).unwrap();
    store.commit(batch).unwrap();
    let published = store.publish().unwrap().unwrap();
    assert_eq!(published.view().sources[0].state, "partial");
    assert_eq!(published.view().sources[1], updated().view().sources[1]);
    let mut later = store.begin(clock() + chrono::Duration::days(2)).unwrap();
    assert_eq!(later.accept(&sample(), "demo-b", None), Err(StoreError::StaleRefresh));
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"next");
}

thread_local! {
    pub(super) static EXIT_AT: std::cell::Cell<Option<&'static str>> = const { std::cell::Cell::new(None) };
}

pub(super) fn checkpoint(stage: &str) {
    if EXIT_AT.get() == Some(stage) {
        // 只在子测试进程中调用。跳过文件、连接与事务的 Rust 析构。
        std::process::exit(73);
    }
}

fn child(root: &Path, stage: &str) -> std::process::Output {
    let mut process = std::process::Command::new(std::env::current_exe().unwrap());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        process.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    process
        .current_dir(root)
        .args(["--exact", "store::tests::recover_after_process_exit", "--nocapture"])
        .env("GODYSSEY_TEST_A2_EXIT_AT", stage)
        .output()
        .unwrap()
}

#[test]
fn a_second_process_cannot_publish_to_a_locked_profile() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("本机档案 数据");
    let mut store = open(&root, false);
    seed(&mut store);
    let result = child(&root, "check-lock");
    assert_eq!(result.status.code(), Some(74), "{result:?}");
    assert_eq!(store.revisions().unwrap(), Revisions { committed: 1, published: 1 });
    assert_eq!(store.load().unwrap().snapshot.unwrap().view(), sample().view());
}

#[test]
fn recover_after_process_exit() {
    const CHILD: &str = "GODYSSEY_TEST_A2_EXIT_AT";
    const STAGES: [&str; 4] = [
        "before-commit", "before-rename", "before-confirm", "before-backup-rename",
    ];
    if let Ok(stage) = std::env::var(CHILD) {
        if stage == "check-lock" {
            let root = std::env::current_dir().unwrap();
            assert!(matches!(
                ProfileStore::open_at(&root, ALIAS, Mode::Synthetic, false),
                Err(StoreError::Busy)
            ));
            std::process::exit(74);
        }
        let stage = STAGES.into_iter().find(|&s| s == stage).unwrap();
        let mut store = open(&std::env::current_dir().unwrap(), false);
        assert_eq!(store.revisions().unwrap().published, 1);
        let change = mixed_update(&store);
        EXIT_AT.set(Some(stage));
        store.commit(change).unwrap();
        store.publish().unwrap();
        panic!("未触发中断 {stage}");
    }
    for stage in STAGES {
        let temp = tempdir().unwrap();
        let mut store = open(temp.path(), false);
        seed(&mut store);
        let dir = store.directory.clone();
        let original = fs::read(dir.join(files::CURRENT)).unwrap();
        drop(store);
        let result = child(temp.path(), stage);
        assert_eq!(result.status.code(), Some(73), "{stage}: {result:?}");

        let on_disk = fs::read(dir.join(files::CURRENT)).unwrap();
        let mut reopened = open(temp.path(), false);
        let expected = if stage == "before-commit" { 1 } else { 2 };
        let published = if stage == "before-backup-rename" { 2 } else { 1 };
        assert_eq!(reopened.revisions().unwrap(), Revisions { committed: expected, published });
        let previous = reopened.latest().unwrap().unwrap();
        if published == 2 {
            assert_mixed(&previous);
            assert!(dir.join(".library.recovery.tmp").exists());
        } else {
            assert_eq!(previous.view(), sample().view());
        }
        if matches!(stage, "before-confirm" | "before-backup-rename") {
            assert_mixed(&validate_v2(&on_disk, Mode::Synthetic).unwrap());
        } else {
            assert_eq!(on_disk, original);
        }
        let loaded = reopened.load().unwrap();
        assert!(loaded.pending_error.is_none());
        let output = loaded.snapshot.unwrap();
        if stage == "before-commit" {
            assert_eq!(output.view(), sample().view());
            assert_eq!(reopened.cursor("demo-b").unwrap().unwrap(), CURSOR);
            assert!(reopened.failures().unwrap().is_empty());
        } else {
            assert_mixed(&output);
            assert_eq!(reopened.cursor("demo-b").unwrap().unwrap(), b"next");
            assert_eq!(reopened.failures().unwrap()["demo-a"], Failure::Timeout);
            assert_eq!(fs::read(dir.join(files::PREVIOUS)).unwrap(), original);
        }
        assert_eq!(reopened.revisions().unwrap().published, expected);
        assert_eq!(reopened.backup_state(), BackupState::Current);
        assert!(!dir.join(files::STAGING).exists());
        assert!(!dir.join(".library.recovery.tmp").exists());
        let current = fs::read(dir.join(files::CURRENT)).unwrap();
        let checked = validate_v2(&current, Mode::Synthetic).unwrap();
        assert_eq!(checked.view(), output.view());
        drop(reopened);
        let mut again = open(temp.path(), false);
        assert_eq!(again.load().unwrap().snapshot.unwrap().view(), output.view());
        assert_eq!(fs::read(dir.join(files::CURRENT)).unwrap(), current);
    }
}

#[test]
fn database_full_rolls_back_facts_cursor_and_failures() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let pages: i64 = store.db.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    store.db.pragma_update(None, "max_page_count", pages).unwrap();
    let mut refresh = store.begin(clock() + chrono::Duration::days(1)).unwrap();
    refresh.failed("demo-a", Failure::Timeout).unwrap();
    // 限制临时库页数触发真正的 SQLITE_FULL，不占满用户磁盘。
    refresh.accept(&updated(), "demo-b", Some(&vec![1; 262_144])).unwrap();
    assert_eq!(
        store.commit(refresh),
        Err(StoreError::Database(Some(rusqlite::ffi::SQLITE_FULL))),
    );
    drop(store);
    let mut reopened = open(temp.path(), false);
    assert_eq!(reopened.revisions().unwrap(), Revisions { committed: 1, published: 1 });
    assert_eq!(reopened.cursor("demo-b").unwrap().unwrap(), CURSOR);
    assert!(reopened.failures().unwrap().is_empty());
    assert_eq!(reopened.load().unwrap().snapshot.unwrap().view(), sample().view());
}

#[cfg(windows)]
#[test]
fn windows_open_file_blocks_replacement_without_removing_old_snapshot() {
    use std::os::windows::fs::OpenOptionsExt;

    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let file = store.directory.join(files::CURRENT);
    let original = fs::read(&file).unwrap();
    let reader = fs::OpenOptions::new().read(true).share_mode(1).open(&file).unwrap();
    store.commit(mixed_update(&store)).unwrap();
    let loaded = store.load().unwrap();
    assert!(matches!(loaded.pending_error, Some(StoreError::File(_))));
    assert_eq!(loaded.snapshot.unwrap().view(), sample().view());
    assert_eq!(store.revisions().unwrap(), Revisions { committed: 2, published: 1 });
    assert_eq!(fs::read(&file).unwrap(), original);
    assert!(!store.directory.join(files::STAGING).exists());
    drop(reader);
    assert_mixed(&store.load().unwrap().snapshot.unwrap());
    assert_eq!(store.revisions().unwrap().published, 2);
}

#[test]
fn damaged_missing_and_wrong_valid_json_are_rebuilt_without_rotating_previous() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let current = store.directory.join(files::CURRENT);
    let previous = store.directory.join(files::PREVIOUS);
    let original = fs::read(&current).unwrap();
    store.commit(mixed_update(&store)).unwrap();
    store.publish().unwrap();
    let expected = fs::read(&current).unwrap();
    drop(store);

    for replacement in [Some(b"{".as_slice()), None, Some(original.as_slice())] {
        match replacement {
            Some(data) => fs::write(&current, data).unwrap(),
            None => fs::remove_file(&current).unwrap(),
        }
        let mut reopened = open(temp.path(), false);
        assert_mixed(&reopened.load().unwrap().snapshot.unwrap());
        assert_eq!(fs::read(&current).unwrap(), expected);
        assert_eq!(fs::read(&previous).unwrap(), original);
        assert_eq!(reopened.revisions().unwrap(), Revisions { committed: 2, published: 2 });
    }
}

#[test]
fn personal_profiles_reject_demo_and_foreign_batches_and_hold_a_single_writer_lock() {
    let temp = tempdir().unwrap();
    let root = temp.path();
    for alias in ["", "..", "../test", "test\\a", "x:", "MixedCase", "file.txt", "file "] {
        assert!(matches!(ProfileStore::open(root, alias), Err(StoreError::InvalidProfile)));
    }
    let mut a = ProfileStore::open(root, ALIAS).unwrap();
    let mut b = ProfileStore::open(root, "test-b").unwrap();
    assert!(matches!(ProfileStore::open(root, ALIAS), Err(StoreError::Busy)));
    let mut change = a.begin(clock()).unwrap();
    assert_eq!(change.accept(&sample(), "demo-a", None), Err(StoreError::WrongMode));
    assert_eq!(b.commit(change), Err(StoreError::StaleRefresh));
    assert!(a.latest().unwrap().is_none());
    assert!(b.latest().unwrap().is_none());

    // 纯合成记录在隔离临时目录里模拟个人分支，不访问真实档案。
    let mut synthetic_fixture = sample().view().clone();
    synthetic_fixture.mode = Mode::Personal;
    for window in synthetic_fixture.windows.values_mut() {
        window.origin = "user-import".into();
    }
    let mock = build_v2(&synthetic_fixture, clock()).unwrap();
    let mut first = a.begin(clock()).unwrap();
    first.accept(&mock, "demo-a", Some(CURSOR)).unwrap();
    a.commit(first).unwrap();
    a.publish().unwrap();
    let mut second = b.begin(clock()).unwrap();
    second.accept(&mock, "demo-b", None).unwrap();
    b.commit(second).unwrap();
    b.publish().unwrap();
    assert_eq!(a.latest().unwrap().unwrap().view().sources[0].id, "demo-a");
    assert_eq!(b.latest().unwrap().unwrap().view().sources[0].id, "demo-b");
    assert!(b.cursor("demo-a").unwrap().is_none());
    // 两个文件都符合契约且均为 personal。档案 B 不能从档案 A 的误放文件恢复。
    let expected_b = fs::read(b.directory.join(files::CURRENT)).unwrap();
    fs::copy(a.directory.join(files::CURRENT), b.directory.join(files::CURRENT)).unwrap();
    assert_eq!(b.load().unwrap().snapshot.unwrap().view().sources[0].id, "demo-b");
    assert_eq!(fs::read(b.directory.join(files::CURRENT)).unwrap(), expected_b);
    assert!(!b.directory.join(files::PREVIOUS).exists());
    let stale = a.begin(clock()).unwrap();
    drop(a);
    assert!(matches!(
        ProfileStore::open_at(root, ALIAS, Mode::Synthetic, false),
        Err(StoreError::IncompatibleDatabase)
    ));
    let mut reopened = ProfileStore::open(root, ALIAS).unwrap();
    assert_eq!(reopened.commit(stale), Err(StoreError::StaleRefresh));
    assert_eq!(reopened.load().unwrap().snapshot.unwrap().view().sources[0].id, "demo-a");
}

#[test]
fn unknown_database_version_is_not_reinitialized() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let current = store.directory.join(files::CURRENT);
    let expected = fs::read(&current).unwrap();
    store.db.pragma_update(None, "user_version", 99).unwrap();
    drop(store);
    assert!(matches!(
        ProfileStore::open_at(temp.path(), ALIAS, Mode::Synthetic, false),
        Err(StoreError::IncompatibleDatabase)
    ));
    assert_eq!(fs::read(current).unwrap(), expected);
}

#[test]
fn damaged_confirmation_is_repaired_from_validated_facts() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    store.db.execute("UPDATE profile SET confirmed_json = x'7B'", []).unwrap();
    assert!(store.latest().is_err());
    let result = store.load().unwrap();
    assert!(result.pending_error.is_none());
    assert_eq!(store.latest().unwrap().unwrap().view(), sample().view());
    assert!(!store.directory.join(files::PREVIOUS).exists());
    store.commit(mixed_update(&store)).unwrap();
    assert_mixed(&store.publish().unwrap().unwrap());
}

#[test]
fn unreadable_pending_facts_do_not_displace_confirmed_snapshot() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let original = fs::read(store.directory.join(files::CURRENT)).unwrap();
    store.commit(mixed_update(&store)).unwrap();
    store.db.execute("UPDATE sources SET facts = '{' WHERE id = 'demo-b'", []).unwrap();
    drop(store);
    let mut reopened = open(temp.path(), false);
    let loaded = reopened.load().unwrap();
    assert_eq!(loaded.pending_error, Some(StoreError::IncompatibleDatabase));
    assert_eq!(loaded.snapshot.unwrap().view(), sample().view());
    assert_eq!(fs::read(reopened.directory.join(files::CURRENT)).unwrap(), original);
    assert_eq!(reopened.revisions().unwrap(), Revisions { committed: 2, published: 1 });
}
