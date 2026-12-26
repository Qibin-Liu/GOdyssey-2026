//! 使用真实的预览、一次性提交和隔离 SQLite 档案。所有标题与奖杯均为合成样本。

use chrono::{DateTime, Duration, Utc};
use serde_json::{Value, json};
use tempfile::tempdir;

use crate::{CheckedV2, Game, store::{
    ProfileStore,
    platform::{PlatformError, PlatformPreview, StagedImport, commit_staged, parse_platform_input, preview_import},
}};

const A4: &str = "auto-ps4-b41efc80f54f2fab";
const A5: &str = "auto-ps5-b41efc80f54f2fab";
const B5: &str = "auto-ps5-9a4fa280e6be48aa";

fn now(step: i64) -> DateTime<Utc> {
    "2026-12-25T12:00:00Z".parse::<DateTime<Utc>>().unwrap() + Duration::minutes(step)
}

fn row(id: &str, title: &str, edition: &str, minutes: u32) -> Value {
    json!({
        "kind": "psnWrapUp",
        "versions": [{ "id": id, "title": title, "edition": edition }],
        "lifetime": [{
            "version": id,
            "viewedOn": "2026-12-20",
            "duration": { "value": minutes.to_string(), "unit": "minutes" }
        }]
    })
}

fn trophy(id: &str, when: &str) -> Value {
    let mut input = row(id, "游戏甲", "ps4", 0);
    input["lifetime"] = json!([]);
    let field = if when.contains('T') { "earnedAt" } else { "earnedOn" };
    input["trophies"] = json!([{
        "version": id, "group": "base", "id": "clear", "title": "纸船",
        "grade": "gold", (field): when
    }]);
    input
}

fn preview(input: &Value, snapshot: Option<&CheckedV2>, step: i64) -> Result<StagedImport, PlatformError> {
    preview_import(&parse_platform_input(input)?, snapshot, None, now(step), None)
}

fn apply(profile: &mut ProfileStore, input: Value, step: i64) -> (CheckedV2, PlatformPreview) {
    let baseline = profile.load().unwrap().snapshot;
    let staged = preview(&input, baseline.as_ref(), step).unwrap();
    let result = commit_staged(
        profile, None, &staged, &staged.preview.preview_token, None, now(step),
    ).unwrap().unwrap();
    (result, staged.preview)
}

#[test]
fn viewed_date_may_follow_the_recap_year_but_not_the_players_today() {
    let mut title = row(A4, "游戏甲", "ps4", 20);
    title["lifetime"][0]["viewedOn"] = json!("2026-12-26");
    let card = json!({"kind":"psnWrapUp","annual":[{
        "year":2025,"revision":1,"viewedOn":"2026-12-26",
        "duration":{"value":"10","unit":"hours"}
    }]});
    for data in [title, card] {
        // 上海区 25 日 23:59 与 26 日 00:00。前者不能提前记录第二天的查阅。
        assert_eq!(preview(&data, None, 239).err(), Some(PlatformError::invalid("viewedOn")));
        assert!(preview(&data, None, 240).is_ok());
    }
}

fn find<'a>(snapshot: &'a CheckedV2, id: &str) -> &'a Game {
    let full = format!("psn-ver-{id}");
    snapshot.view().sources[0].games.iter().find(|game| game.id == full).unwrap()
}

#[test]
fn psn_legacy_row_and_split_batches_survive_restarts_and_preserve_trophies() {
    let temp = tempdir().unwrap();
    let root = temp.path().join("test");
    let mut profile = ProfileStore::open(&root, "local").unwrap();
    let mut first = row("psn-batch-1", "游戏甲", "ps4", 120);
    first["trophies"] = trophy("psn-batch-1", "2026-09-01")["trophies"].clone();
    apply(&mut profile, first, 0);
    apply(&mut profile, row(B5, "游戏乙", "ps5", 0), 1);
    apply(&mut profile, row(A5, "游戏甲", "ps5", 15), 2);
    drop(profile);
    let mut profile = ProfileStore::open(&root, "local").unwrap();
    let (_, update) = apply(&mut profile, row(A4, "游戏甲", "ps4", 135), 3);
    assert_eq!(update.summary.new_games, 0);
    assert_eq!(update.summary.updated_games, 1);
    assert!(update.notes.iter().any(|note| note.contains("沿用了已有代号")));
    let (_, repeated) = apply(&mut profile, row(A4, "游戏甲", "ps4", 135), 4);
    assert_eq!(repeated.summary.updated_games, 0);
    assert!(repeated.summary.unchanged);
    drop(profile);
    let snapshot = ProfileStore::open(&root, "local").unwrap().load().unwrap().snapshot.unwrap();
    assert_eq!(snapshot.view().sources[0].games.len(), 3);
    let prior = find(&snapshot, "psn-batch-1");
    assert_eq!(prior.device.as_deref(), Some("PS4"));
    assert_eq!(prior.lifetime_seconds, Some(135 * 60));
    assert_eq!(prior.unlocks.as_ref().unwrap()[0].events[0].id, "base:clear");
    assert_eq!(find(&snapshot, A5).lifetime_seconds, Some(15 * 60));
    assert_eq!(find(&snapshot, B5).lifetime_seconds, Some(0));
}

