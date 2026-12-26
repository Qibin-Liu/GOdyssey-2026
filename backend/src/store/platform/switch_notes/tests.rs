use super::*;
use crate::Mode;
use crate::store::platform::{
    PlatformPreview, PsnAnnualCard, StagedImport, commit_staged, parse_platform_input, preview_import,
    preview_import_with_profile, psn_cards, snapshot_digest,
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use tempfile::tempdir;

const SWITCH: &str = "nintendo-local-1";

fn clock(n: i64) -> DateTime<Utc> {
    "2026-12-26T04:00:00Z".parse::<DateTime<Utc>>().unwrap() + chrono::Duration::minutes(n)
}

fn row(title: &str, device: &str, text: &str) -> Value {
    json!({ "title": title, "device": device, "displayPlaytimeText": text })
}

fn activity(rows: Vec<Value>) -> PlatformInput {
    parse_platform_input(&json!({ "kind": "nintendoActivity", "titles": rows })).unwrap()
}

fn stage(profile: &ProfileStore, input: &PlatformInput, n: i64) -> Result<StagedImport, PlatformError> {
    let old = profile.latest()?;
    preview_import_with_profile(input, old.as_ref(), None, Some(profile), clock(n), None)
}

fn apply(profile: &mut ProfileStore, input: &PlatformInput, n: i64) -> PlatformPreview {
    let staged = stage(profile, input, n).unwrap();
    commit_staged(profile, None, &staged, &staged.preview.preview_token, None, clock(n)).unwrap();
    staged.preview
}

#[test]
fn old_psn_format_and_digest_survive_the_shared_card_layer() {
    let old = concat!(
        r#"{"format":"godyssey.psn.wrap-up.v1","sourceId":"psn-local-1","cards":["#,
        r#"{"source":"wrap-up","year":2026,"revision":1,"viewedOn":"2026-12-02","coverage":"partial","#,
        r#""duration":{"value":"10.00","unit":"hours","precision":"displayed"},"#,
        r#""frequentTitles":null,"trophyMilestones":null}]}"#,
    ).as_bytes();
    let psn = "psn-local-1";
    let cards: Vec<PsnAnnualCard> = CardKind::Psn.decode(psn, old).unwrap();
    let bytes = CardKind::Psn.encode(psn, cards.clone()).unwrap();
    assert_eq!(bytes, old);
    let previous = CardKind::Psn.change(psn, old.to_vec(), None, Vec::new());
    assert_eq!(
        previous.baseline_digest,
        super::super::hex_sha256(&[b"godyssey.psn.wrap-up.v1", psn.as_bytes(), old])
    );
    assert!(!previous.changed);
    assert_eq!(decoded(SWITCH, old).err(), Some(PlatformError::Unavailable));
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let patch = previous.empty_patch(clock(0), chrono_tz::Asia::Shanghai).unwrap();
    let mut refresh = profile.begin(clock(0)).unwrap();
    refresh.accept(&patch, psn, Some(old)).unwrap();
    profile.commit(refresh).unwrap();
    profile.load().unwrap();
    assert_eq!(psn_cards(&profile, psn).unwrap(), cards);
}

#[test]
fn display_only_needs_confirmation_and_is_absent_from_public_facts_after_reopen() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let input = activity(vec![row("合成纸岛", "Switch 2", "至少 50 小时")]);
    let proposed = stage(&profile, &input, 1).unwrap();
    assert!(switch_cards(&profile, SWITCH).unwrap().is_empty());
    assert_eq!(
        commit_staged(&mut profile, None, &proposed, "wrong", None, clock(1)).err(),
        Some(PlatformError::StalePreview)
    );
    assert_eq!(profile.revisions().unwrap().committed, 0);
    let preview = apply(&mut profile, &input, 1);
    assert!(!preview.summary.unchanged);
    assert_eq!(preview.summary.new_games + preview.summary.updated_games, 0);
    assert_eq!(preview.summary.dated_unlocks + preview.summary.undated_unlocks, 0);
    assert_eq!(preview.summary.lifetime_games + preview.summary.period_play_rows, 0);
    assert_eq!(preview.summary.time_shares, 0);
    assert!(preview.games.is_empty());
    assert!(preview.notes.iter().any(|s| s.contains("至少 50 小时")));
    let revision = profile.revisions().unwrap();
    assert!(apply(&mut profile, &input, 2).summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), revision);
    drop(profile);
    let reopened = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let snapshot = reopened.latest().unwrap().unwrap();
    assert!(snapshot.view().windows.is_empty());
    assert_eq!(snapshot.view().sources.len(), 1);
    let source = &snapshot.view().sources[0];
    assert_eq!(source.id, SWITCH);
    assert!(source.games.is_empty());
    assert!(source.time_shares.is_none() && source.complete_play_windows.is_none());
    let public = std::fs::read_to_string(reopened.directory.join("library_snapshot.json")).unwrap();
    for hidden in ["合成纸岛", "至少 50 小时", "displayPlaytimeText", "godyssey.nintendo."] {
        assert!(!public.contains(hidden));
    }
    let cards = switch_cards(&reopened, SWITCH).unwrap();
    assert_eq!(cards.len(), 1);
    assert_eq!(serde_json::to_value(&cards[0]).unwrap(), row("合成纸岛", "Switch 2", "至少 50 小时"));
}

