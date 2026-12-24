//! 仅虚构窗口。跨层核对完整性，不能从日期、占比或解锁推算时长。
use godyssey_core::{Mode, build_v2, validate_v2};
use serde_json::{Value, json};

fn span(from: &str, until: &str) -> Value {
    json!({
        "origin":"synthetic","from":from,"until":until,
        "zone":"Asia/Shanghai","grain":"range","coverage":"complete"
    })
}

fn base() -> Value {
    json!({
        "schemaVersion":2,"mode":"synthetic","generatedAt":"2027-01-20T00:00:00Z",
        "reportZone":"Asia/Shanghai",
        "windows":{
            "annual":span("2026-01-01","2027-01-01"),
            "month":span("2026-12-01","2027-01-01"),
            "day":span("2026-12-31","2027-01-01"),
            "cross":span("2026-12-31","2027-01-02"),
            "next":span("2027-01-01","2027-01-02")
        },
        "sources":[{
            "id":"fiction","platform":"steam","state":"ok","completePlayWindows":["month"],
            "games":[{"id":"test","title":"虚构年末作品"}]
        }]
    })
}

fn valid(input: &Value) {
    let bytes = serde_json::to_vec(input).unwrap();
    let snapshot = validate_v2(&bytes, Mode::Synthetic).unwrap();
    let copy = build_v2(snapshot.view(), snapshot.generated_at().parse().unwrap()).unwrap();
    assert_eq!(serde_json::to_value(copy).unwrap(), *input);
}

fn invalid(input: &Value, index: usize) {
    let bytes = serde_json::to_vec(input).unwrap();
    let rejected = validate_v2(&bytes, Mode::Synthetic).err().expect("不能通过完整覆盖检查");
    assert_eq!(rejected.path, format!("/sources/0/completePlayWindows/{index}"));
    assert!(!rejected.to_string().contains("虚构年末作品"));
}

#[test]
fn day_play_dates_and_known_first_or_last_need_a_row_inside_the_completed_month() {
    let mut doc = base();
    for field in ["firstPlayedOn", "lastPlayedOn"] {
        doc["sources"][0]["games"][0][field] = json!("2026-12-31");
        invalid(&doc, 0);
        doc["sources"][0]["games"][0][field] = json!("2027-01-01");
        valid(&doc);
        doc["sources"][0]["games"][0].as_object_mut().unwrap().remove(field);
    }
    for evidence in [
        json!({"window":"day","seconds":10}),
        json!({"window":"day","activeDates":["2026-12-31"]}),
        json!({"window":"cross","activeDates":["2026-12-31","2027-01-01"]}),
    ] {
        doc["sources"][0]["games"][0]["play"] = json!([evidence]);
        invalid(&doc, 0);
        doc["sources"][0]["games"][0]["play"] = json!([evidence, {"window":"month","seconds":10}]);
        valid(&doc);
    }
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"month","seconds":0}, {"window":"day","activeDates":["2026-12-31"]}
    ]);
    valid(&doc);
    doc["sources"][0]["games"][0]["play"][1]["seconds"] = json!(1);
    invalid(&doc, 0);
}

#[test]
fn cross_year_ranges_foreign_calendars_lifetime_and_unlocks_do_not_create_month_seconds() {
    let mut doc = base();
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"day","seconds":0},{"window":"cross","seconds":36000},
        {"window":"next","seconds":600,"activeDates":["2027-01-01"]}
    ]);
    doc["sources"][0]["games"][0]["lifetimeSeconds"] = json!(80000);
    doc["sources"][0]["games"][0]["unlocks"] = json!([{
        "window":"day","events":[{"id":"one","kind":"achievement","at":"2026-12-31T10:00:00Z"}]
    }]);
    valid(&doc);
    doc["windows"]["day"]["zone"] = json!("UTC");
    doc["sources"][0]["games"][0]["play"][0] = json!({
        "window":"day","seconds":500,"activeDates":["2026-12-31"]
    });
    valid(&doc);
    doc["windows"]["day"]["zone"] = json!("Asia/Shanghai");
    invalid(&doc, 0);
}

#[test]
fn disjoint_lower_bound_never_adds_overlaps_and_is_stable_across_input_order() {
    let mut doc = base();
    for (key, from, until) in [
        ("a","2026-12-01","2026-12-03"),
        ("b","2026-12-01","2026-12-02"),
        ("c","2026-12-02","2026-12-04"),
        ("d","2026-12-03","2026-12-05"),
        ("duplicate","2026-12-02","2026-12-04"),
    ] {
        doc["windows"][key] = span(from, until);
        doc["windows"][key]["coverage"] = json!("partial");
    }
    // 相邻的 b + c 合计 11。a 与 c 相交，不能将两条相加，也不能重复加另一份 c。
    let mut parts = vec![
        json!({"window":"a","seconds":7}),json!({"window":"b","seconds":5}),
        json!({"window":"c","seconds":6}),json!({"window":"d","seconds":2}),
        json!({"window":"duplicate","seconds":6}),
    ];
    for _ in 0..parts.len() {
        parts.rotate_left(1);
        let mut entries = parts.clone();
        entries.push(json!({"window":"month","seconds":11}));
        doc["sources"][0]["games"][0]["play"] = json!(entries);
        valid(&doc);
        doc["sources"][0]["games"][0]["play"][5]["seconds"] = json!(10);
        invalid(&doc, 0);
    }
}

