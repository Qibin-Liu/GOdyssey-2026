//! 个人版 Steam 导入前的内存核对。只接收宿主已分开的响应，不具备登录、取数或提交能力。
mod wire;

use std::collections::BTreeMap;

use chrono::{DateTime, Datelike, SecondsFormat, Utc};
use chrono_tz::Tz;

use super::{Failure, merge};
use crate::{CheckedV2, Coverage, Event, Game, Grain, Mode, ReadView, Source, UnlockBatch, Window, build_v2};
use wire::Number;

type Result<T> = std::result::Result<T, Failure>;

/// 由受信宿主单独确认身份与本机来源的对应关系。槽号不得跨用户重用。
/// subject 只用于本轮比对，不用作来源 ID、游戏 ID 或诊断文字。
pub struct Binding {
    pub slot: u16,
    pub subject: u64,
}

/// 来自本机确认步骤，不能从收到的数据反推许可。首验只允许指定作品。
#[derive(Clone, Copy)]
pub enum Scope {
    OwnedOnly(u32),
    WithAchievements(u32),
    #[cfg(test)]
    SyntheticCatalogue,
}

impl Scope {
    fn check(self, games: &[wire::OwnedGame], stats: &BTreeMap<u32, Result<Reply<'_>>>) -> Result<()> {
        let (target, allow_stats) = match self {
            Self::OwnedOnly(id) => (id, false),
            Self::WithAchievements(id) => (id, true),
            #[cfg(test)]
            Self::SyntheticCatalogue => return Ok(()),
        };
        // 空可见库可以单独报告。多返回一款也停止，不从超出许可的整批中筛取目标。
        if target == 0 || games.len() > 1 || games.first().is_some_and(|g| g.appid != target)
            || (!stats.is_empty() && (!allow_stats || games.is_empty() || stats.keys().any(|id| *id != target)))
        {
            return Err(Failure::Denied);
        }
        Ok(())
    }
}

pub struct Request<'a> {
    pub binding: &'a Binding,
    pub scope: Scope,
    pub evidence: &'a Evidence,
    pub now: DateTime<Utc>,
    pub zone: Tz,
}

/// 仅代表请求与回包的对应关系。游戏库用 None，单作成绩用实际请求的 AppID。
pub struct Reply<'a> {
    pub subject: u64,
    pub app_id: Option<u32>,
    pub bytes: &'a [u8],
}

/// 只处理宿主显式提供的逐作结果，未请求的游戏不发起任何补读。
pub struct Batch<'a> {
    pub owned: Result<Reply<'a>>,
    pub achievements: BTreeMap<u32, Result<Reply<'a>>>,
}

