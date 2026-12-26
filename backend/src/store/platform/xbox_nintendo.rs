use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, NaiveDate, SecondsFormat, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use super::{
    CommitMode, NormalizedPatch, PlatformError, clean_text, parse_date, short_slug_hash,
    slot_source_id,
};
use crate::{
    CheckedV2, Coverage, Event, Game, Grain, Mode, Play, ReadView, Source, UnlockBatch, Window,
    build_v2,
};

const XBOX_360_LAUNCH_DATE: NaiveDate = NaiveDate::from_ymd_opt(2005, 11, 22).unwrap();

#[cfg(test)]
mod tests;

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
    /// 仅有日期时按报告时区归日，不补造零点。日期与精确时刻只能填写一项。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unlocked_on: Option<String>,
    /// 两个字段都为空表示 Xbox 360 离线等只有生涯解锁证据的成就。
    /// 严禁传入 `0001-01-01` 或 `1970-01-01` 等哨兵时刻（检测到即整批拒绝）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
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
    /// 仅当官方显示为精确数值时填写。约数提示与同一行的精确累计互斥。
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
    // 分钟与活跃日分别取证。另一条未给分钟的游玩记录不会被同日零读数抹掉。
    sessions_by_day: BTreeMap<NaiveDate, (Option<u64>, bool)>,
    achievements: BTreeMap<String, XboxUnlock>,
    revoked: BTreeSet<String>,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum XboxWhen {
    #[default]
    Unknown,
    On(NaiveDate),
    At(DateTime<Utc>),
}

impl XboxWhen {
    fn stored(event: &Event, window: &Window, zone: Tz) -> Result<Self, PlatformError> {
        if let Some(at) = &event.at {
            return at
                .parse()
                .map(Self::At)
                .map_err(|_| PlatformError::ConflictingHistory);
        }
        if window.zone != zone.name() {
            return Err(PlatformError::ConflictingHistory);
        }
        match window.grain {
            Grain::Day => window
                .from
                .parse()
                .map(Self::On)
                .map_err(|_| PlatformError::ConflictingHistory),
            Grain::Range => Ok(Self::Unknown),
            _ => Err(PlatformError::ConflictingHistory),
        }
    }

    fn day(self, zone: Tz) -> Option<NaiveDate> {
        match self {
            Self::Unknown => None,
            Self::On(day) => Some(day),
            Self::At(at) => Some(at.with_timezone(&zone).date_naive()),
        }
    }
}

#[derive(Default)]
struct XboxUnlock {
    title: Option<String>,
    when: XboxWhen,
}

impl XboxUnlock {
    // 批内和历史用同一套核对规则。日期只约束报告区日历，绝对时刻必须指向同一瞬间。
    fn refine(&mut self, next: Self, zone: Tz) -> Result<(), PlatformError> {
        if let (Some(a), Some(b)) = (&self.title, &next.title)
            && a != b
        {
            return Err(PlatformError::ConflictingHistory);
        }
        if let (Some(a), Some(b)) = (self.when.day(zone), next.when.day(zone))
            && a != b
        {
            return Err(PlatformError::ConflictingHistory);
        }
        self.when = match (self.when, next.when) {
            (XboxWhen::At(a), XboxWhen::At(b)) if a != b => {
                return Err(PlatformError::ConflictingHistory);
            }
            (XboxWhen::Unknown, new) | (_, new @ XboxWhen::At(_)) => new,
            (old, _) => old,
        };
        self.title = self.title.take().or(next.title);
        Ok(())
    }
}

