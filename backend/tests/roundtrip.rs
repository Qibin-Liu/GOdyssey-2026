//! 主工程样本的交接断言。统计和选主角仅用于复核这两个完整窗口。
use std::{collections::BTreeSet, fs};

use chrono::{DateTime, NaiveDate, Utc};
use godyssey_core::{CheckedV2, Coverage, Game, Grain, Mode, ReadView, build_v2, validate_v2};

const SAMPLE: &[u8] = include_bytes!("../../docs/contracts/example.synthetic.json");
const CLOCK: &str = "2026-10-01T00:05:00Z";

fn rebuild(view: &ReadView) -> CheckedV2 {
    let published = build_v2(view, CLOCK.parse().unwrap()).unwrap();
    let mut bytes = Vec::new();
    published.write_to(&mut bytes).unwrap();
    let reread = validate_v2(&bytes, Mode::Synthetic).unwrap();
    assert_eq!(reread.view(), view);
    reread
}

fn sample() -> CheckedV2 {
    validate_v2(SAMPLE, Mode::Synthetic).unwrap()
}

struct Month<'a> {
    games: BTreeSet<(&'a str, &'a str)>,
    hours: [u64; 4],
    lead: (&'a str, &'a Game, u64),
}

fn complete_month<'a>(view: &'a ReadView, id: &str) -> Option<Month<'a>> {
    let window = &view.windows[id];
    assert_eq!(window.grain, Grain::Month);
    assert_eq!(window.coverage, Coverage::Complete);
    assert_eq!(window.zone, view.report_zone);
    let mut rows = Vec::new();
    let mut totals = [0; 4];
    for source in &view.sources {
        if !source.complete_play_windows.as_ref()?.iter().any(|w| w == id) {
            return None;
        }
        let order = ["steam", "nintendo", "psn", "xbox"];
        let platform = order.iter().position(|p| *p == source.platform).unwrap();
        for game in &source.games {
            for play in game.play.iter().flatten().filter(|p| p.window == id) {
                if let Some(seconds) = play.seconds.filter(|&n| n > 0) {
                    totals[platform] += seconds;
                    rows.push((source.id.as_str(), game, seconds));
                }
            }
        }
    }
    let games: BTreeSet<_> = rows.iter().map(|(s, g, _)| (*s, g.id.as_str())).collect();
    assert_eq!(games.len(), rows.len());
    assert!(totals.iter().all(|n| n % 3600 == 0));
    Some(Month {
        games,
        hours: totals.map(|n| n / 3600),
        lead: rows.into_iter().max_by_key(|row| row.2)?,
    })
}

fn gap_days(view: &ReadView, lead: &Game) -> Option<i64> {
    let play = lead.play.as_ref()?.iter().find(|p| p.window == "returnDates")?;
    let span = &view.windows[&play.window];
    if span.coverage != Coverage::Complete {
        return None;
    }
    let mut days: Vec<NaiveDate> = play.active_dates.as_ref()?.iter()
        .map(|s| s.parse().unwrap()).collect();
    days.sort_unstable();
    assert_eq!(days.len(), 2);
    Some((days[1] - days[0]).num_days())
}

