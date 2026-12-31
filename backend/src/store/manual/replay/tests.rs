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
    assert!(details.years[0].folded_months.is_empty());
    assert_eq!(plan.preview.warnings.len(), 1);
    assert!(plan.preview.warnings[0].contains("0001"));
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
    assert!(repeat.preview.warnings.is_empty());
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
    assert!(plan.preview.warnings.is_empty());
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
    assert!(staged.preview.warnings.is_empty());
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

#[test]
fn folded_months_tracks_per_month_and_clears_only_when_unfolded_covers_ids() {
    let dir = tempfile::tempdir().unwrap();
    let profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();

    // 现象 A：文件 1 仅 3 月甲且折叠；文件 2 仅 4 月甲乙丙丁无折叠 -> 2025-03 仍保持折叠警告。
    let case_a = json!({
        "kind": "steamReplayArchive",
        "subject": "76561199000000001",
        "titles": [
            {"appId": 601, "title": "合成作品甲", "source": "page"},
            {"appId": 602, "title": "合成作品乙", "source": "page"},
            {"appId": 603, "title": "合成作品丙", "source": "page"},
            {"appId": 604, "title": "合成作品丁", "source": "page"}
        ],
        "reports": [
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": true,
                "foldedMonths": ["2025-03"],
                "cards": [{"month": "2025-03", "appId": 601, "labels": ["10%"]}]
            },
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [
                    {"month": "2025-04", "appId": 601, "labels": ["25%"]},
                    {"month": "2025-04", "appId": 602, "labels": ["25%"]},
                    {"month": "2025-04", "appId": 603, "labels": ["25%"]},
                    {"month": "2025-04", "appId": 604, "labels": ["25%"]}
                ]
            }
        ]
    });
    let staged_a = stage(&mut store, &profile, &case_a).unwrap();
    let year_a = &staged_a.preview.replay.as_ref().unwrap().years[0];
    assert!(year_a.folded);
    assert_eq!(year_a.folded_months, vec!["2025-03"]);

    // 兼容未传 foldedMonths 的旧夹具：3 月折叠仍不因 4 月无折叠而被误消除。
    let mut legacy_a = case_a.clone();
    legacy_a["reports"][0].as_object_mut().unwrap().remove("foldedMonths");
    let staged_legacy = stage(&mut store, &profile, &legacy_a).unwrap();
    let year_legacy = &staged_legacy.preview.replay.as_ref().unwrap().years[0];
    assert!(year_legacy.folded);
    assert_eq!(year_legacy.folded_months, vec!["2025-03"]);

    // 文件 2 补存了包含 3 月所有已见作品的完整展开版，折叠警告消除。
    let covered = json!({
        "kind": "steamReplayArchive",
        "subject": "76561199000000001",
        "titles": [
            {"appId": 601, "title": "合成作品甲", "source": "page"},
            {"appId": 602, "title": "合成作品乙", "source": "page"}
        ],
        "reports": [
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": true,
                "foldedMonths": ["2025-03"],
                "cards": [{"month": "2025-03", "appId": 601, "labels": ["10%"]}]
            },
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [
                    {"month": "2025-03", "appId": 601, "labels": ["10%"]},
                    {"month": "2025-03", "appId": 602, "labels": ["20%"]}
                ]
            }
        ]
    });
    let staged_covered = stage(&mut store, &profile, &covered).unwrap();
    let year_covered = &staged_covered.preview.replay.as_ref().unwrap().years[0];
    assert!(!year_covered.folded);
    assert!(year_covered.folded_months.is_empty());
    assert!(!serde_json::to_string(year_covered).unwrap().contains("foldedMonths"));

    // 若未标记折叠的报告在同月卡数少于折叠版，不能视为完整展开覆盖。
    let fewer_unfolded = json!({
        "kind": "steamReplayArchive",
        "subject": "76561199000000001",
        "titles": [
            {"appId": 601, "title": "合成作品甲", "source": "page"},
            {"appId": 602, "title": "合成作品乙", "source": "page"}
        ],
        "reports": [
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": true,
                "foldedMonths": ["2025-05", "2025-03"],
                "cards": [
                    {"month": "2025-03", "appId": 601, "labels": ["10%"]},
                    {"month": "2025-03", "appId": 602, "labels": ["20%"]}
                ]
            },
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [{"month": "2025-03", "appId": 601, "labels": ["10%"]}]
            }
        ]
    });
    let staged_fewer = stage(&mut store, &profile, &fewer_unfolded).unwrap();
    let year_fewer = &staged_fewer.preview.replay.as_ref().unwrap().years[0];
    assert!(year_fewer.folded);
    assert_eq!(year_fewer.folded_months, vec!["2025-03", "2025-05"]);
}

