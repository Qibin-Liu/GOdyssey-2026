//! 只在集成测试中解释后端草案。没有文件导入、账号访问、存储或创建 v2 记录的入口。
use std::{collections::{BTreeMap, BTreeSet}, sync::LazyLock};
use chrono::{DateTime, NaiveDate};
use chrono_tz::Asia::Shanghai;
use serde_json::{Value, json};

static CONTRACT: LazyLock<jsonschema::Validator> = LazyLock::new(|| {
    let schema = serde_json::from_str(include_str!("../../docs/backend/psn-entry.draft.schema.json")).unwrap();
    jsonschema::draft202012::options().should_validate_formats(true).build(&schema).unwrap()
});

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../docs/backend/psn-entry.synthetic.json")).unwrap()
}

#[derive(Default)]
struct Review<'a> {
    annual: BTreeMap<u64, &'a Value>,
    lifetime: BTreeMap<&'a str, &'a Value>,
    trophies: BTreeMap<(&'a str, &'a str, &'a str), &'a Value>,
}

fn review(data: &Value) -> Result<Review<'_>, &'static str> {
    if !CONTRACT.is_valid(data) { return Err("schema"); }
    let mut review = Review::default();
    let mut history = BTreeMap::new();
    for row in data["annual"].as_array().unwrap() {
        let year = row["year"].as_u64().ok_or("year")?;
        let sequence = row["revision"].as_u64().ok_or("revision")?;
        let mut kinds = BTreeSet::new();
        for item in row["trophyMilestones"].as_array().into_iter().flatten() {
            if !kinds.insert(item["kind"].as_str().unwrap()) { return Err("milestone"); }
        }
        if let Some(old) = history.insert((year, sequence), row) && old != row {
            return Err("revision");
        }
    }
    // 同一年按用户修订选最后一份完整输入。查看日不能倒退，未再填写的字段不从旧版补齐。
    for ((year, _), row) in history {
        if let Some(old) = review.annual.insert(year, row)
            && old["viewedOn"].as_str() > row["viewedOn"].as_str()
        {
            return Err("viewedOn");
        }
    }
    let mut versions = BTreeSet::new();
    for row in data["versions"].as_array().unwrap() {
        if !versions.insert(row["id"].as_str().unwrap()) { return Err("version"); }
    }
    for row in data["lifetime"].as_array().unwrap() {
        let id = row["version"].as_str().unwrap();
        if !versions.contains(id) { return Err("version"); }
        if let Some(old) = review.lifetime.insert(id, row) && old != row {
            return Err("lifetime");
        }
    }
    for row in data["trophies"].as_array().unwrap() {
        let id = row["version"].as_str().unwrap();
        if !versions.contains(id) { return Err("version"); }
        let key = (id, row["group"].as_str().unwrap(), row["id"].as_str().unwrap());
        if let Some(old) = review.trophies.insert(key, row) && old != row {
            return Err("trophy");
        }
    }
    Ok(review)
}

#[test]
fn partial_annual_updates_replace_only_the_reviewed_year_and_may_be_replayed() {
    let mut data = fixture();
    let mut earlier = data["annual"][0].clone();
    earlier["year"] = json!(2025);
    let rows = data["annual"].as_array_mut().unwrap();
    rows.push(earlier);
    rows.push(rows[0].clone());
    rows.reverse();
    let initial = review(&data).unwrap();
    assert_eq!(initial.annual.len(), 2);
    assert_eq!(initial.annual[&2025]["duration"]["value"], "64");
    assert_eq!(initial.annual[&2026]["duration"]["value"], "71");
    assert_eq!(initial.annual[&2026]["coverage"], "partial");
    let mut updated = initial.annual[&2026].clone();
    updated["revision"] = json!(3);
    updated["viewedOn"] = json!("2027-01-02");
    updated["duration"]["value"] = json!("69");
    updated.as_object_mut().unwrap().remove("frequentTitles");
    data["annual"].as_array_mut().unwrap().push(updated);
    let after = review(&data).unwrap();
    assert_eq!(after.annual[&2026]["duration"]["value"], "69");
    assert!(after.annual[&2026].get("frequentTitles").is_none());
    assert_eq!(after.annual[&2025]["duration"]["value"], "64");
    assert_eq!(after.trophies.len(), 3);
}

#[test]
fn annual_card_never_creates_game_versions_lifetime_or_individual_trophies() {
    let mut data = fixture();
    for key in ["versions", "lifetime", "trophies"] { data[key] = json!([]); }
    let only = review(&data).unwrap();
    assert_eq!(only.annual[&2026]["trophyMilestones"][0]["count"], 25);
    assert!(only.lifetime.is_empty() && only.trophies.is_empty());
    let mut partial = json!({
        "source":"wrap-up","year":2026,"coverage":"partial","revision":1,
        "viewedOn":"2026-12-19","trophyMilestones":[{"kind":"all","count":0}]
    });
    data["annual"] = json!([partial]);
    assert!(review(&data).unwrap().annual[&2026].get("duration").is_none());
    partial.as_object_mut().unwrap().remove("trophyMilestones");
    data["annual"] = json!([partial]);
    assert!(review(&data).is_err());
}