fn prior_games<'a>(
    baseline: Option<&'a CheckedV2>,
    source_id: &str,
) -> BTreeMap<&'a str, &'a Game> {
    baseline
        .and_then(|snapshot| snapshot.view().sources.iter().find(|s| s.id == source_id))
        .into_iter()
        .flat_map(|s| &s.games)
        .map(|g| (g.id.as_str(), g))
        .collect()
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum IdentityKind {
    Name,
    TitleId,
    Scid,
}

// 标题只用于发现同槽里的标识混用。相同类型的两个不同 ID 仍由各自的 game_id 分组。
// SCID 和 TitleId 不可直接比较，设备也不能证明两条记录是不同版本。
#[derive(Default)]
struct IdentityIndex {
    by_title: BTreeMap<String, BTreeSet<IdentityKind>>,
}

impl IdentityIndex {
    fn new(prior: &BTreeMap<&str, &Game>) -> Self {
        let mut index = Self::default();
        for game in prior.values() {
            // 旧快照即使已有混用记录，也只在本次涉及该标题时要求核对。
            let _ = index.remember(&game.id, &game.title);
        }
        index
    }

    fn remember(&mut self, id: &str, title: &str) -> Option<IdentityKind> {
        let kind = if id.starts_with("xbox-scid-") {
            IdentityKind::Scid
        } else if id.starts_with("xbox-title-")
            || (id.starts_with("nsw-title-") && id == short_slug_hash("nsw-title", title))
        {
            // Nintendo 显式 TitleId 也可用 title- 开头，须核对完整名称代号。
            IdentityKind::Name
        } else {
            IdentityKind::TitleId
        };
        let key = title
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        let kinds = self.by_title.entry(key).or_default();
        kinds.insert(kind);
        (kinds.len() == 1).then_some(kind)
    }
}

// accept 会保留未传的日期和成就，但传入同一窗口会覆盖原秒数。只提交新增证据，
// 无法区分两次读数是更正还是重叠的会话时，留在预览前核对，不改写旧窗口。
fn supplement(
    mut game: Game,
    prior: Option<&Game>,
    warnings: &mut Vec<String>,
    games: &mut Vec<Game>,
) -> Result<(), PlatformError> {
    let known: BTreeMap<_, _> = prior
        .into_iter()
        .flat_map(|g| g.play.iter().flatten())
        .map(|p| (p.window.as_str(), p))
        .collect();
    let mut daily_seconds = known
        .values()
        .filter_map(|p| p.seconds)
        .fold(0u64, u64::saturating_add);
    let mut added = Vec::new();
    for row in game.play.take().unwrap_or_default() {
        let previous = known.get(row.window.as_str());
        let seconds = previous.and_then(|p| p.seconds);
        if let Some(new) = row.seconds {
            if seconds.is_some_and(|old| old != new) {
                return Err(PlatformError::ConflictingHistory);
            }
            if seconds.is_none() {
                daily_seconds = daily_seconds.saturating_add(new);
            }
        }
        // 归一化后的每行只有一天，零分钟与独立提供的活跃日期可以同时存在。
        let new_date = row.active_dates.is_some()
            && previous.is_none_or(|p| p.active_dates.is_none());
        if previous.is_none() || new_date || (row.seconds.is_some() && seconds.is_none()) {
            added.push(row);
        }
    }
    game.play = (!added.is_empty()).then_some(added);
    let lifetime = prior.and_then(|old| old.lifetime_seconds);
    if game
        .lifetime_seconds
        .zip(lifetime)
        .is_some_and(|(new, old)| new < old)
    {
        warnings.push(format!(
            "《{}》累计分钟低于已确认值，保留原累计。",
            game.title
        ));
    }
    game.lifetime_seconds = game.lifetime_seconds.max(lifetime);
    if game
        .lifetime_seconds
        .is_some_and(|total| total < daily_seconds)
    {
        warnings.push(format!(
            "《{}》累计时长低于已知日记录小计，请核对来源。未用小计改写累计。",
            game.title
        ));
    }
    if let Some(old) = prior {
        let devices: BTreeSet<_> = old
            .device
            .iter()
            .chain(&game.device)
            .flat_map(|device| device.split(" / "))
            .collect();
        game.device = (!devices.is_empty())
            .then(|| devices.into_iter().collect::<Vec<_>>().join(" / "));
        // 历史分批到达，已有的首末记录不能被较窄的摘录覆盖。
        game.first_played_on = old
            .first_played_on
            .iter()
            .chain(&game.first_played_on)
            .min()
            .cloned();
        game.last_played_on = old
            .last_played_on
            .iter()
            .chain(&game.last_played_on)
            .max()
            .cloned();
        if game.first_played_on.is_some() || game.last_played_on.is_some() {
            let dates = old
                .play
                .iter()
                .chain(&game.play)
                .flatten()
                .flat_map(|p| p.active_dates.iter().flatten());
            for date in dates {
                if game.first_played_on.as_ref().is_some_and(|first| date < first) {
                    return Err(PlatformError::ConflictingHistory);
                }
                if game.last_played_on.as_ref().is_some_and(|last| date > last) {
                    game.last_played_on = Some(date.clone());
                }
            }
        }
        if game.title == old.title
            && game.device == old.device
            && game.lifetime_seconds == old.lifetime_seconds
            && game.first_played_on == old.first_played_on
            && game.last_played_on == old.last_played_on
            && game.play.is_none()
            && game.unlocks.is_none()
        {
            return Ok(());
        }
    }
    games.push(game);
    Ok(())
}

pub(super) fn normalize_xbox(
    input: &XboxStructuredInput,
    baseline: Option<&CheckedV2>,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("xbox", input.slot)?;
    let prior = prior_games(baseline, &source_id);
    let mut warnings = Vec::new();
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
    let mut identities = IdentityIndex::new(&prior);
    let mut merged = BTreeMap::<IdentityKind, usize>::new();

    for row in &input.titles {
        let title = clean_text(&row.title, "title", 200)?;
        let game_id = resolve_xbox_game_id(row.scid.as_deref(), row.title_id.as_deref(), &title)?;
        let identity = identities
            .remember(&game_id, &title)
            .ok_or(PlatformError::invalid("xboxIdentityConflict"))?;
        let already_exists = grouped.contains_key(&game_id);
        let target = grouped.entry(game_id).or_default();
        if already_exists {
            *merged.entry(identity).or_default() += 1;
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
                        .filter(|&v| v <= 86_400)
                        .ok_or(PlatformError::invalid("sessionMinutes"))?,
                ),
                None => None,
            };
            let (seconds, active) = target.sessions_by_day.entry(day).or_default();
            *active |= secs != Some(0);
            if let Some(val) = secs {
                if seconds.is_some_and(|old| old != val) {
                    return Err(PlatformError::ConflictingHistory);
                }
                *seconds = Some(val);
            }
        }
        for ach in &row.achievements {
            let ach_id = clean_text(&ach.id, "achievementId", 96)?;
            let ach_title = ach
                .title
                .as_deref()
                .map(|t| clean_text(t, "achievementTitle", 200))
                .transpose()?;
            if ach.unlocked_on.is_some() && ach.time_unlocked.is_some() {
                return Err(PlatformError::invalid("unlockedOn"));
            }
            if ach.is_revoked {
                revoked_excluded += 1;
                target.revoked.insert(ach_id);
                continue;
            }
            if !ach.unlocked {
                continue;
            }
            let when = if let Some(raw) = &ach.unlocked_on {
                let day = parse_date(raw, "unlockedOn", 2005, today_report)?;
                if day < XBOX_360_LAUNCH_DATE {
                    return Err(PlatformError::invalid("unlockedOn"));
                }
                XboxWhen::On(day)
            } else if let Some(raw) = &ach.time_unlocked {
                let trimmed = raw.trim();
                if is_xbox_sentinel(trimmed) {
                    return Err(PlatformError::invalid("sentinelTimeUnlocked"));
                }
                let parsed = DateTime::parse_from_rfc3339(trimmed)
                    .map_err(|_| PlatformError::invalid("timeUnlocked"))?;
                let at = parsed.with_timezone(&Utc);
                if at.date_naive() < XBOX_360_LAUNCH_DATE || at > now {
                    return Err(PlatformError::invalid("timeUnlocked"));
                }
                XboxWhen::At(at)
            } else {
                XboxWhen::Unknown
            };
            target
                .achievements
                .entry(ach_id)
                .or_default()
                .refine(XboxUnlock { title: ach_title, when }, zone)?;
        }
    }

    let mut windows = BTreeMap::new();
    let mut games = Vec::new();
    let mut date_only_count = 0usize;
    for (game_id, item) in grouped {
        let old = prior.get(game_id.as_str()).copied();
        let known: BTreeMap<_, _> = old
            .into_iter()
            .flat_map(|game| game.unlocks.iter().flatten())
            .flat_map(|batch| {
                batch.events.iter()
                    .map(move |event| (event.id.as_str(), (batch.window.as_str(), event)))
            })
            .collect();
        if item.revoked.iter().any(|id| {
            known.contains_key(id.as_str()) || item.achievements.contains_key(id)
        }) {
            // 部分导入没有撤销旧事件的权限，更不能同时接受同一项的解锁和撤销。
            return Err(PlatformError::ConflictingHistory);
        }
        let lifetime_seconds = item.minutes_played.map(|m| m * 60);
        let mut plays = Vec::new();
        for (day, (seconds, active)) in item.sessions_by_day {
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
                seconds,
                active_dates: active.then(|| vec![day.to_string()]),
            });
        }

        let mut batches: BTreeMap<String, Vec<Event>> = BTreeMap::new();
        for (ach_id, mut reading) in item.achievements {
            if let Some(&(original, previous)) = known.get(ach_id.as_str()) {
                let window = baseline
                    .and_then(|s| s.view().windows.get(original))
                    .ok_or(PlatformError::ConflictingHistory)?;
                let when = XboxWhen::stored(previous, window, zone)?;
                // 生涯证据也有边界，已在旧档案中解锁的成就不可能迟至其后才解锁。
                if when == XboxWhen::Unknown
                    && let Some(day) = reading.when.day(zone)
                {
                    let date = day.to_string();
                    if date < window.from || date >= window.until {
                        return Err(PlatformError::ConflictingHistory);
                    }
                }
                reading.refine(XboxUnlock { title: previous.title.clone(), when }, zone)?;
                if reading.when == when {
                    // 若只补名称，仍用已保存的原窗口，避免重复导入改变无日期成就的覆盖范围。
                    if reading.title != previous.title {
                        windows.entry(original.to_owned()).or_insert_with(|| window.clone());
                        batches.entry(original.to_owned()).or_default().push(Event {
                            title: reading.title,
                            ..previous.clone()
                        });
                    }
                    continue;
                }
            }
            let (win_id, at) = match reading.when {
                XboxWhen::Unknown => {
                    let id = format!("xbox-undated-career-{undated_until}");
                    windows.entry(id.clone()).or_insert_with(|| Window {
                        origin: "user-import".into(),
                        grain: Grain::Range,
                        coverage: Coverage::Partial,
                        zone: zone.name().to_owned(),
                        from: XBOX_360_LAUNCH_DATE.to_string(),
                        until: undated_until.clone(),
                    });
                    (id, None)
                }
                XboxWhen::On(day) => {
                    date_only_count += 1;
                    let id = format!("xbox-unlock-local-{day}");
                    add_unlock_day(&mut windows, &id, day, zone.name())?;
                    (id, None)
                }
                XboxWhen::At(at) => {
                    let day = at.date_naive();
                    let id = format!("xbox-unlock-utc-{day}");
                    add_unlock_day(&mut windows, &id, day, "UTC")?;
                    (id, Some(at.to_rfc3339_opts(SecondsFormat::AutoSi, true)))
                }
            };
            batches.entry(win_id).or_default().push(Event {
                id: ach_id,
                kind: "achievement".into(),
                title: reading.title,
                at,
            });
        }

        if lifetime_seconds.is_none() && plays.is_empty() && batches.is_empty() {
            continue;
        }
        let device = if item.devices.is_empty() {
            old.is_none().then(|| "Xbox".into())
        } else {
            Some(item.devices.into_iter().collect::<Vec<_>>().join(" / "))
        };
        let game = Game {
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
        };
        supplement(game, old, &mut warnings, &mut games)?;
    }

    let mut notes = vec!["已核对 Xbox 游玩记录。缺少日期和时刻的成就仅计入生涯。".to_owned()];
    if date_only_count > 0 {
        notes.push(format!(
            "{date_only_count} 项成就仅有日期，按报告时区归入当天，未推定具体时刻。"
        ));
    }
    for (kind, count) in merged {
        let basis = match kind {
            IdentityKind::Name => "同名且未填平台标识",
            IdentityKind::TitleId => "相同 TitleId",
            IdentityKind::Scid => "相同 SCID",
        };
        notes.push(format!(
            "已合并 {count} 条{basis}的 Xbox 记录，累计时长取最大值。"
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
            warnings,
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
        warnings,
    })
}

