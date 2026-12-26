use super::*;
use crate::Mode;
use chrono::{DateTime, Utc};
use crate::store::{
    BackupState, StoreError,
    platform::{
        PlatformPreview, StagedImport, commit_staged, parse_platform_input, preview_import,
        preview_import_with_profile, snapshot_digest,
    },
};
use serde_json::{Value, json};
use std::fs;
use tempfile::tempdir;

const PSN: &str = "psn-local-1";
const FORMAT: &str = "godyssey.psn.wrap-up.v1";

fn clock(step: i64) -> DateTime<Utc> {
    "2026-12-26T04:00:00Z".parse::<DateTime<Utc>>().unwrap() + chrono::Duration::minutes(step)
}

fn card(year: u16, revision: u64, viewed: &str, hours: &str) -> Value {
    json!({
        "year": year, "revision": revision, "viewedOn": viewed,
        "duration": { "value": hours, "unit": "hours" }
    })
}

fn annual(values: Vec<Value>) -> PlatformInput {
    parse_platform_input(&json!({ "kind": "psnWrapUp", "annual": values })).unwrap()
}

fn game(minutes: u32) -> PlatformInput {
    parse_platform_input(&json!({
        "kind": "psnWrapUp",
        "versions": [{"id":"toy-ps5","edition":"ps5","title":"合成港湾"}],
        "lifetime": [{
            "version":"toy-ps5", "viewedOn":"2026-12-24",
            "duration":{"value":minutes.to_string(),"unit":"minutes"}
        }]
    })).unwrap()
}

fn stage(profile: &ProfileStore, payload: &PlatformInput, step: i64)
    -> Result<StagedImport, PlatformError>
{
    let before = profile.latest()?;
    preview_import_with_profile(payload, before.as_ref(), None, Some(profile), clock(step), None)
}

fn apply(profile: &mut ProfileStore, payload: &PlatformInput, step: i64) -> PlatformPreview {
    let staged = stage(profile, payload, step).unwrap();
    commit_staged(
        profile, None, &staged, &staged.preview.preview_token, None, clock(step),
    ).unwrap();
    staged.preview
}

#[test]
fn standalone_totals_require_confirmation_and_never_become_snapshot_statistics() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let mut value = card(2026, 1, "2026-12-13", "80.00");
    value["frequentTitles"] = json!(["年卡私有合成标题"]);
    value["trophyMilestones"] = json!([{"kind":"all","count":77}]);
    let input = annual(vec![value.clone(), value]);
    let proposed = stage(&profile, &input, 1).unwrap();
    assert!(psn_cards(&profile, PSN).unwrap().is_empty());
    assert_eq!(profile.revisions().unwrap().committed, 0);
    assert_eq!(
        commit_staged(&mut profile, None, &proposed, "wrong", None, clock(1)).err(),
        Some(PlatformError::StalePreview),
    );
    assert!(profile.cursor(PSN).unwrap().is_none());
    let staged = apply(&mut profile, &input, 2);
    assert!(!staged.summary.unchanged);
    assert_eq!(staged.summary.new_games, 0);
    assert_eq!(staged.summary.lifetime_games, 0);
    assert_eq!(staged.summary.dated_unlocks + staged.summary.undated_unlocks, 0);
    assert_eq!(staged.summary.period_play_rows + staged.summary.time_shares, 0);
    let view = profile.latest().unwrap().unwrap();
    assert_eq!(view.view().sources.len(), 1);
    assert_eq!(view.view().sources[0].id, PSN);
    assert!(view.view().sources[0].games.is_empty());
    assert!(view.view().windows.is_empty());
    let public = fs::read_to_string(profile.directory.join("library_snapshot.json")).unwrap();
    for hidden in ["80.00", "wrap-up", "frequentTitles", "年卡私有合成标题", "trophyMilestones", FORMAT] {
        assert!(!public.contains(hidden));
    }
    let revision = profile.revisions().unwrap();
    assert!(apply(&mut profile, &input, 3).summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), revision);
    drop(profile);
    let reopened = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let saved = psn_cards(&reopened, PSN).unwrap();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].duration.as_ref().unwrap().value, "80.00");
    assert_eq!(saved[0].trophy_milestones.as_ref().unwrap()[0].count, 77);
}

