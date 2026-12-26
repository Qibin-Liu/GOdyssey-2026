//! Switch 档案中的游玩时长常以约数或门槛显示。只保存玩家确认的原文，
//! 不解析为数值，不写入游戏、时段、游玩日期或解锁。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use super::private_cards::{CardChange, CardKind};
use super::xbox_nintendo::{normalize_nintendo_device, resolve_nintendo_game_id};
use super::{
    NintendoTitleEntry, PlatformError, PlatformInput, ProfileStore, clean_text, slot_source_id,
};

pub(super) type SwitchChange = CardChange;
const KIND: CardKind = CardKind::Switch;
const MAX_CARDS: usize = 256;
// 仅指读数没有分机列出，不能由此断言玩家用过两台主机。
const UNSPLIT: &str = "Switch / Switch 2";
type Key = (String, String); // 作品标识和玩家明确选择的显示范围。

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SwitchNote {
    pub title: String,
    pub device: String,
    pub display_playtime_text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title_id: Option<String>,
}

// 只识别短语结构。保留原文大小写、语言、单位和精度，不从数字推导时长。
fn is_approximation(text: &str) -> bool {
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).map(|c| match c {
        '０'..='９' => char::from(b'0' + (c as u32 - '０' as u32) as u8),
        _ => c.to_ascii_lowercase(),
    }).collect();
    let raw = ["已游玩", "已遊玩", "游玩了", "遊玩了", "玩了", "playedfor", "プレイ時間は"]
        .iter().find_map(|prefix| compact.strip_prefix(prefix)).unwrap_or(&compact);
    if matches!(raw,
        "片刻" | "一会儿" | "一會兒" | "一小会儿" | "一小會兒" | "一小会" | "一小會"
        | "少しだけ" | "ちょっとだけ" | "alittlewhile" | "afewminutes"
    ) {
        return true;
    }
    let Some(start) = raw.find(|c: char| c.is_ascii_digit()) else { return false };
    let (prefix, rest) = raw.split_at(start);
    if !matches!(prefix,
        "" | "约" | "約" | "大约" | "大約" | "至少" | "超过" | "超過" | "不足" | "少于"
        | "少於" | "不到" | "约为" | "約為" | "about" | "around" | "atleast" | "lessthan"
        | "morethan" | "over" | "under" | "~" | "～" | "≈" | ">" | "<" | "≥" | "≤"
    ) {
        return false;
    }
    let end = rest.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(rest.len());
    let (amount, remaining) = rest.split_at(end);
    if amount.ends_with('.') || amount.matches('.').count() > 1 {
        return false;
    }
    let unit = remaining.strip_prefix('+').unwrap_or(remaining);
    let Some(suffix) = [
        "小时", "小時", "分鐘", "分钟", "時間", "分", "hours", "hour", "hrs", "hr", "h",
        "minutes", "minute", "mins", "min", "m",
    ].iter().find_map(|u| unit.strip_prefix(u)) else { return false };
    let lower_bound = remaining != unit
        || matches!(prefix, "至少" | "超过" | "超過" | "atleast" | "morethan" | "over" | ">" | "≥")
        || matches!(suffix, "以上" | "或以上" | "或更长" | "或更長" | "以上プレイ" | "ormore" | "+");
    let upper_bound = matches!(prefix, "不足" | "少于" | "少於" | "不到" | "lessthan" | "under" | "<" | "≤")
        || matches!(suffix, "未満" | "未満プレイ" | "orless");
    if lower_bound && upper_bound {
        return false;
    }
    (!prefix.is_empty() || remaining != unit || !suffix.is_empty()) && matches!(suffix,
        "" | "以上" | "或以上" | "或更长" | "或更長" | "左右" | "未満" | "以上プレイ"
        | "未満プレイ" | "くらい" | "ほど" | "ormore" | "orless" | "+"
    )
}

fn canonical(raw: &SwitchNote) -> Result<(Key, SwitchNote), PlatformError> {
    let title = clean_text(&raw.title, "title", 200)?;
    let device = normalize_nintendo_device(&raw.device)?;
    if !matches!(device.as_str(), "Switch" | "Switch 2" | UNSPLIT) {
        return Err(PlatformError::invalid("device"));
    }
    let display_playtime_text = clean_text(&raw.display_playtime_text, "displayPlaytimeText", 120)?;
    if !is_approximation(&display_playtime_text) {
        return Err(PlatformError::invalid("displayPlaytimeText"));
    }
    let game_id = resolve_nintendo_game_id(raw.title_id.as_deref(), &title)?;
    let title_id = raw.title_id.as_deref().map(str::trim).filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    let key = (game_id, device.clone());
    Ok((key, SwitchNote { title, device, display_playtime_text, title_id }))
}

fn decoded(source_id: &str, bytes: &[u8]) -> Result<BTreeMap<Key, SwitchNote>, PlatformError> {
    let cards: Vec<SwitchNote> = KIND.decode(source_id, bytes)?;
    if cards.len() > MAX_CARDS {
        return Err(PlatformError::Unavailable);
    }
    let mut existing = BTreeMap::new();
    for raw in cards {
        let (key, card) = canonical(&raw).map_err(|_| PlatformError::Unavailable)?;
        if raw != card || existing.last_key_value().is_some_and(|(prev, _)| prev >= &key) {
            return Err(PlatformError::Unavailable);
        }
        existing.insert(key, card);
    }
    Ok(existing)
}

