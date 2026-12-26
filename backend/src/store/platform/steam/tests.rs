use super::*;
use crate::store::platform::{PlatformInput, preview_import};
use serde_json::json;

const SUBJECT: &str = "76561199000000001";
const APP: u32 = 990101;

fn input(scope: SteamScope, games: Vec<Value>) -> SteamOfficialInput {
    SteamOfficialInput {
        slot: None,
        subject: SUBJECT.into(),
        scope,
        owned_json: json!({"response":{"game_count":games.len(),"games":games}}).to_string(),
        achievements_json: BTreeMap::new(),
    }
}

fn single() -> SteamOfficialInput {
    input(
        SteamScope::SingleWithAchievements { app_id: APP },
        vec![json!({"appid":APP,"name":"Synthetic Sea™","playtime_forever":125})],
    )
}

fn stats(achievements: Value) -> Value {
    json!({"playerstats":{"steamID":SUBJECT,"gameName":"Synthetic Sea","success":true,"achievements":achievements}})
}

fn at(day: u32) -> DateTime<Utc> {
    format!("2026-12-{day:02}T04:00:00Z").parse().unwrap()
}

fn preview(input: SteamOfficialInput, prior: Option<&CheckedV2>, day: u32)
    -> Result<super::super::StagedImport, PlatformError> {
    preview_import(&PlatformInput::SteamOfficial(input), prior, None, at(day), None)
}

#[test]
fn private_is_incomplete_and_explicit_empty_is_not_a_replacement() {
    let mut req = single();
    req.owned_json = r#"{"response":{}}"#.into();
    assert_eq!(req.live_achievement_targets(), Err(PlatformError::RemoteFailed{reason:Failure::Incomplete}));
    req.owned_json = r#"{"response":{"game_count":0}}"#.into();
    assert!(req.live_achievement_targets().unwrap().is_empty());
    let empty = preview(req, None, 25).unwrap();
    assert!(empty.preview.summary.unchanged);
    assert!(!empty.preview.warnings.is_empty());
    assert!(empty.patch.is_none());
}

#[test]
fn single_filter_requires_a_matching_app_even_if_minutes_or_name_mention_it() {
    let mut req = single();
    for raw in [
        r#"{"response":{"game_count":1,"games":[{"appid":2,"playtime_forever":990101}]}}"#,
        r#"{"response":{"game_count":1,"games":[{"appid":2,"name":"990101"}]}}"#,
        r#"{"response":{"game_count":2,"games":[{"appid":990101},{"appid":2}]}}"#,
        r#"{"response":{"game_count":1,"games":[{"appid":2,"appid":990101}]}}"#,
        r#"{"response":{"game_count":1,"games":[{"appid":990101}],"steamid":"76561199000000002"}}"#,
        r#"{"response":{"game_count":1,"games":[{"appid":990101,"steamID":"76561199000000002"}]}}"#,
        r#"{"steamid":76561199000000002,"response":{"game_count":1,"games":[{"appid":990101}]}}"#,
        r#"{"response":{"game_count":2,"games":[{"appid":990101}]}}"#,
    ] {
        req.owned_json = raw.into();
        assert!(req.live_achievement_targets().is_err());
        assert!(preview(req.clone(), None, 25).is_err());
    }
    req.owned_json = r#"{"response":{"game_count":1,"games":[{"appid":990101,"playtime_forever":0}]}}"#.into();
    assert_eq!(req.live_achievement_targets().unwrap(), vec![APP]);
}

#[test]
fn checks_achievement_owner_app_and_title_and_rejects_non_canonical_map_keys() {
    let mut req = single();
    let success = stats(json!([{"apiname":"first","achieved":1}]));
    req.achievements_json.insert(APP.to_string(), success.to_string());
    assert_eq!(preview(req.clone(), None, 25).unwrap().preview.summary.undated_unlocks, 1);
    for (field, value) in [
        ("steamID", json!("76561199000000002")), ("appid", json!(2)),
        ("appid", json!("2")), ("appID", json!(null)), ("gameName", json!("Wrong Sea")),
        ("achievements", json!(null)),
    ] {
        let mut invalid = success.clone();
        invalid["playerstats"][field] = value;
        req.achievements_json.insert(APP.to_string(), invalid.to_string());
        assert!(preview(req.clone(), None, 25).is_err(), "{field}");
    }
    req.achievements_json.insert(APP.to_string(), success.to_string());
    req.achievements_json.insert(format!("0{APP}"), success.to_string());
    assert!(preview(req, None, 25).is_err());
}