#[test]
fn latest_revision_is_stable_when_older_cards_arrive_later_or_repeat() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let latest = card(2026, 3, "2026-12-23", "42.50");
    let early = card(2026, 1, "2026-12-10", "20.00");
    let middle = card(2026, 2, "2026-12-14", "40.2");
    let older = card(2025, 9, "2025-12-23", "0");
    apply(&mut profile, &annual(vec![latest.clone()]), 1);
    let report = apply(&mut profile, &annual(vec![early.clone(), older, middle.clone()]), 2);
    assert!(report.notes.iter().any(|note| note.contains("2026 年以修订 #3")));
    let rev = profile.revisions().unwrap();
    let repeat = apply(&mut profile, &annual(vec![early, latest, middle.clone()]), 3);
    assert!(repeat.summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), rev);
    let saved = psn_cards(&profile, PSN).unwrap();
    let order: Vec<_> = saved.iter().map(|c| (c.year, c.revision)).collect();
    assert_eq!(order, [(2026, 3), (2026, 2), (2026, 1), (2025, 9)]);
    assert_eq!(saved[0].duration.as_ref().unwrap().value, "42.50");
    assert_eq!(saved[3].duration.as_ref().unwrap().value, "0");
    for conflict in [
        card(2026, 2, "2026-12-14", "100"),
        card(2026, 4, "2026-12-22", "51"),
    ] {
        assert_eq!(
            stage(&profile, &annual(vec![conflict]), 4).err(),
            Some(PlatformError::ConflictingHistory),
        );
    }
    assert_eq!(profile.revisions().unwrap(), rev);
    assert_eq!(psn_cards(&profile, PSN).unwrap(), saved);
}

#[test]
fn unknown_cursor_and_wrong_source_never_get_replaced() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let input = annual(vec![card(2026, 1, "2026-12-12", "53.2")]);
    let change = prepare(None, &input, PSN).unwrap().unwrap();
    let patch = change.empty_patch(clock(0), chrono_tz::Asia::Shanghai).unwrap();
    for id in ["psn-local-0", "psn-local-65", "psn-local-01", "steam-local-1", "psn-local-2"] {
        assert!(prepare(None, &input, id).is_err());
    }
    assert!(psn_cards(&profile, "steam-local-1").is_err());
    let mut refresh = profile.begin(clock(0)).unwrap();
    let opaque = b"synthetic-unrecognized-v2";
    refresh.accept(&patch, PSN, Some(opaque)).unwrap();
    profile.commit(refresh).unwrap();
    profile.load().unwrap();
    let before = profile.revisions().unwrap();
    assert_eq!(stage(&profile, &input, 1).err(), Some(PlatformError::Unavailable));
    assert_eq!(stage(&profile, &game(10), 1).err(), Some(PlatformError::Unavailable));
    assert_eq!(psn_cards(&profile, PSN), Err(PlatformError::Unavailable));
    assert_eq!(profile.revisions().unwrap(), before);
    assert_eq!(profile.cursor(PSN).unwrap().as_deref(), Some(&opaque[..]));
}