fn assert_months(view: &ReadView) {
    assert_eq!(view.report_zone, "Asia/Shanghai");
    assert_eq!(view.windows["aug"].from, "2026-08-01");
    assert_eq!(view.windows["sep"].from, "2026-09-01");
    let august = complete_month(view, "aug").unwrap();
    assert_eq!(august.games, BTreeSet::from([
        ("demo-a", "tides"), ("demo-a", "clouds"), ("demo-a", "sunken"),
        ("demo-b", "moss"), ("demo-c", "sand"), ("demo-c", "garden"),
        ("demo-c", "castle"), ("demo-d", "harbor"), ("demo-d", "frost"),
    ]));
    assert_eq!(august.hours, [48, 6, 19, 13]);
    assert_eq!(august.hours.iter().sum::<u64>(), 86);
    let (id, game, seconds) = august.lead;
    assert_eq!((id, game.id.as_str(), seconds), ("demo-a", "tides", 136_800));
    assert_eq!(game.title, "潮汐之外");
    assert_eq!(*game.tags.as_ref().unwrap(), ["深海", "科幻", "探索"]);
    let events: Vec<_> = game.unlocks.iter().flatten().filter(|b| b.window == "aug")
        .flat_map(|b| &b.events).collect();
    assert_eq!(events.len(), 16);
    assert_eq!(events.iter().map(|e| &e.id).collect::<BTreeSet<_>>().len(), 16);
    assert!(events.iter().all(|e| e.kind == "achievement" && e.at.is_some()));
    assert_eq!(gap_days(view, game), Some(94));

    let september = complete_month(view, "sep").unwrap();
    assert_eq!(september.games, BTreeSet::from([
        ("demo-a", "clouds"), ("demo-b", "prairie"), ("demo-b", "moss"),
        ("demo-c", "sand"), ("demo-d", "harbor"), ("demo-d", "frost"),
    ]));
    assert_eq!(september.hours, [8, 25, 3, 5]);
    assert_eq!(september.hours.iter().sum::<u64>(), 41);
    let (id, game, seconds) = september.lead;
    assert_eq!((id, game.id.as_str(), seconds), ("demo-b", "prairie", 68_400));
    assert_eq!(game.title, "长风原野");
    assert_eq!(game.device.as_deref(), Some("Switch 2"));
    assert_eq!(*game.tags.as_ref().unwrap(), ["田园", "治愈", "探索"]);
    assert_eq!(game.first_played_on.as_deref(), Some("2026-09-03"));
    assert!(game.unlocks.is_none());
    let dates: BTreeSet<_> = game.play.iter().flatten().filter(|p| p.window == "sep")
        .flat_map(|p| p.active_dates.iter().flatten()).collect();
    assert_eq!(dates.len(), 12);
    assert_eq!(dates.first().unwrap().as_str(), "2026-09-03");
    assert_eq!(dates.last().unwrap().as_str(), "2026-09-29");

    // 两个完整月没有覆盖全年。日期区间也不能变成新的时长或生涯总数。
    for source in &view.sources {
        let windows = source.complete_play_windows.as_ref().unwrap();
        assert_eq!(windows.iter().map(String::as_str).collect::<BTreeSet<_>>(), BTreeSet::from(["aug", "sep"]));
        for game in &source.games {
            assert!(game.lifetime_seconds.is_none());
            for play in game.play.iter().flatten() {
                if play.seconds.is_some() {
                    assert!(windows.contains(&play.window));
                }
            }
        }
    }
}

#[test]
fn published_file_preserves_contract_and_both_months() {
    let input = sample();
    let snapshot = build_v2(input.view(), CLOCK.parse().unwrap()).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("library_snapshot.json");
    snapshot.write_to(fs::File::create_new(&path).unwrap()).unwrap();
    let bytes = fs::read(&path).unwrap();
    let output = validate_v2(&bytes, Mode::Synthetic).unwrap();
    assert_eq!(output.generated_at(), CLOCK);
    let json = |data: &[u8]| serde_json::from_slice::<serde_json::Value>(data).unwrap();
    assert_eq!(json(&bytes), json(SAMPLE));
    assert_months(output.view());
}

#[test]
fn reordering_and_republishing_do_not_inflate_totals() {
    let mut view = sample().view().clone();
    view.sources.reverse();
    for source in &mut view.sources {
        source.games.reverse();
    }
    let first = rebuild(&view);
    let second = rebuild(first.view());
    assert_months(second.view());
    let later = "2026-11-01T02:03:04Z".parse::<DateTime<Utc>>().unwrap();
    let changed = build_v2(second.view(), later).unwrap();
    assert_eq!(changed.generated_at(), "2026-11-01T02:03:04Z");
    assert_eq!(changed.view(), &view);
}

#[test]
fn weakened_story_evidence_does_not_change_playtime() {
    let mut view = sample().view().clone();
    view.windows.get_mut("returnDates").unwrap().coverage = Coverage::Partial;
    view.sources[1].games[0].first_played_on = None;
    let output = rebuild(&view);
    let aug = complete_month(output.view(), "aug").unwrap();
    let sep = complete_month(output.view(), "sep").unwrap();
    assert_eq!(gap_days(output.view(), aug.lead.1), None);
    assert_eq!(sep.lead.1.first_played_on, None);
    assert_eq!(aug.hours.iter().sum::<u64>(), 86);
    assert_eq!(sep.hours.iter().sum::<u64>(), 41);
}

#[test]
fn incomplete_source_prevents_whole_month_claim() {
    let mut view = sample().view().clone();
    view.sources[0].complete_play_windows = Some(vec!["sep".into()]);
    let output = rebuild(&view);
    assert!(complete_month(output.view(), "aug").is_none());
    assert!(complete_month(output.view(), "sep").is_some());
}
