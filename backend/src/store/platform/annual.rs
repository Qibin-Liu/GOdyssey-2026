//! PSN 年度卡仅在本机 PSN 来源的私有游标内保存。年度展示值不转为游玩或奖杯事实。
//! 两次摘要只绑定当前预览与确认。数据库、恢复副本的一致性由 ProfileStore 统一维护。

use std::collections::{BTreeMap, BTreeSet};

use chrono::{Datelike, NaiveDate};

use super::private_cards::{CardChange, CardKind};
use super::{
    PlatformError, PlatformInput, ProfileStore, PsnAnnualCard, PsnDisplayDuration,
    parse_date, slot_source_id,
};

pub(super) type AnnualChange = CardChange;
const KIND: CardKind = CardKind::Psn;
const MAX_CARDS: usize = 128;
const MAX_TITLES: usize = 20;
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

// 保留原显示单位、十进制文本和尾零，不计算秒数。
fn validate_duration(value: &PsnDisplayDuration) -> Result<(), PlatformError> {
    if value.precision != "displayed" || !matches!(value.unit.as_str(), "hours" | "minutes") {
        return Err(PlatformError::invalid("duration"));
    }
    let raw = value.value.as_str();
    let (whole, decimal) = raw.split_once('.').map_or((raw, None), |(w, f)| (w, Some(f)));
    if raw.len() > 24 || whole.is_empty() || (whole.len() > 1 && whole.starts_with('0'))
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || decimal.is_some_and(|d| d.is_empty() || !d.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(PlatformError::invalid("durationValue"));
    }
    Ok(())
}

fn canonical_card(card: &PsnAnnualCard) -> Result<PsnAnnualCard, PlatformError> {
    if card.source != "wrap-up" || card.coverage != "partial" || !(2018..=2030).contains(&card.year) {
        return Err(PlatformError::invalid("annual"));
    }
    if !(1..=MAX_SAFE_INTEGER).contains(&card.revision) {
        return Err(PlatformError::invalid("revision"));
    }
    if card.viewed_on.len() > 10 {
        return Err(PlatformError::invalid("viewedOn"));
    }
    let viewed = parse_date(&card.viewed_on, "viewedOn", 2018, NaiveDate::MAX)?;
    if viewed.year() < i32::from(card.year) || viewed.year() > 9999 {
        return Err(PlatformError::invalid("viewedOn"));
    }
    if let Some(duration) = &card.duration {
        validate_duration(duration)?;
    }
    let titles = card.frequent_titles.as_deref().unwrap_or_default();
    let milestones = card.trophy_milestones.as_deref().unwrap_or_default();
    if titles.len() > MAX_TITLES || milestones.len() > 5 {
        return Err(PlatformError::invalid("annualLimit"));
    }
    if card.duration.is_none() && titles.is_empty() && milestones.is_empty() {
        return Err(PlatformError::invalid("annual"));
    }
    let mut clean_titles = Vec::with_capacity(titles.len());
    for title in titles {
        if title.len() > 800 || title.trim().is_empty() || title.chars().count() > 200
            || title.chars().any(char::is_control)
        {
            return Err(PlatformError::invalid("frequentTitles"));
        }
        clean_titles.push(title.trim().to_owned());
    }
    let mut kinds = BTreeSet::new();
    for milestone in milestones {
        if !matches!(milestone.kind.as_str(), "all" | "bronze" | "silver" | "gold" | "platinum")
            || !kinds.insert(milestone.kind.as_str()) || milestone.count > MAX_SAFE_INTEGER
        {
            return Err(PlatformError::invalid("trophyMilestones"));
        }
    }
    let mut milestones = milestones.to_vec();
    milestones.sort_unstable_by(|a, b| a.kind.cmp(&b.kind));
    Ok(PsnAnnualCard {
        source: "wrap-up".into(),
        coverage: "partial".into(),
        year: card.year,
        revision: card.revision,
        viewed_on: viewed.to_string(),
        duration: card.duration.clone(),
        frequent_titles: (!clean_titles.is_empty()).then_some(clean_titles),
        trophy_milestones: (!milestones.is_empty()).then_some(milestones),
    })
}