#[test]
fn separate_editions_retain_display_precision_and_zero_without_filling_missing_values() {
    let data = fixture();
    let checked = review(&data).unwrap();
    assert_eq!(checked.lifetime.len(), 2);
    assert_eq!(checked.lifetime["tower-a"]["duration"]["value"], "0");
    assert_eq!(checked.lifetime["tower-a"]["duration"]["unit"], "minutes");
    assert_eq!(checked.lifetime["tower-b"]["duration"]["value"], "39.0");
    assert_eq!(checked.lifetime["tower-b"]["duration"]["unit"], "hours");
    assert!(!checked.lifetime.contains_key("kite"));
    assert_eq!(checked.trophies.len(), 3);
}

#[test]
fn earned_dates_are_not_midnight_and_only_absolute_times_change_calendar() {
    let mut data = fixture();
    data["annual"] = json!([]);
    data["lifetime"] = json!([]);
    let checked = review(&data).unwrap();
    assert!(checked.lifetime.is_empty() && checked.annual.is_empty());
    let day = checked.trophies[&("tower-b", "base", "tower")];
    assert_eq!(day["earnedOn"], "2026-08-04");
    assert!(day.get("earnedAt").is_none());
    for (group, expected) in [("base", "2026-01-01"), ("extra", "2026-08-31")] {
        let item = checked.trophies[&("kite", group, "turn")];
        assert!(item.get("earnedOn").is_none());
        let at = DateTime::parse_from_rfc3339(item["earnedAt"].as_str().unwrap()).unwrap();
        assert_eq!(at.with_timezone(&Shanghai).date_naive(), expected.parse::<NaiveDate>().unwrap());
    }
}

#[test]
fn identity_collisions_stale_updates_and_missing_version_references_fail_closed() {
    let mut data = fixture();
    for key in ["annual", "lifetime", "trophies"] {
        let rows = data[key].as_array_mut().unwrap();
        rows.push(rows[0].clone());
    }
    let checked = review(&data).unwrap();
    assert_eq!((checked.annual.len(), checked.lifetime.len(), checked.trophies.len()), (1, 2, 3));
    for (key, field, changed, error) in [
        ("annual", "viewedOn", "2026-12-13", "revision"),
        ("lifetime", "viewedOn", "2026-12-24", "lifetime"),
        ("trophies", "earnedOn", "2026-08-05", "trophy"),
        ("trophies", "version", "unknown", "version"),
        ("lifetime", "version", "unknown", "version"),
    ] {
        let mut conflict = data.clone();
        conflict[key][0][field] = json!(changed);
        assert_eq!(review(&conflict).err(), Some(error));
    }
    let mut stale = fixture();
    stale["annual"][1]["viewedOn"] = json!("2026-12-01");
    assert_eq!(review(&stale).err(), Some("viewedOn"));
    let mut duplicate = fixture();
    duplicate["versions"][1]["id"] = json!("tower-a");
    assert_eq!(review(&duplicate).err(), Some("version"));
}

#[test]
fn purchase_fields_undated_counts_and_impossible_dates_cannot_be_relabelled() {
    for (key, field, bad) in [
        ("annual", "coverage", json!("complete")),
        ("annual", "play", json!([{"month":"2026-08"}])),
        ("annual", "lifetimeSeconds", json!(900)),
        ("annual", "viewedOn", json!("2026-02-29")),
        ("lifetime", "source", json!("purchase")),
        ("lifetime", "duration", json!({"value":39,"unit":"hours","precision":"displayed"})),
        ("lifetime", "duration", json!({"value":"-1","unit":"hours","precision":"displayed"})),
        ("trophies", "earned", json!(false)),
        ("trophies", "earnedOn", json!("2026-04-31")),
        ("trophies", "earnedAt", json!("2026-08-04T00:00:00Z")),
        ("trophies", "seconds", json!(3600)),
        ("trophies", "source", json!("wrap-up")),
    ] {
        let mut data = fixture();
        data[key][0][field] = bad;
        assert_eq!(review(&data).err(), Some("schema"), "{key} {field}");
    }
    let mut data = fixture();
    data["trophies"][0].as_object_mut().unwrap().remove("earnedOn");
    assert!(review(&data).is_err());
    for invalid in ["2026-08-04T02:00:00", "2026-08-04T02:00:00-00:00"] {
        data["trophies"][0]["earnedAt"] = json!(invalid);
        assert!(review(&data).is_err());
    }
    let mut data = fixture();
    data["purchases"] = json!([{"id":"x","date":"2026-02-01"}]);
    assert!(review(&data).is_err());
}
