//! 仅使用隔离的合成材料。personal 用于检验个人模式边界，所有响应在内存构造。
use super::*;
use crate::store::{ProfileStore, StoreError, manual::{Counting, ManualStore}};
use chrono_tz::Asia::Shanghai;
use serde_json::{Value, json};
use std::cell::Cell;
use tempfile::tempdir;

const SUBJECT: u64 = 710001;
const FIRST: u32 = 4_001_000_001;
const BINDING: Binding = Binding { slot: 1, subject: SUBJECT };
const PROVEN: Evidence = Evidence { lifetime_in_minutes: true, unlock_in_unix_seconds: true };

fn now() -> DateTime<Utc> {
    "2026-10-01T00:00:00Z".parse().unwrap()
}

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../../../docs/backend/steam-preview.synthetic.json")).unwrap()
}

fn reply(bytes: &[u8], app_id: Option<u32>) -> Reply<'_> {
    Reply { subject: SUBJECT, app_id, bytes }
}

fn batch(owned: &[u8]) -> Batch<'_> {
    Batch { owned: Ok(reply(owned, None)), achievements: BTreeMap::new() }
}

fn request(evidence: &Evidence) -> Request<'_> {
    Request { binding: &BINDING, scope: Scope::SyntheticCatalogue, evidence, now: now(), zone: Shanghai }
}

fn simulate(
    data: &Value, evidence: &Evidence, old: Option<&CheckedV2>, stop: &dyn Fn() -> bool,
) -> Result<Preview> {
    let owned = serde_json::to_vec(&data["owned"]).unwrap();
    let stats: Vec<(u32, Vec<u8>)> = data["achievements"].as_object().unwrap().iter()
        .map(|(k, v)| (k.parse().unwrap(), serde_json::to_vec(v).unwrap())).collect();
    let mut replies = batch(&owned);
    for (id, bytes) in &stats {
        replies.achievements.insert(*id, Ok(reply(bytes, Some(*id))));
    }
    preview(request(evidence), replies, old, stop)
}

fn inspect(data: &Value) -> Preview {
    simulate(data, &PROVEN, None, &|| false).unwrap()
}

fn observed(row: &VisibleGame) -> &BTreeMap<String, UnlockTime> {
    let Achievements::Observed(items) = &row.achievements else { panic!("缺少成功的逐作响应") };
    items
}

#[test]
fn a_single_game_scope_rejects_unrequested_titles_and_requires_a_separate_stats_grant() {
    let data = fixture();
    let games = &data["owned"]["response"]["games"];
    let stats = serde_json::to_vec(&data["achievements"]["4001000001"]).unwrap();
    let run = |body: &Value, scope: Scope, include_stats: bool| {
        let bytes = serde_json::to_vec(body).unwrap();
        let mut input = batch(&bytes);
        if include_stats { input.achievements.insert(FIRST, Ok(reply(&stats, Some(FIRST)))); }
        preview(Request { scope, ..request(&PROVEN) }, input, None, &|| false)
    };
    let allowed = Scope::OwnedOnly(FIRST);
    let with_stats = Scope::WithAchievements(FIRST);
    for body in [
        data["owned"].clone(),
        json!({"response":{"game_count":1,"games":[games[1]]}}),
        json!({"response":{"game_count":2,"games":[games[0],games[0]]}}),
    ] {
        assert_eq!(run(&body, allowed, false).err(), Some(Failure::Denied));
    }
    let empty = json!({"response":{"game_count":0,"games":[]}});
    assert!(run(&empty, allowed, false).unwrap().visible.is_empty());
    assert_eq!(run(&empty, with_stats, true).err(), Some(Failure::Denied));
    let one = json!({"response":{"game_count":1,"games":[games[0]]}});
    let visible = run(&one, allowed, false).unwrap();
    assert_eq!(visible.changes.lifetime_values, 1);
    assert_eq!(visible.changes.dated_unlocks, 0);
    assert_eq!(run(&one, allowed, true).err(), Some(Failure::Denied));
    let both = run(&one, with_stats, true).unwrap();
    assert_eq!(both.changes, Changes {
        new_games: 1, updated_games: 0, lifetime_values: 1, dated_unlocks: 1,
    });
    assert_eq!(observed(&both.visible[0]).len(), 3);
}

