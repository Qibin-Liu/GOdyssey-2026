//! 内存中的合成分页。验证的是本地 v2 拼装协议，不代表真实平台的分页方式。
use std::cell::Cell;

use super::*;
use crate::store::pages::{Page, PageEnd, PageLimits, Position, read_pages};
use crate::store::recovery::BACKUP;

const SERIES: &[u8] = b"transient-synthetic-generation";
const BOOKMARK: &[u8] = b"next-only-in-sqlite";
const LIMITS: PageLimits = PageLimits { max_pages: 3, max_bytes: 128 * 1024 };

fn request() -> ReadRequest<'static> {
    ReadRequest { source_id: "demo-a", mode: Mode::Synthetic, cursor: Some(CURSOR), cancelled: &|| false }
}

fn body(view: &ReadView) -> Vec<u8> {
    let checked = build_v2(view, clock()).unwrap();
    serde_json::to_vec(&checked).unwrap()
}

fn fragment(index: usize) -> ReadView {
    let mut input = sample().view().clone();
    input.sources.truncate(1);
    let source = &mut input.sources[0];
    source.complete_play_windows = None;
    source.games = vec![source.games.remove(index - 1)];
    input
}

fn page(number: usize) -> Page {
    let end = if number == 3 {
        PageEnd::Complete {
            next_cursor: Some(BOOKMARK.to_vec()),
            complete_play_windows: Some(vec!["aug".into(), "sep".into()]),
        }
    } else {
        PageEnd::More { token: format!("transient-synthetic-page-{number}").into_bytes() }
    };
    Page {
        number, total_pages: 3, generation: SERIES.to_vec(),
        body: body(&fragment(number)), end,
    }
}

fn cost(p: &Page) -> usize {
    let overhead = match &p.end {
        PageEnd::More { token } => token.len(),
        PageEnd::Complete { next_cursor, complete_play_windows } => {
            next_cursor.as_deref().unwrap_or_default().len()
                + complete_play_windows.iter().flatten().map(String::len).sum::<usize>()
        }
    };
    p.body.len() + p.generation.len() + overhead
}

#[test]
fn only_a_consistent_terminal_page_can_release_a_new_cursor_and_full_coverage() {
    let mut expected = sample().view().clone();
    expected.sources.truncate(1);
    let mut left = LIMITS.max_bytes;
    let result = read_pages(&request(), LIMITS, |r| {
        assert_eq!(r.remaining_bytes, left);
        match r.position {
            Position::First { cursor } => {
                assert_eq!(r.number, 1);
                assert_eq!(cursor, Some(CURSOR));
            }
            Position::After { token } => {
                assert_eq!(token, format!("transient-synthetic-page-{}", r.number - 1).as_bytes());
                assert_ne!(token, CURSOR);
            }
        }
        let p = page(r.number);
        left -= cost(&p);
        Ok(p)
    }).unwrap();
    assert_eq!(result.snapshot.view(), &expected);
    assert_eq!(result.next_cursor.as_deref(), Some(BOOKMARK));
    let text = serde_json::to_string(&result.snapshot).unwrap();
    assert!(!text.contains("transient-synthetic"));
    assert!(!text.contains("only-in-sqlite"));
    assert_eq!(result.snapshot.generated_at(), sample().generated_at());
}

#[test]
fn first_page_budget_and_cumulative_bytes_are_checked_before_releasing_any_progress() {
    for limits in [PageLimits { max_pages: 0, ..LIMITS }, PageLimits { max_bytes: 0, ..LIMITS }] {
        assert_eq!(read_pages(&request(), limits, |_| panic!("无预算不能读")).err(), Some(Failure::Incomplete));
    }
    let cost: usize = (1..=3).map(|n| cost(&page(n))).sum();
    let run = |bytes, pages| {
        let mut calls = 0;
        let result = read_pages(&request(), PageLimits { max_pages: pages, max_bytes: bytes }, |r| {
            calls += 1;
            Ok(page(r.number))
        });
        (result.err(), calls)
    };
    assert_eq!(run(1, 3), (Some(Failure::Incomplete), 1));
    assert_eq!(run(cost, 2), (Some(Failure::Incomplete), 1));
    assert_eq!(run(cost - 1, 3), (Some(Failure::Incomplete), 3));
    assert_eq!(run(cost, 3), (None, 3));
}