#[test]
fn unfolded_file_must_cover_all_distinct_month_ids_by_itself() {
    let dir = tempfile::tempdir().unwrap();
    let profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let report = |ids: &[u32], folded| json!({
        "year": 2025, "cutoffDate": "2025-12-14", "folded": folded,
        "cards": ids.iter().map(|id| json!({
            "month": "2025-03", "appId": id, "labels": ["5%"]
        })).collect::<Vec<_>>()
    });
    for (fragments, expected) in [
        (vec![vec![601, 601]], true), (vec![vec![603, 604]], true),
        (vec![vec![601], vec![602]], true), (vec![vec![601, 602], vec![603]], true),
        (vec![vec![602, 601, 603]], false),
    ] {
        let mut reports = vec![report(&[601, 602], true)];
        reports.extend(fragments.iter().map(|ids| report(ids, false)));
        for _ in 0..2 {
            let staged = stage(&mut store, &profile, &json!({
                "kind": "steamReplayArchive", "subject": "76561199000000001",
                "titles": [], "reports": reports
            })).unwrap();
            let year = &staged.preview.replay.as_ref().unwrap().years[0];
            assert_eq!(year.folded, expected);
            assert_eq!(year.folded_months, if expected { vec!["2025-03"] } else { vec![] });
            reports.reverse();
        }
    }
}

#[test]
fn repeated_counts_only_identical_non_conflicting_duplicates() {
    // 现象 B：两份同月同 AppID 分别为 1% vs 2% -> repeated == 0，状态 conflict，落库 0。
    let dir_b = tempfile::tempdir().unwrap();
    let mut profile_b = ProfileStore::open(dir_b.path(), "local").unwrap();
    let mut store_b = ManualStore::open(dir_b.path(), "local").unwrap();
    let case_b = json!({
        "kind": "steamReplayArchive",
        "subject": "76561199000000001",
        "titles": [{"appId": 701, "title": "合成星轨", "source": "page"}],
        "reports": [
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [{"month": "2025-06", "appId": 701, "labels": ["1%"]}]
            },
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [{"month": "2025-06", "appId": 701, "labels": ["2%"]}]
            }
        ]
    });
    let staged_b = stage(&mut store_b, &profile_b, &case_b).unwrap();
    assert_eq!(status(&staged_b), ["conflict"]);
    assert_eq!(staged_b.preview.replay.as_ref().unwrap().repeated, 0);
    assert_eq!(staged_b.preview.summary.period_play_rows, 0);
    apply(&mut store_b, &mut profile_b, &staged_b).unwrap();
    assert_eq!(store_b.list(None).unwrap().entries.len(), 0);

    // 混合：三份同月同 AppID 分别为 1%、1%、2% -> 整槽位冲突跳过，repeated == 0，落库 0。
    let mut case_mixed = case_b.clone();
    case_mixed["reports"].as_array_mut().unwrap().insert(
        1,
        json!({
            "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
            "cards": [{"month": "2025-06", "appId": 701, "labels": ["1%"]}]
        }),
    );
    let staged_mixed = stage(&mut store_b, &profile_b, &case_mixed).unwrap();
    assert_eq!(status(&staged_mixed), ["conflict"]);
    assert_eq!(staged_mixed.preview.replay.as_ref().unwrap().repeated, 0);
    apply(&mut store_b, &mut profile_b, &staged_mixed).unwrap();
    assert_eq!(store_b.list(None).unwrap().entries.len(), 0);

    // 对照组 C：两份同月同 AppID 均为 1% -> repeated == 1，状态 new，落库 1。
    let dir_c = tempfile::tempdir().unwrap();
    let mut profile_c = ProfileStore::open(dir_c.path(), "local").unwrap();
    let mut store_c = ManualStore::open(dir_c.path(), "local").unwrap();
    let case_c = json!({
        "kind": "steamReplayArchive",
        "subject": "76561199000000001",
        "titles": [{"appId": 701, "title": "合成星轨", "source": "page"}],
        "reports": [
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [{"month": "2025-06", "appId": 701, "labels": ["1%"]}]
            },
            {
                "year": 2025, "cutoffDate": "2025-12-14", "folded": false,
                "cards": [{"month": "2025-06", "appId": 701, "labels": ["1%"]}]
            }
        ]
    });
    let staged_c = stage(&mut store_c, &profile_c, &case_c).unwrap();
    assert_eq!(status(&staged_c), ["new"]);
    assert_eq!(staged_c.preview.replay.as_ref().unwrap().repeated, 1);
    assert_eq!(staged_c.preview.summary.period_play_rows, 1);
    apply(&mut store_c, &mut profile_c, &staged_c).unwrap();
    assert_eq!(store_c.list(None).unwrap().entries.len(), 1);
}