#[test]
fn exact_parts_covering_the_whole_month_must_also_explain_a_larger_total() {
    let mut doc = base();
    doc["windows"]["early"] = span("2026-12-01", "2026-12-31");
    doc["windows"]["similar"] = span("2026-12-01", "2026-12-31");
    doc["windows"]["overlap"] = span("2026-12-29", "2027-01-01");
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"day","seconds":10},{"window":"month","seconds":100},
        {"window":"early","seconds":90},{"window":"similar","seconds":90},
        {"window":"overlap","seconds":20}
    ]);
    valid(&doc);
    // early、similar 是相同区间，二选一。overlap 不能拿来补差额。
    doc["sources"][0]["games"][0]["play"][1]["seconds"] = json!(101);
    invalid(&doc, 0);
    doc["sources"][0]["games"][0]["play"].as_array_mut().unwrap().reverse();
    invalid(&doc, 0);
    // 中间只要有一天未覆盖，或最后一天是部分时长，就不能否定更大的月值。
    doc["windows"]["day"]["coverage"] = json!("partial");
    valid(&doc);
    doc["windows"]["day"]["coverage"] = json!("complete");
    doc["windows"]["early"]["until"] = json!("2026-12-30");
    doc["windows"]["similar"]["until"] = json!("2026-12-30");
    valid(&doc);
    doc["windows"]["early"]["until"] = json!("2026-12-31");
    doc["windows"]["day"]["zone"] = json!("UTC");
    valid(&doc);
}

#[test]
fn complete_zero_second_parts_contribute_only_when_explicitly_reported() {
    let mut doc = base();
    doc["windows"]["early"] = span("2026-12-01", "2026-12-16");
    doc["windows"]["middle"] = span("2026-12-16", "2026-12-31");
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"early","seconds":60},{"window":"month","seconds":90},
        {"window":"day","seconds":0}
    ]);
    valid(&doc);
    doc["sources"][0]["games"][0]["play"].as_array_mut().unwrap()
        .push(json!({"window":"middle","seconds":0}));
    invalid(&doc, 0);
    doc["sources"][0]["games"][0]["play"][1]["seconds"] = json!(60);
    valid(&doc);
    doc["sources"][0]["games"][0]["play"][0]["seconds"] = json!(0);
    invalid(&doc, 0);
    doc["sources"][0]["games"][0]["play"][1]["seconds"] = json!(0);
    valid(&doc);
}

#[test]
fn nested_days_and_same_calendar_aliases_check_only_declared_coverage() {
    let mut doc = base();
    doc["windows"]["copy"] = doc["windows"]["month"].clone();
    doc["sources"][0]["completePlayWindows"] = json!(["annual","month"]);
    doc["sources"][0]["games"][0]["play"] = json!([
        {"window":"annual","seconds":5000},{"window":"month","seconds":2000},
        {"window":"copy","seconds":2000},{"window":"day","seconds":1500}
    ]);
    valid(&doc);
    doc["sources"][0]["games"][0]["play"][2]["seconds"] = json!(1600);
    invalid(&doc, 1);
    doc["windows"]["copy"]["coverage"] = json!("partial");
    valid(&doc);
    doc["sources"][0]["games"][0]["play"][3]["seconds"] = json!(2100);
    invalid(&doc, 1);
    doc["sources"][0]["games"][0]["play"][3]["seconds"] = json!(0);
    doc["sources"][0]["games"][0]["play"][0]["seconds"] = json!(1900);
    invalid(&doc, 0);
}

#[test]
fn a_positive_share_requires_the_right_game_and_never_borrows_another_sources_time() {
    let mut doc = base();
    let shares = json!([{
        "gameId":"test","window":"day","ofWindow":"annual","denominator":"source","fraction":0.02
    }]);
    let mut other = doc["sources"][0].clone();
    other["id"] = json!("independent");
    other["games"][0]["play"] = json!([{"window":"month","seconds":123}]);
    doc["sources"].as_array_mut().unwrap().push(other);
    doc["sources"][0]["timeShares"] = shares;
    invalid(&doc, 0);
    doc["sources"][0]["games"].as_array_mut().unwrap().push(json!({
        "id":"second","title":"另一个虚构游戏","play":[{"window":"month","seconds":1}]
    }));
    invalid(&doc, 0);
    doc["sources"][0]["timeShares"][0].as_object_mut().unwrap().remove("gameId");
    valid(&doc);
    doc["sources"][0]["games"][1]["play"][0]["seconds"] = json!(0);
    invalid(&doc, 0);
    doc["sources"][0]["timeShares"][0]["fraction"] = json!(0.0);
    valid(&doc);
}

