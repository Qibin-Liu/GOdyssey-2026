use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Datelike, Months, NaiveDate, SecondsFormat, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    CommitMode, NormalizedPatch, PlatformError, clean_text, parse_date, slot_source_id,
};
use crate::{
    CheckedV2, Coverage, Event, Game, Grain, Mode, Play, ReadView, Source, TimeShare, UnlockBatch,
    Window, build_v2,
};

const MAX_WIRE_BYTES: usize = 8 * 1024 * 1024;
const STEAM_LAUNCH_DATE: &str = "2003-09-12";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum SteamScope {
    SingleOwned { app_id: u32 },
    SingleWithAchievements { app_id: u32 },
    FullLibrary { include_achievements: bool },
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SteamOfficialInput {
    #[serde(default)]
    pub slot: Option<u16>,
    /// 64 位十进制 SteamID 字符串（仅在本轮一致性比对中使用，不写入快照或来源 ID）。
    pub subject: String,
    pub scope: SteamScope,
    pub owned_json: String,
    #[serde(default)]
    pub achievements_json: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SteamReplayInput {
    #[serde(default)]
    pub slot: Option<u16>,
    pub year: u16,
    #[serde(default = "default_true")]
    pub december_partial: bool,
    #[serde(default)]
    pub cutoff_date: Option<String>,
    #[serde(default)]
    pub monthly_shares: Vec<ReplayMonthShare>,
    #[serde(default)]
    pub games: Vec<ReplayGame>,
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplayMonthShare {
    /// `YYYY-MM`
    pub month: String,
    /// `0.0 ..= 1.0`
    pub fraction: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplayGame {
    pub app_id: u32,
    pub title: String,
    pub months: Vec<ReplayGameMonth>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplayGameMonth {
    /// `YYYY-MM`
    pub month: String,
    #[serde(default)]
    pub share_fraction: Option<f64>,
    #[serde(default)]
    pub active_dates: Option<Vec<String>>,
    #[serde(default)]
    pub seconds: Option<u64>,
}

pub(super) fn normalize_official(
    input: &SteamOfficialInput,
    baseline: Option<&CheckedV2>,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("steam", input.slot)?;
    let subject: u64 = input
        .subject
        .trim()
        .parse()
        .ok()
        .filter(|&n| n > 0)
        .ok_or(PlatformError::invalid("subject"))?;
    if input.owned_json.len() > MAX_WIRE_BYTES || input.achievements_json.len() > 500 {
        return Err(PlatformError::invalid("ownedJson"));
    }
    let owned_val: Value = serde_json::from_str(&input.owned_json)
        .map_err(|_| PlatformError::invalid("ownedJson"))?;
    let response = owned_val
        .get("response")
        .and_then(Value::as_object)
        .ok_or(PlatformError::invalid("ownedJson"))?;
    let count = response
        .get("game_count")
        .and_then(Value::as_u64)
        .ok_or(PlatformError::invalid("gameCount"))?;
    let empty_vec = Vec::new();
    let raw_games = match response.get("games") {
        Some(Value::Array(arr)) => arr,
        None if count == 0 => &empty_vec,
        _ => return Err(PlatformError::invalid("games")),
    };
    if count != raw_games.len() as u64 {
        return Err(PlatformError::invalid("gameCount"));
    }

    let mut parsed_stats: BTreeMap<u32, &str> = BTreeMap::new();
    for (k, v) in &input.achievements_json {
        if v.len() > MAX_WIRE_BYTES {
            return Err(PlatformError::invalid("achievementsJson"));
        }
        let app_id: u32 = k
            .parse()
            .ok()
            .filter(|&id| id > 0)
            .ok_or(PlatformError::invalid("appId"))?;
        parsed_stats.insert(app_id, v.as_str());
    }

    match input.scope {
        SteamScope::SingleOwned { app_id } => {
            if app_id == 0
                || raw_games.len() > 1
                || !parsed_stats.is_empty()
                || raw_games
                    .first()
                    .and_then(|g| g.get("appid").and_then(Value::as_u64))
                    .is_some_and(|id| id != u64::from(app_id))
            {
                return Err(PlatformError::Forbidden);
            }
        }
        SteamScope::SingleWithAchievements { app_id } => {
            if app_id == 0
                || raw_games.len() > 1
                || raw_games
                    .first()
                    .and_then(|g| g.get("appid").and_then(Value::as_u64))
                    .is_some_and(|id| id != u64::from(app_id))
                || (!parsed_stats.is_empty()
                    && (raw_games.is_empty() || parsed_stats.keys().any(|&id| id != app_id)))
            {
                return Err(PlatformError::Forbidden);
            }
        }
        SteamScope::FullLibrary {
            include_achievements,
        } => {
            if !include_achievements && !parsed_stats.is_empty() {
                return Err(PlatformError::Forbidden);
            }
        }
    }

    let prior_source = baseline
        .and_then(|b| b.view().sources.iter().find(|s| s.id == source_id));
    let prior_games: BTreeMap<&str, &Game> = prior_source
        .into_iter()
        .flat_map(|s| &s.games)
        .map(|g| (g.id.as_str(), g))
        .collect();

    let mut seen_apps = BTreeSet::new();
    let mut games = Vec::new();
    let mut windows = BTreeMap::new();
    let mut warnings = Vec::new();
    let mut notes = Vec::new();
    let today_report = now.with_timezone(&zone).date_naive();
    let undated_until = today_report
        .succ_opt()
        .ok_or(PlatformError::invalid("now"))?
        .to_string();

    for raw in raw_games {
        let obj = raw
            .as_object()
            .ok_or(PlatformError::invalid("games"))?;
        let app_id_u64 = obj
            .get("appid")
            .and_then(Value::as_u64)
            .ok_or(PlatformError::invalid("appid"))?;
        let app_id = u32::try_from(app_id_u64)
            .ok()
            .filter(|&id| id > 0)
            .ok_or(PlatformError::invalid("appid"))?;
        if !seen_apps.insert(app_id) {
            return Err(PlatformError::invalid("appid"));
        }
        let id = app_id.to_string();
        let prior_game = prior_games.get(id.as_str()).copied();
        let title = match obj.get("name").and_then(Value::as_str) {
            Some(name) if !name.trim().is_empty() && !name.chars().any(char::is_control) => {
                name.trim().to_owned()
            }
            _ => match prior_game {
                Some(old) => old.title.clone(),
                None => format!("Steam #{app_id}"),
            },
        };

        let lifetime_seconds = match obj.get("playtime_forever") {
            None => None,
            Some(val) => {
                let mins = val
                    .as_u64()
                    .ok_or(PlatformError::invalid("playtimeForever"))?;
                let secs = mins
                    .checked_mul(60)
                    .filter(|&s| s <= 9_007_199_254_740_991)
                    .ok_or(PlatformError::invalid("playtimeForever"))?;
                if let Some(old_secs) = prior_game.and_then(|g| g.lifetime_seconds)
                    && secs < old_secs
                {
                    warnings.push(format!(
                        "《{title}》接口返回累计时长低于已确认记录，已保留原确认值供核对。"
                    ));
                    Some(old_secs)
                } else {
                    Some(secs)
                }
            }
        };

        let mut unlock_batches_map: BTreeMap<String, Vec<Event>> = BTreeMap::new();
        if let Some(raw_ach) = parsed_stats.remove(&app_id) {
            parse_steam_achievements(
                raw_ach,
                subject,
                app_id,
                now,
                zone,
                &undated_until,
                &mut windows,
                &mut unlock_batches_map,
            )?;
        }

        if lifetime_seconds.is_none() && unlock_batches_map.is_empty() {
            continue;
        }
        let unlocks = (!unlock_batches_map.is_empty()).then(|| {
            unlock_batches_map
                .into_iter()
                .map(|(window, events)| UnlockBatch { window, events })
                .collect()
        });
        games.push(Game {
            id,
            title,
            work_id: None,
            tags: None,
            device: Some("PC".into()),
            first_played_on: None,
            last_played_on: None,
            lifetime_seconds,
            play: None,
            unlocks,
        });
    }

    if !parsed_stats.is_empty() {
        return Err(PlatformError::invalid("achievementsJson"));
    }

    notes.push(match input.scope {
        SteamScope::SingleOwned { app_id } => {
            format!("单作最小核对（AppID {app_id}，仅读取持有与累计时长）。")
        }
        SteamScope::SingleWithAchievements { app_id } => {
            format!("单作核对（AppID {app_id}，含累计时长与已解锁成就）。")
        }
        SteamScope::FullLibrary {
            include_achievements,
        } => {
            if include_achievements {
                format!("全库可见作品核对（共可见 {} 款，含成就）。", seen_apps.len())
            } else {
                format!("全库可见作品核对（共可见 {} 款，不含成就）。", seen_apps.len())
            }
        }
    });

    if games.is_empty() {
        return Ok(NormalizedPatch {
            platform: "steam",
            source_id,
            channel_label: "Steam 官方 Web API",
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
            platform: "steam".into(),
            state: "ok".into(),
            last_success_at: Some(now.to_rfc3339_opts(SecondsFormat::Secs, true)),
            complete_play_windows: None,
            time_shares: None,
            games,
        }],
    };
    let patch = build_v2(&view, now).map_err(super::StoreError::from)?;
    Ok(NormalizedPatch {
        platform: "steam",
        source_id,
        channel_label: "Steam 官方 Web API",
        commit_mode: CommitMode::Accept,
        patch: Some(patch),
        notes,
        warnings,
    })
}

#[allow(clippy::too_many_arguments)]
fn parse_steam_achievements(
    raw_json: &str,
    subject: u64,
    app_id: u32,
    now: DateTime<Utc>,
    zone: Tz,
    undated_until: &str,
    windows: &mut BTreeMap<String, Window>,
    batches: &mut BTreeMap<String, Vec<Event>>,
) -> Result<(), PlatformError> {
    let root: Value = serde_json::from_str(raw_json)
        .map_err(|_| PlatformError::invalid("achievementsJson"))?;
    let ps = root
        .get("playerstats")
        .and_then(Value::as_object)
        .ok_or(PlatformError::invalid("playerstats"))?;
    let steam_id = ps
        .get("steamID")
        .and_then(Value::as_str)
        .ok_or(PlatformError::invalid("steamID"))?;
    if steam_id != subject.to_string() {
        return Err(PlatformError::Forbidden);
    }
    if let Some(reported_app) = ps.get("appid").and_then(Value::as_u64)
        && reported_app != u64::from(app_id)
    {
        return Err(PlatformError::Forbidden);
    }
    let success = ps
        .get("success")
        .and_then(Value::as_bool)
        .ok_or(PlatformError::invalid("success"))?;
    if !success {
        return Err(PlatformError::RemoteFailed {
            reason: super::Failure::Unavailable,
        });
    }
    let Some(items) = ps.get("achievements").and_then(Value::as_array) else {
        return Ok(());
    };

    let mut seen: BTreeMap<String, (u64, Option<u64>)> = BTreeMap::new();
    for item in items {
        let obj = item
            .as_object()
            .ok_or(PlatformError::invalid("achievements"))?;
        let apiname = obj
            .get("apiname")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.chars().any(char::is_control))
            .ok_or(PlatformError::invalid("apiname"))?;
        let achieved = obj
            .get("achieved")
            .and_then(Value::as_u64)
            .filter(|&v| v <= 1)
            .ok_or(PlatformError::invalid("achieved"))?;
        let unlock_raw = match obj.get("unlocktime") {
            None => None,
            Some(v) => Some(v.as_u64().ok_or(PlatformError::invalid("unlocktime"))?),
        };
        if let Some(prev) = seen.insert(apiname.to_owned(), (achieved, unlock_raw)) {
            if prev != (achieved, unlock_raw) {
                return Err(PlatformError::invalid("apiname"));
            }
            continue;
        }
        if achieved == 0 {
            continue;
        }
        let title = obj
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.chars().any(char::is_control))
            .map(str::to_owned);

        match unlock_raw {
            None | Some(0) => {
                let win = "steam-undated-career".to_owned();
                windows.entry(win.clone()).or_insert_with(|| Window {
                    origin: "official-api".into(),
                    grain: Grain::Range,
                    coverage: Coverage::Partial,
                    zone: zone.name().to_owned(),
                    from: STEAM_LAUNCH_DATE.into(),
                    until: undated_until.to_owned(),
                });
                batches.entry(win).or_default().push(Event {
                    id: apiname.to_owned(),
                    kind: "achievement".into(),
                    title,
                    at: None,
                });
            }
            Some(ts) => {
                let secs = i64::try_from(ts).map_err(|_| PlatformError::invalid("unlocktime"))?;
                let at = DateTime::from_timestamp(secs, 0)
                    .ok_or(PlatformError::invalid("unlocktime"))?;
                // 明确拒绝落在 1970 纪元年的占位时间戳与越过当前时刻的未来时间戳。
                if at.year() <= 1970 || at > now {
                    return Err(PlatformError::invalid("unlocktime"));
                }
                let day = at.date_naive();
                let until = day
                    .succ_opt()
                    .ok_or(PlatformError::invalid("unlocktime"))?;
                let win = format!("steam-unlock-utc-{day}");
                windows.entry(win.clone()).or_insert_with(|| Window {
                    origin: "official-api".into(),
                    grain: Grain::Day,
                    coverage: Coverage::Partial,
                    zone: "UTC".into(),
                    from: day.to_string(),
                    until: until.to_string(),
                });
                batches.entry(win).or_default().push(Event {
                    id: apiname.to_owned(),
                    kind: "achievement".into(),
                    title,
                    at: Some(at.to_rfc3339_opts(SecondsFormat::Secs, true)),
                });
            }
        }
    }
    Ok(())
}

pub(super) fn normalize_replay(
    input: &SteamReplayInput,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("steam", input.slot)?;
    if !(2022..=2030).contains(&input.year) {
        return Err(PlatformError::invalid("year"));
    }
    if input.monthly_shares.is_empty() && input.games.is_empty() {
        return Err(PlatformError::invalid("steamReplay"));
    }
    let year = i32::from(input.year);
    let today_report = now.with_timezone(&zone).date_naive();
    let year_start =
        NaiveDate::from_ymd_opt(year, 1, 1).ok_or(PlatformError::invalid("year"))?;
    let next_year_start =
        NaiveDate::from_ymd_opt(year + 1, 1, 1).ok_or(PlatformError::invalid("year"))?;

    let (year_until, year_grain, year_coverage) = if input.december_partial {
        let cutoff = match &input.cutoff_date {
            Some(text) => {
                let d = parse_date(text, "cutoffDate", year, today_report)?;
                if d.year() != year {
                    return Err(PlatformError::invalid("cutoffDate"));
                }
                d.succ_opt().ok_or(PlatformError::invalid("cutoffDate"))?
            }
            None => NaiveDate::from_ymd_opt(year, 12, 15)
                .ok_or(PlatformError::invalid("cutoffDate"))?,
        };
        (cutoff, Grain::Range, Coverage::Partial)
    } else {
        (next_year_start, Grain::Year, Coverage::Partial)
    };

    let mut windows = BTreeMap::new();
    let of_window_id = if input.december_partial {
        format!("steam-replay-{year}-partial-{}", year_until)
    } else {
        format!("steam-replay-{year}")
    };
    windows.insert(
        of_window_id.clone(),
        Window {
            origin: "user-import".into(),
            grain: year_grain,
            coverage: year_coverage,
            zone: zone.name().to_owned(),
            from: year_start.to_string(),
            until: year_until.to_string(),
        },
    );

    let ensure_month_window = |month_key: &str,
                               windows: &mut BTreeMap<String, Window>|
     -> Result<(String, NaiveDate, NaiveDate), PlatformError> {
        let (m_from, m_next) = parse_year_month(month_key, year)?;
        if m_from >= year_until {
            return Err(PlatformError::invalid("month"));
        }
        let (until, grain) = if input.december_partial && m_next > year_until {
            (year_until, Grain::Range)
        } else {
            (m_next, Grain::Month)
        };
        let win_id = if grain == Grain::Range {
            format!("steam-replay-{month_key}-partial-{until}")
        } else {
            format!("steam-replay-{month_key}")
        };
        windows.entry(win_id.clone()).or_insert_with(|| Window {
            origin: "user-import".into(),
            grain,
            coverage: Coverage::Partial,
            zone: zone.name().to_owned(),
            from: m_from.to_string(),
            until: until.to_string(),
        });
        Ok((win_id, m_from, until))
    };

    let mut time_shares = Vec::new();
    let mut seen_months = BTreeSet::new();
    let mut sum_source = 0.0f64;
    for row in &input.monthly_shares {
        if !row.fraction.is_finite() || !(0.0..=1.0).contains(&row.fraction) {
            return Err(PlatformError::invalid("fraction"));
        }
        let key = row.month.trim();
        if !seen_months.insert(key.to_owned()) {
            return Err(PlatformError::invalid("month"));
        }
        sum_source += row.fraction;
        let (win_id, _, _) = ensure_month_window(key, &mut windows)?;
        time_shares.push(TimeShare {
            window: win_id,
            game_id: None,
            of_window: of_window_id.clone(),
            denominator: "source".into(),
            fraction: row.fraction,
        });
    }
    if sum_source > 1.01 {
        return Err(PlatformError::invalid("monthlySharesSum"));
    }

    let mut seen_games = BTreeSet::new();
    let mut games = Vec::new();
    for g in &input.games {
        if g.app_id == 0 || !seen_games.insert(g.app_id) || g.months.is_empty() {
            return Err(PlatformError::invalid("games"));
        }
        let title = clean_text(&g.title, "title", 200)?;
        let game_id = g.app_id.to_string();
        let mut game_months = BTreeSet::new();
        let mut game_share_sum = 0.0f64;
        let mut plays = Vec::new();
        let mut has_share = false;
        for m in &g.months {
            let m_key = m.month.trim();
            if !game_months.insert(m_key.to_owned()) {
                return Err(PlatformError::invalid("month"));
            }
            let (win_id, m_from, m_until) = ensure_month_window(m_key, &mut windows)?;
            if let Some(frac) = m.share_fraction {
                if !frac.is_finite() || !(0.0..=1.0).contains(&frac) {
                    return Err(PlatformError::invalid("shareFraction"));
                }
                game_share_sum += frac;
                has_share = true;
                time_shares.push(TimeShare {
                    window: win_id.clone(),
                    game_id: Some(game_id.clone()),
                    of_window: of_window_id.clone(),
                    denominator: "game".into(),
                    fraction: frac,
                });
            }
            let active_dates = match &m.active_dates {
                Some(list) if !list.is_empty() => {
                    let mut clean_days = BTreeSet::new();
                    for raw_d in list {
                        let d = parse_date(raw_d, "activeDates", year, today_report)?;
                        if !(m_from..m_until).contains(&d) {
                            return Err(PlatformError::invalid("activeDates"));
                        }
                        clean_days.insert(d.to_string());
                    }
                    Some(clean_days.into_iter().collect::<Vec<_>>())
                }
                _ => None,
            };
            if m.seconds.is_some() || active_dates.is_some() {
                plays.push(Play {
                    window: win_id,
                    seconds: m.seconds,
                    active_dates,
                });
            } else if m.share_fraction.is_none() {
                return Err(PlatformError::invalid("gameMonthEvidence"));
            }
        }
        if game_share_sum > 1.01 {
            return Err(PlatformError::invalid("shareFraction"));
        }
        if plays.is_empty() && !has_share {
            return Err(PlatformError::invalid("games"));
        }
        games.push(Game {
            id: game_id,
            title,
            work_id: None,
            tags: None,
            device: Some("PC".into()),
            first_played_on: None,
            last_played_on: None,
            lifetime_seconds: None,
            play: (!plays.is_empty()).then_some(plays),
            unlocks: None,
        });
    }

    let mut notes = vec![format!(
        "Steam Replay {} 年度回顾离线导入（不换算虚拟小时，保留原始月份占比）。",
        input.year
    )];
    if input.december_partial {
        notes.push(format!(
            "12 月回顾统计窗口截至 {}（不含当日），已自动标为 partial 部分覆盖。",
            year_until
        ));
    }

    let view = ReadView {
        mode: Mode::Personal,
        report_zone: zone.name().to_owned(),
        windows,
        sources: vec![Source {
            id: source_id.clone(),
            platform: "steam".into(),
            state: "ok".into(),
            last_success_at: None,
            complete_play_windows: None,
            time_shares: (!time_shares.is_empty()).then_some(time_shares),
            games,
        }],
    };
    let patch = build_v2(&view, now).map_err(super::StoreError::from)?;
    Ok(NormalizedPatch {
        platform: "steam",
        source_id,
        channel_label: "Steam Replay 年度回顾（免 Key）",
        commit_mode: CommitMode::SupplementPlay,
        patch: Some(patch),
        notes,
        warnings: Vec::new(),
    })
}

fn parse_year_month(text: &str, expected_year: i32) -> Result<(NaiveDate, NaiveDate), PlatformError> {
    if text.len() != 7 || &text[4..5] != "-" {
        return Err(PlatformError::invalid("month"));
    }
    let y: i32 = text[0..4]
        .parse()
        .map_err(|_| PlatformError::invalid("month"))?;
    let m: u32 = text[5..7]
        .parse()
        .map_err(|_| PlatformError::invalid("month"))?;
    if y != expected_year || !(1..=12).contains(&m) {
        return Err(PlatformError::invalid("month"));
    }
    let from = NaiveDate::from_ymd_opt(y, m, 1).ok_or(PlatformError::invalid("month"))?;
    let until = from
        .checked_add_months(Months::new(1))
        .ok_or(PlatformError::invalid("month"))?;
    Ok((from, until))
}

/// 从 `GetOwnedGames` JSON 提取有正游玩时长的作品 AppID（按累计分钟降序，最多取 `limit` 款用于拉取成就）。
pub fn extract_top_played_steam_apps(
    owned_json: &str,
    limit: usize,
) -> Result<Vec<u32>, PlatformError> {
    if owned_json.len() > MAX_WIRE_BYTES {
        return Err(PlatformError::invalid("ownedJson"));
    }
    let root: Value = serde_json::from_str(owned_json)
        .map_err(|_| PlatformError::invalid("ownedJson"))?;
    let Some(games) = root
        .get("response")
        .and_then(|r| r.get("games"))
        .and_then(Value::as_array)
    else {
        return Ok(Vec::new());
    };
    let mut played: Vec<(u64, u32)> = Vec::new();
    for item in games {
        let Some(appid_u64) = item.get("appid").and_then(Value::as_u64) else {
            continue;
        };
        let Ok(appid) = u32::try_from(appid_u64) else {
            continue;
        };
        if appid == 0 {
            continue;
        }
        let mins = item
            .get("playtime_forever")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        if mins > 0 {
            played.push((mins, appid));
        }
    }
    played.sort_unstable_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    played.truncate(limit);
    Ok(played.into_iter().map(|(_, id)| id).collect())
}
