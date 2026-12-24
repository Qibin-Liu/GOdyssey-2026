use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Datelike, NaiveDate, SecondsFormat, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use super::{
    CommitMode, NormalizedPatch, PlatformError, clean_text, parse_date, short_slug_hash,
    slot_source_id,
};
use crate::{
    Coverage, Event, Game, Grain, Mode, Play, ReadView, Source, UnlockBatch, Window, build_v2,
};

const XBOX_360_LAUNCH_DATE: &str = "2005-11-22";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct XboxStructuredInput {
    #[serde(default)]
    pub slot: Option<u16>,
    pub titles: Vec<XboxTitleEntry>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct XboxTitleEntry {
    #[serde(default)]
    pub scid: Option<String>,
    #[serde(default)]
    pub title_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub device: Option<String>,
    #[serde(default)]
    pub minutes_played: Option<u64>,
    #[serde(default)]
    pub sessions: Vec<XboxSessionEntry>,
    #[serde(default)]
    pub achievements: Vec<XboxAchievementEntry>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct XboxSessionEntry {
    pub date: String,
    #[serde(default)]
    pub minutes: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct XboxAchievementEntry {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default = "default_unlocked")]
    pub unlocked: bool,
    #[serde(default)]
    pub is_revoked: bool,
    /// `None` 表示 Xbox 360 离线等无时刻成就（仅计入生涯解锁，不生成月份）。
    /// 严禁传入 `0001-01-01` 或 `1970-01-01` 等哨兵时刻（检测到即整批拒绝）。
    #[serde(default)]
    pub time_unlocked: Option<String>,
}

const fn default_unlocked() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NintendoActivityInput {
    #[serde(default)]
    pub slot: Option<u16>,
    pub titles: Vec<NintendoTitleEntry>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NintendoTitleEntry {
    #[serde(default)]
    pub title_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub device: Option<String>,
    #[serde(default)]
    pub first_played_on: Option<String>,
    #[serde(default)]
    pub last_played_on: Option<String>,
    /// 仅当官方显示为精确数值时填写；若同时带有约数/门槛文本（如「至少 50 小时」），将不转写精确秒数。
    #[serde(default)]
    pub cumulative_minutes: Option<u64>,
    #[serde(default)]
    pub display_playtime_text: Option<String>,
    #[serde(default)]
    pub active_dates: Vec<String>,
    #[serde(default)]
    pub daily: Vec<NintendoDailyPlay>,
    #[serde(default)]
    pub device_logs: Vec<NintendoDeviceLog>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NintendoDailyPlay {
    pub date: String,
    #[serde(default)]
    pub minutes: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NintendoDeviceLog {
    pub hardware: String,
    #[serde(default)]
    pub reported_cumulative_minutes: Option<u64>,
    #[serde(default)]
    pub active_dates: Vec<String>,
    #[serde(default)]
    pub daily: Vec<NintendoDailyPlay>,
}

#[derive(Default)]
struct MergedXboxGame {
    title: String,
    devices: BTreeSet<String>,
    minutes_played: Option<u64>,
    sessions_by_day: BTreeMap<NaiveDate, Option<u64>>,
    dated_achievements: BTreeMap<String, (Option<String>, DateTime<Utc>)>,
    undated_achievements: BTreeMap<String, Option<String>>,
}

pub(super) fn normalize_xbox(
    input: &XboxStructuredInput,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("xbox", input.slot)?;
    if input.titles.is_empty() || input.titles.len() > 10_000 {
        return Err(PlatformError::invalid("titles"));
    }
    let today_report = now.with_timezone(&zone).date_naive();
    let undated_until = today_report
        .succ_opt()
        .ok_or(PlatformError::invalid("now"))?
        .to_string();

    let mut grouped: BTreeMap<String, MergedXboxGame> = BTreeMap::new();
    let mut revoked_excluded = 0usize;
    let mut play_anywhere_merged = 0usize;

    for row in &input.titles {
        let title = clean_text(&row.title, "title", 200)?;
        let game_id = resolve_xbox_game_id(row.scid.as_deref(), row.title_id.as_deref(), &title)?;
        let already_exists = grouped.contains_key(&game_id);
        let target = grouped.entry(game_id).or_default();
        if already_exists {
            play_anywhere_merged += 1;
        } else {
            target.title = title;
        }
        if let Some(dev) = &row.device {
            let clean_dev = clean_text(dev, "device", 64)?;
            target.devices.insert(clean_dev);
        }
        if let Some(mins) = row.minutes_played {
            let _ = mins
                .checked_mul(60)
                .filter(|&s| s <= 9_007_199_254_740_991)
                .ok_or(PlatformError::invalid("minutesPlayed"))?;
            // Play Anywhere 同 SCID 跨 PC 与主机导出的是同一账号累计值，按最大值消重，绝不双计相加。
            target.minutes_played = Some(target.minutes_played.map_or(mins, |old| old.max(mins)));
        }
        for s in &row.sessions {
            let day = parse_date(&s.date, "date", 2001, today_report)?;
            let secs = match s.minutes {
                Some(m) => Some(
                    m.checked_mul(60)
                        .filter(|&v| v <= 86_400 * 7)
                        .ok_or(PlatformError::invalid("sessionMinutes"))?,
                ),
                None => None,
            };
            let entry = target.sessions_by_day.entry(day).or_insert(None);
            if let Some(val) = secs {
                *entry = Some(entry.map_or(val, |old| old.max(val)));
            }
        }
        for ach in &row.achievements {
            let ach_id = clean_text(&ach.id, "achievementId", 96)?;
            let ach_title = ach
                .title
                .as_deref()
                .map(|t| clean_text(t, "achievementTitle", 200))
                .transpose()?;
            if ach.is_revoked {
                revoked_excluded += 1;
                continue;
            }
            if !ach.unlocked {
                continue;
            }
            match &ach.time_unlocked {
                None => {
                    if !target.dated_achievements.contains_key(&ach_id) {
                        target
                            .undated_achievements
                            .entry(ach_id)
                            .or_insert(ach_title);
                    }
                }
                Some(raw_ts) => {
                    let trimmed = raw_ts.trim();
                    if is_xbox_sentinel(trimmed) {
                        return Err(PlatformError::invalid("sentinelTimeUnlocked"));
                    }
                    let parsed = DateTime::parse_from_rfc3339(trimmed)
                        .map_err(|_| PlatformError::invalid("timeUnlocked"))?;
                    let utc_at = parsed.with_timezone(&Utc);
                    if utc_at.year() <= 1970 || utc_at > now {
                        return Err(PlatformError::invalid("timeUnlocked"));
                    }
                    if let Some((_, prev_at)) = target.dated_achievements.get(&ach_id)
                        && *prev_at != utc_at
                    {
                        return Err(PlatformError::ConflictingHistory);
                    }
                    target.undated_achievements.remove(&ach_id);
                    target
                        .dated_achievements
                        .insert(ach_id, (ach_title, utc_at));
                }
            }
        }
    }

    let mut windows = BTreeMap::new();
    let mut games = Vec::new();
    for (game_id, item) in grouped {
        let lifetime_seconds = item.minutes_played.map(|m| m * 60);
        let mut plays = Vec::new();
        for (day, secs) in item.sessions_by_day {
            let until = day.succ_opt().ok_or(PlatformError::invalid("date"))?;
            let win_id = format!("xbox-day-{day}");
            windows.entry(win_id.clone()).or_insert_with(|| Window {
                origin: "user-import".into(),
                grain: Grain::Day,
                coverage: Coverage::Partial,
                zone: zone.name().to_owned(),
                from: day.to_string(),
                until: until.to_string(),
            });
            plays.push(Play {
                window: win_id,
                seconds: secs,
                active_dates: Some(vec![day.to_string()]),
            });
        }

        let mut batches: BTreeMap<String, Vec<Event>> = BTreeMap::new();
        for (ach_id, (ach_title, utc_at)) in item.dated_achievements {
            let day = utc_at.date_naive();
            let until = day
                .succ_opt()
                .ok_or(PlatformError::invalid("timeUnlocked"))?;
            let win_id = format!("xbox-unlock-utc-{day}");
            windows.entry(win_id.clone()).or_insert_with(|| Window {
                origin: "user-import".into(),
                grain: Grain::Day,
                coverage: Coverage::Partial,
                zone: "UTC".into(),
                from: day.to_string(),
                until: until.to_string(),
            });
            batches.entry(win_id).or_default().push(Event {
                id: ach_id,
                kind: "achievement".into(),
                title: ach_title,
                at: Some(utc_at.to_rfc3339_opts(SecondsFormat::Secs, true)),
            });
        }
        for (ach_id, ach_title) in item.undated_achievements {
            let win_id = "xbox-undated-career".to_owned();
            windows.entry(win_id.clone()).or_insert_with(|| Window {
                origin: "user-import".into(),
                grain: Grain::Range,
                coverage: Coverage::Partial,
                zone: zone.name().to_owned(),
                from: XBOX_360_LAUNCH_DATE.into(),
                until: undated_until.clone(),
            });
            batches.entry(win_id).or_default().push(Event {
                id: ach_id,
                kind: "achievement".into(),
                title: ach_title,
                at: None,
            });
        }

        if lifetime_seconds.is_none() && plays.is_empty() && batches.is_empty() {
            continue;
        }
        let device = if item.devices.is_empty() {
            Some("Xbox".into())
        } else {
            Some(item.devices.into_iter().collect::<Vec<_>>().join(" / "))
        };
        games.push(Game {
            id: game_id,
            title: item.title,
            work_id: None,
            tags: None,
            device,
            first_played_on: None,
            last_played_on: None,
            lifetime_seconds,
            play: (!plays.is_empty()).then_some(plays),
            unlocks: (!batches.is_empty()).then(|| {
                batches
                    .into_iter()
                    .map(|(window, events)| UnlockBatch { window, events })
                    .collect()
            }),
        });
    }

    let mut notes = vec!["已按 Xbox 本机合规结构核验（支持 Play Anywhere SCID 消重与 360 离线无时刻成就归入生涯）。".to_owned()];
    if play_anywhere_merged > 0 {
        notes.push(format!(
            "已按相同 SCID 自动合并 {play_anywhere_merged} 条跨设备（PC / 主机）重复记录，避免双计。"
        ));
    }
    if revoked_excluded > 0 {
        notes.push(format!("已自动剔除 {revoked_excluded} 项已撤销（isRevoked）成就。"));
    }

    if games.is_empty() {
        return Ok(NormalizedPatch {
            platform: "xbox",
            source_id,
            channel_label: "Xbox 本机结构化导入",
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
            platform: "xbox".into(),
            state: "ok".into(),
            last_success_at: Some(now.to_rfc3339_opts(SecondsFormat::Secs, true)),
            complete_play_windows: None,
            time_shares: None,
            games,
        }],
    };
    let patch = build_v2(&view, now).map_err(super::StoreError::from)?;
    Ok(NormalizedPatch {
        platform: "xbox",
        source_id,
        channel_label: "Xbox 本机结构化导入",
        commit_mode: CommitMode::Accept,
        patch: Some(patch),
        notes,
        warnings: Vec::new(),
    })
}

fn resolve_xbox_game_id(
    scid: Option<&str>,
    title_id: Option<&str>,
    title: &str,
) -> Result<String, PlatformError> {
    if let Some(s) = scid.map(str::trim).filter(|s| !s.is_empty()) {
        if s.len() > 64
            || !s
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(PlatformError::invalid("scid"));
        }
        return Ok(format!("xbox-scid-{}", s.to_ascii_lowercase()));
    }
    if let Some(tid) = title_id.map(str::trim).filter(|s| !s.is_empty()) {
        if tid.len() > 64
            || !tid
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(PlatformError::invalid("titleId"));
        }
        return Ok(format!("xbox-tid-{}", tid.to_ascii_lowercase()));
    }
    Ok(short_slug_hash("xbox-title", title))
}

fn is_xbox_sentinel(ts: &str) -> bool {
    ts.starts_with("0001-01-01")
        || ts.starts_with("1970-01-01")
        || ts.starts_with("1601-01-01")
        || ts.starts_with("0000-")
}

#[derive(Default)]
struct MergedNintendoGame {
    title: String,
    devices: BTreeSet<String>,
    first_played_on: Option<NaiveDate>,
    last_played_on: Option<NaiveDate>,
    cumulative_minutes: Option<u64>,
    active_dates: BTreeSet<NaiveDate>,
    daily_minutes_by_hw: BTreeMap<(NaiveDate, String), u64>,
    approximate_notes: Vec<String>,
}

pub(super) fn normalize_nintendo(
    input: &NintendoActivityInput,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("nintendo", input.slot)?;
    if input.titles.is_empty() || input.titles.len() > 5_000 {
        return Err(PlatformError::invalid("titles"));
    }
    let today_report = now.with_timezone(&zone).date_naive();

    let mut grouped: BTreeMap<String, MergedNintendoGame> = BTreeMap::new();
    let mut warnings = Vec::new();

    for row in &input.titles {
        let title = clean_text(&row.title, "title", 200)?;
        let game_id = resolve_nintendo_game_id(row.title_id.as_deref(), &title)?;
        let entry = grouped.entry(game_id).or_default();
        if entry.title.is_empty() {
            entry.title = title.clone();
        }
        let default_hw = match &row.device {
            Some(d) => normalize_nintendo_device(d)?,
            None => "Switch".to_owned(),
        };
        if row.device.is_some() || row.device_logs.is_empty() {
            entry.devices.insert(default_hw.clone());
        }
        if let Some(first_raw) = &row.first_played_on {
            let d = parse_date(first_raw, "firstPlayedOn", 2017, today_report)?;
            entry.first_played_on = Some(entry.first_played_on.map_or(d, |old| old.min(d)));
        }
        if let Some(last_raw) = &row.last_played_on {
            let d = parse_date(last_raw, "lastPlayedOn", 2017, today_report)?;
            entry.last_played_on = Some(entry.last_played_on.map_or(d, |old| old.max(d)));
        }
        if let (Some(f), Some(l)) = (entry.first_played_on, entry.last_played_on)
            && f > l
        {
            return Err(PlatformError::invalid("lastPlayedOn"));
        }

        let is_approx = row
            .display_playtime_text
            .as_deref()
            .is_some_and(has_approximate_marker);
        if let Some(note) = &row.display_playtime_text {
            let clean_note = clean_text(note, "displayPlaytimeText", 120)?;
            if is_approx {
                entry.approximate_notes.push(clean_note);
            }
        }
        if let Some(mins) = row.cumulative_minutes {
            if is_approx {
                warnings.push(format!(
                    "《{title}》附带约数/门槛描述，已跳过精确累计秒数写入，仅保留日期足迹。"
                ));
            } else {
                let _ = mins
                    .checked_mul(60)
                    .filter(|&s| s <= 9_007_199_254_740_991)
                    .ok_or(PlatformError::invalid("cumulativeMinutes"))?;
                entry.cumulative_minutes =
                    Some(entry.cumulative_minutes.map_or(mins, |old| old.max(mins)));
            }
        }

        for raw_d in &row.active_dates {
            let d = parse_date(raw_d, "activeDates", 2017, today_report)?;
            entry.active_dates.insert(d);
        }
        for d_play in &row.daily {
            let d = parse_date(&d_play.date, "date", 2017, today_report)?;
            entry.active_dates.insert(d);
            if let Some(mins) = d_play.minutes {
                if mins > 1440 {
                    return Err(PlatformError::invalid("dailyMinutes"));
                }
                record_hw_daily(&mut entry.daily_minutes_by_hw, d, &default_hw, mins)?;
            }
        }
        for log in &row.device_logs {
            let hw = normalize_nintendo_device(&log.hardware)?;
            entry.devices.insert(hw.clone());
            if let Some(mins) = log.reported_cumulative_minutes {
                let _ = mins
                    .checked_mul(60)
                    .filter(|&s| s <= 9_007_199_254_740_991)
                    .ok_or(PlatformError::invalid("reportedCumulativeMinutes"))?;
                // 同账号跨 Switch 与 Switch 2 的同步累计总时长取最大值，防止双计。
                entry.cumulative_minutes =
                    Some(entry.cumulative_minutes.map_or(mins, |old| old.max(mins)));
            }
            for raw_d in &log.active_dates {
                let d = parse_date(raw_d, "activeDates", 2017, today_report)?;
                entry.active_dates.insert(d);
            }
            for d_play in &log.daily {
                let d = parse_date(&d_play.date, "date", 2017, today_report)?;
                entry.active_dates.insert(d);
                if let Some(mins) = d_play.minutes {
                    if mins > 1440 {
                        return Err(PlatformError::invalid("dailyMinutes"));
                    }
                    record_hw_daily(&mut entry.daily_minutes_by_hw, d, &hw, mins)?;
                }
            }
        }
    }

    let mut windows = BTreeMap::new();
    let mut games = Vec::new();
    for (game_id, item) in grouped {
        let mut daily_totals: BTreeMap<NaiveDate, u64> = BTreeMap::new();
        for ((day, _hw), mins) in &item.daily_minutes_by_hw {
            let sum = daily_totals.entry(*day).or_insert(0);
            *sum = sum
                .checked_add(mins * 60)
                .ok_or(PlatformError::invalid("dailyMinutes"))?;
        }

        if !item.approximate_notes.is_empty() {
            warnings.push(format!(
                "《{}》显示为约数/门槛（{}），按契约未折算为精确秒数。",
                item.title,
                item.approximate_notes.join(" / ")
            ));
        }

        let mut all_days = item.active_dates.clone();
        all_days.extend(daily_totals.keys().copied());
        if let Some(first) = item.first_played_on
            && all_days.iter().any(|&d| d < first)
        {
            return Err(PlatformError::invalid("firstPlayedOn"));
        }
        if let Some(last) = item.last_played_on
            && all_days.iter().any(|&d| d > last)
        {
            return Err(PlatformError::invalid("lastPlayedOn"));
        }

        let mut plays = Vec::new();
        for day in all_days {
            let until = day.succ_opt().ok_or(PlatformError::invalid("date"))?;
            let win_id = format!("nintendo-day-{day}");
            windows.entry(win_id.clone()).or_insert_with(|| Window {
                origin: "user-import".into(),
                grain: Grain::Day,
                coverage: Coverage::Partial,
                zone: zone.name().to_owned(),
                from: day.to_string(),
                until: until.to_string(),
            });
            let secs = daily_totals.get(&day).copied();
            let active = if secs == Some(0) && !item.active_dates.contains(&day) {
                None
            } else {
                Some(vec![day.to_string()])
            };
            if secs.is_some() || active.is_some() {
                plays.push(Play {
                    window: win_id,
                    seconds: secs,
                    active_dates: active,
                });
            }
        }

        let sum_daily_secs: u64 = daily_totals.values().sum();
        let lifetime_seconds = match item.cumulative_minutes.map(|m| m * 60) {
            Some(cum) => Some(cum.max(sum_daily_secs)),
            None => None,
        };

        if lifetime_seconds.is_none()
            && plays.is_empty()
            && item.first_played_on.is_none()
            && item.last_played_on.is_none()
        {
            continue;
        }

        let device = if item.devices.len() >= 2 {
            Some("Switch / Switch 2".into())
        } else {
            item.devices.into_iter().next().or_else(|| Some("Switch".into()))
        };

        games.push(Game {
            id: game_id,
            title: item.title,
            work_id: None,
            tags: None,
            device,
            first_played_on: item.first_played_on.map(|d| d.to_string()),
            last_played_on: item.last_played_on.map(|d| d.to_string()),
            lifetime_seconds,
            play: (!plays.is_empty()).then_some(plays),
            // Nintendo 协议层强约束零成就字段，界面自动隐藏成就栏。
            unlocks: None,
        });
    }

    let notes = vec![
        "Nintendo Switch / Switch 2 活动记录已核验（同账号双机消重、约数门槛不虚构秒数、无系统成就字段）。"
            .to_owned(),
    ];

    if games.is_empty() {
        return Ok(NormalizedPatch {
            platform: "nintendo",
            source_id,
            channel_label: "Nintendo Switch / Switch 2 游玩记录",
            commit_mode: CommitMode::Accept,
            patch: None,
            notes,
            warnings,
        });
    }

    let view = ReadView {
        mode: Mode::Personal,
        report_zone: zone.name().to_owned(),
        windows,
        sources: vec![Source {
            id: source_id.clone(),
            platform: "nintendo".into(),
            state: "ok".into(),
            last_success_at: Some(now.to_rfc3339_opts(SecondsFormat::Secs, true)),
            complete_play_windows: None,
            time_shares: None,
            games,
        }],
    };
    let patch = build_v2(&view, now).map_err(super::StoreError::from)?;
    Ok(NormalizedPatch {
        platform: "nintendo",
        source_id,
        channel_label: "Nintendo Switch / Switch 2 游玩记录",
        commit_mode: CommitMode::Accept,
        patch: Some(patch),
        notes,
        warnings,
    })
}

fn record_hw_daily(
    map: &mut BTreeMap<(NaiveDate, String), u64>,
    day: NaiveDate,
    hw: &str,
    mins: u64,
) -> Result<(), PlatformError> {
    if let Some(&old) = map.get(&(day, hw.to_owned())) {
        if old != mins {
            return Err(PlatformError::ConflictingHistory);
        }
    } else {
        map.insert((day, hw.to_owned()), mins);
    }
    Ok(())
}

fn resolve_nintendo_game_id(
    title_id: Option<&str>,
    title: &str,
) -> Result<String, PlatformError> {
    if let Some(tid) = title_id.map(str::trim).filter(|s| !s.is_empty()) {
        if tid.len() > 64
            || !tid
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(PlatformError::invalid("titleId"));
        }
        return Ok(format!("nsw-{}", tid.to_ascii_lowercase()));
    }
    Ok(short_slug_hash("nsw-title", title))
}

fn normalize_nintendo_device(raw: &str) -> Result<String, PlatformError> {
    let trimmed = clean_text(raw, "device", 32)?;
    let lower = trimmed.to_ascii_lowercase().replace(' ', "");
    match lower.as_str() {
        "switch" | "nintendoswitch" | "switchlite" | "switcholed" => Ok("Switch".into()),
        "switch2" | "nintendoswitch2" => Ok("Switch 2".into()),
        "switch/switch2" => Ok("Switch / Switch 2".into()),
        _ => Err(PlatformError::invalid("device")),
    }
}

fn has_approximate_marker(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    for marker in [
        "至少", "约", "少于", "不足", "以上", "左右", "游玩过", "at least", "or more",
        "less than", "a little while", "~", "+",
    ] {
        if lower.contains(marker) {
            return true;
        }
    }
    false
}
