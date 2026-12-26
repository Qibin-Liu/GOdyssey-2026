mod history;
#[cfg(test)]
mod gameplay_tests;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, NaiveDate, NaiveDateTime, SecondsFormat, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use super::{
    CommitMode, NormalizedPatch, PlatformError, clean_text, parse_date, short_slug_hash,
    slot_source_id,
};
use crate::{
    CheckedV2, Coverage, Event, Game, Grain, Mode, Play, ReadView, Source, UnlockBatch, Window, build_v2,
};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnGameplayInput {
    #[serde(default)]
    pub slot: Option<u16>,
    pub rows: Vec<PsnGameplayRow>,
    #[serde(default)]
    pub ignored_sheets: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnGameplayRow {
    pub title: String,
    pub played_at: String,
    /// 必须提供该键。未标单位的数字传 null，仅保留日期；明确的零秒按 0 保留。
    #[serde(deserialize_with = "Option::deserialize")]
    pub duration_seconds: Option<u64>,
    #[serde(default)]
    pub total_sessions: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PsnEdition {
    Ps4,
    Ps5,
    Combined,
    Unspecified,
}

impl PsnEdition {
    fn device_label(self) -> &'static str {
        match self {
            Self::Ps4 => "PS4",
            Self::Ps5 => "PS5",
            Self::Combined => "PS4 / PS5",
            Self::Unspecified => "PlayStation",
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnDisplayDuration {
    pub value: String,
    pub unit: String,
    #[serde(default = "default_displayed")]
    pub precision: String,
}

fn default_displayed() -> String {
    "displayed".into()
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnMilestone {
    pub kind: String,
    pub count: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnAnnualCard {
    #[serde(default = "default_wrap_up")]
    pub source: String,
    pub year: u16,
    pub revision: u64,
    pub viewed_on: String,
    #[serde(default = "default_partial")]
    pub coverage: String,
    #[serde(default)]
    pub duration: Option<PsnDisplayDuration>,
    #[serde(default)]
    pub frequent_titles: Option<Vec<String>>,
    #[serde(default)]
    pub trophy_milestones: Option<Vec<PsnMilestone>>,
}

fn default_wrap_up() -> String {
    "wrap-up".into()
}

fn default_partial() -> String {
    "partial".into()
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnVersionEntry {
    pub id: String,
    pub title: String,
    pub edition: PsnEdition,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnLifetimeEntry {
    #[serde(default = "default_game_details")]
    pub source: String,
    pub version: String,
    pub viewed_on: String,
    pub duration: PsnDisplayDuration,
}

fn default_game_details() -> String {
    "game-details".into()
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnTrophyEntry {
    #[serde(default = "default_trophy_details")]
    pub source: String,
    pub version: String,
    pub group: String,
    pub id: String,
    pub grade: String,
    #[serde(default = "default_earned")]
    pub earned: bool,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub earned_on: Option<String>,
    #[serde(default)]
    pub earned_at: Option<String>,
}

fn default_trophy_details() -> String {
    "trophy-details".into()
}

const fn default_earned() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PsnWrapUpInput {
    #[serde(default)]
    pub slot: Option<u16>,
    #[serde(default)]
    pub annual: Vec<PsnAnnualCard>,
    #[serde(default)]
    pub versions: Vec<PsnVersionEntry>,
    #[serde(default)]
    pub lifetime: Vec<PsnLifetimeEntry>,
    #[serde(default)]
    pub trophies: Vec<PsnTrophyEntry>,
}

#[derive(Default)]
struct GameplayDay {
    // 一基数据行号，包括重复行。核对时整组处理，避免残留重复项再次贡献时长。
    rows: Vec<usize>,
    known_seconds: Option<u64>,
    has_unknown: bool,
    dated_duration: bool,
    timed_duration: bool,
    inconsistent: bool,
    clashes_with_history: bool,
}

impl GameplayDay {
    fn needs_review(&self) -> bool {
        // 全部为零的同日读数仍为零，不能让只留日期的回退凭空产生一个活跃日。
        self.inconsistent || self.known_seconds.is_some_and(|seconds|
            seconds > 86_400 || (seconds > 0 && self.dated_duration && self.timed_duration)
        )
    }
}

type GameplayByTitle = BTreeMap<String, (String, BTreeMap<NaiveDate, GameplayDay>)>;

fn review_gameplay(
    by_game: &mut GameplayByTitle,
    baseline: Option<&CheckedV2>,
    source_id: &str,
    zone: Tz,
) -> Result<(), PlatformError> {
    // 旧档仅能证明逐日小计。即使本批保留了时刻，也不能推论两批会话可相加。
    if let Some(base) = baseline.map(CheckedV2::view)
        && let Some(source) = base.sources.iter().find(|s| s.id == source_id && s.platform == "psn")
    {
        for game in &source.games {
            let Some((_, incoming)) = by_game.get_mut(&game.id) else { continue };
            for play in game.play.iter().flatten() {
                let Some(old) = play.seconds else { continue };
                let window = &base.windows[&play.window];
                if window.zone != zone.name() {
                    continue;
                }
                let Ok(day) = window.from.parse::<NaiveDate>() else { continue };
                let Some(group) = incoming.get_mut(&day) else { continue };
                if day.succ_opt().is_some_and(|next| next.to_string() == window.until)
                    && (group.needs_review() || group.known_seconds.is_some_and(|n| n != old))
                {
                    group.clashes_with_history = true;
                }
            }
        }
    }

    let mut dates = Vec::new();
    let mut skip = Vec::new();
    for (_, days) in by_game.values() {
        for group in days.values() {
            if group.clashes_with_history {
                skip.extend_from_slice(&group.rows);
            } else if group.needs_review() {
                dates.extend_from_slice(&group.rows);
            }
        }
    }
    if dates.is_empty() && skip.is_empty() {
        return Ok(());
    }
    // 每行只归入一个作品的一天，两个列表天然互斥且无重复。
    dates.sort_unstable();
    skip.sort_unstable();
    Err(PlatformError::GameplayReview { dates, skip })
}

// 日期没有时间信息，不能将其视作当地零点。夏令时切换时保留有歧义的当地读数。
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum GameplayStamp {
    Date(NaiveDate),
    Local(NaiveDateTime),
    Instant(DateTime<Utc>),
}

pub(super) fn normalize_gameplay(
    input: &PsnGameplayInput,
    baseline: Option<&CheckedV2>,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("psn", input.slot)?;
    if input.rows.is_empty() || input.rows.len() > 200_000 {
        return Err(PlatformError::invalid("rows"));
    }
    let today_report = now.with_timezone(&zone).date_naive();

    let mut seen = BTreeMap::new();
    let mut duplicate_count = 0usize;
    let mut unknown_count = 0usize;
    let mut by_game = GameplayByTitle::new();

    for (index, row) in input.rows.iter().enumerate() {
        let number = index + 1;
        let title = clean_text(&row.title, "title", 200)?;
        if row.duration_seconds.is_some_and(|seconds| seconds > 86_400) {
            return Err(PlatformError::invalid("durationSeconds"));
        }
        let raw_time = row.played_at.trim();
        if raw_time.is_empty() || raw_time.chars().any(char::is_control) {
            return Err(PlatformError::GameplayDate { row: number });
        }
        let (day, stamp) = parse_gameplay_time(raw_time, zone, today_report)
            .map_err(|_| PlatformError::GameplayDate { row: number })?;
        let game_id = short_slug_hash("psn-xlsx", &title);
        let date_only = matches!(stamp, GameplayStamp::Date(_));
        let entry = by_game.entry(game_id.clone()).or_insert_with(|| (title, BTreeMap::new()));
        let daily = entry.1.entry(day).or_default();
        daily.rows.push(number);
        // 同一位置的日期证据和精确读数可并存。两个不同的精确数值不能当成两场叠加。
        let key = (game_id, stamp, row.duration_seconds.is_some());
        if let Some(previous) = seen.insert(key, row.duration_seconds) {
            if previous != row.duration_seconds {
                daily.inconsistent = true;
            }
            duplicate_count += 1;
            continue;
        }
        if let Some(seconds) = row.duration_seconds {
            // 最多 20 万行，每行至多 86400 秒。超过一天时带上后续所有同组行再核对。
            *daily.known_seconds.get_or_insert(0) += seconds;
            daily.dated_duration |= date_only;
            daily.timed_duration |= !date_only;
        } else {
            daily.has_unknown = true;
            unknown_count += 1;
        }
    }

    let valid_count = seen.len();
    drop(seen);
    review_gameplay(&mut by_game, baseline, &source_id, zone)?;
    let mut windows = BTreeMap::new();
    let mut games = Vec::with_capacity(by_game.len());
    for (game_id, (title, days)) in by_game {
        let mut plays = Vec::with_capacity(days.len());
        for (day, daily) in days {
            let until = day
                .succ_opt()
                .ok_or_else(|| PlatformError::GameplayDate { row: daily.rows[0] })?;
            let win_id = format!("psn-day-{day}");
            windows.entry(win_id.clone()).or_insert_with(|| Window {
                origin: "user-import".into(),
                grain: Grain::Day,
                coverage: Coverage::Partial,
                zone: zone.name().to_owned(),
                from: day.to_string(),
                until: until.to_string(),
            });
            // 单独的零秒不推断活跃。独立的未知时长会话仍提供日期证据。
            let active = daily.has_unknown || daily.known_seconds.is_some_and(|s| s > 0);
            plays.push(Play {
                window: win_id,
                seconds: daily.known_seconds,
                active_dates: active.then(|| vec![day.to_string()]),
            });
        }
        games.push(Game {
            id: game_id,
            title,
            work_id: None,
            tags: None,
            device: Some("PlayStation".into()),
            first_played_on: None,
            last_played_on: None,
            lifetime_seconds: None,
            play: Some(plays),
            unlocks: None,
        });
    }

    let mut notes = vec![format!(
        "已从 PSN 官方个人数据导出 Gameplay Online 解析 {} 条有效记录（自动归并至 {} 款作品）。",
        valid_count,
        games.len()
    )];
    if duplicate_count > 0 {
        notes.push(format!("已合并 {duplicate_count} 条重复的游玩记录。"));
    }
    if !input.ignored_sheets.is_empty() {
        notes.push(format!(
            "已忽略其他 {} 张工作表。",
            input.ignored_sheets.len()
        ));
    }
    let mut warnings = Vec::new();
    if unknown_count > 0 {
        warnings.push(format!(
            "{unknown_count} 条记录的时长未知，仅保留游玩日期。同作同日如有明确时长，仅计入已知部分。"
        ));
    }

    let view = ReadView {
        mode: Mode::Personal,
        report_zone: zone.name().to_owned(),
        windows,
        sources: vec![Source {
            id: source_id.clone(),
            platform: "psn".into(),
            state: "ok".into(),
            last_success_at: None,
            complete_play_windows: None,
            time_shares: None,
            games,
        }],
    };
    let patch = build_v2(&view, now).map_err(super::StoreError::from)?;
    Ok(NormalizedPatch {
        platform: "psn",
        source_id,
        channel_label: "PSN 官方导出 Excel（Gameplay Online）",
        commit_mode: CommitMode::SupplementPlay,
        patch: Some(patch),
        notes,
        warnings,
    })
}

fn parse_gameplay_time(
    text: &str,
    zone: Tz,
    max_date: NaiveDate,
) -> Result<(NaiveDate, GameplayStamp), PlatformError> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(text) {
        let day = dt.with_timezone(&zone).date_naive();
        if chrono::Datelike::year(&day) < 1994 || day > max_date {
            return Err(PlatformError::invalid("playedAt"));
        }
        return Ok((day, GameplayStamp::Instant(dt.with_timezone(&Utc))));
    }
    let normalized = text.replace('/', "-");
    for fmt in [
        "%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M",
    ] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(&normalized, fmt) {
            let day = ndt.date();
            if chrono::Datelike::year(&day) < 1994 || day > max_date {
                return Err(PlatformError::invalid("playedAt"));
            }
            let stamp = match ndt.and_local_timezone(zone).single() {
                Some(dt) => GameplayStamp::Instant(dt.with_timezone(&Utc)),
                None => GameplayStamp::Local(ndt),
            };
            return Ok((day, stamp));
        }
    }
    let day = parse_date(&normalized, "playedAt", 1994, max_date)?;
    Ok((day, GameplayStamp::Date(day)))
}

pub(super) fn normalize_wrap_up(
    input: &PsnWrapUpInput,
    baseline: Option<&CheckedV2>,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("psn", input.slot)?;
    if input.annual.is_empty()
        && input.versions.is_empty()
        && input.lifetime.is_empty()
        && input.trophies.is_empty()
    {
        return Err(PlatformError::invalid("psnWrapUp"));
    }
    let today_report = now.with_timezone(&zone).date_naive();

    let mut annual_history: BTreeMap<(u16, u64), &PsnAnnualCard> = BTreeMap::new();
    for card in &input.annual {
        if card.source != "wrap-up"
            || card.coverage != "partial"
            || card.revision == 0
            || !(2018..=2030).contains(&card.year)
        {
            return Err(PlatformError::invalid("annual"));
        }
        let _ = parse_date(&card.viewed_on, "viewedOn", 2018, today_report)?;
        let has_dur = card.duration.is_some();
        let has_freq = card.frequent_titles.as_ref().is_some_and(|v| !v.is_empty());
        let has_mile = card.trophy_milestones.as_ref().is_some_and(|v| !v.is_empty());
        if !has_dur && !has_freq && !has_mile {
            return Err(PlatformError::invalid("annual"));
        }
        if let Some(dur) = &card.duration {
            let _ = parse_display_seconds(dur)?;
        }
        if let Some(miles) = &card.trophy_milestones {
            let mut kinds = BTreeSet::new();
            for m in miles {
                if !matches!(
                    m.kind.as_str(),
                    "all" | "bronze" | "silver" | "gold" | "platinum"
                ) || !kinds.insert(m.kind.as_str())
                {
                    return Err(PlatformError::invalid("trophyMilestones"));
                }
            }
        }
        if let Some(prev) = annual_history.insert((card.year, card.revision), card)
            && prev != card
        {
            return Err(PlatformError::invalid("revision"));
        }
    }

    let mut latest_annual: BTreeMap<u16, &PsnAnnualCard> = BTreeMap::new();
    for ((year, _), card) in annual_history {
        if let Some(old) = latest_annual.insert(year, card)
            && old.viewed_on > card.viewed_on
        {
            return Err(PlatformError::invalid("viewedOn"));
        }
    }

    let mut version_map: BTreeMap<String, (&str, PsnEdition)> = BTreeMap::new();
    for v in &input.versions {
        validate_psn_ref(&v.id, "versionId")?;
        let _ = clean_text(&v.title, "title", 200)?;
        if version_map
            .insert(v.id.clone(), (v.title.trim(), v.edition))
            .is_some()
        {
            return Err(PlatformError::invalid("psnVersionConflict"));
        }
    }

    let mut lifetime_map: BTreeMap<&str, (&PsnLifetimeEntry, u64)> = BTreeMap::new();
    for item in &input.lifetime {
        if item.source != "game-details" || !version_map.contains_key(item.version.as_str()) {
            return Err(PlatformError::invalid("lifetime"));
        }
        let _ = parse_date(&item.viewed_on, "viewedOn", 2013, today_report)?;
        let secs = parse_display_seconds(&item.duration)?;
        if let Some((prev, _)) = lifetime_map.insert(item.version.as_str(), (item, secs))
            && prev != item
        {
            return Err(PlatformError::invalid("psnLifetimeConflict"));
        }
    }

    let mut trophy_map: BTreeMap<(&str, &str, &str), &PsnTrophyEntry> = BTreeMap::new();
    for t in &input.trophies {
        if t.source != "trophy-details"
            || !t.earned
            || !version_map.contains_key(t.version.as_str())
        {
            return Err(PlatformError::invalid("trophies"));
        }
        validate_psn_ref(&t.group, "group")?;
        validate_psn_ref(&t.id, "trophyId")?;
        if !matches!(t.grade.as_str(), "bronze" | "silver" | "gold" | "platinum") {
            return Err(PlatformError::invalid("grade"));
        }
        if t.earned_on.is_some() == t.earned_at.is_some() {
            return Err(PlatformError::invalid("trophyDateOrInstant"));
        }
        let key = (t.version.as_str(), t.group.as_str(), t.id.as_str());
        if let Some(prev) = trophy_map.insert(key, t)
            && prev != t
        {
            return Err(PlatformError::invalid("psnTrophyConflict"));
        }
    }

    let mut notes = Vec::new();
    for (year, card) in &latest_annual {
        let dur_note = match &card.duration {
            Some(d) => format!("展示时长 {} {}", d.value, d.unit),
            None => "未填写年度总时长".into(),
        };
        notes.push(format!(
            "已核验 PSN {year} 年度回顾（修订 #{}, 查看日 {}，{}；年度卡本身不自动拆解单作或奖杯）。",
            card.revision, card.viewed_on, dur_note
        ));
    }

    let mut windows = BTreeMap::new();
    let mut games = Vec::new();

    for (ver_id, (title, edition)) in &version_map {
        let lifetime_seconds = lifetime_map.get(ver_id.as_str()).map(|(_, s)| *s);
        let mut batches: BTreeMap<String, Vec<Event>> = BTreeMap::new();
        // 三元键已按版本排序。只遍历本版奖杯，避免导入多作时反复扫描全表。
        for (&(v, group, tid), trophy) in trophy_map.range((ver_id.as_str(), "", "")..) {
            if v != ver_id.as_str() {
                break;
            }
            let event_id = format!("{group}:{tid}");
            let event_title = trophy
                .title
                .as_deref()
                .map(|s| clean_text(s, "trophyTitle", 200))
                .transpose()?;
            if let Some(day_str) = &trophy.earned_on {
                let day = parse_date(day_str, "earnedOn", 2008, today_report)?;
                let until = day.succ_opt().ok_or(PlatformError::invalid("earnedOn"))?;
                let win_id = format!("psn-trophy-day-{day}");
                windows.entry(win_id.clone()).or_insert_with(|| Window {
                    origin: "user-import".into(),
                    grain: Grain::Day,
                    coverage: Coverage::Partial,
                    zone: zone.name().to_owned(),
                    from: day.to_string(),
                    until: until.to_string(),
                });
                batches.entry(win_id).or_default().push(Event {
                    id: event_id,
                    kind: trophy.grade.clone(),
                    title: event_title,
                    at: None,
                });
            } else if let Some(at_str) = &trophy.earned_at {
                if at_str.ends_with("-00:00") {
                    return Err(PlatformError::invalid("earnedAt"));
                }
                let parsed = DateTime::parse_from_rfc3339(at_str)
                    .map_err(|_| PlatformError::invalid("earnedAt"))?;
                let utc_at = parsed.with_timezone(&Utc);
                if chrono::Datelike::year(&utc_at) < 2008 || utc_at > now {
                    return Err(PlatformError::invalid("earnedAt"));
                }
                let day = utc_at.date_naive();
                let until = day.succ_opt().ok_or(PlatformError::invalid("earnedAt"))?;
                let win_id = format!("psn-trophy-utc-{day}");
                windows.entry(win_id.clone()).or_insert_with(|| Window {
                    origin: "user-import".into(),
                    grain: Grain::Day,
                    coverage: Coverage::Partial,
                    zone: "UTC".into(),
                    from: day.to_string(),
                    until: until.to_string(),
                });
                batches.entry(win_id).or_default().push(Event {
                    id: event_id,
                    kind: trophy.grade.clone(),
                    title: event_title,
                    at: Some(utc_at.to_rfc3339_opts(SecondsFormat::AutoSi, true)),
                });
            }
        }

        if lifetime_seconds.is_none() && batches.is_empty() {
            continue;
        }
        games.push(Game {
            id: format!("psn-ver-{ver_id}"),
            title: (*title).to_owned(),
            work_id: None,
            tags: None,
            device: Some(edition.device_label().into()),
            first_played_on: None,
            last_played_on: None,
            lifetime_seconds,
            play: None,
            unlocks: (!batches.is_empty()).then(|| {
                batches
                    .into_iter()
                    .map(|(window, events)| UnlockBatch { window, events })
                    .collect()
            }),
        });
    }

    history::reconcile(&mut games, &mut windows, &mut notes, baseline, &source_id, zone)?;
    games.retain(|game| game.lifetime_seconds.is_some() || game.unlocks.is_some());
    if games.is_empty() {
        return Ok(NormalizedPatch {
            platform: "psn",
            source_id,
            channel_label: "PSN 年度回顾与分版奖杯",
            commit_mode: CommitMode::Accept,
            patch: None,
            notes,
            warnings: Vec::new(),
        });
    }

    let view = ReadView {
        mode: Mode::Personal,
        report_zone: zone.name().to_owned(),
        windows,
        sources: vec![Source {
            id: source_id.clone(),
            platform: "psn".into(),
            state: "ok".into(),
            last_success_at: Some(now.to_rfc3339_opts(SecondsFormat::Secs, true)),
            complete_play_windows: None,
            time_shares: None,
            games,
        }],
    };
    let patch = build_v2(&view, now).map_err(super::StoreError::from)?;
    Ok(NormalizedPatch {
        platform: "psn",
        source_id,
        channel_label: "PSN 年度回顾与分版奖杯",
        commit_mode: CommitMode::Accept,
        patch: Some(patch),
        notes,
        warnings: Vec::new(),
    })
}

fn validate_psn_ref(text: &str, field: &'static str) -> Result<(), PlatformError> {
    let bytes = text.as_bytes();
    if bytes.is_empty()
        || bytes.len() > 64
        || !bytes[0].is_ascii_lowercase()
        || !bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_')
    {
        return Err(PlatformError::invalid(field));
    }
    Ok(())
}

fn parse_display_seconds(dur: &PsnDisplayDuration) -> Result<u64, PlatformError> {
    if dur.precision != "displayed" {
        return Err(PlatformError::invalid("precision"));
    }
    let mult: u64 = match dur.unit.as_str() {
        "hours" => 3600,
        "minutes" => 60,
        _ => return Err(PlatformError::invalid("unit")),
    };
    let raw = dur.value.trim();
    if raw.is_empty() || raw.len() > 24 || raw.starts_with('-') {
        return Err(PlatformError::invalid("durationValue"));
    }
    let (whole_str, frac_str) = match raw.split_once('.') {
        Some((w, f)) => {
            if w.is_empty() || f.is_empty() || !f.bytes().all(|b| b.is_ascii_digit()) {
                return Err(PlatformError::invalid("durationValue"));
            }
            (w, f)
        }
        None => (raw, ""),
    };
    if !whole_str.bytes().all(|b| b.is_ascii_digit())
        || (whole_str.len() > 1 && whole_str.starts_with('0'))
    {
        return Err(PlatformError::invalid("durationValue"));
    }
    let whole: u64 = whole_str
        .parse()
        .map_err(|_| PlatformError::invalid("durationValue"))?;
    let base = whole
        .checked_mul(mult)
        .ok_or(PlatformError::invalid("durationValue"))?;
    let extra = if frac_str.is_empty() {
        0
    } else {
        let scale = 10u128
            .checked_pow(frac_str.len() as u32)
            .ok_or(PlatformError::invalid("durationValue"))?;
        let num: u128 = frac_str
            .parse()
            .map_err(|_| PlatformError::invalid("durationValue"))?;
        let rounded = num
            .checked_mul(u128::from(mult))
            .and_then(|v| v.checked_add(scale / 2))
            .ok_or(PlatformError::invalid("durationValue"))?
            / scale;
        u64::try_from(rounded).map_err(|_| PlatformError::invalid("durationValue"))?
    };
    let total = base
        .checked_add(extra)
        .filter(|&s| s <= 9_007_199_254_740_991)
        .ok_or(PlatformError::invalid("durationValue"))?;
    Ok(total)
}
