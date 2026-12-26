use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Datelike, Months, NaiveDate, SecondsFormat, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    CommitMode, Failure, NormalizedPatch, PlatformError, clean_text, parse_date, slot_source_id,
};
use crate::{
    CheckedV2, Coverage, Event, Game, Grain, Mode, Play, ReadView, Source, TimeShare, UnlockBatch,
    Window, build_v2,
};

#[cfg(test)]
mod tests;

const MAX_WIRE_BYTES: usize = 8 * 1024 * 1024;
const STEAM_LAUNCH_DATE: NaiveDate = NaiveDate::from_ymd_opt(2003, 9, 12).unwrap();

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "mode", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum SteamScope {
    SingleOwned { app_id: u32 },
    SingleWithAchievements { app_id: u32 },
    FullLibrary { include_achievements: bool },
    /// 可见库的累计时长和第 page 批成就。页号从 1 开始，每批须由用户单独发起。
    AchievementPage { page: u16 },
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

// SteamID64 仅接受公开宇宙中个人账号的桌面实例。账号段为非零 uint32。
const INDIVIDUAL_BASE: u64 = 76_561_197_960_265_728;
const MAX_LIVE_ACHIEVEMENT_APPS: usize = 40;

// 用具名字段解码，拒绝重复的账号、AppID、时长等关键字段。未知的附加资料不保留。
#[derive(Deserialize)]
struct OwnedReply {
    #[serde(default, alias = "steamID", alias = "steamId", deserialize_with = "present")]
    steamid: Option<Value>,
    response: OwnedList,
}

#[derive(Deserialize)]
struct OwnedList {
    #[serde(default, alias = "steamID", alias = "steamId", deserialize_with = "present")]
    steamid: Option<Value>,
    game_count: Option<usize>,
    #[serde(default)]
    games: Vec<OwnedGame>,
}

#[derive(Deserialize)]
struct OwnedGame {
    #[serde(default, alias = "steamID", alias = "steamId", deserialize_with = "present")]
    steamid: Option<Value>,
    #[serde(alias = "appID", alias = "appId")]
    appid: u32,
    name: Option<String>,
    #[serde(default, deserialize_with = "present")]
    playtime_forever: Option<u64>,
}

// 显式 null、错误类型和未提供字段分别处理。
fn present<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(d).map(Some)
}

fn owned_games(json: &str, subject: Option<u64>) -> Result<Vec<OwnedGame>, PlatformError> {
    if json.len() > MAX_WIRE_BYTES {
        return Err(PlatformError::invalid("ownedJson"));
    }
    let OwnedReply { steamid, response } =
        serde_json::from_str(json).map_err(|_| PlatformError::invalid("ownedJson"))?;
    if let Some(expected) = subject {
        let expected_text = expected.to_string();
        let owners = steamid.iter().chain(&response.steamid)
            .chain(response.games.iter().filter_map(|game| game.steamid.as_ref()));
        for actual in owners {
            if actual.as_u64() != Some(expected) && actual.as_str() != Some(&expected_text) {
                return Err(PlatformError::Forbidden);
            }
        }
    }
    // 空对象不能证明零持有。只有明确 game_count:0 才是本次没有可见结果。
    let count = response.game_count.ok_or(PlatformError::RemoteFailed {
        reason: Failure::Incomplete,
    })?;
    if count != response.games.len() {
        return Err(PlatformError::invalid("gameCount"));
    }
    let mut seen = BTreeSet::new();
    for game in &response.games {
        if game.appid == 0 || !seen.insert(game.appid) {
            return Err(PlatformError::invalid("appid"));
        }
        if game.playtime_forever.is_some_and(|mins| mins > 9_007_199_254_740_991 / 60) {
            return Err(PlatformError::invalid("playtimeForever"));
        }
    }
    Ok(response.games)
}

fn top_played(games: &[OwnedGame], limit: usize) -> Vec<u32> {
    let mut played: Vec<_> = games.iter()
        .filter_map(|game| game.playtime_forever.filter(|&m| m > 0)
            .map(|mins| (std::cmp::Reverse(mins), game.appid)))
        .collect();
    played.sort_unstable();
    played.into_iter().take(limit).map(|(_, appid)| appid).collect()
}

struct AchievementSelection {
    page: usize,
    pages: usize,
    eligible: usize,
    start: usize,
    ids: Vec<u32>,
}