fn add_unlock_day(
    windows: &mut BTreeMap<String, Window>,
    id: &str,
    day: NaiveDate,
    zone: &str,
) -> Result<(), PlatformError> {
    let until = day.succ_opt().ok_or(PlatformError::invalid("unlockedOn"))?;
    windows.entry(id.to_owned()).or_insert_with(|| Window {
        origin: "user-import".into(),
        grain: Grain::Day,
        coverage: Coverage::Partial,
        zone: zone.to_owned(),
        from: day.to_string(),
        until: until.to_string(),
    });
    Ok(())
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
    daily: BTreeMap<NaiveDate, DailyReadings>,
}

#[derive(Default)]
struct DailyReadings {
    total: Option<u64>,
    switch: Option<u64>,
    switch2: Option<u64>,
}

impl MergedNintendoGame {
    fn record_day(
        &mut self,
        day: &NintendoDailyPlay,
        hardware: Option<&str>,
        today: NaiveDate,
    ) -> Result<(), PlatformError> {
        let date = parse_date(&day.date, "date", 2017, today)?;
        if day.minutes != Some(0) {
            self.active_dates.insert(date);
        }
        let values = self.daily.entry(date).or_default();
        if let Some(minutes) = day.minutes {
            if minutes > 1440 {
                return Err(PlatformError::invalid("dailyMinutes"));
            }
            let slot = match hardware {
                Some("Switch") => &mut values.switch,
                Some("Switch 2") => &mut values.switch2,
                _ => &mut values.total,
            };
            if slot.replace(minutes).is_some_and(|old| old != minutes) {
                return Err(PlatformError::ConflictingHistory);
            }
        }
        Ok(())
    }
}