#[test]
fn only_the_latest_confirmed_text_survives_per_title_device_and_slot() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let mut one = row("合成桥", "Switch", "約 10 時間");
    one["titleId"] = json!("TOY-1");
    let mut alias = one.clone();
    alias["titleId"] = json!("toy-1");
    alias["device"] = json!("Nintendo Switch");
    let mut two = alias.clone();
    two["device"] = json!("Switch 2");
    two["displayPlaytimeText"] = json!("50 hours or more");
    let original = activity(vec![one.clone(), alias, two.clone()]);
    apply(&mut profile, &original, 1);
    let baseline = switch_cards(&profile, SWITCH).unwrap();
    assert_eq!(baseline.len(), 2);
    assert_eq!(baseline[0].title_id.as_deref(), Some("toy-1"));
    let rev = profile.revisions().unwrap();
    assert!(apply(&mut profile, &original, 2).summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), rev);
    let mut update = one.clone();
    update["displayPlaytimeText"] = json!("約 15 時間");
    let clash = activity(vec![one, update.clone()]);
    assert_eq!(stage(&profile, &clash, 3).err(), Some(PlatformError::ConflictingHistory));
    let next = activity(vec![update]);
    let proposal = stage(&profile, &next, 3).unwrap();
    assert!(proposal.preview.notes.iter().any(|s|
        s.contains("替换") && s.contains("約 10 時間") && s.contains("約 15 時間")
    ));
    assert_eq!(switch_cards(&profile, SWITCH).unwrap(), baseline);
    apply(&mut profile, &next, 4);
    let cards = switch_cards(&profile, SWITCH).unwrap();
    assert_eq!(cards.len(), 2);
    assert_eq!(cards[0].display_playtime_text, "約 15 時間");
    assert_eq!(cards[1], baseline[1]);
    let other = parse_platform_input(&json!({
        "kind":"nintendoActivity", "slot":2, "titles":[two]
    })).unwrap();
    apply(&mut profile, &other, 5);
    assert_eq!(switch_cards(&profile, "nintendo-local-2").unwrap(), vec![baseline[1].clone()]);
    assert_eq!(switch_cards(&profile, SWITCH).unwrap(), cards);
}

#[test]
fn only_independent_facts_go_to_games_and_game_only_updates_keep_original_card_bytes() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let mut day = row("合成河", "Switch 2", "至少 5 小时");
    day["activeDates"] = json!(["2026-09-01"]);
    day["daily"] = json!([{"date":"2026-09-02","minutes":15}]);
    let original = activity(vec![
        row("合成桥", "Switch 2", "少於 1 小時"),
        json!({"title":"合成桥","device":"Switch","cumulativeMinutes":30}),
        day,
    ]);
    let receipt = apply(&mut profile, &original, 1);
    assert_eq!(receipt.summary.new_games, 2);
    let private = profile.cursor(SWITCH).unwrap().unwrap();
    assert_eq!(switch_cards(&profile, SWITCH).unwrap().len(), 2);
    let snapshot = profile.latest().unwrap().unwrap();
    let games = &snapshot.view().sources[0].games;
    let bridge = games.iter().find(|g| g.title == "合成桥").unwrap();
    assert_eq!(bridge.device.as_deref(), Some("Switch"));
    assert_eq!(bridge.lifetime_seconds, Some(1800));
    assert!(bridge.play.is_none() && bridge.unlocks.is_none());
    let river = games.iter().find(|g| g.title == "合成河").unwrap();
    let daily = river.play.as_ref().unwrap();
    assert_eq!(daily.len(), 2);
    assert_eq!(daily[0].seconds, None);
    assert_eq!(daily[1].seconds, Some(900));
    assert!(river.lifetime_seconds.is_none() && river.unlocks.is_none());
    let exact = activity(vec![json!({"title":"合成桥","device":"Switch","cumulativeMinutes":40})]);
    apply(&mut profile, &exact, 2);
    assert_eq!(profile.cursor(SWITCH).unwrap().unwrap(), private);
    let prior = profile.latest().unwrap().unwrap();
    let note = activity(vec![row("合成桥", "Switch 2", "至少 50 小时")]);
    apply(&mut profile, &note, 3);
    let latest = profile.latest().unwrap().unwrap();
    assert_eq!(latest.view().sources[0].games, prior.view().sources[0].games);
    assert_eq!(latest.view().windows, prior.view().windows);
}

