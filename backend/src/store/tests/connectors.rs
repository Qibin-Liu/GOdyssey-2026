//! 这里只验证归一化的 v2 文件和模拟响应，不代表任何平台的官方导出格式。
use std::cell::Cell;

use super::*;
use crate::{ReadError, read_v2};

struct FixtureFile(fs::File);

impl Connector for FixtureFile {
    fn read(&self, req: ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure> {
        let snapshot = read_v2(&self.0, req.mode, SAMPLE.len(), req.cancelled).map_err(|e| {
            match e {
                ReadError::Cancelled => Failure::Cancelled,
                _ => Failure::InvalidData,
            }
        })?;
        Ok(CompleteBatch { snapshot, next_cursor: Some(CURSOR.to_owned()) })
    }
}

struct Fake<F>(F);

impl<F> Connector for Fake<F>
where
    F: Fn(ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure>,
{
    fn read(&self, req: ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure> {
        (self.0)(req)
    }
}

#[test]
fn synthetic_file_and_invalid_file_are_isolated_per_source() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    let fixture = temp.path().join("input.json");
    fs::write(&fixture, SAMPLE).unwrap();
    let file = FixtureFile(fs::File::open(&fixture).unwrap());
    let invalid = temp.path().join("unknown.html");
    fs::write(&invalid, "<html><script>invalid()</script></html>").unwrap();
    let unknown = FixtureFile(fs::File::open(&invalid).unwrap());
    let mut batch = store.begin(clock()).unwrap();
    store.collect(&mut batch, "demo-b", Access::Granted(&file), &|| false).unwrap();
    store.collect(&mut batch, "demo-a", Access::Granted(&unknown), &|| false).unwrap();
    store.commit(batch).unwrap();
    let output = store.load().unwrap().snapshot.unwrap();
    assert_eq!(output.view().sources, [sample().view().sources[1].clone()]);
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), CURSOR);
    assert!(store.cursor("demo-a").unwrap().is_none());
    assert_eq!(store.failures().unwrap()["demo-a"], Failure::InvalidData);
    assert_eq!(fs::read(&fixture).unwrap(), SAMPLE);
}

#[test]
fn unavailable_expired_and_denied_never_create_a_personal_report() {
    let temp = tempdir().unwrap();
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let mut refresh = store.begin(clock()).unwrap();
    let active = || false;
    store.collect(&mut refresh, "s", Access::Unavailable, &active).unwrap();
    store.collect(&mut refresh, "n", Access::Expired, &active).unwrap();
    store.collect(&mut refresh, "x", Access::Denied, &active).unwrap();
    let wrong_mode = Fake(|_: ReadRequest<'_>| {
        Ok(CompleteBatch { snapshot: sample(), next_cursor: Some(CURSOR.to_vec()) })
    });
    store.collect(&mut refresh, "demo-a", Access::Granted(&wrong_mode), &active).unwrap();
    store.commit(refresh).unwrap();
    drop(store);
    let mut store = ProfileStore::open(temp.path(), ALIAS).unwrap();
    let failures = store.failures().unwrap();
    assert_eq!(failures["s"], Failure::Unavailable);
    assert_eq!(failures["n"], Failure::Expired);
    assert_eq!(failures["x"], Failure::Denied);
    assert_eq!(failures["demo-a"], Failure::InvalidData);
    assert!(store.load().unwrap().snapshot.is_none());
    assert_eq!(store.revisions().unwrap().committed, 0);
    assert!(store.cursor("demo-a").unwrap().is_none());
}

#[test]
fn cancellation_before_during_and_after_read_cannot_advance_cursor() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let mut refresh = store.begin(clock()).unwrap();
    let never = Fake(|_: ReadRequest<'_>| panic!("取消后不应进入读取器"));
    store.collect(&mut refresh, "demo-a", Access::Granted(&never), &|| true).unwrap();
    let missing = Fake(|_: ReadRequest<'_>| Err(Failure::Incomplete));
    store.collect(&mut refresh, "demo-c", Access::Granted(&missing), &|| false).unwrap();
    let expired = Fake(|_: ReadRequest<'_>| Err(Failure::Expired));
    store.collect(&mut refresh, "demo-d", Access::Granted(&expired), &|| false).unwrap();
    let stop = Cell::new(false);
    let late = Fake(|req: ReadRequest<'_>| {
        assert_eq!(req.source_id, "demo-b");
        assert_eq!(req.cursor, Some(CURSOR));
        assert!(!(req.cancelled)());
        stop.set(true);
        assert!((req.cancelled)());
        Ok(CompleteBatch { snapshot: updated(), next_cursor: Some(b"discard".to_vec()) })
    });
    store.collect(&mut refresh, "demo-b", Access::Granted(&late), &|| stop.get()).unwrap();
    assert_eq!(store.commit(refresh).unwrap().committed, 1);
    let failures = store.failures().unwrap();
    assert_eq!(failures["demo-a"], Failure::Cancelled);
    assert_eq!(failures["demo-b"], Failure::Cancelled);
    assert_eq!(failures["demo-c"], Failure::Incomplete);
    assert_eq!(failures["demo-d"], Failure::Expired);
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), CURSOR);
    assert_eq!(store.load().unwrap().snapshot.unwrap().view(), sample().view());
}

