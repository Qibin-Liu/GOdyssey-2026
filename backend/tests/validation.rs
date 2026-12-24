use godyssey_core::{CheckedV2, Mode, ReadView, Source, build_v2, validate_v2};
use serde_json::{Value, json};

fn minimal() -> Value {
    json!({
        "schemaVersion": 2, "mode": "synthetic",
        "generatedAt": "2026-10-01T00:05:00Z", "reportZone": "Asia/Shanghai",
        "windows": {
            "m": {"from": "2026-03-01", "until": "2026-04-01", "zone": "Asia/Shanghai",
                  "grain": "month", "origin": "synthetic", "coverage": "complete"}
        },
        "sources": [{
            "id": "source", "platform": "steam", "state": "ok",
            "games": [{"id": "g", "title": "合成游戏"}]
        }]
    })
}

fn read(document: &Value) -> Result<CheckedV2, godyssey_core::DataError> {
    validate_v2(&serde_json::to_vec(document).unwrap(), Mode::Synthetic)
}

fn rejects(document: &Value, path: &str) {
    let error = read(document).err().expect("无效快照未被拒绝");
    assert_eq!(error.path, path, "{error}");
}

#[test]
fn constructs_a_minimal_snapshot_in_memory_without_system_time() {
    let view = ReadView {
        mode: Mode::Synthetic,
        report_zone: "UTC".into(),
        windows: Default::default(),
        sources: vec![Source {
            id: "demo".into(),
            platform: "xbox".into(),
            state: "ok".into(),
            last_success_at: None,
            complete_play_windows: None,
            time_shares: None,
            games: vec![],
        }],
    };
    let at = "2026-01-01T00:00:00Z";
    let mut bytes = vec![];
    build_v2(&view, at.parse().unwrap()).unwrap().write_to(&mut bytes).unwrap();
    let output = validate_v2(&bytes, Mode::Synthetic).unwrap();
    assert_eq!(output.view(), &view);
    assert_eq!(output.generated_at(), at);
}

#[test]
fn schema_and_semantic_errors_locate_the_offending_field() {
    for (pointer, value) in [
        ("/schemaVersion", json!(3)),
        ("/reportZone", json!("Moon/Sea")),
        ("/generatedAt", json!("2026-10-01T00:00:00+00:00")),
        ("/sources/0/platform", json!("unsupported")),
        ("/sources/0/games/0/title", json!("")),
        ("/windows/m/zone", json!("Bad/Zone")),
        ("/windows/m/from", json!("2026-02-29")),
        ("/windows/m/until", json!("2026-03-01")),
        ("/windows/m/grain", json!("day")),
        ("/windows/m/grain", json!("year")),
        ("/windows/m/origin", json!("official-api")),
    ] {
        let mut doc = minimal();
        *doc.pointer_mut(pointer).unwrap() = value;
        rejects(&doc, pointer);
    }
    let mut doc = minimal();
    doc["sources"][0]["games"][0]["lifetimeSeconds"] = Value::Null;
    rejects(&doc, "/sources/0/games/0/lifetimeSeconds");
    let mut doc = minimal();
    doc["sources"][0]["games"][0]["debug"] = json!("must-not-leak");
    rejects(&doc, "/sources/0/games/0/debug");
    assert!(!read(&doc).err().unwrap().to_string().contains("must-not-leak"));
    let mut doc = minimal();
    doc["sources"][0]["games"][0].as_object_mut().unwrap().remove("title");
    rejects(&doc, "/sources/0/games/0/title");
    assert!(validate_v2(b"{", Mode::Synthetic).is_err());
}

#[test]
fn caller_mode_and_window_origins_are_both_enforced() {
    let mut doc = minimal();
    assert!(validate_v2(doc.to_string().as_bytes(), Mode::Personal).is_err());
    // 仅用构造的数据模拟个人档案分支。
    doc["mode"] = json!("personal");
    assert!(validate_v2(doc.to_string().as_bytes(), Mode::Personal).is_err());
    doc["windows"]["m"]["origin"] = json!("user-import");
    rejects(&doc, "/mode");
    assert!(validate_v2(doc.to_string().as_bytes(), Mode::Personal).is_ok());
}

