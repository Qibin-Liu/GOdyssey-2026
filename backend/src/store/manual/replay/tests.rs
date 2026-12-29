use super::*;
use crate::store::{
    ProfileStore,
    manual::{Action, ArchiveSlot, ManualArchive, ManualRequest},
    platform::{
        PlatformInput, StagedImport, commit_staged, parse_platform_input, preview_import_with_profile,
    },
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};

fn now() -> DateTime<Utc> { "2026-12-28T00:00:00Z".parse().unwrap() }

fn archive() -> Value {
    json!({
        "kind": "steamReplayArchive", "subject": "76561199000000001",
        "titles": [{"appId": 501, "title": "合成黎明", "source": "page"}],
        "reports": [
            {"year": 2025, "cutoffDate": "2025-12-14", "played": 2, "folded": true,
             "cards": [{"month":"2025-12", "appId":501, "labels":["首次运行时间：2024","<1%"]}]},
            {"year": 2026, "cutoffDate": "2026-12-14", "folded": false,
             "cards": [{"month":"2026-01", "appId":501, "labels":["0%"]},
                       {"month":"2026-02", "appId":502, "labels":["游戏测试","2%"]}]}
        ]
    })
}

fn stage(store: &mut ManualStore, profile: &ProfileStore, data: &Value) -> Result<StagedImport> {
    let snapshot = profile.latest()?;
    preview_import_with_profile(
        &parse_platform_input(data)?, snapshot.as_ref(), Some(store), Some(profile), now(), None,
    )
}

fn apply(store: &mut ManualStore, profile: &mut ProfileStore, staged: &StagedImport) -> Result<()> {
    commit_staged(
        profile, Some(store), staged, &staged.preview.preview_token, staged.manual_version(), now(),
    ).map(|_| ())
}

fn add_manual(store: &mut ManualStore, title: &str, date: &str) {
    let v = store.list(None).unwrap().version;
    store.apply(ManualRequest {
        action: Action::Create, request_id: format!("edit-{date}"), expected_version: v,
        id: None, confirm: None,
        entry: Some(Input {
            title: title.into(), device: "合成设备".into(), source: "个人笔记".into(),
            minutes: Some(0), precision: Precision::Month, date: Some(date.into()), days: None,
            note: Some("原始备注".into()), status: None, work_id: None,
        }),
    }, None).unwrap();
}

fn status(stage: &StagedImport) -> Vec<&'static str> {
    stage.preview.replay.as_ref().unwrap().rows.iter().map(|r| r.status).collect()
}

#[test]
fn archive_preview_commit_repeat_account_reopen_and_restore() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    add_manual(&mut store, "合成旧作", "2025-03");
    let before = store.list(None).unwrap();
    let mut data = archive();
    let mut full = data["reports"][0].clone();
    full["folded"] = false.into();
    data["reports"].as_array_mut().unwrap().push(full);
    let plan = stage(&mut store, &profile, &data).unwrap();
    assert_eq!(status(&plan), ["new", "new", "unresolved"]);
    assert_eq!(plan.preview.summary.new_games, 1);
    assert_eq!(plan.preview.summary.updated_games, 0);
    assert_eq!(plan.preview.summary.total_source_games, 2);
    let details = plan.preview.replay.as_ref().unwrap();
    assert_eq!(details.repeated, 1);
    assert!(!details.years[0].folded);
    assert!(!serde_json::to_string(&plan.preview).unwrap().contains("76561199000000001"));
    assert_eq!(store.list(None).unwrap().version, before.version);
    assert_eq!(commit_staged(&mut profile, Some(&mut store), &plan, "bad", None, now()).err(),
        Some(PlatformError::StalePreview));
    apply(&mut store, &mut profile, &plan).unwrap();
    assert!(profile.latest().unwrap().is_none());
    let after = store.list(None).unwrap();
    assert_eq!(after.entries.len(), 3);
    assert!(after.entries[0].input == before.entries[0].input);
    assert_eq!(after.entries[1].input.work_id, after.entries[2].input.work_id);
    assert!(!after.can_undo);
    for e in &after.entries[1..] {
        assert_eq!(e.input.minutes, None);
        assert_eq!(e.input.precision, Precision::Month);
        assert_eq!(e.input.days, None);
        assert_eq!(e.counting, Counting::Include);
        let note = e.input.note.as_ref().unwrap();
        assert!(note.starts_with("Steam AppID 501\n"));
        assert!(!note.contains("76561199000000001"));
    }
    assert!(after.entries[1].input.note.as_ref().unwrap().contains("<1%"));
    assert_eq!(apply(&mut store, &mut profile, &plan), Err(PlatformError::VersionConflict));
    drop(store);
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let repeat = stage(&mut store, &profile, &data).unwrap();
    assert_eq!(status(&repeat), ["duplicate", "duplicate", "unresolved"]);
    assert!(repeat.preview.summary.unchanged);
    apply(&mut store, &mut profile, &repeat).unwrap();
    assert_eq!(store.list(None).unwrap().version, after.version);
    data["subject"] = "76561199000000002".into();
    assert_eq!(stage(&mut store, &profile, &data).err(), Some(PlatformError::AccountMismatch));
    let backups = store.backup_status().unwrap();
    let prior = backups.points.iter().find(|s| s.entries == 1).unwrap();
    assert!(matches!(prior.slot, ArchiveSlot::AutoA | ArchiveSlot::AutoB));
    assert!(backups.points.iter().any(|s| s.entries == 3));
    drop(store);
    ManualArchive::new(dir.path(), "local").unwrap().restore(prior.slot, &backups.version).unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let restored = store.list(None).unwrap();
    assert_eq!(restored.entries.len(), 1);
    assert!(restored.entries[0].input == before.entries[0].input);
    assert_eq!(apply(&mut store, &mut profile, &repeat), Err(PlatformError::VersionConflict));
}