fn rejects_path(doc: &Value, path: &str) {
    let data = serde_json::to_vec(doc).unwrap();
    let error = validate_v2(&data, Mode::Synthetic).err().expect("证据不一致");
    assert_eq!(error.path, format!("/sources/0/games/0/{path}"));
}

#[test]
fn exact_unlock_uses_the_zero_windows_own_zone_and_excludes_the_ending_day() {
    let mut doc = base();
    doc["windows"]["day"]["zone"] = json!("UTC");
    doc["sources"][0]["games"][0]["unlocks"] = json!([
        {"window":"month","events":[]},
        {"window":"day","events":[{"id":"mark","kind":"achievement","at":"2026-12-31T15:59:59Z"}]}
    ]);
    rejects_path(&doc, "unlocks/1/events/0/at");
    doc["sources"][0]["games"][0]["unlocks"][1]["events"][0]["at"] = json!("2026-12-31T16:00:00Z");
    valid(&doc);
    // 来源日历不同，且没有确定时刻，不能自行把这个解锁归到上海的十二月。
    doc["sources"][0]["games"][0]["unlocks"][1]["events"][0].as_object_mut().unwrap().remove("at");
    valid(&doc);
    doc["windows"]["day"]["zone"] = json!("Asia/Shanghai");
    rejects_path(&doc, "unlocks/1/events/0");
}

#[test]
fn an_undated_event_needs_its_entire_possible_range_to_be_proven_empty() {
    let mut doc = base();
    doc["sources"][0]["games"][0]["unlocks"] = json!([
        {"window":"cross","events":[{"id":"mark","kind":"achievement"}]},
        {"window":"month","events":[]},
        {"window":"next","events":[]}
    ]);
    rejects_path(&doc, "unlocks/0/events/0");
    doc["windows"]["next"]["coverage"] = json!("partial");
    valid(&doc);
    doc["windows"]["next"]["coverage"] = json!("complete");
    doc["windows"]["month"]["until"] = json!("2026-12-31");
    valid(&doc);
    // 另一款游戏的零解锁不影响这一款。
    doc["sources"][0]["games"].as_array_mut().unwrap().push(json!({
        "id":"other","title":"另一游戏","unlocks":[{"window":"cross","events":[]}]
    }));
    valid(&doc);
}

#[test]
fn positive_duration_outside_first_or_last_must_not_rewrite_the_confirmed_calendar() {
    let mut doc = base();
    doc["sources"][0].as_object_mut().unwrap().remove("completePlayWindows");
    doc["sources"][0]["games"][0]["play"] = json!([{"window":"day","seconds":1800}]);
    doc["sources"][0]["games"][0]["firstPlayedOn"] = json!("2027-01-01");
    rejects_path(&doc, "play/0/seconds");
    doc["sources"][0]["games"][0]["play"][0]["window"] = json!("cross");
    valid(&doc);
    doc["sources"][0]["games"][0]["firstPlayedOn"] = json!("2026-12-31");
    doc["sources"][0]["games"][0]["lastPlayedOn"] = json!("2026-12-31");
    doc["sources"][0]["games"][0]["play"][0]["window"] = json!("next");
    rejects_path(&doc, "play/0/seconds");
    doc["sources"][0]["games"][0]["play"][0]["seconds"] = json!(0);
    valid(&doc);
    doc["sources"][0]["games"][0]["play"][0]["seconds"] = json!(1800);
    doc["windows"]["next"]["zone"] = json!("UTC");
    valid(&doc);
}

#[test]
fn a_share_cannot_place_one_game_before_its_first_day_but_the_source_can_have_prior_play() {
    let mut doc = base();
    doc["sources"][0].as_object_mut().unwrap().remove("completePlayWindows");
    doc["sources"][0]["games"][0]["firstPlayedOn"] = json!("2027-01-01");
    doc["sources"][0]["timeShares"] = json!([{
        "window":"day","ofWindow":"annual","denominator":"source","gameId":"test","fraction":0.05
    }]);
    let error = validate_v2(&serde_json::to_vec(&doc).unwrap(), Mode::Synthetic).err().unwrap();
    assert_eq!(error.path, "/sources/0/timeShares/0/window");
    doc["sources"][0]["timeShares"][0]["fraction"] = json!(0.0);
    valid(&doc);
    doc["sources"][0]["timeShares"][0]["fraction"] = json!(0.05);
    doc["sources"][0]["timeShares"][0].as_object_mut().unwrap().remove("gameId");
    valid(&doc);
}