#[test]
fn duplicate_fields_and_stable_keys_do_not_overwrite_data() {
    let doc = minimal();
    let raw = doc.to_string();
    let window = doc["windows"]["m"].to_string();
    for ambiguous in [
        raw.replace("\"schemaVersion\":2", "\"schemaVersion\":3,\"schemaVersion\":2"),
        raw.replace("\"m\":", &format!("\"m\":{window},\"m\":")),
        raw.replace("\"id\":\"g\"", "\"id\":\"other\",\"id\":\"g\""),
    ] {
        assert!(validate_v2(ambiguous.as_bytes(), Mode::Synthetic).is_err());
    }
    let mut doc = minimal();
    let source = doc["sources"][0].clone();
    doc["sources"].as_array_mut().unwrap().push(source);
    rejects(&doc, "/sources/1/id");
    doc["sources"][1]["id"] = json!("second");
    assert!(read(&doc).is_ok());
    let games = doc["sources"][0]["games"].as_array_mut().unwrap();
    games.push(games[0].clone());
    rejects(&doc, "/sources/0/games/1/id");
    doc["sources"][0]["games"][1]["id"] = json!("same-title");
    assert_eq!(read(&doc).unwrap().view().sources[0].games.len(), 2);
}

#[test]
fn every_reference_and_coverage_claim_is_checked() {
    let mut doc = minimal();
    doc["sources"][0]["completePlayWindows"] = json!(["missing"]);
    rejects(&doc, "/sources/0/completePlayWindows/0");
    doc["sources"][0]["completePlayWindows"] = json!(["m"]);
    doc["windows"]["m"]["coverage"] = json!("partial");
    rejects(&doc, "/sources/0/completePlayWindows/0");
    doc["windows"]["m"]["coverage"] = json!("complete");
    for (rows, suffix) in [
        (json!([{"window":"missing","seconds":1}]), "0/window"),
        (json!([{"window":"m","activeDates":["2026-03-01"]}]), "0/seconds"),
        (json!([{"window":"m","seconds":1},{"window":"m","seconds":2}]), "1/seconds"),
        (json!([{"window":"m","seconds":-1}]), "0/seconds"),
        (json!([{"window":"m","seconds":9007199254740992_u64}]), "0/seconds"),
        (json!([{"window":"m","seconds":1,"activeDates":["2026-04-01"]}]), "0/activeDates/0"),
        (json!([{"window":"m","seconds":1,"activeDates":["2026-03-02","2026-03-02"]}]), "0/activeDates"),
    ] {
        doc["sources"][0]["games"][0]["play"] = rows;
        rejects(&doc, &format!("/sources/0/games/0/play/{suffix}"));
    }
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"m","activeDates":["2026-03-01"]}, {"window":"m","seconds":1}
    ]);
    assert!(read(&doc).is_ok());
}

#[test]
fn event_keys_are_scoped_to_a_game_and_instants_to_the_source_calendar() {
    let mut doc = minimal();
    doc["sources"][0]["games"][0]["unlocks"] = json!([{
        "window":"missing", "events":[
            {"id":"a","kind":"achievement","at":"2026-03-31T16:00:00Z"},
            {"id":"a","kind":"achievement"}
        ]
    }]);
    rejects(&doc, "/sources/0/games/0/unlocks/0/window");
    doc["sources"][0]["games"][0]["unlocks"][0]["window"] = json!("m");
    rejects(&doc, "/sources/0/games/0/unlocks/0/events/0/at");
    doc["windows"]["m"]["zone"] = json!("UTC");
    rejects(&doc, "/sources/0/games/0/unlocks/0/events/1/id");
    doc["sources"][0]["games"][0]["unlocks"][0]["events"][1]["id"] = json!("b");
    assert!(read(&doc).is_ok());
    doc["sources"][0]["platform"] = json!("nintendo");
    doc["sources"][0]["games"][0]["unlocks"] = json!([]);
    rejects(&doc, "/sources/0/games/0/unlocks");
}

fn roundtrip(doc: &Value) -> CheckedV2 {
    let input = read(doc).unwrap();
    let wire = build_v2(input.view(), input.generated_at().parse().unwrap()).unwrap();
    let mut bytes = Vec::new();
    wire.write_to(&mut bytes).unwrap();
    assert_eq!(&serde_json::from_slice::<Value>(&bytes).unwrap(), doc);
    validate_v2(&bytes, Mode::Synthetic).unwrap()
}