/// 仅供本机个人报告侧卡展示。每部作品的各个显示范围分别保留最后确认的原文。
pub fn switch_cards(profile: &ProfileStore, source_id: &str) -> Result<Vec<SwitchNote>, PlatformError> {
    let bytes = KIND.published_cursor(profile, source_id)?;
    let mut cards: Vec<_> = decoded(source_id, &bytes)?.into_values().collect();
    cards.sort_by(|a, b| (&a.title, &a.device).cmp(&(&b.title, &b.device)));
    Ok(cards)
}

fn incoming(
    row: &NintendoTitleEntry,
    text: &str,
    notes: &mut Vec<String>,
) -> Result<Option<(Key, SwitchNote)>, PlatformError> {
    let title = clean_text(&row.title, "title", 200)?;
    let raw = clean_text(text, "displayPlaytimeText", 120)?;
    let device = row.device.as_deref().map(normalize_nintendo_device).transpose()?;
    let reason = if device.is_none() {
        Some("未注明显示范围，请核对是单机记录还是跨机合计或设备未分列的记录")
    } else if row.cumulative_minutes.is_some()
        || row.device_logs.iter().any(|log| log.reported_cumulative_minutes.is_some())
    {
        Some("同一行同时提供了约数和累计分钟，请分别核对后再录入")
    } else if !is_approximation(&raw) {
        Some("没有识别出时长约数或门槛，请按页面核对原文")
    } else {
        None
    };
    if let Some(reason) = reason {
        notes.push(format!("《{title}》本次未保存约数卡。{reason}。"));
        return Ok(None);
    }
    canonical(&SwitchNote {
        title,
        device: device.unwrap_or_default(),
        display_playtime_text: raw,
        title_id: row.title_id.clone(),
    }).map(Some)
}

pub(super) fn prepare(
    profile: Option<&ProfileStore>,
    input: &PlatformInput,
    source_id: &str,
) -> Result<Option<SwitchChange>, PlatformError> {
    let PlatformInput::NintendoActivity(activity) = input else { return Ok(None) };
    if slot_source_id("nintendo", activity.slot)? != source_id {
        return Err(PlatformError::invalid("sourceId"));
    }
    let previous = profile.map(|p| KIND.published_cursor(p, source_id))
        .transpose()?.unwrap_or_default();
    let mut current = decoded(source_id, &previous)?;
    let mut changes = BTreeMap::new();
    let mut notes = Vec::new();
    let reports = activity.titles.iter()
        .filter_map(|row| row.display_playtime_text.as_deref().map(|text| (row, text)));
    for (index, (row, raw)) in reports.enumerate() {
        if index >= MAX_CARDS {
            return Err(PlatformError::invalid("switchNoteLimit"));
        }
        let Some((key, card)) = incoming(row, raw, &mut notes)? else { continue };
        if let Some(other) = changes.insert(key, card.clone()) && other != card {
            // 同一预览中的新旧顺序没有证据，不能按粘贴行序决定。
            return Err(PlatformError::ConflictingHistory);
        }
    }
    if previous.is_empty() && changes.is_empty() && notes.is_empty() {
        return Ok(None);
    }
    // 纯侧卡不进入公开游戏清单。和本批所有行核对名称代号和显式 TitleID，
    // 避免先录约数、再录精确分钟后，同名作品出现两个无法对应的身份。
    let mut identities = BTreeMap::new();
    let prior_ids = current.values().map(|card| (&card.title, &card.title_id));
    let incoming_ids = activity.titles.iter().map(|row| (&row.title, &row.title_id));
    for (title, title_id) in prior_ids.chain(incoming_ids) {
        let key = resolve_nintendo_game_id(None, title)?;
        let explicit = title_id.as_deref().is_some_and(|s| !s.trim().is_empty());
        if identities.insert(key, explicit).is_some_and(|old| old != explicit) {
            return Err(PlatformError::invalid("nintendoIdentityConflict"));
        }
    }
    let mut changed = false;
    if !changes.is_empty() {
        notes.push("约数卡按作品和显示范围分别保留最近确认的原文，仅在本机查看，不生成游玩日期或时长统计。".into());
    }
    if changes.values().any(|card| card.device == UNSPLIT) {
        notes.push("Switch / Switch 2 表示跨机合计或设备未分列。原文单独保留，不拆分、不与单机读数相加。".into());
    }
    for (key, card) in changes {
        let label = match &card.title_id {
            Some(id) => format!("《{}》（{}，TitleID {id}）", card.title, card.device),
            None => format!("《{}》（{}）", card.title, card.device),
        };
        let text = &card.display_playtime_text;
        if let Some(prior) = current.get(&key) {
            if prior.title != card.title || prior.title_id != card.title_id {
                return Err(PlatformError::ConflictingHistory);
            }
            if prior == &card {
                notes.push(format!("{label}已保存「{text}」，本次保留原卡。"));
                continue;
            }
            notes.push(format!(
                "{label}确认后将用「{text}」替换「{}」，旧原文不再保留。",
                prior.display_playtime_text
            ));
        } else {
            if current.len() == MAX_CARDS {
                return Err(PlatformError::invalid("switchNoteLimit"));
            }
            notes.push(format!("{label}确认后将新增约数卡「{text}」。"));
        }
        current.insert(key, card);
        changed = true;
    }
    let replacement = changed.then(|| KIND.encode(source_id, current.into_values().collect()))
        .transpose()?;
    Ok(Some(KIND.change(source_id, previous, replacement, notes)))
}

#[cfg(test)]
mod tests;