#[test]
fn strict_limits_reject_unreviewable_cards_and_keep_zero_only_milestones() {
    let mut zero = card(2026, 1, "2026-12-12", "0");
    zero.as_object_mut().unwrap().remove("duration");
    zero["trophyMilestones"] = json!([{"kind":"platinum","count":0}]);
    let valid = prepare(None, &annual(vec![zero.clone()]), PSN).unwrap().unwrap();
    let cards = decoded(PSN, &valid.cursor).unwrap();
    assert_eq!(cards[0].trophy_milestones.as_ref().unwrap()[0].count, 0);
    assert!(decoded("psn-local-2", &valid.cursor).is_err());
    let mut untrusted: Value = serde_json::from_slice(&valid.cursor).unwrap();
    untrusted["cards"][0]["extra"] = json!("ignored?");
    assert!(decoded(PSN, &serde_json::to_vec(&untrusted).unwrap()).is_err());
    for (field, invalid) in [
        ("year", json!(2031)),
        ("revision", json!(0)),
        ("revision", json!(MAX_SAFE_INTEGER + 1)),
        ("viewedOn", json!("2025-12-12")),
        ("source", json!("transaction")),
        ("coverage", json!("complete")),
        ("frequentTitles", json!(["x\ny"])),
        ("frequentTitles", json!(["x".repeat(201)])),
        ("frequentTitles", json!(vec!["toy"; MAX_TITLES + 1])),
        ("duration", json!({"unit":"seconds","value":"1"})),
        ("duration", json!({"unit":"hours","value":"1e9"})),
        ("trophyMilestones", json!([{"kind":"other","count":1}])),
        ("trophyMilestones", json!([{"kind":"all","count":MAX_SAFE_INTEGER + 1}])),
        ("trophyMilestones", json!([{"kind":"all","count":0},{"kind":"all","count":1}])),
    ] {
        let mut value = zero.clone();
        value[field] = invalid;
        assert!(prepare(None, &annual(vec![value]), PSN).is_err(), "{field}");
    }
    let too_many = annual(vec![zero; MAX_CARDS + 1]);
    assert_eq!(prepare(None, &too_many, PSN).err(), Some(PlatformError::invalid("annualLimit")));
    let too_large: Vec<_> = (1..=MAX_CARDS as u64).map(|revision| {
        let mut value = card(2026, revision, "2026-12-12", "1");
        value["frequentTitles"] = json!(vec!["册".repeat(200); 6]);
        value
    }).collect();
    assert_eq!(
        prepare(None, &annual(too_large), PSN).err(),
        Some(PlatformError::invalid("annualLimit")),
    );
}

#[test]
fn wrapup_gameplay_and_later_game_only_updates_keep_the_private_archive_and_isolate_slots() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let mut combined = game(30);
    let PlatformInput::PsnWrapUp(wrap) = &mut combined else { unreachable!() };
    wrap.annual = vec![serde_json::from_value(card(2026, 1, "2026-12-12", "24.40")).unwrap()];
    let initial = apply(&mut profile, &combined, 1);
    assert_eq!(initial.summary.new_games, 1);
    let cursor = profile.cursor(PSN).unwrap().unwrap();
    let revision = profile.revisions().unwrap();
    assert!(apply(&mut profile, &combined, 2).summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), revision);
    let history = parse_platform_input(&json!({
        "kind":"psnGameplay",
        "rows":[{"title":"合成风暴","playedAt":"2026-09-01","durationSeconds":1200}]
    })).unwrap();
    apply(&mut profile, &history, 2);
    assert_eq!(profile.cursor(PSN).unwrap().unwrap(), cursor);
    apply(&mut profile, &game(50), 3);
    assert_eq!(profile.cursor(PSN).unwrap().unwrap(), cursor);
    let prior = profile.latest().unwrap().unwrap();
    let games = prior.view().sources[0].games.clone();
    assert_eq!(games.len(), 2);
    let next = annual(vec![card(2026, 2, "2026-12-16", "37")]);
    let receipt = apply(&mut profile, &next, 4);
    assert!(!receipt.summary.unchanged);
    assert_eq!(receipt.summary.updated_games, 0);
    let after = profile.latest().unwrap().unwrap();
    assert_eq!(after.view().sources.len(), 1);
    assert_eq!(after.view().sources[0].games, games);
    assert_eq!(after.view().windows, prior.view().windows);
    let second_slot = parse_platform_input(&json!({
        "kind":"psnWrapUp", "slot":2, "annual":[card(2026,1,"2026-12-16","4.0")]
    })).unwrap();
    apply(&mut profile, &second_slot, 5);
    assert_eq!(psn_cards(&profile, PSN).unwrap().len(), 2);
    let other = psn_cards(&profile, "psn-local-2").unwrap();
    assert_eq!(other.len(), 1);
    assert_eq!(other[0].duration.as_ref().unwrap().value, "4.0");
}