pub(super) fn normalize_nintendo(
    input: &NintendoActivityInput,
    baseline: Option<&CheckedV2>,
    now: DateTime<Utc>,
    zone: Tz,
) -> Result<NormalizedPatch, PlatformError> {
    let source_id = slot_source_id("nintendo", input.slot)?;
    let prior = prior_games(baseline, &source_id);
    if input.titles.is_empty() || input.titles.len() > 5_000 {
        return Err(PlatformError::invalid("titles"));
    }
    let today_report = now.with_timezone(&zone).date_naive();

    let mut grouped: BTreeMap<String, MergedNintendoGame> = BTreeMap::new();
    let mut warnings = Vec::new();
    let mut identities = IdentityIndex::new(&prior);
    let mut warned_approximation = BTreeSet::new();

    for row in &input.titles {
        let title = clean_text(&row.title, "title", 200)?;
        let game_id = resolve_nintendo_game_id(row.title_id.as_deref(), &title)?;
        identities
            .remember(&game_id, &title)
            .ok_or(PlatformError::invalid("nintendoIdentityConflict"))?;
        if let Some(note) = &row.display_playtime_text {
            clean_text(note, "displayPlaytimeText", 120)?;
            if warned_approximation.insert(game_id.clone()) {
                warnings.push(format!(
                    "《{title}》附有约数提示，该行及其设备日志不写入累计时长。独立的日记录仍可保留。"
                ));
            }
            // 纯约数由本机侧卡保存。没有独立日期证据时，不能给另一行补设备或替换标题。
            if row.first_played_on.is_none()
                && row.last_played_on.is_none()
                && row.active_dates.is_empty()
                && row.daily.is_empty()
                && row.device_logs.iter()
                    .all(|log| log.active_dates.is_empty() && log.daily.is_empty())
            {
                if let Some(device) = &row.device {
                    normalize_nintendo_device(device)?;
                }
                for log in &row.device_logs {
                    normalize_nintendo_device(&log.hardware)?;
                }
                continue;
            }
        }
        let entry = grouped.entry(game_id).or_default();
        if entry.title.is_empty() {
            entry.title = title;
        }
        if let Some(device) = &row.device {
            entry.devices.insert(normalize_nintendo_device(device)?);
        }
        let row_first = row
            .first_played_on
            .as_deref()
            .map(|first_raw| parse_date(first_raw, "firstPlayedOn", 2017, today_report))
            .transpose()?;
        let row_last = row
            .last_played_on
            .as_deref()
            .map(|last_raw| parse_date(last_raw, "lastPlayedOn", 2017, today_report))
            .transpose()?;
        if let (Some(rf), Some(rl)) = (row_first, row_last)
            && rf > rl
        {
            return Err(PlatformError::invalid("lastPlayedOn"));
        }
        if let Some(d) = row_first {
            entry.first_played_on = Some(entry.first_played_on.map_or(d, |old| old.min(d)));
        }
        if let Some(d) = row_last {
            entry.last_played_on = Some(entry.last_played_on.map_or(d, |old| old.max(d)));
        }
        if let (Some(f), Some(l)) = (entry.first_played_on, entry.last_played_on)
            && f > l
        {
            return Err(PlatformError::invalid("lastPlayedOn"));
        }

        // 此字段来自约数输入框。避免依赖语言或关键词判断正文是否足以证明精确时长。
        if row.display_playtime_text.is_none()
            && let Some(mins) = row.cumulative_minutes
        {
            let _ = mins
                .checked_mul(60)
                .filter(|&s| s <= 9_007_199_254_740_991)
                .ok_or(PlatformError::invalid("cumulativeMinutes"))?;
            entry.cumulative_minutes =
                Some(entry.cumulative_minutes.map_or(mins, |old| old.max(mins)));
        }

        for raw_d in &row.active_dates {
            let d = parse_date(raw_d, "activeDates", 2017, today_report)?;
            entry.active_dates.insert(d);
        }
        for d_play in &row.daily {
            entry.record_day(d_play, None, today_report)?;
        }
        for log in &row.device_logs {
            let hw = normalize_nintendo_device(&log.hardware)?;
            entry.devices.insert(hw.clone());
            if let Some(mins) = log.reported_cumulative_minutes
                && row.display_playtime_text.is_none()
            {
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
                entry.record_day(d_play, Some(&hw), today_report)?;
            }
        }
    }

    let mut windows = BTreeMap::new();
    let mut games = Vec::new();
    for (game_id, mut item) in grouped {
        let old = prior.get(game_id.as_str()).copied();
        if let Some(first) = item.first_played_on
            && item.active_dates.iter().any(|&d| d < first)
        {
            return Err(PlatformError::invalid("firstPlayedOn"));
        }
        if let Some(last) = item.last_played_on
            && item.active_dates.iter().any(|&d| d > last)
        {
            return Err(PlatformError::invalid("lastPlayedOn"));
        }

        for &day in &item.active_dates {
            item.daily.entry(day).or_default();
        }
        let mut plays = Vec::new();
        let mut repeated = 0;
        for (day, row) in item.daily {
            // daily 是单作日读数。只有 deviceLogs 明列两份分机时长才可能相加。
            // 两机同步后可能重复报告同一数值。明确的日汇总优先，绝不再加分机记录。
            let minutes = match (row.total, row.switch, row.switch2) {
                (Some(total), a, b) => {
                    if a.max(b).is_some_and(|m| m > total) {
                        return Err(PlatformError::ConflictingHistory);
                    }
                    Some(total)
                }
                (None, Some(a), Some(b)) if a == b => {
                    repeated += 1;
                    Some(a)
                }
                (None, Some(a), Some(b)) => Some(a + b),
                (None, a, b) => a.or(b),
            };
            if minutes.is_some_and(|m| m > 1440) {
                return Err(PlatformError::invalid("dailyMinutes"));
            }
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
            plays.push(Play {
                window: win_id,
                seconds: minutes.map(|m| m * 60),
                active_dates: item
                    .active_dates
                    .contains(&day)
                    .then(|| vec![day.to_string()]),
            });
        }

        if repeated > 0 {
            warnings.push(format!(
                "《{}》两台主机有 {repeated} 天的分钟数相同，按重复读数只计一次，请核对。",
                item.title
            ));
        }
        let lifetime_seconds = item.cumulative_minutes.map(|m| m * 60);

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
            item.devices.into_iter().next()
        };

        let game = Game {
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
        };
        supplement(game, old, &mut warnings, &mut games)?;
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

pub(super) fn resolve_nintendo_game_id(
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
        let id = format!("nsw-{}", tid.to_ascii_lowercase());
        // 玩家复制了本机名称代号时，不能把它当成可验证的官方 TitleId。
        if id.starts_with("nsw-title-") && id == short_slug_hash("nsw-title", title) {
            return Err(PlatformError::invalid("nintendoIdentityConflict"));
        }
        return Ok(id);
    }
    Ok(short_slug_hash("nsw-title", title))
}

pub(super) fn normalize_nintendo_device(raw: &str) -> Result<String, PlatformError> {
    let trimmed = clean_text(raw, "device", 32)?;
    let lower = trimmed.to_ascii_lowercase().replace(' ', "");
    match lower.as_str() {
        "switch" | "nintendoswitch" | "switchlite" | "switcholed" => Ok("Switch".into()),
        "switch2" | "nintendoswitch2" => Ok("Switch 2".into()),
        "switch/switch2" => Ok("Switch / Switch 2".into()),
        _ => Err(PlatformError::invalid("device")),
    }
}