impl AchievementSelection {
    fn for_scope(games: &[OwnedGame], scope: SteamScope) -> Result<Option<Self>, PlatformError> {
        let page = match scope {
            SteamScope::FullLibrary { include_achievements: true } => 1,
            SteamScope::AchievementPage { page } => usize::from(page),
            _ => return Ok(None),
        };
        let ordered = top_played(games, usize::MAX);
        let eligible = ordered.len();
        let pages = eligible.div_ceil(MAX_LIVE_ACHIEVEMENT_APPS);
        if page == 0 || (page > pages && matches!(scope, SteamScope::AchievementPage { .. })) {
            return Err(PlatformError::invalid("achievementPage"));
        }
        let start = (page - 1) * MAX_LIVE_ACHIEVEMENT_APPS;
        let ids = ordered.into_iter().skip(start).take(MAX_LIVE_ACHIEVEMENT_APPS).collect();
        Ok(Some(Self { page, pages, eligible, start, ids }))
    }
}

impl SteamOfficialInput {
    pub fn individual_id(raw: &str) -> Option<u64> {
        let text = raw.trim();
        if text.len() != 17 || !text.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        text.parse::<u64>().ok().filter(|&id| {
            id > INDIVIDUAL_BASE && id <= INDIVIDUAL_BASE + u64::from(u32::MAX)
        })
    }

    fn checked_games(&self) -> Result<(u64, Vec<OwnedGame>), PlatformError> {
        let subject = Self::individual_id(&self.subject).ok_or(PlatformError::invalid("subject"))?;
        let games = owned_games(&self.owned_json, Some(subject))?;
        match self.scope {
            SteamScope::SingleOwned { app_id } | SteamScope::SingleWithAchievements { app_id } => {
                if app_id == 0 || games.len() > 1 || games.first().is_some_and(|g| g.appid != app_id) {
                    return Err(PlatformError::Forbidden);
                }
            }
            SteamScope::FullLibrary { .. } | SteamScope::AchievementPage { .. } => {}
        }
        Ok((subject, games))
    }

    /// 先完整核验持有清单，再决定允许继续访问的作品。单作范围包含明确零分钟的作品。
    pub fn live_achievement_targets(&self) -> Result<Vec<u32>, PlatformError> {
        let (_, games) = self.checked_games()?;
        if matches!(self.scope, SteamScope::SingleWithAchievements { .. }) {
            return Ok(games.iter().map(|g| g.appid).collect());
        }
        Ok(AchievementSelection::for_scope(&games, self.scope)?.map(|p| p.ids).unwrap_or_default())
    }

    /// 只公开已选择的批次和本次清单的总批数，不向界面传递原始游戏库。
    pub fn achievement_pages(&self) -> Result<Option<(usize, usize)>, PlatformError> {
        if !matches!(self.scope, SteamScope::FullLibrary { include_achievements: true }
            | SteamScope::AchievementPage { .. })
        {
            return Ok(None);
        }
        let (_, games) = self.checked_games()?;
        Ok(AchievementSelection::for_scope(&games, self.scope)?
            .filter(|page| page.pages > 0)
            .map(|page| (page.page, page.pages)))
    }

