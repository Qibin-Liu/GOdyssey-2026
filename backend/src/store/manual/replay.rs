//! 已核对的 Steam Replay 月卡。只保存月级手填证据，不构造游玩日、时长或占比分母。
use std::collections::{BTreeMap, BTreeSet};

use chrono::{Datelike, NaiveDate};
use rusqlite::TransactionBehavior;
use serde::{Deserialize, Serialize};

use super::{
    Counting, Input, Ledger, ManualError, ManualStore, Precision, Record, db, digest, overlap,
    platform_version,
};
use crate::{CheckedV2, store::platform::PlatformError};

type Result<T> = std::result::Result<T, PlatformError>;
#[cfg(test)]
mod tests;
const SOURCE: &str = "Steam Replay";
const INVALID: PlatformError = PlatformError::invalid("replayArchive");

fn store_error(e: ManualError) -> PlatformError {
    match e {
        ManualError::VersionConflict => PlatformError::VersionConflict,
        ManualError::RequestConflict => PlatformError::AccountMismatch,
        _ => PlatformError::Unavailable,
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplayArchiveInput {
    pub subject: String,
    pub reports: Vec<ArchiveYear>,
    pub titles: Vec<ArchiveTitle>,
    #[serde(default)]
    pub use_catalog: bool,
    // 只允许可信宿主按本批 AppID 补充公开名称。页面不能指定路径或注入缓存。
    #[serde(skip)]
    pub catalog: Option<BTreeMap<u32, String>>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveYear {
    pub year: u16,
    pub cutoff_date: String,
    pub played: Option<u32>,
    pub folded: bool,
    #[serde(default)]
    pub folded_months: Vec<String>,
    pub cards: Vec<ArchiveCard>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveCard {
    pub month: String,
    pub app_id: u32,
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveTitle {
    pub app_id: u32,
    pub title: String,
    pub source: TitleSource,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TitleSource {
    Page,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveSummary {
    pub year: u16,
    pub cutoff_date: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub played: Option<u32>,
    pub folded: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folded_months: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveRow {
    #[serde(flatten)]
    pub card: ArchiveCard,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name_from: Option<&'static str>,
    pub status: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayReview {
    pub years: Vec<ArchiveSummary>,
    pub rows: Vec<ArchiveRow>,
    pub repeated: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog: Option<&'static str>,
}

#[derive(Clone)]
pub(crate) struct ReplayPlan {
    records: Vec<Record>,
    pub(crate) new_games: usize,
    pub(crate) updated_games: usize,
    pub(crate) owner_bound: bool,
    pub(crate) has_prior_records: bool,
}

fn clean_title(name: &str) -> bool {
    !name.trim().is_empty() && name.chars().count() <= 200
        && !name.contains("://") && !name.chars().any(|c| c.is_control()
            || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        && !name.split(|c: char| !c.is_ascii_digit()).any(|s| s.len() >= 17)
}

fn valid_labels(labels: &[String], year: u16) -> bool {
    if !(1..=3).contains(&labels.len()) { return false; }
    let (mut pct, mut first, mut trial) = (0, 0, 0);
    for text in labels {
        if text.len() > 120 || text.chars().any(char::is_control) { return false; }
        let s = text.split_whitespace().collect::<String>().replace('：', ":").replace('％', "%");
        if matches!(s.as_str(), "试用版" | "试玩版" | "游戏测试" | "测试版") {
            trial += 1;
        } else if let Some(raw) = s.strip_prefix("首次运行时间") {
            let n = raw.strip_prefix(':').unwrap_or(raw);
            if n.len() != 4 || !n.parse::<u16>().is_ok_and(|v| (2003..=year).contains(&v)) {
                return false;
            }
            first += 1;
        } else if let Some(raw) = s.strip_suffix('%') {
            let num = ["<", "≤", ">", "≥", "低于", "少于", "不到", "超过", "约"]
                .into_iter().find_map(|p| raw.strip_prefix(p)).unwrap_or(raw);
            let (whole, fraction) = num.split_once('.').unwrap_or((num, ""));
            if whole.is_empty() || whole.len() > 3 || num.ends_with('.') || fraction.len() > 4
                || !whole.bytes().chain(fraction.bytes()).all(|b| b.is_ascii_digit())
                || !num.parse::<f64>().is_ok_and(|v| (0.0..=100.0).contains(&v))
            {
                return false;
            }
            pct += 1;
        } else { return false; }
    }
    pct == 1 && trial <= 1 && first <= 1
}

fn validate_date(raw: &str, year: u16) -> Result<NaiveDate> {
    let d = NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| INVALID)?;
    if d.year() != i32::from(year) || d.to_string() != raw { return Err(INVALID); }
    Ok(d)
}

fn note(card: &ArchiveCard, cutoff: NaiveDate) -> String {
    let month = card.month[5..].trim_start_matches('0');
    format!(
        "Steam AppID {}\n{} 年 Steam 回顾 · {} 月卡片\n{}\n统计期至 {} 年 {} 月 {} 日（GMT）。卡片百分比按原文保留，未换算时长。",
        card.app_id, cutoff.year(), month, card.labels.join(" · "),
        cutoff.year(), cutoff.month(), cutoff.day(),
    )
}

type Slot = (String, u32);
struct Selection {
    rows: BTreeMap<Slot, (ArchiveCard, NaiveDate)>,
    years: BTreeMap<u16, ArchiveSummary>,
    conflicts: BTreeSet<Slot>,
    repeated: usize,
}

impl ReplayArchiveInput {
    fn select(&self, today: NaiveDate) -> Result<Selection> {
        if !(1..=10).contains(&self.reports.len()) || self.titles.len() > 4096 { return Err(INVALID); }
        let mut batch = Selection {
            rows: BTreeMap::new(), years: BTreeMap::new(), conflicts: BTreeSet::new(), repeated: 0,
        };
        let mut total = 0;
        let mut slot_counts: BTreeMap<Slot, usize> = BTreeMap::new();
        let mut folded_by_year: BTreeMap<u16, BTreeMap<String, usize>> = BTreeMap::new();
        let mut unfolded_by_year: BTreeMap<u16, BTreeMap<String, usize>> = BTreeMap::new();
        for r in &self.reports {
            total += r.cards.len();
            if r.cards.is_empty() || total > 4096 || !(2022..=2030).contains(&r.year)
                || r.played.is_some_and(|n| n > 999999)
                || (!r.folded && !r.folded_months.is_empty())
                || r.folded_months.len() > 12
            {
                return Err(INVALID);
            }
            let cutoff = validate_date(&r.cutoff_date, r.year)?;
            if cutoff > today { return Err(INVALID); }
            let mut explicit_folded = BTreeSet::new();
            for m in &r.folded_months {
                if m.len() != 7
                    || validate_date(&format!("{m}-01"), r.year)? > cutoff
                    || !explicit_folded.insert(m.clone())
                {
                    return Err(INVALID);
                }
            }
            let summary = batch.years.entry(r.year).or_insert_with(|| ArchiveSummary {
                year: r.year,
                cutoff_date: r.cutoff_date.clone(),
                played: r.played,
                folded: false,
                folded_months: Vec::new(),
            });
            if summary.cutoff_date != r.cutoff_date ||
                matches!((summary.played, r.played), (Some(a), Some(b)) if a != b) {
                return Err(PlatformError::ConflictingHistory);
            }
            summary.played = summary.played.or(r.played);
            let mut card_counts_in_r: BTreeMap<String, usize> = BTreeMap::new();
            for card in &r.cards {
                if card.app_id == 0 || card.month.len() != 7
                    || validate_date(&format!("{}-01", card.month), r.year)? > cutoff
                    || !valid_labels(&card.labels, r.year)
                {
                    return Err(INVALID);
                }
                *card_counts_in_r.entry(card.month.clone()).or_insert(0) += 1;
                let key = (card.month.clone(), card.app_id);
                *slot_counts.entry(key.clone()).or_insert(0) += 1;
                if let Some((old, _)) = batch.rows.get(&key) {
                    if old != card { batch.conflicts.insert(key); }
                } else {
                    batch.rows.insert(key, (card.clone(), cutoff));
                }
            }
            // 按月追踪折叠状态，兼容未传 foldedMonths 的旧合成夹具。
            let r_folded_set: BTreeSet<String> = if !r.folded {
                BTreeSet::new()
            } else if !r.folded_months.is_empty() {
                explicit_folded
            } else {
                card_counts_in_r.keys().cloned().collect()
            };
            let max_folded_cards = folded_by_year.entry(r.year).or_default();
            for m in &r_folded_set {
                let count = card_counts_in_r.get(m).copied().unwrap_or(0);
                let entry = max_folded_cards.entry(m.clone()).or_insert(0);
                *entry = (*entry).max(count);
            }
            let max_unfolded_cards = unfolded_by_year.entry(r.year).or_default();
            for (m, &count) in &card_counts_in_r {
                if !r_folded_set.contains(m) {
                    let entry = max_unfolded_cards.entry(m.clone()).or_insert(0);
                    *entry = (*entry).max(count);
                }
            }
        }
        for (&year, summary) in &mut batch.years {
            if let Some(max_folded_cards) = folded_by_year.get(&year) {
                let max_unfolded_cards = unfolded_by_year.get(&year);
                summary.folded_months = max_folded_cards
                    .iter()
                    .filter(|(m, max_folded)| {
                        !max_unfolded_cards
                            .and_then(|u| u.get(*m))
                            .is_some_and(|&u| u >= **max_folded)
                    })
                    .map(|(m, _)| m.clone())
                    .collect();
            }
            summary.folded = !summary.folded_months.is_empty();
        }
        batch.repeated = slot_counts
            .iter()
            .filter(|(k, _)| !batch.conflicts.contains(*k))
            .map(|(_, &c)| c - 1)
            .sum();
        Ok(batch)
    }
}

fn history_id(i: &Input) -> Option<u32> {
    if i.source != SOURCE { return None; }
    let raw = i.note.as_deref()?.lines().next()?.strip_prefix("Steam AppID ")?;
    raw.parse().ok().filter(|&id: &u32| id != 0 && id.to_string() == raw)
}

fn account_pair(instance: &[u8; 16], marker: &[u8]) -> super::Result<(String, String)> {
    Ok((digest(("replay-owner", instance))?, digest(("steam-owner", instance, marker))?))
}

impl ManualStore {
    pub(crate) fn check_replay_owner(&self, marker: &[u8]) -> Result<()> {
        let (key, value) = account_pair(&self.instance, marker).map_err(store_error)?;
        db::replay(&self.db, &key, &value).map(|_| ()).map_err(store_error)
    }

    pub(crate) fn plan_replay(
        &mut self, input: &ReplayArchiveInput, platform: Option<&CheckedV2>,
        today: NaiveDate, marker: &[u8],
    ) -> Result<(ReplayReview, ReplayPlan, String)> {
        let batch = input.select(today)?;
        let targets: BTreeSet<_> = batch.rows.keys().map(|(_, id)| *id).collect();
        let mut names = BTreeMap::new();
        for name in &input.titles {
            if !targets.contains(&name.app_id) || !clean_title(&name.title)
                || names.insert(name.app_id, (name.title.trim().to_owned(), match name.source {
                    TitleSource::Page => "page", TitleSource::Manual => "manual",
                })).is_some()
            {
                return Err(INVALID);
            }
        }
        if input.use_catalog && let Some(catalog) = &input.catalog {
            for (&id, title) in catalog {
                if targets.contains(&id) && clean_title(title) {
                    names.entry(id).or_insert_with(|| (title.trim().to_owned(), "catalog"));
                }
            }
        }
        let version_key = platform_version(platform).map_err(store_error)?;
        self.archive.verify_live(&self.instance).map_err(store_error)?;
        let (owner, value) = account_pair(&self.instance, marker).map_err(store_error)?;
        let tx = self.db.transaction().map_err(|_| PlatformError::Unavailable)?;
        let mut ledger = Ledger::read(&tx, &self.instance).map_err(store_error)?;
        let checksum = db::stored_checksum(&tx).map_err(store_error)?;
        self.archive.check_baseline(&self.instance, ledger.revision, checksum).map_err(store_error)?;
        let owner_bound = db::replay(&tx, &owner, &value).map_err(store_error)?;
        let version = ledger.version(&self.instance, &version_key, checksum).map_err(store_error)?;
        tx.commit().map_err(|_| PlatformError::Unavailable)?;
        ledger.resolve_links(platform).map_err(store_error)?;
        let list = ledger.project(platform, version.clone()).map_err(store_error)?;
        let has_prior_records = !list.entries.is_empty() || platform.is_some();
        let catalog = overlap::Catalog::new(&ledger, platform).map_err(store_error)?;

        // 兼容原有 Steam Replay 备注。标题相同不等于 AppID 相同，旧档出现歧义时整款留待核对。
        let mut works = BTreeMap::new();
        let mut ids = BTreeMap::new();
        let mut ambiguous = BTreeSet::new();
        let mut link = |id: u32, work: &str| {
            if let Some(prior) = works.insert(id, work.to_owned()) && prior != work {
                ambiguous.insert(id);
            }
            if let Some(prior) = ids.insert(work.to_owned(), id) && prior != id {
                ambiguous.extend([prior, id]);
            }
        };
        let mut existing = BTreeMap::new();
        let mut multiple = BTreeSet::new();
        for entry in &list.entries {
            let i = &entry.input;
            if let (Some(id), Some(work)) = (history_id(i), i.work_id.as_ref()) {
                link(id, work);
                if clean_title(&i.title) && i.title != format!("Steam #{id}") {
                    names.insert(id, (i.title.clone(), "history"));
                }
                if let Some(month) = i.date.as_deref().and_then(|d| d.get(..7)) {
                    let slot = (month.to_string(), id);
                    if existing.insert(slot.clone(), entry).is_some() { multiple.insert(slot); }
                }
            }
        }
        for work in &list.works {
            for game in &work.platform_games {
                if game.platform == "steam" && game.source_id == "steam-local-1"
                    && let Ok(id) = game.game_id.parse::<u32>() && id.to_string() == game.game_id
                {
                    link(id, &work.id);
                    if clean_title(&work.title) && work.title != format!("Steam #{id}") {
                        names.insert(id, (work.title.clone(), "library"));
                    }
                }
            }
        }

        let mut rows = Vec::new();
        let mut records = Vec::new();
        let mut title_keys = BTreeMap::new();
        let mut clashes = BTreeSet::new();
        for (m, id) in batch.rows.keys() {
            if let Some((title, _)) = names.get(id) {
                let key = (m, overlap::normalized(title));
                if let Some(other) = title_keys.insert(key, *id) {
                    clashes.extend([(m.clone(), *id), (m.clone(), other)]);
                }
            }
        }
        for (slot, (card, cutoff)) in batch.rows {
            let id = card.app_id;
            let name = names.get(&id);
            let mut row = ArchiveRow {
                title: name.map(|n| n.0.clone()), name_from: name.map(|n| n.1),
                status: "conflict", card,
            };
            let text = note(&row.card, cutoff);
            if multiple.contains(&slot) || batch.conflicts.contains(&slot) || ambiguous.contains(&id) || clashes.contains(&slot) {
                row.status = "conflict";
            } else if let Some(previous) = existing.get(&slot) {
                if previous.counting == Counting::Include && previous.input.note.as_ref() == Some(&text)
                    && previous.input.precision == Precision::Month
                {
                    row.status = "duplicate";
                }
            } else if let Some((title, _)) = name {
                let anchor = overlap::anchor("steam", "steam-local-1", &id.to_string()).map_err(store_error)?;
                let work_id = works.get(&id).cloned().unwrap_or_else(|| format!("p-{anchor}"));
                let entry = Input {
                    title: title.clone(), device: "设备未注明".into(), source: SOURCE.into(),
                    minutes: None, precision: Precision::Month, date: Some(row.card.month.clone()),
                    days: None, status: None, note: Some(text), work_id: Some(work_id),
                };
                entry.validate().map_err(|_| INVALID)?;
                let revision = ledger.revision.checked_add(records.len() as i64 + 1)
                    .ok_or(PlatformError::Unavailable)?;
                let key = digest(("archive-entry", self.instance, revision, &slot)).map_err(store_error)?;
                let mut record = Record {
                    id: format!("e-{key}"), input: entry, facts_revision: revision,
                    platform_anchor: Some(anchor), reference: false, approvals: Default::default(),
                };
                match catalog.confirm(&mut record, None, &key, None) {
                    Ok(()) => {
                        row.status = "new";
                        records.push(record);
                    }
                    Err(ManualError::Overlap { .. }) => row.status = "overlap",
                    Err(e) => return Err(store_error(e)),
                }
            } else {
                row.status = "unresolved";
            }
            rows.push(row);
        }
        let review = ReplayReview {
            years: batch.years.into_values().collect(), rows, repeated: batch.repeated,
            catalog: input.use_catalog.then_some(if input.catalog.is_some() { "read" } else { "unavailable" }),
        };
        let changed: BTreeSet<_> = review.rows.iter().filter(|r| r.status == "new")
            .map(|r| r.card.app_id).collect();
        let new_games = changed.iter().filter(|id| !works.contains_key(*id)).count();
        let updated_games = changed.len() - new_games;
        self.archive.verify_live(&self.instance).map_err(store_error)?;
        Ok((
            review,
            ReplayPlan {
                records,
                new_games,
                updated_games,
                owner_bound,
                has_prior_records,
            },
            version,
        ))
    }
}

// 整批只开启一个写事务。预览时已核对 Record，确认时版本、实例和平台快照必须完全相同。
impl ManualStore {
    pub(crate) fn commit_replay(
        &mut self, plan: &ReplayPlan, platform: Option<&CheckedV2>, version: &str, marker: &[u8],
    ) -> Result<()> {
        let key = platform_version(platform).map_err(store_error)?;
        let (owner, value) = account_pair(&self.instance, marker).map_err(store_error)?;
        self.archive.verify_live(&self.instance).map_err(store_error)?;
        let tx = self.db.transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(ManualError::from).map_err(store_error)?;
        let mut state = Ledger::read(&tx, &self.instance).map_err(store_error)?;
        let checksum = db::stored_checksum(&tx).map_err(store_error)?;
        let old = state.revision;
        if state.version(&self.instance, &key, checksum).map_err(store_error)? != version {
            return Err(PlatformError::VersionConflict);
        }
        let bound = db::replay(&tx, &owner, &value).map_err(store_error)?;
        if plan.records.is_empty() { return Ok(()); }
        state.resolve_links(platform).map_err(store_error)?;
        for record in &plan.records {
            state.revision = state.revision.checked_add(1).ok_or(PlatformError::Unavailable)?;
            if record.facts_revision != state.revision ||
                state.entries.insert(state.revision, record.clone()).is_some()
            { return Err(PlatformError::VersionConflict); }
        }
        state.undo = None;
        let projected = state.project(platform, String::new()).map_err(store_error)?;
        if projected.entries.iter().rev().take(plan.records.len()).any(|e|
            e.counting != Counting::Include || !e.conflicts.is_empty()
        ) {
            return Err(PlatformError::ConflictingHistory);
        }
        self.archive.protect_batch(&self.instance, old, checksum).map_err(store_error)?;
        if db::format(&tx).map_err(store_error)? == db::V1 {
            self.archive.protect_v1(&self.instance, old, checksum).map_err(store_error)?;
            tx.pragma_update(None, "user_version", db::V2).map_err(|_| PlatformError::Unavailable)?;
        }
        if !bound {
            tx.execute("INSERT INTO receipts(request_hash, payload_hash) VALUES(?1, ?2)", (owner, value))
                .map_err(|_| PlatformError::Unavailable)?;
        }
        {
            let mut insert = tx.prepare("INSERT INTO entries(position, body) VALUES(?1, ?2)")
                .map_err(|_| PlatformError::Unavailable)?;
            for r in &plan.records {
                let body = serde_json::to_string(r).map_err(|_| PlatformError::Unavailable)?;
                insert.execute((r.facts_revision, body)).map_err(|_| PlatformError::Unavailable)?;
                #[cfg(test)]
                crate::store::tests::checkpoint("manual-replay-after-insert");
            }
        }
        let changed = tx.execute(
            "UPDATE manual_profile SET revision = ?1, undo = NULL WHERE revision = ?2",
            (state.revision, old),
        ).map_err(|_| PlatformError::Unavailable)?;
        if changed != 1 { return Err(PlatformError::VersionConflict); }
        db::update_checksum(&tx).map_err(store_error)?;
        self.archive.verify_live(&self.instance).map_err(store_error)?;
        self.archive.check_baseline(&self.instance, old, checksum).map_err(store_error)?;
        tx.commit().map_err(|_| PlatformError::Unavailable)?;
        self.refresh_automatic();
        Ok(())
    }
}