#[test]
fn archive_rejects_invalid_folded_months() {
    let dir = tempfile::tempdir().unwrap();
    let profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();

    let invalid_cases = [
        // 未折叠却传了 foldedMonths
        (false, "2025-12-14", json!(["2025-12"])),
        // 超过 12 个月
        (
            true,
            "2025-12-31",
            json!([
                "2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06",
                "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2025-01"
            ]),
        ),
        // 同一份报告内重复月份
        (true, "2025-12-14", json!(["2025-03", "2025-03"])),
        // 长度或格式非法
        (true, "2025-12-14", json!(["2025-3"])),
        (true, "2025-12-14", json!(["2025-13"])),
        (true, "2025-12-14", json!(["2025-00"])),
        (true, "2025-12-14", json!(["2025-03-01"])),
        // 跨年不匹配
        (true, "2025-12-14", json!(["2024-12"])),
        // 晚于统计截止日
        (true, "2025-11-15", json!(["2025-12"])),
    ];

    for (folded, cutoff, months) in invalid_cases {
        let data = json!({
            "kind": "steamReplayArchive",
            "subject": "76561199000000001",
            "titles": [{"appId": 501, "title": "合成黎明", "source": "page"}],
            "reports": [{
                "year": 2025,
                "cutoffDate": cutoff,
                "folded": folded,
                "foldedMonths": months,
                "cards": [{"month": "2025-03", "appId": 501, "labels": ["1%"]}]
            }]
        });
        assert_eq!(
            stage(&mut store, &profile, &data).err(),
            Some(PlatformError::invalid("replayArchive")),
            "expected invalid foldedMonths rejection for {months}",
        );
    }
}

fn tracked(store: &mut ManualStore, profile: &mut ProfileStore, input: &Value) -> crate::store::manual::ImportPoint {
    let staged = stage(store, profile, input).unwrap();
    let token = staged.preview.preview_token.as_str();
    crate::store::manual::commit_tracked(
        profile, store, &staged, token, staged.manual_version().unwrap(), now(),
    ).unwrap().unwrap()
}

fn synthetic_library(minutes: u32) -> Value {
    json!({
        "kind":"steamOfficial", "subject":"76561199000000001",
        "scope":{"mode":"singleOwned", "appId":990101},
        "ownedJson":json!({"response":{
            "game_count":1, "games":[{"appid":990101,"name":"Amber Circuit","playtime_forever":minutes}]
        }}).to_string()
    })
}

#[test]
fn tracked_replay_releases_only_the_new_binding_and_restores_prior_manual_undo() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    add_manual(&mut store, "合成旧作", "2025-03");
    let first = store.list(None).unwrap();
    let point = tracked(&mut store, &mut profile, &archive());
    let mut other = archive();
    other["subject"] = "76561199000000002".into();
    assert!(matches!(stage(&mut store, &profile, &other), Err(PlatformError::AccountMismatch)));
    assert!(point.undo(&mut store, &mut profile, "older").is_err());
    assert!(!store.list(None).unwrap().can_undo);
    point.undo(&mut store, &mut profile, point.token()).unwrap();
    assert!(point.undo(&mut store, &mut profile, point.token()).is_err());
    let after = store.list(None).unwrap();
    assert_ne!(after.version, first.version);
    assert_eq!(after.entries.len(), 1);
    assert_eq!(after.entries[0].id, first.entries[0].id);
    assert!(after.can_undo);
    assert!(stage(&mut store, &profile, &other).is_ok());
    let undone = store.apply(ManualRequest {
        action: Action::Undo, request_id: "old-undo-1".into(), expected_version: after.version,
        id: None, confirm: None, entry: None,
    }, None).unwrap();
    assert!(undone.entries.is_empty());
    let _ = tracked(&mut store, &mut profile, &archive());
    let mut second = archive();
    second["reports"][1]["cards"][0]["month"] = "2026-03".into();
    let point = tracked(&mut store, &mut profile, &second);
    point.undo(&mut store, &mut profile, point.token()).unwrap();
    assert!(matches!(stage(&mut store, &profile, &other), Err(PlatformError::AccountMismatch)));
}