#[test]
fn missing_repeated_mixed_or_premature_pages_discard_the_entire_attempt() {
    for case in [
        "gap", "repeat-number", "repeat-token", "empty-token", "early-end", "count",
        "unknown-generation", "new-generation", "same-game", "missing-end",
    ] {
        let mut calls = 0;
        let result = read_pages(&request(), LIMITS, |r| {
            calls += 1;
            let mut p = page(r.number);
            if r.number == 2 {
                match case {
                    "gap" => p.number = 3,
                    "repeat-number" => p.number = 1,
                    "repeat-token" => p.end = page(1).end,
                    "empty-token" => p.end = PageEnd::More { token: vec![] },
                    "early-end" => p.end = page(3).end,
                    "count" => { p.total_pages = 2; p.end = page(3).end; }
                    "unknown-generation" => p.generation.clear(),
                    "new-generation" => p.generation.push(0),
                    "same-game" => p.body = page(1).body,
                    _ => {}
                }
            }
            if r.number == 3 && case == "missing-end" {
                p.end = PageEnd::More { token: vec![3] };
            }
            Ok(p)
        });
        assert_eq!(result.err(), Some(Failure::Incomplete), "{case}");
        assert_eq!(calls, if case == "missing-end" { 3 } else { 2 });
    }
}

#[test]
fn mode_source_calendar_and_complete_claims_are_checked_before_any_batch_is_exposed() {
    for case in [
        "alias", "platform", "report-zone", "span", "success", "time", "extra-source",
        "state", "hidden-claim", "truncated", "unknown-claim", "duplicate-claim",
    ] {
        let result = read_pages(&request(), LIMITS, |r| {
            let mut p = page(r.number);
            if r.number == 2 {
                let mut doc = fragment(2);
                match case {
                    "alias" => doc.sources[0].id = "other".into(),
                    "platform" => doc.sources[0].platform = "xbox".into(),
                    "report-zone" => doc.report_zone = "UTC".into(),
                    "span" => doc.windows.get_mut("aug").unwrap().zone = "UTC".into(),
                    "success" => doc.sources[0].last_success_at = None,
                    "time" => {
                        p.body = serde_json::to_vec(&build_v2(&doc, clock() + chrono::Duration::seconds(1)).unwrap()).unwrap();
                        return Ok(p);
                    }
                    "extra-source" => doc.sources.push(sample().view().sources[1].clone()),
                    "state" => doc.sources[0].state = "partial".into(),
                    "hidden-claim" => doc.sources[0].complete_play_windows = Some(vec!["aug".into()]),
                    "truncated" => { p.body.pop(); return Ok(p); }
                    _ => {}
                }
                p.body = body(&doc);
            }
            if let PageEnd::Complete { complete_play_windows, .. } = &mut p.end {
                if case == "unknown-claim" { *complete_play_windows = Some(vec!["bad".into()]); }
                if case == "duplicate-claim" { *complete_play_windows = Some(vec!["aug".into(), "aug".into()]); }
            }
            Ok(p)
        });
        assert_eq!(result.err(), Some(Failure::InvalidData), "{case}");
    }
    let personal = ReadRequest { mode: Mode::Personal, ..request() };
    assert_eq!(read_pages(&personal, LIMITS, |r| Ok(page(r.number))).err(), Some(Failure::InvalidData));
}

#[test]
fn cancellation_before_read_during_page_two_and_after_the_last_read_discards_all_pages() {
    for when in 0..=3 {
        let stop = Cell::new(when == 0);
        let mut calls = 0;
        let request = ReadRequest { cancelled: &|| stop.get(), ..request() };
        let result = read_pages(&request, LIMITS, |r| {
            calls += 1;
            if r.number == when {
                stop.set(true);
            }
            Ok(page(r.number))
        });
        assert_eq!(result.err(), Some(Failure::Cancelled));
        assert_eq!(calls, when);
    }
}

struct Scripted { fail: Option<Failure> }