#[test]
fn full_library_ranks_positive_minutes_deterministically_and_discloses_actual_coverage() {
    let mut games: Vec<_> = (1..=42).rev().map(|id| json!({"appid":id, "playtime_forever":10})).collect();
    games.push(json!({"appid":43,"playtime_forever":0}));
    games.push(json!({"appid":44}));
    let mut req = input(SteamScope::FullLibrary{include_achievements:true}, games);
    assert_eq!(req.live_achievement_targets().unwrap(), (1..=40).collect::<Vec<_>>());
    req.achievements_json.insert("1".into(), stats(json!([])).to_string());
    let result = preview(req, None, 25).unwrap().preview;
    assert_eq!(result.summary.new_games,43);
    assert!(result.notes.iter().any(|n| n.contains("42 款") && n.contains("1 款")));
    assert!(result.warnings.iter().any(|n| n.contains("40 款")));
    assert!(result.warnings.iter().any(|n| n.contains("没有返回累计时长")));
}

#[test]
fn repeated_and_partial_refresh_cross_midnight_without_losing_or_retiming_events() {
    let mut req = single();
    let first = stats(json!([
        {"apiname":"old","achieved":1,"unlocktime":0},
        {"apiname":"dated","achieved":1,"unlocktime":1786356000}
    ]));
    req.achievements_json.insert(APP.to_string(), first.to_string());
    let v1 = preview(req.clone(), None, 23).unwrap().patch.unwrap();
    let same = preview(req.clone(), Some(&v1), 24).unwrap();
    assert!(same.preview.summary.unchanged);
    assert!(same.patch.is_none());
    let conflict = stats(json!([{"apiname":"dated","achieved":1,"unlocktime":1786356001}]));
    req.achievements_json.insert(APP.to_string(),conflict.to_string());
    assert_eq!(preview(req.clone(),Some(&v1),24).err(), Some(PlatformError::ConflictingHistory));
    let refined = stats(json!([{"apiname":"old","achieved":1,"unlocktime":1786356001}]));
    req.achievements_json.insert(APP.to_string(),refined.to_string());
    let resolved = preview(req.clone(),Some(&v1),24).unwrap();
    assert_eq!(resolved.preview.summary.dated_unlocks,2);
    assert_eq!(resolved.preview.summary.undated_unlocks,0);
    let later = stats(json!([
        {"apiname":"old","achieved":1},
        {"apiname":"dated","achieved":1,"unlocktime":0},
        {"apiname":"new","achieved":1,"unlocktime":0}
    ]));
    req.achievements_json.insert(APP.to_string(), later.to_string());
    req.owned_json = json!({"response":{"game_count":1,"games":[{"appid":APP,"playtime_forever":1}]}}).to_string();
    let changed = preview(req.clone(), Some(&v1), 24).unwrap();
    assert_eq!(changed.preview.summary.undated_unlocks, 2);
    assert_eq!(changed.preview.summary.dated_unlocks, 1);
    assert_eq!(changed.preview.games[0].lifetime_seconds,Some(125*60));
    assert!(!changed.preview.warnings.is_empty());
    req.achievements_json.clear();
    let missing = preview(req, Some(&v1), 25).unwrap();
    assert_eq!(missing.preview.summary.undated_unlocks,1);
    assert_eq!(missing.preview.summary.dated_unlocks,1);
    assert!(missing.preview.summary.unchanged);
}