#[test]
fn high_identity_bits_survive_without_conversion_to_a_javascript_number() {
    let binding = Binding { slot: 1, subject: 9_007_199_254_740_993 };
    let owned = serde_json::to_vec(&json!({"response":{"game_count":1,"games":[
        {"appid":FIRST,"name":"演练作品","playtime_forever":10}
    ]}})).unwrap();
    for account in [binding.subject, binding.subject - 1] {
        let stats = serde_json::to_vec(&json!({"playerstats":{
            "steamID":account.to_string(),"success":true,"achievements":[]
        }})).unwrap();
        let batch = Batch {
            owned: Ok(Reply { subject: binding.subject, app_id: None, bytes: &owned }),
            achievements: BTreeMap::from([(FIRST, Ok(Reply {
                subject: binding.subject, app_id: Some(FIRST), bytes: &stats,
            }))]),
        };
        let request = Request { binding: &binding, scope: Scope::WithAchievements(FIRST), ..request(&PROVEN) };
        let result = preview(request, batch, None, &|| false);
        if account == binding.subject {
            let good = result.unwrap();
            let serialized = serde_json::to_string(good.proposed().unwrap()).unwrap();
            assert!(!serialized.contains(&binding.subject.to_string()));
        } else {
            assert_eq!(result.err(), Some(Failure::Denied));
        }
    }
}

#[test]
fn unverified_units_and_clocks_are_independent_and_do_not_create_v2_facts() {
    let data = fixture();
    let raw = simulate(&data, &Evidence::default(), None, &|| false).unwrap();
    assert_eq!(raw.visible.len(), 5);
    assert_eq!(raw.with_positive_time(), 0);
    assert_eq!(raw.visible[0].lifetime, Lifetime::Unverified);
    assert_eq!(raw.visible[1].lifetime, Lifetime::Unverified);
    assert_eq!(observed(&raw.visible[0])["ARRIVAL"], UnlockTime::Unverified);
    assert!(raw.proposed().is_none());
    let time_only = Evidence { lifetime_in_minutes: true, ..Evidence::default() };
    let p = simulate(&data, &time_only, None, &|| false).unwrap();
    let view = p.proposed().unwrap().view();
    assert_eq!(view.sources[0].games.len(), 2);
    assert!(view.windows.is_empty());
    let dates_only = Evidence { unlock_in_unix_seconds: true, ..Evidence::default() };
    let p = simulate(&data, &dates_only, None, &|| false).unwrap();
    let view = p.proposed().unwrap().view();
    assert_eq!(view.sources[0].games.len(), 2);
    assert!(view.sources[0].games.iter().all(|g| g.lifetime_seconds.is_none()));
}