#[test]
fn psn_reused_id_cannot_retitle_change_device_or_reduce_existing_time() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    let prior = "psn-batch-1";
    let (old, _) = apply(&mut profile, row(prior, "游戏甲", "ps4", 120), 0);
    for bad in [row(prior, "游戏乙", "ps4", 180), row(prior, "游戏甲", "ps5", 180)] {
        assert_eq!(preview(&bad, Some(&old), 1).err(), Some(PlatformError::invalid("psnVersionConflict")));
    }
    for id in [prior, A4] {
        let mut earlier = row(id, "游戏甲", "ps4", 0);
        earlier["lifetime"][0]["viewedOn"] = json!("2025-02-01");
        assert_eq!(preview(&earlier, Some(&old), 1).err(), Some(PlatformError::invalid("psnLifetimeConflict")));
    }
    let unchanged = profile.load().unwrap().snapshot.unwrap();
    assert_eq!(unchanged.view(), old.view());
}

#[test]
fn psn_two_explicit_editions_with_same_name_must_not_be_guessed_or_combined() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    apply(&mut profile, row("east", "游戏甲", "ps4", 1), 0);
    let (old, _) = apply(&mut profile, row("west", "游戏甲", "ps4", 5), 1);
    let automatic = row(A4, "游戏甲", "ps4", 20);
    let ambiguous = Some(PlatformError::invalid("psnVersionAmbiguous"));
    assert_eq!(preview(&automatic, Some(&old), 2).err(), ambiguous);
    let mut mixed = row("west", "游戏甲", "ps4", 20);
    for array in ["versions", "lifetime"] {
        mixed[array].as_array_mut().unwrap().push(automatic[array][0].clone());
    }
    assert_eq!(preview(&mixed, None, 2).err(), ambiguous);
    let (next, _) = apply(&mut profile, row("east", "游戏甲", "ps4", 9), 3);
    assert_eq!(find(&next, "east").lifetime_seconds, Some(540));
    assert_eq!(find(&next, "west").lifetime_seconds, Some(300));
}

#[test]
fn psn_date_can_be_refined_but_never_displaces_a_known_instant_or_cumulative_time() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    apply(&mut profile, row("bay", "游戏甲", "ps4", 10), 0);
    let (date, _) = apply(&mut profile, trophy(A4, "2026-09-01"), 1);
    for other in ["2026-09-02", "2026-08-31T15:00:00Z"] {
        assert_eq!(preview(&trophy(A4, other), Some(&date), 2).err(),
            Some(PlatformError::invalid("psnTrophyConflict")));
    }
    let at = "2026-08-31T18:00:00Z"; // 报告时区 9 月 1 日，UTC 日历 8 月 31 日。
    apply(&mut profile, trophy(A4, at), 3);
    let (final_view, _) = apply(&mut profile, trophy(A4, "2026-09-01"), 4);
    let game = find(&final_view, "bay");
    assert_eq!(game.lifetime_seconds, Some(600));
    let batches = game.unlocks.as_ref().unwrap();
    assert_eq!(batches.len(), 1);
    assert_eq!(batches[0].window, "psn-trophy-utc-2026-08-31");
    assert_eq!(batches[0].events.len(), 1);
    assert_eq!(batches[0].events[0].at.as_deref(), Some(at));
    let mut wrong_grade = trophy(A4, at);
    wrong_grade["trophies"][0]["grade"] = json!("bronze");
    for bad in [wrong_grade, trophy(A4, "2026-08-31"), trophy(A4, "2026-08-31T19:00:00Z")] {
        assert_eq!(preview(&bad, Some(&final_view), 5).err(),
            Some(PlatformError::invalid("psnTrophyConflict")));
    }
}