#[test]
fn explicit_unsplit_text_is_one_private_card_and_never_creates_game_facts() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let text = "５０時間以上プレイ";
    let raw = row("合成岛", "Switch / Switch 2", text);
    let input = activity(vec![raw.clone(), row("合成岛", "switch/switch2", text)]);
    let staged = stage(&profile, &input, 0).unwrap();
    assert!(staged.preview.notes.iter().any(|note|
        note.contains("跨机合计或设备未分列") && note.contains("不与单机读数相加")
    ));
    assert_eq!(staged.preview.notes.iter().filter(|note| note.contains(text)).count(), 1);
    assert!(switch_cards(&profile, SWITCH).unwrap().is_empty());
    let preview = apply(&mut profile, &input, 1);
    assert!(!preview.summary.unchanged);
    assert!(preview.games.is_empty());
    let revision = profile.revisions().unwrap();
    assert!(apply(&mut profile, &input, 2).summary.unchanged);
    assert_eq!(profile.revisions().unwrap(), revision);
    drop(profile);
    let reopened = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let cards = switch_cards(&reopened, SWITCH).unwrap();
    assert_eq!(serde_json::to_value(cards).unwrap(), json!([raw]));
    let snapshot = reopened.latest().unwrap().unwrap();
    let view = snapshot.view();
    assert!(view.windows.is_empty());
    assert_eq!(view.sources.len(), 1);
    let source = &view.sources[0];
    assert!(source.games.is_empty() && source.time_shares.is_none());
    assert!(source.complete_play_windows.is_none());
    let public = std::fs::read_to_string(reopened.directory.join("library_snapshot.json")).unwrap();
    for hidden in ["合成岛", text, "Switch / Switch 2", "displayPlaytimeText"] {
        assert!(!public.contains(hidden));
    }
}

#[test]
fn unsplit_updates_are_independent_of_previously_confirmed_single_device_cards() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let card = |device: &str, text: &str| {
        let mut entry = row("合成车站", device, text);
        entry["titleId"] = json!("toy-3");
        entry
    };
    let units = activity(vec![card("Switch", "至少 5 小时"), card("Switch 2", "少於 1 小時")]);
    apply(&mut profile, &units, 0);
    let originals = switch_cards(&profile, SWITCH).unwrap();
    assert_eq!(originals.len(), 2);
    drop(profile);
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let first = card(UNSPLIT, "至少 5 小时");
    let next = card(UNSPLIT, "至少 10 小时");
    apply(&mut profile, &activity(vec![first.clone()]), 1);
    let prior = profile.cursor(SWITCH).unwrap();
    let conflicting = activity(vec![first, next.clone()]);
    assert_eq!(stage(&profile, &conflicting, 2).err(), Some(PlatformError::ConflictingHistory));
    assert_eq!(profile.cursor(SWITCH).unwrap(), prior);
    let update = activity(vec![next.clone()]);
    let proposal = stage(&profile, &update, 2).unwrap();
    assert!(proposal.preview.notes.iter().any(|note| note.contains(UNSPLIT)
        && note.contains("替换") && note.contains("至少 5 小时") && note.contains("至少 10 小时")));
    assert_eq!(profile.cursor(SWITCH).unwrap(), prior);
    apply(&mut profile, &update, 3);
    let mut stored = switch_cards(&profile, SWITCH).unwrap();
    assert_eq!(stored.len(), 3);
    let pos = stored.iter().position(|c| c.device == UNSPLIT).unwrap();
    assert_eq!(serde_json::to_value(stored.remove(pos)).unwrap(), next);
    assert_eq!(stored, originals);
    assert!(profile.latest().unwrap().unwrap().view().sources[0].games.is_empty());
}

