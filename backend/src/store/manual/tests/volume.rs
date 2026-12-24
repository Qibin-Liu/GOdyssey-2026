//! 只测已有长期档案的重开、列表和单条修改。合成历史在一个测试事务里预置。
use std::time::Instant;

use chrono::{Days, NaiveDate};
use super::*;

#[test]
#[ignore = "按需运行同一作品连续 12 年的手填回归"]
fn recurring_daily_entries() {
    let (root, mut store) = setup();
    let first = NaiveDate::from_ymd_opt(2014, 1, 1).unwrap();
    let last = NaiveDate::from_ymd_opt(2026, 1, 1).unwrap();
    let days = (last - first).num_days();
    let tx = store.db.transaction().unwrap();
    for position in 1..=days {
        let date = (first + Days::new((position - 1) as u64)).to_string();
        let mut input: Input = serde_json::from_value(input("day", Some(&date), 20)).unwrap();
        input.work_id = Some("m-test".into());
        let row = Record {
            id: format!("e-{position}"), input, facts_revision: position, platform_anchor: None,
            reference: false, approvals: Default::default(),
        };
        tx.execute("INSERT INTO entries(position, body) VALUES(?1, ?2)",
            (position, serde_json::to_string(&row).unwrap())).unwrap();
        tx.execute("INSERT INTO receipts(request_hash, payload_hash) VALUES(?1, ?2)",
            (digest(("test-key", position)).unwrap(), digest(("test-payload", position)).unwrap())).unwrap();
    }
    tx.execute("UPDATE manual_profile SET revision = ?1", [days]).unwrap();
    db::update_checksum(&tx).unwrap();
    tx.commit().unwrap();
    drop(store);

    let started = Instant::now();
    let mut store = ManualStore::open(root.path(), ALIAS).unwrap();
    let open = started.elapsed().as_millis();
    let started = Instant::now();
    let saved = store.list(None).unwrap();
    let list = started.elapsed().as_millis();
    assert_eq!(saved.entries.len(), days as usize);
    assert_eq!(saved.works.len(), 1);
    assert!(saved.entries.iter().all(|e| e.counting == Counting::Include && e.include_lifetime));
    let mut edit = command(&saved, "modify-one-day", Action::Update, Some(3000));
    edit.entry = Some(saved.entries[3000].input.clone());
    edit.entry.as_mut().unwrap().minutes = Some(25);
    let started = Instant::now();
    let after = store.apply(edit, None).unwrap();
    let change = started.elapsed().as_millis();
    assert_eq!(after.entries.len(), days as usize);
    assert_eq!(after.entries.iter().map(|e| e.input.minutes).sum::<Option<u64>>(), Some(days as u64 * 20 + 5));
    assert!(after.entries.iter().all(|e| e.counting == Counting::Include && e.conflicts.is_empty()));
    let mut month = input("month", Some("2024-02"), 90);
    month["workId"] = json!("m-test");
    let duplicate = create(&after, "overlap", month);
    let (_, conflicts, _) = challenge(&mut store, &duplicate, Decision::Independent);
    assert_eq!(conflicts.len(), 29);
    eprintln!("entries={days} open_ms={open} list_ms={list} update_ms={change}");
}