/// 两项独立的证据条件，不能由响应本身或身份确认打开。当前仅在合成验证中设为 true。
#[derive(Default)]
pub struct Evidence {
    pub lifetime_in_minutes: bool,
    pub unlock_in_unix_seconds: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lifetime {
    Missing,
    Unverified,
    Invalid,
    NeedsReview { confirmed_seconds: u64, reported_seconds: u64 },
    Seconds(u64),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnlockTime {
    Missing,
    Zero,
    Unverified,
    Invalid,
    NeedsReview { confirmed: DateTime<Utc>, reported: DateTime<Utc> },
    Instant(DateTime<Utc>),
}

/// 仅列本轮确认获得的项目。没有时间证据时只在这里保留，不能虚构 v2 窗口。
pub enum Achievements {
    NotRequested,
    Failed(Failure),
    Observed(BTreeMap<String, UnlockTime>),
}

pub struct VisibleGame {
    pub app_id: u32,
    pub title: Option<String>,
    pub lifetime: Lifetime,
    pub achievements: Achievements,
}

/// 按本次新证据计数。无时间的已获成就、待核对冲突和相同事实的重放不计入。
#[derive(Default, Debug, PartialEq, Eq)]
pub struct Changes {
    pub new_games: usize,
    pub updated_games: usize,
    pub lifetime_values: usize,
    pub dated_unlocks: usize,
}

pub struct Preview {
    /// 本轮可见持有记录，可能含从未游玩、时长不可见或无可归档事实的作品。
    pub visible: Vec<VisibleGame>,
    pub changes: Changes,
    proposed: Option<CheckedV2>,
}

impl Preview {
    pub fn with_positive_time(&self) -> usize {
        self.visible.iter().filter(|g| matches!(g.lifetime, Lifetime::Seconds(n) if n > 0)).count()
    }

    /// 仅供核对差异和手填重叠。没有新增或变更证据时返回 None，原确认版继续有效。
    /// 预览来源始终标记 partial，不能作为 Refresh::accept 的成功批次。
    pub fn proposed(&self) -> Option<&CheckedV2> {
        self.proposed.as_ref()
    }
}

fn check_cancel(cancelled: &dyn Fn() -> bool) -> Result<()> {
    if cancelled() { Err(Failure::Cancelled) } else { Ok(()) }
}

fn lifetime(value: Number, evidence: &Evidence, prior: Option<u64>) -> Lifetime {
    match value {
        Number::Missing => Lifetime::Missing,
        Number::Invalid => Lifetime::Invalid,
        Number::Value(_) if !evidence.lifetime_in_minutes => Lifetime::Unverified,
        Number::Value(n) => match n.checked_mul(60) {
            Some(s) if s <= 9_007_199_254_740_991 => {
                if let Some(old) = prior.filter(|old| s < *old) {
                    Lifetime::NeedsReview { confirmed_seconds: old, reported_seconds: s }
                } else {
                    Lifetime::Seconds(s)
                }
            }
            _ => Lifetime::Invalid,
        },
    }
}

fn unlock_time(value: Number, evidence: &Evidence, now: DateTime<Utc>) -> UnlockTime {
    match value {
        Number::Missing => UnlockTime::Missing,
        Number::Value(0) => UnlockTime::Zero,
        Number::Invalid => UnlockTime::Invalid,
        Number::Value(_) if !evidence.unlock_in_unix_seconds => UnlockTime::Unverified,
        Number::Value(n) => i64::try_from(n).ok()
            .and_then(|s| DateTime::from_timestamp(s, 0))
            // 拒绝落在 Unix 纪元年份的占位值及未来时刻。
            .filter(|at| at.year() > 1970 && *at <= now)
            .map_or(UnlockTime::Invalid, UnlockTime::Instant),
    }
}

fn achievements(
    bytes: &[u8], subject: u64, app_id: u32, evidence: &Evidence, now: DateTime<Utc>,
    prior: Option<&Game>, cancelled: &dyn Fn() -> bool,
) -> Result<Achievements> {
    let player = wire::player(bytes)?;
    if let Some(id) = &player.subject && id != &subject.to_string() {
        return Err(Failure::Denied);
    }
    if player.appid.is_some_and(|id| id != app_id) {
        return Err(Failure::Denied);
    }
    if player.success == Some(false) {
        return Err(Failure::Unavailable);
    }
    if player.subject.is_none() || player.success.is_none() {
        return Err(Failure::Incomplete);
    }
    let previous: BTreeMap<_, _> = prior.into_iter().flat_map(|g| g.unlocks.iter().flatten())
        .flat_map(|b| &b.events)
        .filter_map(|e| Some((e.id.as_str(), e.at.as_ref()?.parse::<DateTime<Utc>>().ok()?)))
        .collect();
    let mut seen = BTreeMap::new();
    let mut earned = BTreeMap::new();
    for item in player.achievements.ok_or(Failure::Incomplete)? {
        check_cancel(cancelled)?;
        if item.apiname.trim().is_empty() || item.apiname.chars().any(char::is_control) || item.achieved > 1 {
            return Err(Failure::InvalidData);
        }
        let facts = (item.achieved, item.unlocktime);
        if let Some(old) = seen.insert(item.apiname.clone(), facts) {
            if old != facts { return Err(Failure::InvalidData); }
            continue;
        }
        if item.achieved == 0 { continue; }
        let mut time = unlock_time(item.unlocktime, evidence, now);
        if let UnlockTime::Instant(reported) = time
            && let Some(&confirmed) = previous.get(item.apiname.as_str())
            && confirmed != reported
        {
            time = UnlockTime::NeedsReview { confirmed, reported };
        }
        earned.insert(item.apiname, time);
    }
    Ok(Achievements::Observed(earned))
}

fn project(
    game: &VisibleGame, id: String, prior: Option<&Game>, windows: &mut BTreeMap<String, Window>,
) -> Result<Option<Game>> {
    let title = game.title.as_ref().or_else(|| prior.map(|g| &g.title));
    let Some(title) = title else { return Ok(None) };
    let seconds = match game.lifetime {
        Lifetime::Seconds(n) if prior.and_then(|old| old.lifetime_seconds) != Some(n) => Some(n),
        _ => None,
    };
    let mut by_day = BTreeMap::<String, Vec<Event>>::new();
    if let Achievements::Observed(items) = &game.achievements {
        let known: std::collections::BTreeSet<_> = prior.into_iter()
            .flat_map(|g| g.unlocks.iter().flatten()).flat_map(|b| &b.events)
            .filter(|e| e.at.is_some()).map(|e| e.id.as_str()).collect();
        for (key, time) in items {
            let UnlockTime::Instant(at) = time else { continue };
            if known.contains(key.as_str()) { continue; }
            let day = at.date_naive();
            let window = format!("steam-unlock-utc-{day}");
            windows.entry(window.clone()).or_insert(Window {
                origin: "official-api".into(), grain: Grain::Day, coverage: Coverage::Partial,
                zone: "UTC".into(), from: day.to_string(),
                until: day.succ_opt().ok_or(Failure::InvalidData)?.to_string(),
            });
            by_day.entry(window).or_default().push(Event {
                id: key.clone(), kind: "achievement".into(), title: None,
                at: Some(at.to_rfc3339_opts(SecondsFormat::Secs, true)),
            });
        }
    }
    if seconds.is_none() && by_day.is_empty() { return Ok(None); }
    Ok(Some(Game {
        id, title: title.clone(), lifetime_seconds: seconds, work_id: None, tags: None,
        play: None, first_played_on: None, last_played_on: None, device: None,
        unlocks: (!by_day.is_empty()).then(|| by_day.into_iter()
            .map(|(window, events)| UnlockBatch { window, events }).collect()),
    }))
}

/// 不读取现有档案。调用方只提供已核对的个人模式基线，或首次预览时提供 None。
pub fn preview(
    request: Request<'_>, batch: Batch<'_>,
    baseline: Option<&CheckedV2>, cancelled: &dyn Fn() -> bool,
) -> Result<Preview> {
    check_cancel(cancelled)?;
    let Request { binding, scope, evidence, now, zone } = request;
    let owned = batch.owned?;
    if binding.subject == 0 || binding.slot == 0 || owned.subject != binding.subject || owned.app_id.is_some() {
        return Err(Failure::Denied);
    }
    let rows = wire::catalogue(owned.bytes)?;
    scope.check(&rows, &batch.achievements)?;
    let source_id = format!("steam-local-{}", binding.slot);
    let report_zone = zone.name().to_owned();
    if let Some(old) = baseline
        && (old.view().mode != Mode::Personal || old.view().report_zone != report_zone
            || old.generated_at().parse::<DateTime<Utc>>().map_err(|_| Failure::InvalidData)? > now)
    {
        return Err(Failure::InvalidData);
    }
    let prior = baseline.and_then(|b| b.view().sources.iter().find(|s| s.id == source_id));
    if prior.is_some_and(|s| s.platform != "steam") { return Err(Failure::InvalidData); }
    let previous: BTreeMap<_, _> = prior.into_iter().flat_map(|s| &s.games)
        .map(|g| (g.id.as_str(), g)).collect();
    let mut catalogue = BTreeMap::new();
    for game in rows {
        check_cancel(cancelled)?;
        if game.appid == 0 || catalogue.insert(game.appid, game).is_some() {
            return Err(Failure::InvalidData);
        }
    }
    let mut stats = batch.achievements;
    if stats.keys().any(|id| !catalogue.contains_key(id)) {
        return Err(Failure::InvalidData);
    }
    let mut visible = Vec::with_capacity(catalogue.len());
    let mut changes = Changes::default();
    let mut games = Vec::new();
    let mut windows = BTreeMap::new();
    for (app_id, item) in catalogue {
        check_cancel(cancelled)?;
        let id = app_id.to_string();
        let prior_game = previous.get(id.as_str()).copied();
        let achievements = match stats.remove(&app_id) {
            None => Achievements::NotRequested,
            Some(Err(Failure::Cancelled)) => return Err(Failure::Cancelled),
            Some(Err(reason)) => Achievements::Failed(reason),
            Some(Ok(reply)) => {
                if reply.subject != binding.subject || reply.app_id != Some(app_id) {
                    return Err(Failure::Denied);
                }
                match achievements(reply.bytes, binding.subject, app_id, evidence, now, prior_game, cancelled) {
                    Ok(result) => result,
                    Err(e @ (Failure::Denied | Failure::Cancelled)) => return Err(e),
                    Err(e) => Achievements::Failed(e),
                }
            }
        };
        let row = VisibleGame {
            app_id, achievements,
            title: item.name.filter(|s| !s.trim().is_empty() && !s.chars().any(char::is_control)),
            lifetime: lifetime(item.playtime_forever, evidence, prior_game.and_then(|g| g.lifetime_seconds)),
        };
        if let Some(game) = project(&row, id, prior_game, &mut windows)? {
            if prior_game.is_some() { changes.updated_games += 1; } else { changes.new_games += 1; }
            changes.lifetime_values += usize::from(game.lifetime_seconds.is_some());
            changes.dated_unlocks += game.unlocks.iter().flatten().map(|b| b.events.len()).sum::<usize>();
            games.push(game);
        }
        visible.push(row);
    }
    check_cancel(cancelled)?;
    if games.is_empty() { return Ok(Preview { visible, changes, proposed: None }); }
    let patch = ReadView {
        mode: Mode::Personal, report_zone, windows,
        sources: vec![Source {
            id: source_id.clone(), platform: "steam".into(), state: "ok".into(),
            last_success_at: None, complete_play_windows: None, time_shares: None, games,
        }],
    };
    // 借用现有合并和窗口校验，只操作内存副本。预览不得更新成功时间、游标或确认版。
    let mut copy = baseline.map(|b| b.view().clone());
    merge::stage(&mut copy, &patch, &source_id, now).map_err(|_| Failure::InvalidData)?;
    let mut view = copy.ok_or(Failure::InvalidData)?;
    let source = view.sources.iter_mut().find(|s| s.id == source_id).ok_or(Failure::InvalidData)?;
    source.state = "partial".into();
    source.last_success_at = prior.and_then(|s| s.last_success_at.clone());
    let proposed = build_v2(&view, now).map_err(|_| Failure::InvalidData)?;
    check_cancel(cancelled)?;
    Ok(Preview { visible, changes, proposed: Some(proposed) })
}

#[cfg(test)]
mod tests;
