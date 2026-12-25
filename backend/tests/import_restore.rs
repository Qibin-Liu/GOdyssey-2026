//! 个人模式仅用于隔离的临时档案。手填与平台记录全部为合成数据。
use chrono::{DateTime, Duration, Utc};
use godyssey_core::{
    CheckedV2, Grain,
    store::{
        ProfileStore,
        manual::{
            Action, ArchiveSlot, Counting, Entry, ManualArchive, ManualList, ManualRequest,
            ManualStore,
        },
        platform::{
            PlatformError, commit_staged, parse_platform_input, preview_import, snapshot_digest,
        },
    },
};
use serde_json::json;
use tempfile::tempdir;

fn assert_pending_review(list: &ManualList, expected: &Entry) {
    assert_eq!(list.entries.len(), 1);
    let actual = &list.entries[0];
    assert_eq!(actual.id, expected.id);
    assert_eq!(json!(actual.input), json!(expected.input));
    assert_eq!(actual.counting, Counting::Review);
    assert!(!actual.include_lifetime);
}

fn assert_cross_year_days(snapshot: &CheckedV2, title: &str, zone: &str) {
    let view = snapshot.view();
    assert_eq!(view.report_zone, zone);
    assert_eq!(view.sources.len(), 1);
    assert_eq!(view.sources[0].games.len(), 1);
    let game = &view.sources[0].games[0];
    assert_eq!(game.title, title);
    assert_eq!(game.lifetime_seconds, None);
    let mut days = Vec::new();
    for play in game.play.iter().flatten() {
        let window = &view.windows[&play.window];
        assert_eq!(window.grain, Grain::Day);
        assert_eq!(window.zone, zone);
        assert_eq!(play.active_dates.as_deref(), Some(std::slice::from_ref(&window.from)));
        days.push((window.from.as_str(), window.until.as_str(), play.seconds));
    }
    days.sort_unstable();
    assert_eq!(
        days,
        [
            ("2025-12-31", "2026-01-01", Some(300)),
            ("2026-01-01", "2026-01-02", Some(600)),
        ]
    );
}

#[test]
fn manual_restore_invalidates_preview_without_duplicating_cross_year_play() {
    let root = tempdir().unwrap();
    let alias = "synthetic";
    let mut profile = ProfileStore::open(root.path(), alias).unwrap();
    let mut manual = ManualStore::open(root.path(), alias).unwrap();
    let archive = ManualArchive::new(root.path(), alias).unwrap();
    let now: DateTime<Utc> = "2026-01-02T04:00:00Z".parse().unwrap();
    let zone = "Asia/Shanghai";
    let title = "合成年界站";

    let create = serde_json::from_value(json!({
        "action": "create", "requestId": "unknown",
        "expectedVersion": manual.list(None).unwrap().version,
        "entry": {
            "title": title, "device": "PS5", "source": "合成手填",
            "precision": "day", "date": "2026-01-01", "minutes": null
        }
    }))
    .unwrap();
    let original = manual.apply(create, None).unwrap();
    let entry = &original.entries[0];
    assert_eq!(entry.input.minutes, None);
    archive.save(&archive.status().unwrap().version).unwrap();

    // 两条 UTC 记录同一天，换到报表时区后分别在跨年午夜的两侧。
    let input = parse_platform_input(&json!({
        "kind": "psnGameplay",
        "rows": [
            {"title": title, "playedAt": "2025-12-31T15:45:00Z", "durationSeconds": 300},
            {"title": title, "playedAt": "2025-12-31T16:05:00Z", "durationSeconds": 600}
        ]
    }))
    .unwrap();
    let initial = profile.revisions().unwrap();
    let pending = preview_import(&input, None, Some(&mut manual), now, Some(zone)).unwrap();
    assert_eq!(pending.preview.summary.manual_overlaps, 1);

    let mut zero = entry.input.clone();
    zero.minutes = Some(0);
    let update = ManualRequest {
        action: Action::Update,
        request_id: "zero".into(),
        expected_version: original.version.clone(),
        id: Some(entry.id.clone()),
        entry: Some(zero),
        confirm: None,
    };
    let edited = manual.apply(update, None).unwrap();
    assert_eq!(edited.entries[0].input.minutes, Some(0));
    drop(manual);
    let restored = archive
        .restore(ArchiveSlot::Saved, &archive.status().unwrap().version)
        .unwrap();
    let mut manual = ManualStore::open(root.path(), alias).unwrap();
    let current = manual.list(None).unwrap();
    assert_eq!(json!(current.entries), json!(original.entries));
    assert_ne!(current.version, original.version);

    // 故意传入恢复后的最新版本，验证旧预览自身绑定的手填版本仍会阻止提交。
    let rejected = commit_staged(
        &mut profile,
        Some(&mut manual),
        &pending,
        &pending.preview.preview_token,
        Some(&current.version),
        now,
    );
    assert_eq!(rejected.err(), Some(PlatformError::VersionConflict));
    assert_eq!(profile.revisions().unwrap(), initial);
    assert!(profile.latest().unwrap().is_none());

    let fresh = preview_import(&input, None, Some(&mut manual), now, Some(zone)).unwrap();
    assert_ne!(fresh.preview.preview_token, pending.preview.preview_token);
    assert_eq!(fresh.preview.summary.manual_overlaps, 1);
    let snapshot = commit_staged(
        &mut profile,
        Some(&mut manual),
        &fresh,
        &fresh.preview.preview_token,
        fresh.manual_version(),
        now,
    )
    .unwrap()
    .unwrap();
    let committed = profile.revisions().unwrap();
    assert_eq!(committed.committed, initial.committed + 1);
    assert_eq!(committed.published, initial.published + 1);
    let digest = snapshot_digest(Some(&snapshot)).unwrap();
    assert_cross_year_days(&snapshot, title, zone);
    assert_pending_review(&manual.list(Some(&snapshot)).unwrap(), entry);
    drop(manual);
    drop(profile);

    // 平台导入不能改写手填还原点。用导入前的备份版本回退到明确的零，再重开档案。
    let rollback = archive
        .restore(ArchiveSlot::BeforeRestore, &restored.version)
        .unwrap();
    let (mut manual, profile) = ManualStore::open_local(root.path(), alias).unwrap();
    let mut profile = profile.unwrap();
    let loaded = profile.load().unwrap();
    assert!(loaded.pending_error.is_none());
    let baseline = loaded.snapshot.as_ref();
    assert_eq!(snapshot_digest(baseline).unwrap(), digest);
    assert_eq!(profile.revisions().unwrap(), committed);
    assert_pending_review(&manual.list(baseline).unwrap(), &edited.entries[0]);

    let later = now + Duration::minutes(1);
    let retry = preview_import(&input, baseline, Some(&mut manual), later, None).unwrap();
    assert!(retry.preview.summary.unchanged);
    assert_eq!(retry.preview.summary.manual_overlaps, 1);
    let replay = commit_staged(
        &mut profile,
        Some(&mut manual),
        &retry,
        &retry.preview.preview_token,
        retry.manual_version(),
        later,
    )
    .unwrap();
    assert_eq!(snapshot_digest(replay.as_ref()).unwrap(), digest);
    assert_eq!(profile.revisions().unwrap(), committed);
    assert_eq!(archive.status().unwrap().version, rollback.version);
}