impl Connector for Scripted {
    fn read(&self, input: ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure> {
        if input.source_id == "demo-b" {
            return Ok(CompleteBatch { snapshot: updated(), next_cursor: Some(b"other-ok".to_vec()) });
        }
        assert_eq!(input.cursor, Some(CURSOR));
        read_pages(&input, LIMITS, |r| {
            if r.number == 2 && let Some(failure) = self.fail {
                return Err(failure);
            }
            let mut p = page(r.number);
            if r.number == 1 {
                let mut doc = fragment(1);
                doc.sources[0].games[0].title = "合成更新".into();
                p.body = body(&doc);
            }
            Ok(p)
        })
    }
}

#[test]
fn partial_data_never_reaches_sqlite_or_its_recovery_copy_and_retry_starts_from_the_prior_cursor() {
    let root = tempdir().unwrap();
    let mut store = open(root.path(), false);
    seed(&mut store);
    let reader = Scripted { fail: Some(Failure::RateLimited) };
    let at = clock() + chrono::Duration::days(1);
    SyncRound::default().run(&mut store, at, [
        ("demo-a", Access::Granted(&reader)), ("demo-b", Access::Granted(&reader)),
    ]).unwrap();
    let first = store.load().unwrap().snapshot.unwrap();
    assert_eq!(first.view().sources[0].games, sample().view().sources[0].games);
    assert_eq!(first.view().sources[1], updated().view().sources[1]);
    assert_eq!(store.cursor("demo-a").unwrap().as_deref(), Some(CURSOR));
    assert_eq!(store.cursor("demo-b").unwrap().unwrap(), b"other-ok");
    assert_eq!(store.failures().unwrap()["demo-a"], Failure::RateLimited);
    assert_eq!(store.backup_state(), BackupState::Current);
    for name in [sql::PRIMARY, BACKUP, files::CURRENT, files::PREVIOUS] {
        let bytes = fs::read(store.directory.join(name)).unwrap();
        let data = String::from_utf8_lossy(&bytes);
        for absent in ["合成更新", "transient-synthetic", "next-only-in-sqlite"] {
            assert!(!data.contains(absent));
        }
    }
    drop(store);
    let mut reopened = open(root.path(), false);
    let reader = Scripted { fail: None };
    SyncRound::default().run(&mut reopened, at, [("demo-a", Access::Granted(&reader))]).unwrap();
    let success = reopened.load().unwrap().snapshot.unwrap();
    assert_eq!(success.view().sources[0].games[0].title, "合成更新");
    assert_eq!(success.view().sources[0].games.len(), 3);
    assert_eq!(reopened.cursor("demo-a").unwrap().as_deref(), Some(BOOKMARK));
    assert!(reopened.failures().unwrap().is_empty());
    for name in [sql::PRIMARY, BACKUP, files::CURRENT] {
        let bytes = fs::read(reopened.directory.join(name)).unwrap();
        let data = String::from_utf8_lossy(&bytes);
        assert!(!data.contains("transient-synthetic"));
        assert_eq!(data.contains("next-only-in-sqlite"), name != files::CURRENT);
    }
}

#[test]
fn the_joint_result_rechecks_coverage_and_duplicates_that_no_single_page_can_see() {
    for conflicting_share in [false, true] {
        let answer = read_pages(&request(), LIMITS, |r| {
            let mut part = fragment(r.number);
            if conflicting_share && r.number <= 2 {
                // 两页各自都只有一个合法占比，拼合后相同分子和分母不能重复。
                part.sources[0].time_shares = Some(vec![crate::TimeShare {
                    window: "aug".into(), of_window: "aug".into(), denominator: "source".into(),
                    game_id: None, fraction: 1.0,
                }]);
            } else if !conflicting_share && r.number == 3 {
                let mut day = part.windows["aug"].clone();
                day.grain = crate::Grain::Day;
                day.from = "2026-08-31".into();
                part.windows.insert("late-day".into(), day);
                // 单页只报告天，不声称整月有值。末页声明覆盖整月时才能发现矛盾。
                part.sources[0].games[0].play.as_mut().unwrap()[0].window = "late-day".into();
            }
            let mut p = page(r.number);
            p.body = body(&part);
            Ok(p)
        });
        assert_eq!(answer.err(), Some(Failure::InvalidData));
    }
}

#[test]
fn independent_windows_on_different_pages_can_be_reassembled_without_manufacturing_a_total() {
    let result = read_pages(&request(), LIMITS, |r| {
        let mut input = fragment(r.number);
        if r.number == 1 {
            input.windows.remove("sep");
        } else {
            input.windows.remove("returnDates");
        }
        let game = &mut input.sources[0].games[0];
        game.title = "相同的合成标题".into();
        game.work_id = Some("linked".into());
        if r.number == 3 {
            input.sources[0].time_shares = Some(vec![]);
        }
        let mut p = page(r.number);
        if r.number == 3 {
            p.end = PageEnd::Complete { next_cursor: None, complete_play_windows: None };
        }
        p.body = body(&input);
        Ok(p)
    }).unwrap();
    assert!(result.next_cursor.is_none());
    assert_eq!(result.snapshot.view().windows, sample().view().windows);
    let source = &result.snapshot.view().sources[0];
    assert_eq!(source.games.len(), 3);
    assert_eq!(source.time_shares, Some(vec![]));
    assert!(source.complete_play_windows.is_none());
    assert_eq!(source.games[0].unlocks.as_ref().unwrap()[0].events.len(), 16);
    assert_eq!(source.games[1].play.as_ref().unwrap()[1].window, "sep");
}