#[test]
fn psn_automatic_aliases_match_frontend_vectors_and_are_scoped_to_the_profile_slot() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    for (i, (title, normalized, edition, id)) in [
        ("试验湾", "试验湾", "unspecified", "auto-unspecified-6a6737a28adfcfe9"),
        ("纸船 🌊", "纸船 🌊", "ps4", "auto-ps4-26189fc4a66f665a"),
        ("gLAss　 HARBOR", "Glass Harbor", "ps5", "auto-ps5-385b651dc536985f"),
    ].into_iter().enumerate() {
        let (old, _) = apply(&mut profile, row(&format!("explicit-{i}"), title, edition, 1), i as i64);
        let mut automatic = row(id, normalized, edition, 2);
        let first = preview(&automatic, Some(&old), 5).unwrap();
        assert_eq!(first.preview.summary.new_games, 0);
        assert_eq!(first.preview.summary.updated_games, 1);
        automatic["slot"] = json!(2);
        let other = preview(&automatic, Some(&old), 5).unwrap();
        assert_eq!(other.preview.summary.new_games, 1);
        assert_eq!(other.preview.summary.updated_games, 0);
    }
}

#[test]
fn psn_replaying_part_of_one_batch_keeps_the_same_snapshot_and_subsecond_precision() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    let at = "2026-08-31T18:00:00.123456Z";
    let mut first = trophy(A4, at);
    let mut second = first["trophies"][0].clone();
    second["id"] = json!("second");
    second["earnedAt"] = json!("2026-08-31T18:01:00Z");
    first["trophies"].as_array_mut().unwrap().push(second);
    let (original, _) = apply(&mut profile, first, 0);
    let event = &find(&original, A4).unlocks.as_ref().unwrap()[0].events[0];
    assert_eq!(event.at.as_deref(), Some(at));
    let (next, result) = apply(&mut profile, trophy(A4, at), 1);
    assert!(result.summary.unchanged);
    assert_eq!(original.generated_at(), next.generated_at());
    assert_eq!(original.view(), next.view());
}

#[test]
fn psn_same_trophy_number_on_ps4_and_ps5_stays_distinct_after_one_version_changes() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    let mut split = trophy(A4, "2026-08-31");
    let mut later = trophy(A5, "2026-09-01");
    later["versions"][0]["edition"] = json!("ps5");
    later["trophies"][0]["grade"] = json!("silver");
    for array in ["versions", "trophies"] {
        split[array].as_array_mut().unwrap().insert(0, later[array][0].clone());
    }
    let (_, both) = apply(&mut profile, split, 0);
    assert_eq!(both.summary.new_games, 2);
    assert_eq!(both.summary.undated_unlocks, 2);
    later["trophies"][0].as_object_mut().unwrap().remove("earnedOn");
    later["trophies"][0]["earnedAt"] = json!("2026-09-01T00:30:00+08:00");
    let (after, changes) = apply(&mut profile, later, 1);
    assert_eq!(changes.summary.updated_games, 1);
    assert_eq!(changes.summary.undated_unlocks, 1);
    assert_eq!(changes.summary.dated_unlocks, 1);
    let ps4 = &find(&after, A4).unlocks.as_ref().unwrap()[0].events[0];
    let ps5 = &find(&after, A5).unlocks.as_ref().unwrap()[0].events[0];
    assert_eq!(ps4.id, ps5.id);
    assert_eq!(ps4.kind, "gold");
    assert_eq!(ps4.at, None);
    assert_eq!(ps5.kind, "silver");
    assert_eq!(ps5.at.as_deref(), Some("2026-08-31T16:30:00Z"));
}

#[test]
fn psn_combined_and_split_editions_with_same_title_cannot_double_count_lifetime() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(&temp.path().join("test"), "local").unwrap();
    let (old, _) = apply(&mut profile, row(A4, "游戏甲", "ps4", 60), 0);
    let combined = row("auto-combined-9a9a9a9a9a9a9a9a", "游戏甲", "combined", 180);
    assert_eq!(
        preview(&combined, Some(&old), 1).err(),
        Some(PlatformError::invalid("psnLifetimeScopeConflict"))
    );
    let mut same_batch = row(A4, "游戏甲", "ps4", 60);
    let c_item = row("explicit-combined", "游戏甲", "combined", 180);
    for array in ["versions", "lifetime"] {
        same_batch[array].as_array_mut().unwrap().push(c_item[array][0].clone());
    }
    assert_eq!(
        preview(&same_batch, None, 1).err(),
        Some(PlatformError::invalid("psnLifetimeScopeConflict"))
    );
}