#[test]
fn explicit_achievement_pages_cover_one_stable_order_without_overlap_or_out_of_range_writes() {
    let mut games: Vec<_> = (1..=85).rev()
        .map(|id| json!({"appid":id,"playtime_forever": if id == 85 { 120 } else { 5 }})).collect();
    games.push(json!({"appid":86,"playtime_forever":0}));
    games.push(json!({"appid":87}));
    let mut req = input(SteamScope::FullLibrary{include_achievements:true}, games);
    let legacy = req.live_achievement_targets().unwrap();
    let mut all = Vec::new();
    for (page,span) in [(1,"1–40"),(2,"41–80"),(3,"81–85")] {
        req.scope = serde_json::from_value(json!({"mode":"achievementPage","page":page})).unwrap();
        assert_eq!(req.achievement_pages().unwrap(), Some((page, 3)));
        let ids = req.live_achievement_targets().unwrap();
        if page == 1 {
            assert_eq!(legacy,ids);
        }
        assert!(ids.len() <= 40);
        all.extend(ids);
        let result = preview(req.clone(),None,25).unwrap().preview;
        assert!(result.notes.iter().any(|note| note.contains(&format!("{page}/3")) && note.contains(span)));
        assert!(result.notes.iter().any(|note| note.contains("相邻批次")));
    }
    assert_eq!(all,(std::iter::once(85).chain(1..=84)).collect::<Vec<_>>());
    let invalid = PlatformError::invalid("achievementPage");
    for page in [0,4,u16::MAX] {
        req.scope = SteamScope::AchievementPage { page };
        assert_eq!(req.live_achievement_targets().unwrap_err(),invalid);
        assert_eq!(preview(req.clone(),None,25).err(),Some(invalid.clone()));
    }
    req.scope = SteamScope::AchievementPage{page:2};
    req.achievements_json.insert("1".into(),stats(json!([])).to_string());
    assert_eq!(preview(req,None,25).err(),Some(invalid));
}

#[test]
fn remember_key_requires_current_facts_even_if_an_old_library_exists() {
    let v1 = preview(single(), None, 23).unwrap().patch.unwrap();
    let mut req = input(SteamScope::SingleWithAchievements { app_id: APP }, vec![]);
    assert!(!req.has_verifiable_facts().unwrap());
    assert_eq!(preview(req.clone(),Some(&v1),24).unwrap().preview.summary.total_source_games,1);
    req.owned_json = json!({"response":{"game_count":1,"games":[{"appid":APP,"name":"Synthetic Sea"}]}}).to_string();
    assert!(!req.has_verifiable_facts().unwrap());
    req.achievements_json.insert(APP.to_string(), stats(json!([{"apiname":"still-locked","achieved":0}])).to_string());
    assert!(!req.has_verifiable_facts().unwrap());
    req.achievements_json.insert(APP.to_string(), stats(json!([{"apiname":"first","achieved":1}])).to_string());
    assert!(req.has_verifiable_facts().unwrap());
    req.achievements_json.clear();
    req.owned_json = json!({"response":{"game_count":1,"games":[{"appid":APP,"playtime_forever":0}]}}).to_string();
    assert!(req.has_verifiable_facts().unwrap());
    assert!(single().has_verifiable_facts().unwrap());
}

#[test]
fn page_commits_survive_reopen_without_replacing_previous_pages_or_doubling_events() {
    use crate::store::{ProfileStore, platform::commit_staged};
    let temp = tempfile::tempdir().unwrap();
    let games = (1..=43).map(|id| json!({"appid":id,"playtime_forever":15})).collect();
    let mut req = input(SteamScope::FullLibrary {include_achievements:true}, games);
    for (day, page, count) in [(23, 1, 40), (24, 2, 43), (25, 2, 43)] {
        let mut store = ProfileStore::open(temp.path(), "synthetic").unwrap();
        let prior = store.load().unwrap().snapshot;
        let before = store.revisions().unwrap();
        req.scope = SteamScope::AchievementPage { page };
        req.achievements_json.clear();
        for id in req.live_achievement_targets().unwrap() {
            let mut reply = stats(json!([{"apiname":"first","achieved":1,"unlocktime":0}]));
            reply["playerstats"]["appid"] = json!(id);
            req.achievements_json.insert(id.to_string(),reply.to_string());
        }
        let batch = preview(req.clone(),prior.as_ref(),day).unwrap();
        let result = commit_staged(
            &mut store, None, &batch, &batch.preview.preview_token, None, at(day)
        ).unwrap().unwrap();
        assert_eq!(result.view().sources[0].games.len(),43);
        assert_eq!(batch.preview.summary.undated_unlocks,count);
        assert_eq!(batch.preview.summary.unchanged,day==25);
        if day == 25 {
            assert_eq!(store.revisions().unwrap(),before);
        }
        let mut wire = Vec::new();
        result.write_to(&mut wire).unwrap();
        assert!(!String::from_utf8(wire).unwrap().contains(SUBJECT));
    }
}