#[test]
fn visible_owned_timed_and_undated_are_distinct_in_the_documented_fixture() {
    let p = inspect(&fixture());
    assert_eq!((p.visible.len(), p.with_positive_time()), (5, 1));
    assert_eq!(p.changes, Changes {
        new_games: 3, updated_games: 0, lifetime_values: 2, dated_unlocks: 2,
    });
    assert_eq!(p.visible[0].lifetime, Lifetime::Seconds(8100));
    assert_eq!(p.visible[1].lifetime, Lifetime::Seconds(0));
    assert_eq!(p.visible[2].lifetime, Lifetime::Missing);
    let events = observed(&p.visible[0]);
    assert_eq!(events.len(), 3);
    assert_eq!(events["LIGHTS"], UnlockTime::Zero);
    assert_eq!(events["FERRY"], UnlockTime::Missing);
    assert_eq!(observed(&p.visible[1]).len(), 0);
    assert!(matches!(p.visible[3].achievements, Achievements::Failed(Failure::Unavailable)));
    assert!(matches!(p.visible[4].achievements, Achievements::NotRequested));
    let candidate = p.proposed().unwrap();
    let view = candidate.view();
    let steam = &view.sources[0];
    assert_eq!(steam.id, "steam-local-1");
    assert_eq!(steam.state, "partial");
    assert!(steam.last_success_at.is_none() && steam.complete_play_windows.is_none());
    assert!(steam.time_shares.is_none());
    assert_eq!(steam.games.len(), 3);
    for game in &steam.games {
        assert!(game.play.is_none() && game.first_played_on.is_none() && game.last_played_on.is_none());
    }
    assert_eq!(steam.games[1].lifetime_seconds, Some(0));
    assert!(steam.games[1].unlocks.is_none());
    assert!(steam.games[2].lifetime_seconds.is_none());
    assert_eq!(view.windows.len(), 2);
    for (i, utc, local) in [
        (0, "2026-07-31T16:00:00Z", "2026-08-01"),
        (2, "2025-12-31T23:59:59Z", "2026-01-01"),
    ] {
        let batches = steam.games[i].unlocks.as_ref().unwrap();
        assert_eq!(batches.len(), 1);
        let batch = &batches[0];
        assert_eq!(batch.events.len(), 1);
        assert_eq!(batch.events[0].id, "ARRIVAL");
        assert_eq!(batch.events[0].at.as_deref(), Some(utc));
        assert_eq!(view.windows[&batch.window].coverage, Coverage::Partial);
        assert_eq!(view.windows[&batch.window].zone, "UTC");
        let instant: DateTime<Utc> = utc.parse().unwrap();
        assert_eq!(instant.with_timezone(&Shanghai).date_naive().to_string(), local);
    }
    let bytes = serde_json::to_vec(candidate).unwrap();
    crate::validate_v2(&bytes, Mode::Personal).unwrap();
    let text = String::from_utf8(bytes).unwrap();
    for private in ["710001", "steamID", "synthetic failure", "LOCKED", "LIGHTS", "FERRY", "playtime_2weeks"] {
        assert!(!text.contains(private));
    }
    // 离线演练只展示合成小计，不输出回包、账号、名称或本机路径。
    let earned = p.visible.iter().filter_map(|g| match &g.achievements {
        Achievements::Observed(items) => Some(items.len()),
        _ => None,
    }).sum::<usize>();
    let placed = steam.games.iter().flat_map(|g| g.unlocks.iter().flatten())
        .map(|b| b.events.len()).sum::<usize>();
    assert_eq!((earned, placed), (4, 2));
    println!("合成预览 · 可见 {} 款，正时长 {} 款，获得 {earned} 项，有时刻 {placed} 项，未归月 {} 项",
        p.visible.len(), p.with_positive_time(), earned - placed);
}