#[test]
fn identical_public_baselines_do_not_allow_crossing_private_versions_or_legacy_overwrites() {
    let temp = tempdir().unwrap();
    let mut left = ProfileStore::open(temp.path(), "synthetic-a").unwrap();
    let mut right = ProfileStore::open(temp.path(), "synthetic-b").unwrap();
    let a = annual(vec![card(2026, 1, "2026-12-15", "30")]);
    let b = annual(vec![card(2026, 1, "2026-12-15", "45")]);
    apply(&mut left, &a, 0);
    apply(&mut right, &b, 0);
    let before = right.revisions().unwrap();
    let snapshot = right.latest().unwrap();
    assert_eq!(
        snapshot_digest(left.latest().unwrap().as_ref()).unwrap(),
        snapshot_digest(snapshot.as_ref()).unwrap()
    );
    let next = annual(vec![card(2026, 2, "2026-12-20", "47")]);
    let candidate = stage(&left, &next, 1).unwrap();
    let legacy = preview_import(&next, snapshot.as_ref(), None, clock(1), None).unwrap();
    let legacy_game = preview_import(&game(90), snapshot.as_ref(), None, clock(1), None).unwrap();
    for entry in [candidate, legacy, legacy_game] {
        assert_eq!(
            commit_staged(&mut right, None, &entry, &entry.preview.preview_token, None, clock(1)).err(),
            Some(PlatformError::StalePreview)
        );
        assert_eq!(right.revisions().unwrap(), before);
    }
    let older = psn_cards(&right, PSN).unwrap();
    assert_eq!(older[0].duration.as_ref().unwrap().value, "45");
    let accepted = apply(&mut right, &next, 2);
    assert!(!accepted.summary.unchanged);
    assert_eq!(psn_cards(&right, PSN).unwrap().len(), 2);
}

#[test]
fn unconfirmed_sqlite_cursor_is_hidden_until_its_matching_publication() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    apply(&mut profile, &annual(vec![card(2026, 1, "2026-12-10", "5")]), 0);
    let next = annual(vec![card(2026, 2, "2026-12-18", "6.0")]);
    let change = prepare(Some(&profile), &next, PSN).unwrap().unwrap();
    let patch = change.empty_patch(clock(1), chrono_tz::Asia::Shanghai).unwrap();
    let mut refresh = profile.begin(clock(1)).unwrap();
    refresh.accept(&patch, PSN, Some(&change.cursor)).unwrap();
    profile.commit(refresh).unwrap();
    assert_eq!(psn_cards(&profile, PSN), Err(PlatformError::Unavailable));
    assert_eq!(prepare(Some(&profile), &next, PSN).err(), Some(PlatformError::Unavailable));
    let pending = profile.revisions().unwrap();
    assert!(pending.committed > pending.published);
    // 仅在本测试的临时 SQLite 事务中模拟发布序号意外损坏，不能用相等序号绕过发布校验。
    {
        let tx = profile.db.unchecked_transaction().unwrap();
        tx.execute("UPDATE profile SET published = revision", []).unwrap();
        assert!(profile.cursor(PSN).unwrap().is_some());
        assert_eq!(psn_cards(&profile, PSN), Err(PlatformError::Unavailable));
        tx.rollback().unwrap();
    }
    profile.load().unwrap();
    assert_eq!(psn_cards(&profile, PSN).unwrap()[0].revision, 2);
}

