use super::*;

// 本地虚构来源，使用 personal 只为了验证档案边界。
fn fixture(properties: Value, shares: Option<Value>) -> CheckedV2 {
    let mut game = json!({"id":"fictional","title":"虚构星野"});
    game.as_object_mut().unwrap().extend(properties.as_object().unwrap().clone());
    let mut source = json!({"id":"test-a","platform":"steam","state":"ok","games":[game]});
    if let Some(shares) = shares {
        source["timeShares"] = shares;
    }
    let data = json!({
        "schemaVersion":2,"mode":"personal","generatedAt":"2026-10-02T11:00:00Z",
        "reportZone":"Asia/Shanghai",
        "windows":{"range":{
            "origin":"user-import","from":"2026-07-31","until":"2026-09-01",
            "zone":"Asia/Shanghai","grain":"range","coverage":"partial"
        }},
        "sources":[source]
    });
    crate::validate_v2(&serde_json::to_vec(&data).unwrap(), Mode::Personal).unwrap()
}

#[test]
fn only_relevant_play_evidence_triggers_review_and_never_supplies_minutes() {
    let (_root, mut store) = setup();
    let saved = save(&mut store, "august", month());
    for (properties, shares, review) in [
        (json!({"unlocks":[{"window":"range","events":[
            {"id":"test-event","kind":"achievement","at":"2026-08-10T12:00:00Z"}
        ]}]}), None, false),
        (json!({"play":[{"window":"range","seconds":0}],"lifetimeSeconds":0}), None, false),
        (json!({"play":[{"window":"range","activeDates":["2026-07-31"]}]}), None, false),
        (json!({"play":[{"window":"range","activeDates":["2026-08-01"]}]}), None, true),
        (json!({"play":[{"window":"range","seconds":120}]}), None, true),
        (json!({"firstPlayedOn":"2026-08-01"}), None, true),
        (json!({"lastPlayedOn":"2026-08-31"}), None, true),
        (json!({"lifetimeSeconds":60}), None, true),
        (json!({}), Some(json!([{
            "window":"range","ofWindow":"range","denominator":"source","fraction":0.23
        }])), false),
        (json!({}), Some(json!([{
            "window":"range","ofWindow":"range","denominator":"source","fraction":0.23,
            "gameId":"fictional"
        }])), true),
    ] {
        let platform = fixture(properties, shares);
        let list = store.list(Some(&platform)).unwrap();
        let record = &list.entries[0];
        assert_eq!(record.input.minutes, Some(135));
        assert_eq!(record.counting == Counting::Review, review);
        assert_eq!(!record.include_lifetime, review);
        assert_eq!(record.conflicts.len(), usize::from(review));
        assert_eq!(record.id, saved.entries[0].id);
    }
    assert_eq!(store.list(None).unwrap().version, saved.version);
}

#[test]
fn restored_footprint_rechecks_current_platform_evidence_and_any_later_fill() {
    let (root, mut store) = setup();
    let mut footprint = month();
    footprint["minutes"] = Value::Null;
    let state = save(&mut store, "footprint", footprint);
    let archive = ManualArchive::new(root.path(), ALIAS).unwrap();
    archive.save(&archive.status().unwrap().version).unwrap();
    store.apply(command(&state, "delete", Action::Delete, Some(0)), None).unwrap();
    drop(store);
    archive.restore(ArchiveSlot::Saved, &archive.status().unwrap().version).unwrap();

    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    for (properties, shares, review) in [
        (json!({"unlocks":[{"window":"range","events":[
            {"id":"synthetic","kind":"achievement","at":"2026-08-10T12:00:00Z"}
        ]}]}), None, false),
        (json!({"play":[{"window":"range","activeDates":["2026-08-01"]}]}), None, true),
        (json!({"play":[{"window":"range","seconds":60}]}), None, true),
        (json!({}), Some(json!([{
            "window":"range","ofWindow":"range","denominator":"source","fraction":0.25,
            "gameId":"fictional"
        }])), true),
    ] {
        let platform = fixture(properties, shares);
        let list = store.list(Some(&platform)).unwrap();
        let record = &list.entries[0];
        assert_eq!(record.id, state.entries[0].id);
        assert_eq!(record.input.minutes, None);
        assert_eq!(record.counting == Counting::Review, review);
        assert_eq!(record.include_lifetime, !review);
        assert_eq!(record.conflicts.len(), usize::from(review));
    }
    let lifetime = fixture(json!({"lifetimeSeconds":7200}), None);
    let restored = store.list(Some(&lifetime)).unwrap();
    assert_eq!(restored.entries[0].counting, Counting::Include);
    let mut fill = command(&restored, "fill-time", Action::Update, Some(0));
    let mut entry = restored.entries[0].input.clone();
    entry.minutes = Some(90);
    fill.entry = Some(entry);
    let ManualError::Overlap { token, .. } = rejected(store.apply(fill.clone(), Some(&lifetime)))
    else { panic!("补时后必须核对平台累计") };
    fill.confirm = Some(Confirmation { token, decision: Decision::Independent });
    let filled = store.apply(fill, Some(&lifetime)).unwrap();
    assert_eq!(filled.entries[0].input.minutes, Some(90));
    let undo = command(&filled, "undo-fill", Action::Undo, None);
    let earlier = store.apply(undo, Some(&lifetime)).unwrap();
    assert_eq!(earlier.entries[0].input.minutes, None);
    assert_eq!(earlier.entries[0].counting, Counting::Include);
}