#[test]
fn unsplit_note_does_not_change_precise_session_device_or_contribute_any_minutes() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let exact = json!({
        "title":"合成渡口", "device":"Switch", "cumulativeMinutes":60,
        "daily":[{"date":"2026-09-11","minutes":25}]
    });
    let input = activity(vec![row("合成渡口", UNSPLIT, "至少 55 小时"), exact.clone()]);
    apply(&mut profile, &input, 0);
    let baseline = profile.latest().unwrap().unwrap();
    let source = &baseline.view().sources[0];
    assert_eq!(source.games.len(), 1);
    let game = &source.games[0];
    assert_eq!(game.device.as_deref(), Some("Switch"));
    assert_eq!(game.lifetime_seconds, Some(3600));
    let play = game.play.as_ref().unwrap();
    assert_eq!(play.len(), 1);
    assert_eq!(play[0].seconds, Some(1500));
    assert!(game.unlocks.is_none());
    let next = activity(vec![row("合成渡口", UNSPLIT, "约 60 小时")]);
    apply(&mut profile, &next, 1);
    let changed = profile.latest().unwrap().unwrap();
    assert_eq!(changed.view().sources[0].games, source.games);
    assert_eq!(changed.view().windows, baseline.view().windows);
    let old = profile.cursor(SWITCH).unwrap();
    let mut invalid = exact;
    invalid["daily"][0]["minutes"] = json!(1441);
    assert!(stage(&profile, &activity(vec![row("合成渡口", UNSPLIT, "约 66 小时"), invalid]), 2).is_err());
    assert_eq!(profile.cursor(SWITCH).unwrap(), old);
}

#[test]
fn absent_scope_mixed_totals_and_unrecognized_text_are_explained_and_skipped() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let mut mixed = row("合成屋", "Switch 2", "至少 5 小时");
    mixed["cumulativeMinutes"] = json!(300);
    let mut logs = row("合成塔", "Switch", "少於 1 小時");
    logs["deviceLogs"] = json!([{"hardware":"Switch","reportedCumulativeMinutes":60}]);
    let mut rows = vec![
        mixed, logs, row("合成林", UNSPLIT, "5 小时"),
        json!({"title":"合成谷","device":UNSPLIT,"displayPlaytimeText":"至少 1 小时","cumulativeMinutes":60}),
        json!({"title":"合成崖","displayPlaytimeText":"至少 5 小时"}),
        json!({"title":"合成山","displayPlaytimeText":"至少 3 小时","deviceLogs":[{"hardware":"Switch"}]}),
        row("合成树", "Switch", "5 小时"),
        row("合成叶", "Switch 2", "约 90%"),
    ];
    let skipped = apply(&mut profile, &activity(rows.clone()), 0);
    assert!(skipped.summary.unchanged);
    assert_eq!(skipped.notes.iter().filter(|s| s.contains("未保存约数卡")).count(), rows.len());
    assert!(profile.latest().unwrap().is_none());
    assert!(profile.cursor(SWITCH).unwrap().is_none());
    rows[0]["daily"] = json!([{"date":"2026-09-01","minutes":0}]);
    let mixed = apply(&mut profile, &activity(rows), 1);
    assert_eq!(mixed.summary.new_games, 1);
    assert_eq!(mixed.summary.lifetime_games, 0);
    assert!(profile.cursor(SWITCH).unwrap().is_none());
    let snapshot = profile.latest().unwrap().unwrap();
    let game = &snapshot.view().sources[0].games[0];
    assert_eq!(game.play.as_ref().unwrap()[0].seconds, Some(0));
    assert!(game.play.as_ref().unwrap()[0].active_dates.is_none());
}