#[test]
fn absent_or_private_is_not_empty_and_unusable_owned_lists_fail_closed() {
    let run = |bytes: &[u8]| preview(request(&PROVEN), batch(bytes), None, &|| false);
    let empty = run(br#"{"response":{"game_count":0,"games":[]}}"#).unwrap();
    assert!(empty.visible.is_empty() && empty.proposed().is_none());
    for body in [
        r#"{"response":{}}"#, r#"{"response":{"game_count":0}}"#,
        r#"{"response":{"game_count":1,"games":[]}}"#, r#"{"response":{"games":[]}}"#,
    ] {
        assert_eq!(run(body.as_bytes()).err(), Some(Failure::Incomplete));
    }
    for body in [
        "truncated", r#"{"response":{"game_count":1,"games":[{"appid":0}]}}"#,
        r#"{"response":{"game_count":2,"games":[{"appid":7},{"appid":7}]}}"#,
        r#"{"response":{"game_count":1,"games":[{"appid":7,"appid":8}]}}"#,
    ] {
        assert_eq!(run(body.as_bytes()).err(), Some(Failure::InvalidData));
    }
    assert_eq!(run(&vec![b' '; 8 * 1024 * 1024 + 1]).err(), Some(Failure::InvalidData));
    let mut denied = batch(b"");
    denied.owned = Err(Failure::Denied);
    assert_eq!(preview(request(&PROVEN), denied, None, &|| false).err(), Some(Failure::Denied));
}

#[test]
fn scope_mismatch_cannot_cross_accounts_apps_modes_or_report_zones() {
    let data = fixture();
    let body = serde_json::to_vec(&data["owned"]).unwrap();
    let mut wrong = batch(&body);
    wrong.owned.as_mut().unwrap().subject += 1;
    let check = |r| preview(request(&PROVEN), r, None, &|| false).err();
    assert_eq!(check(wrong), Some(Failure::Denied));
    let mut wrong = batch(&body);
    wrong.achievements.insert(FIRST, Ok(reply(b"{}", Some(FIRST + 1))));
    assert_eq!(check(wrong), Some(Failure::Denied));
    let mut extra = batch(&body);
    extra.achievements.insert(8, Ok(reply(b"{}", Some(8))));
    assert_eq!(check(extra), Some(Failure::InvalidData));
    let mut wrong = data.clone();
    wrong["achievements"]["4001000001"]["playerstats"]["steamID"] = json!("710002");
    assert_eq!(simulate(&wrong, &PROVEN, None, &|| false).err(), Some(Failure::Denied));
    let mut wrong = data.clone();
    wrong["achievements"]["4001000001"]["playerstats"]["appid"] = json!(FIRST + 1);
    assert_eq!(simulate(&wrong, &PROVEN, None, &|| false).err(), Some(Failure::Denied));
    let old = inspect(&data);
    assert_eq!(preview(Request { zone: chrono_tz::UTC, ..request(&PROVEN) }, batch(&body),
        old.proposed(), &|| false).err(), Some(Failure::InvalidData));
    let demo = crate::validate_v2(include_bytes!("../../../../docs/contracts/example.synthetic.json"), Mode::Synthetic).unwrap();
    assert_eq!(simulate(&data, &PROVEN, Some(&demo), &|| false).err(), Some(Failure::InvalidData));
}

#[test]
fn malformed_individual_times_are_never_turned_into_calendar_days() {
    let mut data = fixture();
    let first = &mut data["achievements"]["4001000001"]["playerstats"]["achievements"];
    *first = json!([
        {"apiname":"NEGATIVE","achieved":1,"unlocktime":-4},
        {"apiname":"EPOCH","achieved":1,"unlocktime":1},
        {"apiname":"OVERFLOW","achieved":1,"unlocktime":u64::MAX},
        {"apiname":"MILLIS","achieved":1,"unlocktime":1785513600000u64},
        {"apiname":"FUTURE","achieved":1,"unlocktime":now().timestamp()+1},
        {"apiname":"STRING","achieved":1,"unlocktime":"123"},
        {"apiname":"VALID","achieved":1,"unlocktime":1785513600},
        {"apiname":"VALID","achieved":1,"unlocktime":1785513600}
    ]);
    data["owned"]["response"]["games"][0]["playtime_forever"] = json!(u64::MAX);
    data["owned"]["response"]["games"][1]["playtime_forever"] = json!(-3);
    let p = inspect(&data);
    for row in &p.visible[..2] { assert_eq!(row.lifetime, Lifetime::Invalid); }
    let events = observed(&p.visible[0]);
    assert_eq!(events.len(), 7);
    assert_eq!(events.values().filter(|&&v| v == UnlockTime::Invalid).count(), 6);
    let first = &p.proposed().unwrap().view().sources[0].games[0];
    assert_eq!(first.unlocks.as_ref().unwrap()[0].events.len(), 1);
    assert!(first.lifetime_seconds.is_none());
}

fn confirmed() -> CheckedV2 {
    let original = inspect(&fixture());
    let mut view = original.proposed().unwrap().view().clone();
    let prior = "2026-09-01T00:00:00Z";
    view.sources[0].state = "ok".into();
    view.sources[0].last_success_at = Some(prior.into());
    view.sources.push(Source {
        id: "synthetic-b".into(), platform: "nintendo".into(), state: "ok".into(),
        last_success_at: None, games: vec![], time_shares: None, complete_play_windows: None,
    });
    build_v2(&view, prior.parse().unwrap()).unwrap()
}

#[test]
fn replay_hidden_rows_and_conflicting_restatements_leave_confirmed_history_intact() {
    let baseline = confirmed();
    let original = serde_json::to_vec(&baseline).unwrap();
    let mut data = fixture();
    let rerun = |d: &Value| simulate(d, &PROVEN, Some(&baseline), &|| false).unwrap();
    assert!(rerun(&data).proposed().is_none());
    assert_eq!(rerun(&data).changes, Changes::default());
    let empty = json!({"owned":{"response":{"games":[],"game_count":0}},"achievements":{}});
    assert!(rerun(&empty).proposed().is_none());
    data["owned"]["response"]["games"][0]["playtime_forever"] = json!(90);
    data["achievements"]["4001000001"]["playerstats"]["achievements"][0]["unlocktime"] = json!(1785513601);
    let held = rerun(&data);
    assert_eq!(held.visible[0].lifetime, Lifetime::NeedsReview {
        confirmed_seconds: 8100, reported_seconds: 5400,
    });
    assert_eq!(observed(&held.visible[0])["ARRIVAL"], UnlockTime::NeedsReview {
        confirmed: "2026-07-31T16:00:00Z".parse().unwrap(),
        reported: "2026-07-31T16:00:01Z".parse().unwrap(),
    });
    assert!(held.proposed().is_none());
    data["owned"]["response"] = json!({"game_count":1,
        "games":[{"appid":FIRST,"name":"星屿车站","playtime_forever":140}]});
    data["achievements"] = json!({"4001000001":{"playerstats":{"success":false}}});
    let changed = rerun(&data);
    assert_eq!(changed.changes, Changes {
        new_games: 0, updated_games: 1, lifetime_values: 1, dated_unlocks: 0,
    });
    let next = changed.proposed().unwrap().view();
    assert_eq!(changed.visible.len(), 1);
    assert_eq!(next.sources[0].state, "partial");
    assert_eq!(next.sources[0].last_success_at, baseline.view().sources[0].last_success_at);
    assert_eq!(next.sources[0].games[0].lifetime_seconds, Some(8400));
    assert_eq!(next.sources[0].games[0].unlocks, baseline.view().sources[0].games[0].unlocks);
    assert_eq!(next.sources[0].games[1..], baseline.view().sources[0].games[1..]);
    assert_eq!(next.sources[1], baseline.view().sources[1]);
    assert!(simulate(&data, &PROVEN, changed.proposed(), &|| false).unwrap().proposed().is_none());
    assert_eq!(serde_json::to_vec(&baseline).unwrap(), original);
}

#[test]
fn individual_failures_are_local_and_no_title_is_invented() {
    let mut data = fixture();
    data["owned"]["response"]["games"][1].as_object_mut().unwrap().remove("name");
    data["achievements"]["4001000001"]["playerstats"]["achievements"][1]["apiname"] = json!("ARRIVAL");
    let p = inspect(&data);
    assert!(matches!(p.visible[0].achievements, Achievements::Failed(Failure::InvalidData)));
    assert!(p.visible[1].title.is_none());
    let games = &p.proposed().unwrap().view().sources[0].games;
    assert_eq!(games.len(), 2);
    assert!(games[0].unlocks.is_none() && games[1].unlocks.is_some());
    let body = serde_json::to_vec(&data["owned"]).unwrap();
    for reason in [Failure::RateLimited, Failure::Timeout, Failure::Denied] {
        let mut responses = batch(&body);
        responses.achievements.insert(FIRST, Err(reason));
        let p = preview(request(&PROVEN), responses, None, &|| false).unwrap();
        assert!(matches!(p.visible[0].achievements, Achievements::Failed(f) if f == reason));
        assert_eq!(p.with_positive_time(), 1);
        assert!(p.proposed().is_some());
    }
}

#[test]
fn cancellation_at_every_checkpoint_and_private_failures_preserve_the_baseline() {
    let baseline = confirmed();
    let original = serde_json::to_vec(&baseline).unwrap();
    let mut data = fixture();
    data["owned"]["response"]["games"][0]["playtime_forever"] = json!(160);
    let n = Cell::new(0);
    let ok = simulate(&data, &PROVEN, Some(&baseline), &|| {
        n.set(n.get() + 1);
        false
    }).unwrap();
    assert!(ok.proposed().is_some() && n.get() > 10);
    for stop_at in 1..=n.get() {
        let sequence = Cell::new(0);
        let result = simulate(&data, &PROVEN, Some(&baseline), &|| {
            sequence.set(sequence.get() + 1);
            sequence.get() == stop_at
        });
        assert_eq!(result.err(), Some(Failure::Cancelled));
    }
    let body = serde_json::to_vec(&data["owned"]).unwrap();
    let mut cancelled = batch(&body);
    cancelled.achievements.insert(FIRST + 2, Err(Failure::Cancelled));
    assert_eq!(preview(request(&PROVEN), cancelled, Some(&baseline), &|| false).err(),
        Some(Failure::Cancelled));
    data["owned"] = json!({"response":{}});
    assert_eq!(simulate(&data, &PROVEN, Some(&baseline), &|| false).err(), Some(Failure::Incomplete));
    assert_eq!(serde_json::to_vec(&baseline).unwrap(), original);
}

#[test]
fn preview_cannot_be_accepted_as_a_completed_sync_or_advance_a_cursor() {
    let temp = tempdir().unwrap();
    let profile = ProfileStore::open_at(temp.path(), "isolated", Mode::Personal, true).unwrap();
    let before = profile.revisions().unwrap();
    let mut refresh = profile.begin(now()).unwrap();
    let draft = inspect(&fixture());
    assert_eq!(refresh.accept(draft.proposed().unwrap(), "steam-local-1", Some(b"fake")),
        Err(StoreError::InvalidSource));
    drop(refresh);
    assert_eq!(profile.revisions().unwrap(), before);
    assert_eq!(profile.cursor("steam-local-1").unwrap(), None);
    assert!(profile.latest().unwrap().is_none());
}

#[test]
fn dry_run_against_synthetic_manual_rows_does_not_confirm_or_rewrite_anything() {
    let temp = tempdir().unwrap();
    let mut manual = ManualStore::open(temp.path(), "isolated").unwrap();
    for (i, (title, minutes)) in [
        ("星屿车站", Some(135)), ("星屿车站", None), ("风筝夜航", Some(30)), ("月下回声", Some(15)),
    ].into_iter().enumerate() {
        let row = json!({
            "action":"create", "requestId":format!("case-{i}"),
            "expectedVersion":manual.list(None).unwrap().version,
            "entry":{"title":title,"source":"合成手填","device":"PC",
                "precision":"month","date":format!("2026-0{}", i + 1),"minutes":minutes}
        });
        manual.apply(serde_json::from_value(row).unwrap(), None).unwrap();
    }
    let original = manual.list(None).unwrap();
    let backup = manual.backup_status().unwrap();
    let preview = inspect(&fixture());
    let check = manual.list(preview.proposed()).unwrap();
    assert_eq!(check.entries[0].counting, Counting::Review);
    assert!(!check.entries[0].include_lifetime);
    assert_eq!(check.entries[0].input.minutes, Some(135));
    assert!(check.entries[1..].iter().all(|row| row.counting == Counting::Include));
    assert!(check.entries[1].input.minutes.is_none());
    assert_eq!(manual.list(None).unwrap().version, original.version);
    assert_eq!(manual.backup_status().unwrap().version, backup.version);
}