#[test]
fn shares_keep_their_denominator_and_never_create_hours() {
    let mut doc = minimal();
    doc["windows"]["review"] = json!({
        "from":"2026-01-01", "until":"2026-09-16", "zone":"Asia/Shanghai",
        "grain":"range", "origin":"synthetic", "coverage":"complete"
    });
    doc["sources"][0]["timeShares"] = json!([
        {"window":"m","ofWindow":"review","denominator":"source","fraction":0.23}
    ]);
    let published = roundtrip(&doc);
    let source = &published.view().sources[0];
    let share = &source.time_shares.as_ref().unwrap()[0];
    assert_eq!((share.fraction, share.of_window.as_str()), (0.23, "review"));
    assert!(share.game_id.is_none());
    assert!(source.games[0].play.is_none());
    assert!(source.complete_play_windows.is_none());

    for (key, value, path) in [
        ("window", json!("other"), "window"),
        ("ofWindow", json!("other"), "ofWindow"),
        ("gameId", json!("other"), "gameId"),
        ("denominator", json!("game"), "gameId"),
        ("fraction", json!(1.01), "fraction"),
    ] {
        let mut invalid = doc.clone();
        invalid["sources"][0]["timeShares"][0][key] = value;
        rejects(&invalid, &format!("/sources/0/timeShares/0/{path}"));
    }
    doc["sources"][0]["timeShares"][0]["gameId"] = json!("g");
    doc["sources"][0]["timeShares"][0]["denominator"] = json!("game");
    roundtrip(&doc);
    doc["windows"]["review"]["from"] = json!("2026-03-02");
    rejects(&doc, "/sources/0/timeShares/0/ofWindow");
}

#[test]
fn positive_share_alone_cannot_back_a_complete_duration_claim() {
    let mut doc = minimal();
    doc["sources"][0]["completePlayWindows"] = json!(["m"]);
    doc["sources"][0]["timeShares"] = json!([{
        "window":"m", "ofWindow":"m", "denominator":"source", "fraction":1.0
    }]);
    rejects(&doc, "/sources/0/timeShares/0/window");
    doc["sources"][0]["games"][0]["play"] = json!([{"window":"m","seconds":3600}]);
    roundtrip(&doc);

    let source = &mut doc["sources"][0];
    source["games"].as_array_mut().unwrap().push(json!({"id":"other","title":"另一款"}));
    source["timeShares"][0]["gameId"] = json!("other");
    rejects(&doc, "/sources/0/timeShares/0/window");
    doc["sources"][0]["timeShares"][0]["fraction"] = json!(0.0);
    roundtrip(&doc);
}

#[test]
fn source_success_times_cannot_postdate_the_snapshot_even_by_a_fraction() {
    let mut doc = minimal();
    doc["generatedAt"] = json!("2026-10-01T00:05:00.001Z");
    doc["sources"][0]["lastSuccessAt"] = doc["generatedAt"].clone();
    let expected = roundtrip(&doc);
    doc["sources"][0]["lastSuccessAt"] = json!("2026-10-01T00:05:00.001000001Z");
    rejects(&doc, "/sources/0/lastSuccessAt");
    let earlier = "2026-10-01T00:05:00Z".parse().unwrap();
    let error = build_v2(expected.view(), earlier).err().unwrap();
    assert_eq!(error.path, "/sources/0/lastSuccessAt");
}

#[test]
fn positive_game_share_requires_support_when_the_denominator_is_fully_known() {
    let mut doc = minimal();
    doc["windows"]["review"] = json!({
        "from":"2026-01-01", "until":"2026-09-16", "zone":"Asia/Shanghai",
        "grain":"range", "origin":"synthetic", "coverage":"complete"
    });
    let source = &mut doc["sources"][0];
    source["timeShares"] = json!([{
        "window":"m", "ofWindow":"review", "gameId":"g",
        "denominator":"game", "fraction":0.23
    }]);
    source["completePlayWindows"] = json!(["review"]);
    source["games"][0]["play"] = json!([{"window":"review", "seconds":0}]);
    source["games"].as_array_mut().unwrap().push(json!({
        "id":"other", "title":"同来源的另一款", "play":[{"window":"review","seconds":3600}]
    }));
    rejects(&doc, "/sources/0/timeShares/0/ofWindow");
    doc["sources"][0]["timeShares"][0]["denominator"] = json!("source");
    rejects(&doc, "/sources/0/timeShares/0/ofWindow");
    doc["sources"][0]["timeShares"][0].as_object_mut().unwrap().remove("gameId");
    roundtrip(&doc);
    doc["sources"][0]["games"][1]["play"][0]["seconds"] = json!(0);
    rejects(&doc, "/sources/0/timeShares/0/ofWindow");
    doc["sources"][0]["games"] = json!([{"id":"g","title":"合成游戏"}]);
    doc["sources"][0].as_object_mut().unwrap().remove("completePlayWindows");
    roundtrip(&doc);
}

