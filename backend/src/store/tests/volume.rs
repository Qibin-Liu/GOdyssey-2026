//! 按需运行的合成规模回归。只输出计数、大小与耗时，不将大型快照写入工程。
use std::time::Instant;

use chrono::{Months, NaiveDate};

use super::*;
use crate::{Event, Game, Grain, Play, UnlockBatch, Window};

const MONTHS: usize = 144;
const GAMES_PER_SOURCE: usize = 500;

fn history() -> ReadView {
    let mut view = sample().view().clone();
    let start = NaiveDate::from_ymd_opt(2014, 1, 1).unwrap();
    let months: Vec<_> = (0..MONTHS)
        .map(|i| start + Months::new(i as u32))
        .map(|date| date.format("%Y-%m").to_string())
        .collect();
    view.windows.clear();
    for (i, id) in months.iter().enumerate() {
        view.windows.insert(id.clone(), Window {
            origin: "synthetic".into(),
            from: (start + Months::new(i as u32)).to_string(),
            until: (start + Months::new(i as u32 + 1)).to_string(),
            zone: view.report_zone.clone(),
            grain: Grain::Month,
            coverage: Coverage::Complete,
        });
    }
    for (index, source) in view.sources.iter_mut().enumerate() {
        source.complete_play_windows = Some(months.clone());
        source.games.clear();
        for game in 0..GAMES_PER_SOURCE {
            let first = (game * 7 + index * 3) % (MONTHS - 2);
            let span = &months[first..first + 3];
            let play = span.iter().map(|id| Play {
                window: id.clone(),
                seconds: Some(3600 + (game % 60) as u64 * 60),
                active_dates: Some(vec![format!("{id}-01"), format!("{id}-02")]),
            }).collect();
            let unlocks = (source.platform != "nintendo").then(|| {
                let kind = if source.platform == "psn" { "bronze" } else { "achievement" };
                let events = (0..16).map(|i| Event {
                    id: format!("event-{i}"),
                    title: Some(format!("合成解锁 {i}")),
                    kind: kind.into(),
                    at: Some(format!("{}-01T08:{i:02}:00Z", span[1])),
                }).collect();
                vec![UnlockBatch { window: span[1].clone(), events }]
            });
            source.games.push(Game {
                id: format!("game-{game}"),
                title: format!("合成游戏 {index}-{game}"),
                tags: None,
                work_id: None,
                device: None,
                first_played_on: Some(format!("{}-01", span[0])),
                last_played_on: Some(format!("{}-02", span[2])),
                lifetime_seconds: None,
                play: Some(play),
                unlocks,
            });
        }
    }
    view
}

fn reopen(root: &Path, expected: &ReadView) -> (ProfileStore, u128) {
    let started = Instant::now();
    let mut store = open(root, false);
    let loaded = store.load().unwrap();
    let elapsed = started.elapsed().as_millis();
    assert!(loaded.pending_error.is_none());
    assert_eq!(store.backup_state(), BackupState::Current);
    assert!(loaded.snapshot.unwrap().view() == expected, "重开后，存储事实有差异");
    (store, elapsed)
}

#[test]
#[ignore = "按需运行 12 年、2000 款游戏的本机规模回归"]
fn offline_library() {
    let temp = tempdir().unwrap();
    let mut view = history();
    let prepared = Instant::now();
    let input = build_v2(&view, clock()).unwrap();
    let validation = prepared.elapsed().as_millis();
    let started = Instant::now();
    let mut store = open(temp.path(), false);
    let mut refresh = store.begin(clock()).unwrap();
    for source in &view.sources {
        refresh.accept(&input, &source.id, Some(CURSOR)).unwrap();
    }
    store.commit(refresh).unwrap();
    store.publish().unwrap();
    let full = started.elapsed().as_millis();
    let size = |name: &str| fs::metadata(store.directory.join(name)).unwrap().len();
    let sizes = (size(files::CURRENT), size(sql::PRIMARY), size(super::super::recovery::BACKUP));
    drop(store);
    drop(input);
    let (mut store, first_open) = reopen(temp.path(), &view);

    // 只改一条标题。四个来源的时间证据、解锁和其他来源的游标必须保持不变。
    let at = clock() + chrono::Duration::days(1);
    let source = &mut view.sources[0];
    source.last_success_at = Some("2026-10-02T00:05:00Z".into());
    source.games[0].title.push_str("（更新）");
    let mut delta = source.clone();
    delta.complete_play_windows = None;
    delta.games.truncate(1);
    delta.games[0].play = None;
    delta.games[0].unlocks = None;
    let change = build_v2(&ReadView {
        mode: Mode::Synthetic,
        report_zone: view.report_zone.clone(),
        windows: BTreeMap::new(),
        sources: vec![delta],
    }, at).unwrap();
    let started = Instant::now();
    let mut refresh = store.begin(at).unwrap();
    refresh.accept(&change, "demo-a", Some(b"after")).unwrap();
    store.commit(refresh).unwrap();
    store.publish().unwrap();
    let patch = started.elapsed().as_millis();
    drop(store);
    let (updated, second_open) = reopen(temp.path(), &view);
    assert_eq!(updated.cursor("demo-a").unwrap().unwrap(), b"after");
    for id in ["demo-b", "demo-c", "demo-d"] {
        assert_eq!(updated.cursor(id).unwrap().unwrap(), CURSOR);
    }
    eprintln!("2000 games, 144 months, 6000 play rows, 24000 unlocks");
    eprintln!("bytes (snapshot, database, recovery) = {sizes:?}");
    eprintln!("ms validate={validation} full={full} reopen={first_open} patch={patch} reopen={second_open}");
}