#[test]
fn private_versions_and_unrecognized_cursors_cannot_be_overwritten() {
    let temp = tempdir().unwrap();
    let mut a = ProfileStore::open(temp.path(), "synthetic-a").unwrap();
    let mut b = ProfileStore::open(temp.path(), "synthetic-b").unwrap();
    let note = |text| activity(vec![row("合成港", "Switch", text)]);
    apply(&mut a, &note("少于 1 小时"), 0);
    apply(&mut b, &note("至少 5 小时"), 0);
    let snapshot = b.latest().unwrap();
    assert_eq!(
        snapshot_digest(a.latest().unwrap().as_ref()).unwrap(),
        snapshot_digest(snapshot.as_ref()).unwrap(),
    );
    let next = note("至少 10 小时");
    let cross = stage(&a, &next, 1).unwrap();
    let legacy = preview_import(&next, snapshot.as_ref(), None, clock(1), None).unwrap();
    let game = activity(vec![json!({"title":"合成港","device":"Switch","cumulativeMinutes":10})]);
    let no_context = preview_import(&game, snapshot.as_ref(), None, clock(1), None).unwrap();
    let old = b.cursor(SWITCH).unwrap();
    for stale in [cross, legacy, no_context] {
        assert_eq!(
            commit_staged(&mut b, None, &stale, &stale.preview.preview_token, None, clock(1)).err(),
            Some(PlatformError::StalePreview)
        );
        assert_eq!(b.cursor(SWITCH).unwrap(), old);
    }
    let patch = prepare(None, &next, SWITCH).unwrap().unwrap()
        .empty_patch(clock(2), chrono_tz::Asia::Shanghai).unwrap();
    let mut refresh = b.begin(clock(2)).unwrap();
    let unknown = b"synthetic-unknown-archive";
    refresh.accept(&patch, SWITCH, Some(unknown)).unwrap();
    b.commit(refresh).unwrap();
    b.load().unwrap();
    assert_eq!(switch_cards(&b, SWITCH), Err(PlatformError::Unavailable));
    assert_eq!(stage(&b, &next, 3).err(), Some(PlatformError::Unavailable));
    assert_eq!(stage(&b, &game, 3).err(), Some(PlatformError::Unavailable));
    assert_eq!(b.cursor(SWITCH).unwrap().as_deref(), Some(&unknown[..]));
}

#[test]
fn demo_slots_and_tampered_cards_are_rejected() {
    let temp = tempdir().unwrap();
    let demo = ProfileStore::open_at(temp.path(), "demo", Mode::Synthetic, true).unwrap();
    let personal = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let input = activity(vec![row("合成夜", "Switch 2", "至少 10 小时")]);
    assert_eq!(prepare(Some(&demo), &input, SWITCH).err(), Some(PlatformError::Forbidden));
    assert_eq!(switch_cards(&demo, SWITCH), Err(PlatformError::Forbidden));
    for invalid in ["psn-local-1", "nintendo-local-0", "nintendo-local-01", "nintendo-local-65"] {
        assert!(switch_cards(&personal, invalid).is_err());
        assert!(prepare(None, &input, invalid).is_err());
    }
    let mut change = prepare(None, &input, SWITCH).unwrap().unwrap();
    assert!(decoded("nintendo-local-2", &change.cursor).is_err());
    let value: Value = serde_json::from_slice(&change.cursor).unwrap();
    for (key, invalid) in [
        ("extra", json!(true)), ("title", json!("")), ("displayPlaytimeText", json!("1%")),
        ("device", json!("SNES")), ("titleId", json!("a/b")),
    ] {
        let mut forged = value.clone();
        forged["cards"][0][key] = invalid;
        let bytes = serde_json::to_vec(&forged).unwrap();
        assert_eq!(decoded(SWITCH, &bytes).err(), Some(PlatformError::Unavailable));
    }
    change.cursor.push(b' ');
    assert_eq!(change.verify(&personal, SWITCH), Err(PlatformError::StalePreview));
}

#[test]
fn approximation_is_a_bounded_visible_phrase_never_a_free_form_note_or_exact_value() {
    for example in [
        "至少 50 小时", "少於 1 小時", "約30時間", "a few minutes", "1時間未満",
        "Played for 50 hours or more", "片刻", "５０時間以上プレイ", "about 0.5 hr", "5+ hours",
    ] {
        let input = activity(vec![row("合成雨", "Switch", example)]);
        let staged = prepare(None, &input, SWITCH).unwrap().unwrap();
        assert!(staged.changed, "{example}");
        let cards = decoded(SWITCH, &staged.cursor).unwrap();
        assert_eq!(cards.values().next().unwrap().display_playtime_text, example);
    }
    for invalid in [
        "", " ", "50", "50 hours", "小时", "约", "约 10%", "2026-09-01", "2026 年",
        "http://example.invalid/?q=5h+", "1e3 hours or more", "备注：至少 2 小时",
        "至少 5 小时未満", "under 5 hours or more", "5+ hours or less",
    ] {
        assert!(!is_approximation(invalid), "{invalid}");
    }
    for raw in [
        row("合成雨", "Switch", "至少 1 小时\n备注"),
        row("合成雨", "Switch", &format!("至少 {} 小时", "1".repeat(121))),
        row(&"雨".repeat(201), "Switch", "至少 1 小时"),
    ] {
        assert!(prepare(None, &activity(vec![raw]), SWITCH).is_err());
    }
}