#[test]
fn an_explicit_zero_unlock_batch_cannot_contradict_a_same_window_event() {
    let mut doc = minimal();
    let empty = json!({"window":"m","events":[]});
    let one = json!({"window":"m","events":[{"id":"u","kind":"achievement"}]});
    for rows in [json!([empty, one]), json!([one, empty])] {
        doc["sources"][0]["games"][0]["unlocks"] = rows;
        rejects(&doc, "/sources/0/games/0/unlocks/1/events");
    }
    doc["sources"][0]["games"][0]["unlocks"] = json!([
        one, {"window":"m","events":[{"id":"v","kind":"achievement"}]}
    ]);
    roundtrip(&doc);
}

#[test]
fn lifetime_month_zero_absence_and_unlock_only_stay_distinct() {
    let mut doc = minimal();
    doc["sources"][0]["games"] = json!([
        {"id":"g","title":"合成游戏","lifetimeSeconds":432000,
         "play":[{"window":"m","seconds":18000}]},
        {"id":"zero","title":"明确零值","lifetimeSeconds":0,
         "play":[{"window":"m","seconds":0}],"unlocks":[{"window":"m","events":[]}]},
        {"id":"missing","title":"未知"},
        {"id":"only","title":"仅解锁","unlocks":[{"window":"m","events":[
            {"id":"one","kind":"achievement","at":"2026-03-04T10:30:00Z"},
            {"id":"two","kind":"achievement"}
        ]}]}
    ]);
    let output = roundtrip(&doc);
    let games = &output.view().sources[0].games;
    assert_eq!(games[0].lifetime_seconds, Some(120 * 3600));
    assert_eq!(games[0].play.as_ref().unwrap()[0].seconds, Some(5 * 3600));
    assert_eq!(games[1].lifetime_seconds, Some(0));
    assert_eq!(games[1].play.as_ref().unwrap()[0].seconds, Some(0));
    assert!(games[1].unlocks.as_ref().unwrap()[0].events.is_empty());
    assert!(games[2].lifetime_seconds.is_none());
    assert!(games[2].play.is_none() && games[2].unlocks.is_none());
    let events = &games[3].unlocks.as_ref().unwrap()[0].events;
    assert_eq!(events.len(), 2);
    assert!(events[1].at.is_none() && games[3].play.is_none());
    assert!(output.view().sources[0].complete_play_windows.is_none());
}

#[test]
fn cross_year_instants_keep_their_zone_and_aggregate_is_not_split() {
    let mut doc = minimal();
    doc["generatedAt"] = json!("2027-02-01T00:00:00Z");
    doc["windows"]["span"] = json!({
        "from":"2026-11-29","until":"2027-01-03","grain":"range",
        "origin":"synthetic","zone":"Asia/Shanghai","coverage":"complete"
    });
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"span","seconds":9000,"activeDates":["2026-11-29","2026-12-31","2027-01-01"]}
    ]);
    doc["sources"][0]["games"][0]["unlocks"] = json!([{
        "window":"span","events":[
            {"id":"end","kind":"achievement","at":"2026-12-31T15:59:59Z"},
            {"id":"start","kind":"achievement","at":"2026-12-31T16:00:00Z"}
        ]
    }]);
    let output = roundtrip(&doc);
    let view = output.view();
    let game = &view.sources[0].games[0];
    let plays = game.play.as_ref().unwrap();
    assert_eq!(plays.len(), 1);
    assert_eq!(plays[0].seconds, Some(9000));
    assert_eq!(plays[0].active_dates.as_ref().unwrap().len(), 3);
    assert!(game.first_played_on.is_none());
    let zone: chrono_tz::Tz = view.report_zone.parse().unwrap();
    let local_days: Vec<_> = game.unlocks.as_ref().unwrap()[0].events.iter()
        .map(|e| chrono::DateTime::parse_from_rfc3339(e.at.as_deref().unwrap())
            .unwrap().with_timezone(&zone).date_naive().to_string())
        .collect();
    assert_eq!(local_days, ["2026-12-31", "2027-01-01"]);
}

#[test]
fn builder_revalidates_modified_facts_before_publication() {
    let input = read(&minimal()).unwrap();
    let at = input.generated_at().parse().unwrap();
    let mut view = input.view().clone();
    view.sources[0].platform = "unlisted".into();
    assert_eq!(build_v2(&view, at).err().unwrap().path, "/sources/0/platform");
    view.sources[0].platform = "steam".into();
    view.sources[0].games[0].first_played_on = Some("2026-03-05".into());
    view.sources[0].games[0].last_played_on = Some("2026-03-04".into());
    assert_eq!(build_v2(&view, at).err().unwrap().path, "/sources/0/games/0/lastPlayedOn");
}