#[test]
fn tracked_first_import_can_return_to_blank_and_reopen_without_an_orphan_recovery_copy() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let point = tracked(&mut store, &mut profile, &synthetic_library(0));
    let live = dir.path().join("profiles/p-local/library_snapshot.json");
    let bytes = std::fs::read(&live).unwrap();
    std::fs::write(&live, b"foreign").unwrap();
    assert!(point.undo(&mut store, &mut profile, point.token()).is_err());
    assert_eq!(std::fs::read(&live).unwrap(), b"foreign");
    std::fs::write(&live, &bytes).unwrap();
    point.undo(&mut store, &mut profile, point.token()).unwrap();
    assert!(profile.latest().unwrap().is_none());
    assert!(profile.cursor("steam-local-1").unwrap().is_none());
    assert!(!live.exists());
    assert!(point.undo(&mut store, &mut profile, point.token()).is_err());
    drop((profile, store));
    let (mut store, profile) = ManualStore::open_local(dir.path(), "local").unwrap();
    let mut profile = profile.unwrap();
    assert!(profile.load().unwrap().snapshot.is_none());
    let _ = tracked(&mut store, &mut profile, &synthetic_library(35));
    assert!(profile.latest().unwrap().is_some());
}

#[test]
fn tracked_platform_withdrawal_publishes_a_new_revision_and_refuses_newer_edits() {
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let older = tracked(&mut store, &mut profile, &synthetic_library(0));
    let first = profile.latest().unwrap().unwrap();
    let marker = profile.cursor("steam-local-1").unwrap().unwrap();
    let point = tracked(&mut store, &mut profile, &synthetic_library(22));
    assert!(older.undo(&mut store, &mut profile, older.token()).is_err());
    point.undo(&mut store, &mut profile, point.token()).unwrap();
    assert_eq!(profile.revisions().unwrap().published, 3);
    assert_eq!(profile.cursor("steam-local-1").unwrap().unwrap(), marker);
    drop((profile, store));
    let (mut store, existing) = ManualStore::open_local(dir.path(), "local").unwrap();
    let mut profile = existing.unwrap();
    let loaded = profile.load().unwrap().snapshot.unwrap();
    assert_eq!(loaded.view(), first.view());
    let point = tracked(&mut store, &mut profile, &synthetic_library(46));
    let before = profile.latest().unwrap().unwrap();
    add_manual(&mut store, "后续手填", "2024-03");
    assert!(point.undo(&mut store, &mut profile, point.token()).is_err());
    assert_eq!(profile.latest().unwrap().unwrap().view(), before.view());
    assert_eq!(store.list(Some(&before)).unwrap().entries.len(), 1);
}