#[test]
fn both_card_count_and_total_bytes_are_limited_without_eviction() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let rows: Vec<_> = (0..MAX_CARDS).map(|n| row(&format!("合成{n}"), "Switch", "至少 1 小时"))
        .collect();
    let full = activity(rows);
    apply(&mut profile, &full, 0);
    let old = profile.revisions().unwrap();
    assert!(apply(&mut profile, &full, 1).summary.unchanged);
    let extra = activity(vec![row("另一款合成", "Switch", "至少 1 小时")]);
    assert_eq!(stage(&profile, &extra, 2).err(), Some(PlatformError::invalid("switchNoteLimit")));
    assert_eq!(profile.revisions().unwrap(), old);
    assert_eq!(switch_cards(&profile, SWITCH).unwrap().len(), MAX_CARDS);
    let mut oversized = Vec::new();
    for n in 0..MAX_CARDS {
        let title = format!("{n:03}{}", "🌧".repeat(197));
        let text = format!("至少{}1小时", "　".repeat(100));
        oversized.push(row(&title, "Switch", &text));
    }
    assert_eq!(
        prepare(None, &activity(oversized), SWITCH).err(),
        Some(PlatformError::invalid("switchNoteLimit"))
    );
}

#[test]
fn name_only_and_explicit_ids_cannot_duplicate_a_private_card_on_the_same_hardware() {
    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let a = row("合成海", "Switch", "至少 10 小时");
    let mut b = a.clone();
    b["titleId"] = json!("TEST-B");
    let mut c = a.clone();
    c["titleId"] = json!("TEST-C");
    let first = apply(&mut profile, &activity(vec![b]), 0);
    assert!(first.notes.iter().any(|s| s.contains("TitleID test-b")));
    assert_eq!(
        stage(&profile, &activity(vec![a]), 1).err(),
        Some(PlatformError::invalid("nintendoIdentityConflict")),
    );
    let exact = activity(vec![json!({"title":"合成海","device":"Switch 2","cumulativeMinutes":90})]);
    assert_eq!(
        stage(&profile, &exact, 1).err(),
        Some(PlatformError::invalid("nintendoIdentityConflict")),
    );
    let next = apply(&mut profile, &activity(vec![c]), 2);
    assert!(next.notes.iter().any(|s| s.contains("TitleID test-c")));
    assert_eq!(switch_cards(&profile, SWITCH).unwrap().len(), 2);
    assert!(profile.latest().unwrap().unwrap().view().sources[0].games.is_empty());
}

#[test]
fn unpublished_note_stays_hidden_then_recovers_with_the_confirmed_library() {
    use crate::store::BackupState;

    let temp = tempdir().unwrap();
    let mut profile = ProfileStore::open(temp.path(), "synthetic").unwrap();
    let input = activity(vec![row("合成港口", "Switch", "5 hours or more")]);
    let change = prepare(Some(&profile), &input, SWITCH).unwrap().unwrap();
    let patch = change.empty_patch(clock(0), chrono_tz::Asia::Shanghai).unwrap();
    let mut refresh = profile.begin(clock(0)).unwrap();
    refresh.accept(&patch, SWITCH, Some(&change.cursor)).unwrap();
    profile.commit(refresh).unwrap();
    assert_eq!(switch_cards(&profile, SWITCH), Err(PlatformError::Unavailable));
    profile.load().unwrap();
    assert_eq!(profile.backup_state(), BackupState::Current);
    let cards = switch_cards(&profile, SWITCH).unwrap();
    let primary = profile.directory.join("library.sqlite3");
    assert!(primary.starts_with(temp.path()));
    drop(profile);
    std::fs::rename(primary, temp.path().join("synthetic-detached.sqlite3")).unwrap();
    let mut recovery = ProfileStore::open(temp.path(), "synthetic").unwrap();
    assert_eq!(recovery.backup_state(), BackupState::ReadOnly);
    assert_eq!(switch_cards(&recovery, SWITCH).unwrap(), cards);
    recovery.restore_primary().unwrap();
    drop(recovery);
    let reopened = ProfileStore::open(temp.path(), "synthetic").unwrap();
    assert_eq!(switch_cards(&reopened, SWITCH).unwrap(), cards);
    assert!(reopened.latest().unwrap().unwrap().view().sources[0].games.is_empty());
}