#[test]
fn confirmed_recovery_copy_restores_private_cards_and_public_games_together() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let rows = annual(vec![
        card(2026, 1, "2026-12-12", "4.00"),
        card(2026, 2, "2026-12-19", "6.50"),
        card(2025, 2, "2025-12-25", "10"),
    ]);
    apply(&mut profile, &rows, 0);
    apply(&mut profile, &game(21), 1);
    let cards = psn_cards(&profile, PSN).unwrap();
    let digest = snapshot_digest(profile.latest().unwrap().as_ref()).unwrap();
    let revision = profile.revisions().unwrap();
    assert_eq!(profile.backup_state(), BackupState::Current);
    let primary = profile.directory.join("library.sqlite3");
    assert!(primary.starts_with(temp.path()));
    drop(profile);
    // 只移动本测试刚刚创建的合成主库，模拟主库丢失，保留原文件供检查。
    fs::rename(&primary, temp.path().join("synthetic-detached.sqlite3")).unwrap();
    let mut recovery = ProfileStore::open(temp.path(), "synthetic").unwrap();
    assert_eq!(recovery.backup_state(), BackupState::ReadOnly);
    assert_eq!(recovery.load().unwrap().pending_error, Some(StoreError::ReadOnlyRecovery));
    assert_eq!(psn_cards(&recovery, PSN).unwrap(), cards);
    assert_eq!(recovery.begin(clock(2)).err(), Some(StoreError::ReadOnlyRecovery));
    recovery.restore_primary().unwrap();
    assert_eq!(recovery.backup_state(), BackupState::Current);
    drop(recovery);
    let restored = ProfileStore::open(temp.path(), "synthetic").unwrap();
    assert_eq!(restored.revisions().unwrap(), revision);
    assert_eq!(psn_cards(&restored, PSN).unwrap(), cards);
    assert_eq!(snapshot_digest(restored.latest().unwrap().as_ref()).unwrap(), digest);
}

#[test]
fn synthetic_mode_cannot_query_or_stage_a_personal_archive() {
    let temp = tempdir().unwrap();
    let demo = ProfileStore::open_at(temp.path(), "demo", Mode::Synthetic, true).unwrap();
    let input = annual(vec![card(2026, 1, "2026-12-12", "5")]);
    assert_eq!(psn_cards(&demo, PSN), Err(PlatformError::Forbidden));
    assert_eq!(prepare(Some(&demo), &input, PSN).err(), Some(PlatformError::Forbidden));
    let mut edited = prepare(None, &input, PSN).unwrap().unwrap();
    assert_eq!(edited.verify(&demo, PSN), Err(PlatformError::Forbidden));
    let personal = ProfileStore::open(temp.path(), "synthetic").unwrap();
    assert_eq!(edited.verify(&personal, "psn-local-2"), Err(PlatformError::StalePreview));
    edited.cursor.push(b' ');
    assert_eq!(edited.verify(&personal, PSN), Err(PlatformError::StalePreview));
    assert_eq!(personal.revisions().unwrap().committed, 0);
}

#[test]
fn legacy_first_import_can_fill_archive_and_overflow_never_evicts_old_revisions() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let revisions = (1..=MAX_CARDS as u64)
        .map(|n| card(2026, n, "2026-12-12", &n.to_string()))
        .collect();
    let input = annual(revisions);
    let first = preview_import(&input, None, None, clock(0), None).unwrap();
    commit_staged(&mut profile, None, &first, &first.preview.preview_token, None, clock(0)).unwrap();
    let before = profile.revisions().unwrap();
    let records = psn_cards(&profile, PSN).unwrap();
    assert_eq!(records.len(), MAX_CARDS);
    assert_eq!(records[0].revision, MAX_CARDS as u64);
    assert_eq!(records.last().unwrap().revision, 1);
    let extra = annual(vec![card(2025, 1, "2025-12-10", "8")]);
    assert_eq!(stage(&profile, &extra, 1).err(), Some(PlatformError::invalid("annualLimit")));
    assert!(apply(&mut profile, &input, 2).summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), before);
    assert_eq!(psn_cards(&profile, PSN).unwrap(), records);
    apply(&mut profile, &game(21), 3);
    assert_eq!(psn_cards(&profile, PSN).unwrap(), records);
}