#[test]
fn transfer_private_profile_with_platform_manual_replay_notebook_and_verified_points() {
    let dir = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    let (mut store, _) = ManualStore::open_local(dir.path(), "local").unwrap();
    let mut profile = store.attach_profile(dir.path(), "local").unwrap();
    add_manual(&mut store, "合成月光", "2025-02");
    let archive_store = ManualArchive::new(dir.path(), "local").unwrap();
    archive_store.save(&archive_store.status().unwrap().version).unwrap();
    let _ = tracked(&mut store, &mut profile, &archive());
    let _ = tracked(&mut store, &mut profile, &synthetic_library(0));
    let book = store.notebook().unwrap();
    let saved = store.save_notebook(&book.revision, serde_json::from_value(json!({
        "pages":[{"period":"2025-02","text":"山海以南","game":"","completion":"","character":"","regret":""}],
        "links":[["p-aaa","p-bbb"]]
    })).unwrap()).unwrap();
    let live = dir.path().join("profiles/p-local");
    std::fs::write(live.join("unrelated.raw"), b"ignore extra data").unwrap();
    let owner = profile.cursor("steam-local-1").unwrap().unwrap();
    let snapshot = profile.latest().unwrap().unwrap();
    let list = store.list(Some(&snapshot)).unwrap();
    let exported = store.export_transfer(Some(&profile), &list.version).unwrap();
    assert_eq!(exported.entries, list.entries.len());
    assert_eq!(exported.sources, 1);
    assert_eq!((exported.games, exported.pages, exported.links), (1, 1, 1));
    assert!(exported.points >= 2);
    let file = dir.path().join("GOdyssey.transfer");
    let bytes = std::fs::read(&file).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains("ignore extra data"));
    assert!(!String::from_utf8_lossy(&bytes).contains("76561199000000001"));
    assert!(matches!(
        store.export_transfer(Some(&profile), &list.version),
        Err(ManualError::TransferExists)
    ));
    assert!(matches!(ManualStore::inspect_transfer(dir.path(), "local"), Err(ManualError::ProfileExists)));
    assert_eq!(std::fs::read(file).unwrap(), bytes);
    let root = target.path();
    let copy = root.join("GOdyssey.transfer");
    std::fs::write(&copy, &bytes).unwrap();
    assert!(ManualStore::transfer_pending(root, "local").unwrap());
    let preview = ManualStore::inspect_transfer(root, "local").unwrap();
    assert_ne!(exported.version, preview.version);
    assert!(!root.join("profiles").exists());
    assert_eq!(preview.bytes as usize, bytes.len());
    assert!(matches!(ManualStore::receive_transfer(root, "local", &exported.version), Err(ManualError::VersionConflict)));
    assert!(!root.join("profiles/p-local").exists());
    std::fs::write(&copy, &bytes[..bytes.len() - 1]).unwrap();
    assert!(matches!(ManualStore::receive_transfer(root, "local", &preview.version), Err(ManualError::TransferDamaged)));
    assert!(!root.join("profiles/p-local").exists());
    std::fs::write(&copy, &bytes).unwrap();
    ManualStore::receive_transfer(root, "local", &preview.version).unwrap();
    assert!(!ManualStore::transfer_pending(root, "local").unwrap());
    let (mut received, next) = ManualStore::open_local(root, "local").unwrap();
    let mut next = next.unwrap();
    let recovered = next.load().unwrap().snapshot.unwrap();
    assert_eq!(snapshot.view(), recovered.view());
    assert_eq!(next.cursor("steam-local-1").unwrap().unwrap(), owner);
    let after = received.list(Some(&recovered)).unwrap();
    assert_eq!(after.version, list.version);
    assert_eq!(after.entries.len(), list.entries.len());
    assert!(saved.content == received.notebook().unwrap().content);
    let status = received.backup_status().unwrap();
    assert_eq!(status.points.len(), preview.points);
    assert!(status.points.iter().any(|p| p.slot == ArchiveSlot::Saved && p.entries == 1));
    let mut other = archive();
    other["subject"] = "76561199000000002".into();
    assert!(matches!(stage(&mut received, &next, &other), Err(PlatformError::AccountMismatch)));
    assert!(matches!(ManualStore::receive_transfer(root, "local", &preview.version), Err(ManualError::ProfileExists)));
    assert_eq!(received.list(Some(&recovered)).unwrap().version, list.version);
    assert!(std::fs::read(copy).unwrap() == bytes);
}

#[test]
fn transfer_preserves_psn_and_switch_cards_without_inventing_lifetime_or_monthly_hours() {
    use crate::store::platform::{psn_cards, switch_cards};
    let dir = tempfile::tempdir().unwrap();
    let mut profile = ProfileStore::open(dir.path(), "local").unwrap();
    let mut store = ManualStore::open(dir.path(), "local").unwrap();
    let card = json!({"kind":"psnWrapUp","annual":[{"year":2026,"revision":1,"viewedOn":"2026-12-16",
        "duration":{"value":"0","unit":"hours"},"trophyMilestones":[{"kind":"platinum","count":0}]}]});
    let switch = |hours: &str| json!({"kind":"nintendoActivity","titles":[
        {"title":"风的灯台","device":"Switch 2","displayPlaytimeText":hours}
    ]});
    let _ = tracked(&mut store, &mut profile, &card);
    let _ = tracked(&mut store, &mut profile, &switch("至少 5 小时"));
    let update = tracked(&mut store, &mut profile, &switch("至少 10 小时"));
    update.undo(&mut store, &mut profile, update.token()).unwrap();
    let list = store.list(profile.latest().unwrap().as_ref()).unwrap();
    store.export_transfer(Some(&profile), &list.version).unwrap();
    let moved = tempfile::tempdir().unwrap();
    std::fs::copy(dir.path().join("GOdyssey.transfer"), moved.path().join("GOdyssey.transfer")).unwrap();
    let check = ManualStore::inspect_transfer(moved.path(), "local").unwrap();
    assert_eq!(check.sources, 2);
    ManualStore::receive_transfer(moved.path(), "local", &check.version).unwrap();
    let profile = ProfileStore::open(moved.path(), "local").unwrap();
    let psn = psn_cards(&profile, "psn-local-1").unwrap();
    assert_eq!(psn[0].duration.as_ref().unwrap().value, "0");
    let notes = switch_cards(&profile, "nintendo-local-1").unwrap();
    assert_eq!(notes[0].display_playtime_text, "至少 5 小时");
    let latest = profile.latest().unwrap().unwrap();
    assert!(latest.view().sources.iter().flat_map(|s| &s.games).all(|g| g.lifetime_seconds.is_none()
        && g.play.as_ref().is_none_or(|rows| rows.iter().all(|p| p.seconds.is_none()))));
}