#[test]
fn platform_ranges_are_half_open_and_rows_keep_their_local_calendar_date() {
    let (_root, mut store) = setup();
    let platform = fixture(json!({"play":[{"window":"range","seconds":600}]}), None);
    for date in ["2026-07-30", "2026-07-31", "2026-08-31", "2026-09-01"] {
        save(&mut store, date, input("day", Some(date), 10));
    }
    let list = store.list(Some(&platform)).unwrap();
    let states: Vec<_> = list.entries.iter().map(|e| (e.input.date.as_deref().unwrap(), e.counting)).collect();
    assert_eq!(states, [
        ("2026-07-30", Counting::Include), ("2026-07-31", Counting::Review),
        ("2026-08-31", Counting::Review), ("2026-09-01", Counting::Include),
    ]);
}

#[test]
fn supplemental_history_reopens_with_overlapping_manual_minutes_held_for_review() {
    use crate::store::HistoryChange;

    let (root, mut manual) = setup();
    let saved = save(&mut manual, "before-history", month());
    let earlier = create(&saved, "stale-after-history", input("month", Some("2026-09"), 20));
    let mut profile = ProfileStore::open(root.path(), ALIAS).unwrap();
    let at = "2026-10-03T00:00:00Z".parse().unwrap();
    let mut trial = profile.begin(at).unwrap();
    let play = fixture(json!({"play":[{"window":"range","seconds":18_000}]}), None);
    assert_eq!(trial.supplement_play(&play, "test-a").unwrap(), HistoryChange::Staged);
    assert_eq!(manual.list(None).unwrap().version, saved.version);
    profile.commit(trial).unwrap();
    let snapshot = profile.load().unwrap().snapshot.unwrap();
    assert_eq!(rejected(manual.apply(earlier, Some(&snapshot))), ManualError::VersionConflict);
    let reviewed = manual.list(Some(&snapshot)).unwrap();
    assert_eq!(reviewed.entries[0].counting, Counting::Review);
    assert!(!reviewed.entries[0].include_lifetime);
    assert_eq!(reviewed.entries[0].input.minutes, Some(135));
    assert_eq!(reviewed.entries[0].id, saved.entries[0].id);
    assert_eq!(reviewed.entries[0].conflicts.len(), 1);
    drop(manual);
    drop(profile);

    let (mut manual, profile) = ManualStore::open_local(root.path(), ALIAS).unwrap();
    let mut profile = profile.unwrap();
    let snapshot = profile.load().unwrap().snapshot.unwrap();
    let mut duplicate = profile.begin(at).unwrap();
    assert_eq!(duplicate.supplement_play(&play, "test-a").unwrap(), HistoryChange::Unchanged);
    let reopened = manual.list(Some(&snapshot)).unwrap();
    assert_eq!(reopened.version, reviewed.version);
    assert_eq!(reopened.entries[0].counting, Counting::Review);
    assert_eq!(reopened.entries[0].input.minutes, Some(135));
}