    /// 供宿主在核验预览后决定是否保存用户显式选择记住的新 Key。
    /// 相同的累计时间和明确零分钟也是本次证据。历史快照中的游戏不参与判定。
    pub fn has_verifiable_facts(&self) -> Result<bool, PlatformError> {
        let (subject, games) = self.checked_games()?;
        if matches!(self.scope, SteamScope::AchievementPage { .. }) {
            // 显式页必须在有效范围内，能生成该页就至少有一款正分钟游戏。
            return Ok(AchievementSelection::for_scope(&games, self.scope)?.is_some());
        }
        if games.iter().any(|g| g.playtime_forever.is_some()) {
            return Ok(true);
        }
        if !matches!(self.scope, SteamScope::SingleWithAchievements { .. }
            | SteamScope::FullLibrary { include_achievements: true }) {
            return Ok(false);
        }
        for game in games {
            if let Some(raw) = self.achievements_json.get(&game.appid.to_string()) {
                let stats = decode_stats(raw).map_err(|reason| PlatformError::RemoteFailed { reason })?;
                if stats.status(subject, game.appid).map_err(|reason| PlatformError::RemoteFailed { reason })?
                    && stats.title_matches(game.name.as_deref())
                    && stats.achievements.iter().flatten().any(|event| event.achieved == 1)
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }
}

#[derive(Deserialize)]
struct AchievementReply {
    playerstats: PlayerStats,
}

#[derive(Deserialize)]
struct PlayerStats {
    #[serde(default, alias = "steamID", alias = "steamId", deserialize_with = "present")]
    steamid: Option<String>,
    #[serde(default, alias = "appID", alias = "appId", deserialize_with = "present")]
    appid: Option<u32>,
    #[serde(rename = "gameName", alias = "gamename")]
    game_name: Option<String>,
    success: bool,
    error: Option<String>,
    achievements: Option<Vec<Achievement>>,
}

#[derive(Deserialize)]
struct Achievement {
    apiname: String,
    achieved: u8,
    name: Option<String>,
    #[serde(default, deserialize_with = "present")]
    unlocktime: Option<u64>,
}

fn decode_stats(raw: &str) -> Result<PlayerStats, Failure> {
    if raw.len() > MAX_WIRE_BYTES {
        return Err(Failure::InvalidData);
    }
    let reply: AchievementReply = serde_json::from_str(raw).map_err(|_| Failure::InvalidData)?;
    Ok(reply.playerstats)
}

impl PlayerStats {
    fn title_matches(&self, owned: Option<&str>) -> bool {
        self.game_name.as_deref().zip(owned)
            .is_none_or(|(reported, name)| comparable_title(reported) == comparable_title(name))
    }

    fn status(&self, subject: u64, app_id: u32) -> Result<bool, Failure> {
        if self.steamid.as_ref().is_some_and(|id| id != &subject.to_string())
            || self.appid.is_some_and(|id| id != app_id)
        {
            return Err(Failure::Denied);
        }
        if !self.success {
            let error = self.error.as_deref().unwrap_or("").trim().trim_end_matches('.').to_ascii_lowercase();
            return match error.as_str() {
                "requested app has no stats" => Ok(false),
                "profile is not public" | "profile is private" | "game details are not public"
                | "access denied" => Err(Failure::Denied),
                _ => Err(Failure::Unavailable),
            };
        }
        if self.steamid.is_none() || self.achievements.is_none() {
            return Err(Failure::Incomplete);
        }
        Ok(true)
    }
}

impl SteamOfficialInput {
    /// 仅结构化的明确“无统计”回包可以跳过。权限、缺页和解析失败分别上报。
    pub fn achievement_available(raw: &str, subject: u64, app_id: u32) -> Result<bool, Failure> {
        decode_stats(raw)?.status(subject, app_id)
    }
}

fn comparable_title(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").replace(['™', '®'], "").trim().to_lowercase()
}

pub(super) fn normalize_official(
    input: &SteamOfficialInput,
    baseline: Option<&CheckedV2>,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("steam", input.slot)?;
    let (subject, raw_games) = input.checked_games()?;
    if input.achievements_json.len() > 500 {
        return Err(PlatformError::invalid("achievementsJson"));
    }
    let include_achievements = matches!(input.scope,
        SteamScope::SingleWithAchievements { .. }
        | SteamScope::FullLibrary { include_achievements: true } | SteamScope::AchievementPage { .. });
    let selection = AchievementSelection::for_scope(&raw_games, input.scope)?;
    if !include_achievements && !input.achievements_json.is_empty() {
        return Err(PlatformError::Forbidden);
    }
    let mut parsed_stats = BTreeMap::new();
    for (k, v) in &input.achievements_json {
        let app_id: u32 = k.parse::<u32>().ok()
            .filter(|&id| id > 0 && id.to_string() == *k)
            .ok_or(PlatformError::invalid("appId"))?;
        if let SteamScope::SingleWithAchievements { app_id: requested } = input.scope
            && (app_id != requested || raw_games.is_empty())
        {
            return Err(PlatformError::Forbidden);
        }
        if matches!(input.scope, SteamScope::AchievementPage { .. })
            && !selection.as_ref().is_some_and(|s| s.ids.contains(&app_id))
        {
            return Err(PlatformError::invalid("achievementPage"));
        }
        parsed_stats.insert(app_id, v.as_str());
    }

    let prior_source = baseline
        .and_then(|b| b.view().sources.iter().find(|s| s.id == source_id));
    let prior_games: BTreeMap<&str, &Game> = prior_source
        .into_iter()
        .flat_map(|s| &s.games)
        .map(|g| (g.id.as_str(), g))
        .collect();
    let mut games = Vec::new();
    let mut windows = BTreeMap::new();
    let mut warnings = Vec::new();
    let mut notes = Vec::new();
    let mut verified_stats = 0;
    let mut mismatched_titles = 0;
    let mut missing_playtime = 0;
    let mut lower_playtime = 0;
    let undated_until = now.with_timezone(&zone).date_naive()
        .succ_opt()
        .ok_or(PlatformError::invalid("now"))?
        .to_string();

    for raw in &raw_games {
        let app_id = raw.appid;
        let id = app_id.to_string();
        let prior_game = prior_games.get(id.as_str()).copied();
        let owned_name = raw.name.as_deref().map(str::trim)
            .filter(|s| !s.is_empty() && !s.chars().any(char::is_control));
        let title = owned_name.map(str::to_owned)
            .or_else(|| prior_game.map(|old| old.title.clone()))
            .unwrap_or_else(|| format!("Steam #{app_id}"));

        let lifetime_seconds = match raw.playtime_forever {
            None => {
                missing_playtime += 1;
                None
            }
            Some(mins) => {
                // owned_games 已在任何成就请求前校验过上限。
                let secs = mins * 60;
                if let Some(old_secs) = prior_game.and_then(|g| g.lifetime_seconds)
                    && secs < old_secs
                {
                    lower_playtime += 1;
                    Some(old_secs)
                } else {
                    Some(secs)
                }
            }
        };

        let mut unlock_batches_map = BTreeMap::new();
        if let Some(raw_ach) = parsed_stats.remove(&app_id) {
            let ps = decode_stats(raw_ach).map_err(|_| PlatformError::invalid("achievementsJson"))?;
            let available = ps.status(subject, app_id).map_err(|reason| match reason {
                Failure::Denied if ps.success => PlatformError::Forbidden,
                _ => PlatformError::RemoteFailed { reason },
            })?;
            // Web 回包可能没有 AppID。请求按 AppID 隔离，有作品名时再交叉核对。
            if available && !ps.title_matches(owned_name) {
                if matches!(input.scope, SteamScope::SingleWithAchievements { .. }) {
                    return Err(PlatformError::RemoteFailed { reason: Failure::InvalidData });
                }
                mismatched_titles += 1;
            } else if available {
                parse_steam_achievements(
                    ps.achievements.unwrap_or_default(),
                    prior_game,
                    now,
                    zone,
                    &undated_until,
                    &mut windows,
                    &mut unlock_batches_map,
                )?;
                verified_stats += 1;
            }
        }
        if lifetime_seconds.is_none() && unlock_batches_map.is_empty() {
            continue;
        }
        // 未回报的分钟、成就与 Replay 月份由现有增量合并保留。相同事实不生成新修订。
        if unlock_batches_map.is_empty()
            && prior_source.is_some_and(|source| source.state == "ok")
            && prior_game.is_some_and(|old| {
                old.title == title && old.lifetime_seconds == lifetime_seconds
            })
        {
            continue;
        }
        let unlocks = (!unlock_batches_map.is_empty()).then(|| {
            unlock_batches_map.into_iter().map(|(window, events)| UnlockBatch { window, events }).collect()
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

    if raw_games.is_empty() {
        warnings.push("本次未返回可见作品，请核对账号、游戏详情可见范围和所选作品。原有记录保持不变。".into());
    }
    if missing_playtime > 0 {
        warnings.push(format!("{missing_playtime} 款作品没有返回累计时长，保留已有记录，不计为零。"));
    }
    if lower_playtime > 0 {
        warnings.push(format!("{lower_playtime} 款作品的累计时长低于已确认值，已保留原时长供核对。"));
    }
    if mismatched_titles > 0 {
        warnings.push(format!("{mismatched_titles} 款作品在成就回包中的游戏名与库内不符，已跳过这些作品的成就。"));
    }
    match input.scope {
        SteamScope::SingleOwned { app_id } | SteamScope::SingleWithAchievements { app_id } => {
            notes.push(format!("单作核对（AppID {app_id}），本次可见 {} 款。", raw_games.len()));
            if include_achievements && !raw_games.is_empty() && verified_stats == 0 {
                warnings.push("该作没有可核验的成就数据，原有成就保持不变。".into());
            }
        }
        SteamScope::FullLibrary { .. } | SteamScope::AchievementPage { .. } => {
            notes.push(format!("可见游戏库共 {} 款。", raw_games.len()));
            if let Some(selected) = selection {
                notes.push(format!(
                    "累计时长大于零的作品有 {} 款，本次核验了 {verified_stats} 款的成就。",
                    selected.eligible
                ));
                // 兼容外部给出的历史全库核对包，其成就集合不一定与在线首批相同。
                let all_in_batch = input.achievements_json.keys().all(|id| {
                    id.parse::<u32>().is_ok_and(|id| selected.ids.contains(&id))
                });
                if selected.pages > 0 && all_in_batch {
                    notes.push(format!(
                        "成就第 {}/{} 批，按累计时长降序核对第 {}–{} 款，同分钟按 AppID 升序。",
                        selected.page, selected.pages, selected.start + 1, selected.start + selected.ids.len()
                    ));
                    if selected.pages > 1 {
                        notes.push("每批重新读取可见游戏库。库内作品或时长变化会影响排序，请复查相邻批次或按 AppID 单独补查。".into());
                    }
                    if selected.ids.len() > verified_stats {
                        warnings.push(format!(
                            "本批有 {} 款未取得可核验的成就，可能没有成就系统、请求未完成或作品名称不符。",
                            selected.ids.len() - verified_stats
                        ));
                    }
                }
                if selected.eligible > verified_stats {
                    warnings.push(format!(
                        "在线每批最多查询 {MAX_LIVE_ACHIEVEMENT_APPS} 款，未返回成就的作品保留原有记录。"
                    ));
                }
            }
        }
    }
    if !include_achievements {
        notes.push("本次未查询成就，已确认的成就保留。".into());
    }
    notes.push("累计时长只计入生涯，解锁时刻仅用于成就时间线。".into());

    let patch = if games.is_empty() {
        None
    } else {
        let view = ReadView {
            mode: Mode::Personal,
            report_zone: zone.name().to_owned(),
            windows,
            sources: vec![Source {
                id: source_id.clone(),
                platform: "steam".into(),
                state: "ok".into(),
                last_success_at: Some(now.to_rfc3339_opts(SecondsFormat::AutoSi, true)),
                complete_play_windows: None,
                time_shares: None,
                games,
            }],
        };
        Some(build_v2(&view, now).map_err(super::StoreError::from)?)
    };
    Ok(NormalizedPatch {
        platform: "steam",
        source_id,
        channel_label: "Steam 官方 Web API",
        commit_mode: CommitMode::Accept,
        patch,
        notes,
        warnings,
    })
}

fn parse_steam_achievements(
    items: Vec<Achievement>,
    prior_game: Option<&Game>,
    now: DateTime<Utc>,
    zone: Tz,
    undated_until: &str,
    windows: &mut BTreeMap<String, Window>,
    batches: &mut BTreeMap<String, Vec<Event>>,
) -> Result<(), PlatformError> {
    let prior: BTreeMap<_, _> = prior_game.into_iter()
        .flat_map(|g| g.unlocks.iter().flatten()).flat_map(|b| &b.events)
        .map(|event| (event.id.as_str(), event)).collect();
    let mut seen = BTreeMap::new();
    for item in items {
        let apiname = item.apiname.trim();
        if apiname.is_empty() || apiname.chars().any(char::is_control) {
            return Err(PlatformError::invalid("apiname"));
        }
        if item.achieved > 1 {
            return Err(PlatformError::invalid("achieved"));
        }
        let key = (item.achieved, item.unlocktime);
        if let Some(prev) = seen.insert(apiname.to_owned(), key) {
            if prev != key {
                return Err(PlatformError::invalid("apiname"));
            }
            continue;
        }
        if item.achieved == 0 {
            continue;
        }
        let title = item.name.as_deref().map(str::trim)
            .filter(|s| !s.is_empty() && !s.chars().any(char::is_control))
            .map(str::to_owned);

        match item.unlocktime {
            None | Some(0) => {
                // 重报无时刻的旧事件不能扩大其已知范围，更不能覆盖已知日期。
                if prior.contains_key(apiname) {
                    continue;
                }
                let win = format!("steam-undated-career-{undated_until}");
                windows.entry(win.clone()).or_insert_with(|| Window {
                    origin: "official-api".into(),
                    grain: Grain::Range,
                    coverage: Coverage::Partial,
                    zone: zone.name().to_owned(),
                    from: STEAM_LAUNCH_DATE.to_string(),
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
                if at.date_naive() < STEAM_LAUNCH_DATE || at > now {
                    return Err(PlatformError::invalid("unlocktime"));
                }
                let mut timestamp = at.to_rfc3339_opts(SecondsFormat::Secs, true);
                if let Some(old) = prior.get(apiname)
                    && let Some(existing) = &old.at
                {
                    // 允许补全原先无时刻的事件。已确认的时刻不能被另一秒的回包改写。
                    let known = existing.parse::<DateTime<Utc>>()
                        .map_err(|_| PlatformError::ConflictingHistory)?;
                    if known.timestamp() != secs {
                        return Err(PlatformError::ConflictingHistory);
                    }
                    if title.is_none() || title == old.title {
                        continue;
                    }
                    timestamp = existing.clone();
                }
                let day = at.date_naive();
                let until = day.succ_opt().ok_or(PlatformError::invalid("unlocktime"))?;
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
                    at: Some(timestamp),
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
    if text.len() != 7 || !text.is_ascii() || text.as_bytes()[4] != b'-' {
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
    Ok(top_played(&owned_games(owned_json, None)?, limit))
}