#[test]
fn whole_round_cancellation_discards_prior_success_failure_and_all_cursors() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let versions = store.revisions().unwrap();
    let previous = fs::read(store.directory.join(files::CURRENT)).unwrap();
    let ready = Fake(|_: ReadRequest<'_>| {
        Ok(CompleteBatch { snapshot: updated(), next_cursor: Some(b"discard".to_vec()) })
    });
    let round = SyncRound::default();
    let handle = round.cancel_handle();
    let stop = Fake(|req: ReadRequest<'_>| {
        assert!(!(req.cancelled)());
        let other_thread = handle.clone();
        assert!(std::thread::spawn(move || other_thread.cancel()).join().unwrap());
        assert!((req.cancelled)());
        Err(Failure::Cancelled)
    });
    let never = Fake(|_: ReadRequest<'_>| panic!("整轮取消后触发了额外来源"));
    let outcome = round.run(&mut store, clock() + chrono::Duration::days(1), [
        ("demo-a", Access::Expired),
        ("demo-b", Access::Granted(&ready)),
        ("demo-c", Access::Granted(&stop)),
        ("demo-d", Access::Granted(&never)),
    ]).unwrap();
    assert_eq!(outcome, RoundOutcome::Cancelled);
    assert!(!handle.cancel());
    assert_eq!(store.revisions().unwrap(), versions);
    assert!(store.failures().unwrap().is_empty());
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), CURSOR);
    assert_eq!(store.backup_state(), BackupState::Current);
    assert_eq!(fs::read(store.directory.join(files::CURRENT)).unwrap(), previous);
    drop(store);
    let mut reopened = open(temp.path(), false);
    assert_eq!(reopened.load().unwrap().snapshot.unwrap().view(), sample().view());
}

#[test]
fn one_local_cancellation_allows_other_sources_to_commit_exactly_once() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    seed(&mut store);
    let round = SyncRound::default();
    let handle = round.cancel_handle();
    let local_stop = Fake(|_: ReadRequest<'_>| Err(Failure::Cancelled));
    let ready = Fake(|_: ReadRequest<'_>| {
        Ok(CompleteBatch { snapshot: updated(), next_cursor: Some(b"next".to_vec()) })
    });
    let outcome = round.run(&mut store, clock() + chrono::Duration::days(1), [
        ("demo-a", Access::Granted(&local_stop)),
        ("demo-b", Access::Granted(&ready)),
    ]).unwrap();
    assert_eq!(outcome, RoundOutcome::Committed(Revisions { committed: 2, published: 1 }));
    assert!(!handle.cancel());
    assert_eq!(store.latest().unwrap().unwrap().view(), sample().view());
    assert_mixed(&store.load().unwrap().snapshot.unwrap());
    assert_eq!(store.failures().unwrap()["demo-a"], Failure::Cancelled);
    assert_eq!(store.cursor("demo-a").unwrap().unwrap(), CURSOR);
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"next");
}

#[test]
fn cancelled_or_duplicate_plans_never_invoke_a_reader() {
    let temp = tempdir().unwrap();
    let mut store = open(temp.path(), false);
    let never = Fake(|_: ReadRequest<'_>| panic!("读取之前应先拒绝整轮"));
    let cancelled = SyncRound::default();
    assert!(cancelled.cancel_handle().cancel());
    assert_eq!(
        cancelled.run(&mut store, clock(), [("demo-a", Access::Granted(&never))]),
        Ok(RoundOutcome::Cancelled)
    );
    let duplicate = SyncRound::default();
    let handle = duplicate.cancel_handle();
    assert_eq!(
        duplicate.run(&mut store, clock(), [
            ("demo-a", Access::Granted(&never)),
            ("demo-a", Access::Denied),
        ]),
        Err(StoreError::InvalidSource)
    );
    assert!(!handle.cancel());
    assert_eq!(store.revisions().unwrap(), Revisions { committed: 0, published: 0 });
    assert!(store.failures().unwrap().is_empty());
}