// 修订号在各年内独立递增，保留较早修订供核对。相同修订永不以另一份内容覆盖。
fn merged_cards(existing: Vec<PsnAnnualCard>, incoming: &[PsnAnnualCard])
    -> Result<Vec<PsnAnnualCard>, PlatformError>
{
    if incoming.len() > MAX_CARDS {
        return Err(PlatformError::invalid("annualLimit"));
    }
    let mut records: BTreeMap<_, _> = existing.into_iter()
        .map(|card| ((card.year, card.revision), card)).collect();
    for raw in incoming {
        let card = canonical_card(raw)?;
        let key = (card.year, card.revision);
        if let Some(previous) = records.get(&key) {
            if previous != &card {
                return Err(PlatformError::ConflictingHistory);
            }
        } else {
            if records.len() == MAX_CARDS {
                return Err(PlatformError::invalid("annualLimit"));
            }
            records.insert(key, card);
        }
    }
    let cards: Vec<_> = records.into_values().rev().collect();
    if cards.windows(2).any(|pair| {
        pair[0].year == pair[1].year && pair[0].viewed_on < pair[1].viewed_on
    }) {
        return Err(PlatformError::ConflictingHistory);
    }
    Ok(cards)
}

fn decoded(source_id: &str, bytes: &[u8]) -> Result<Vec<PsnAnnualCard>, PlatformError> {
    let cards: Vec<PsnAnnualCard> = KIND.decode(source_id, bytes)?;
    let verified = merged_cards(Vec::new(), &cards).map_err(|_| PlatformError::Unavailable)?;
    if verified != cards {
        return Err(PlatformError::Unavailable);
    }
    Ok(verified)
}

/// 只读本机已确认年度卡，按年份、修订倒序返回。同一年的多张卡不可相加。
pub fn psn_cards(profile: &ProfileStore, source_id: &str) -> Result<Vec<PsnAnnualCard>, PlatformError> {
    decoded(source_id, &KIND.published_cursor(profile, source_id)?)
}

pub(super) fn prepare(
    profile: Option<&ProfileStore>,
    input: &PlatformInput,
    source_id: &str,
) -> Result<Option<AnnualChange>, PlatformError> {
    let PlatformInput::PsnWrapUp(wrap) = input else {
        // Gameplay 的 SupplementPlay 原样保留游标，其他平台有各自的游标。
        return Ok(None);
    };
    if slot_source_id("psn", wrap.slot)? != source_id {
        return Err(PlatformError::invalid("sourceId"));
    }
    let previous = profile.map(|p| KIND.published_cursor(p, source_id))
        .transpose()?.unwrap_or_default();
    if previous.is_empty() && wrap.annual.is_empty() {
        return Ok(None);
    }
    let existing = decoded(source_id, &previous)?;
    let before = existing.len();
    let merged = merged_cards(existing, &wrap.annual)?;
    let added = merged.len() - before;
    let mut notes = Vec::new();
    if !wrap.annual.is_empty() {
        if added == 0 {
            notes.push("这些 PSN 年度卡已经保存在本机，本次没有新增年度修订。".into());
        } else {
            notes.push(format!("确认后将在本机新增 {added} 张 PSN 年度卡，不拆分为月份、作品或单项奖杯。"));
        }
        let mut years: BTreeSet<_> = wrap.annual.iter().map(|card| card.year).collect();
        for card in &merged {
            if years.remove(&card.year) {
                notes.push(format!(
                    "{} 年以修订 #{} 为准。旧修订仅供核对，不与本年总数相加。",
                    card.year, card.revision
                ));
            }
        }
    }
    let replacement = (added != 0).then(|| KIND.encode(source_id, merged)).transpose()?;
    Ok(Some(KIND.change(source_id, previous, replacement, notes)))
}

#[cfg(test)]
mod tests;