#[test]
fn archive_failed_second_insert_rolls_back_first_receipt_format_and_version() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let plan = stage(&mut store, &profile, &archive()).unwrap();
    let before = store.list(None).unwrap();
    store.db.execute_batch("CREATE TEMP TRIGGER stop_second BEFORE INSERT ON entries
        WHEN NEW.position=2 BEGIN SELECT RAISE(ABORT, 'synthetic'); END;").unwrap();
    assert_eq!(apply(&mut store, &mut profile, &plan), Err(PlatformError::Unavailable));
    assert_eq!(store.list(None).unwrap().version, before.version);
    assert_eq!(db::format(&store.db).unwrap(), db::V1);
    assert_eq!(store.db.query_row("SELECT COUNT(*) FROM receipts", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    store.db.execute_batch("DROP TRIGGER stop_second").unwrap();
    apply(&mut store, &mut profile, &plan).unwrap();
    assert_eq!(store.list(None).unwrap().entries.len(), 2);
    assert!(store.backup_status().unwrap().points.iter().any(|s| s.entries == 0));
}

#[test]
fn archive_conflicting_reports_and_older_manual_footprints_do_not_get_overwritten() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let stale = stage(&mut store, &profile, &archive()).unwrap();
    add_manual(&mut store, "合成黎明", "2026-01");
    assert_eq!(apply(&mut store, &mut profile, &stale), Err(PlatformError::VersionConflict));
    let mut data = archive();
    let overlap = stage(&mut store, &profile, &data).unwrap();
    assert_eq!(status(&overlap), ["new", "overlap", "unresolved"]);
    apply(&mut store, &mut profile, &overlap).unwrap();
    data["reports"][0]["cards"][0]["labels"] = json!(["4%"]);
    let previous = stage(&mut store, &profile, &data).unwrap();
    assert_eq!(status(&previous), ["conflict", "overlap", "unresolved"]);
    data["reports"][1]["cards"].as_array_mut().unwrap().push(
        json!({"month":"2026-01", "appId":501, "labels":["3%"]})
    );
    let conflict = stage(&mut store, &profile, &data).unwrap();
    assert_eq!(status(&conflict), ["conflict", "conflict", "unresolved"]);
    let before = store.list(None).unwrap();
    apply(&mut store, &mut profile, &conflict).unwrap();
    assert_eq!(store.list(None).unwrap().version, before.version);
    assert_eq!(before.entries[0].input.minutes, Some(0));
}

#[test]
fn archive_uses_existing_work_and_never_rewrites_platform_time() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let official = json!({
        "kind":"steamOfficial","subject":"76561199000000001",
        "scope":{"mode":"fullLibrary","includeAchievements":false},
        "ownedJson":json!({"response":{"game_count":1,"games":[
            {"appid":501,"name":"合成原库名称","playtime_forever":90}
        ]}}).to_string()
    });
    let live = stage(&mut store, &profile, &official).unwrap();
    apply(&mut store, &mut profile, &live).unwrap();
    let before = profile.latest().unwrap().unwrap();
    let work = store.list(Some(&before)).unwrap().works.remove(0).id;
    let staged = stage(&mut store, &profile, &archive()).unwrap();
    let row = &staged.preview.replay.as_ref().unwrap().rows[0];
    assert_eq!(row.name_from, Some("library"));
    assert_eq!(staged.preview.summary.updated_games, 1);
    assert_eq!(row.title.as_deref(), Some("合成原库名称"));
    apply(&mut store, &mut profile, &staged).unwrap();
    let after = profile.latest().unwrap().unwrap();
    assert_eq!(before.view().sources[0].games, after.view().sources[0].games);
    assert_eq!(store.list(Some(&after)).unwrap().entries[0].input.work_id.as_ref(), Some(&work));
    let mut wrong = archive();
    wrong["subject"] = "76561199000000003".into();
    assert_eq!(stage(&mut store, &profile, &wrong).err(), Some(PlatformError::AccountMismatch));
}

#[test]
fn archive_rejects_untrusted_fields_and_unknown_evidence() {
    let dir = tempfile::tempdir().unwrap();
    let profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    for (key, value) in [
        ("labels", json!(["https://example.invalid/secret"])),
        ("labels", json!(["-1%"])), ("labels", json!(["100.01%"])), ("labels", json!(["首次运行时间：2024"])),
        ("labels", json!(["7%", "8%"])), ("month", json!("2026-12")), ("month", json!("2025-13")),
        ("appId", json!(0)), ("seconds", json!(3600)), ("cookie", json!("marker")),
    ] {
        let mut data = archive();
        data["reports"][0]["cards"][0][key] = value;
        assert!(stage(&mut store, &profile, &data).is_err(), "{}", key);
    }
    for (key, value) in [("catalog", json!({"501":"spoofed"})), ("subject", json!("0"))] {
        let mut data = archive();
        data[key] = value;
        assert!(stage(&mut store, &profile, &data).is_err());
    }
    let mut data = archive();
    data["useCatalog"] = true.into();
    let mut payload = parse_platform_input(&data).unwrap();
    let PlatformInput::SteamReplayArchive(input) = &mut payload else { panic!() };
    input.catalog = Some(BTreeMap::from([(502, "合成目录".into())]));
    let wrapped = preview_import_with_profile(
        &payload, None, Some(&mut store), Some(&profile), now(), None,
    ).unwrap();
    assert_eq!(status(&wrapped), ["new","new","new"]);
    assert!(store.list(None).unwrap().entries.is_empty());
}
