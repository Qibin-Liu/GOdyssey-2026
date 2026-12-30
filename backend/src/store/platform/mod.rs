//! 四平台（Steam / PSN / Xbox / Nintendo）合规导入、两阶段内存预览与事务入库。
//!
//! 平台统计先在内存生成候选 [`CheckedV2`]。回顾月卡只生成 [`ManualStore`] 写入计划。
//! 两者都要核对已有证据，再凭一次性预览令牌由宿主显式提交。

mod annual;
mod private_cards;
mod switch_notes;
mod psn;
mod steam;
mod xbox_nintendo;

#[cfg(test)]
mod tests;

use std::{
    collections::{BTreeMap, BTreeSet}, fmt, fmt::Write,
    sync::{Arc, atomic::{AtomicU64, Ordering}},
};

use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::{
    Failure, HistoryChange, ProfileStore, Refresh, StoreError,
    manual::{Counting, ManualList, ManualStore},
};
use crate::{CheckedV2, Mode};
use super::manual::replay::ReplayPlan;
pub use super::manual::replay::{
    ArchiveCard, ArchiveRow, ArchiveSummary, ArchiveTitle, ArchiveYear, ReplayArchiveInput,
    ReplayReview, TitleSource,
};

pub use psn::{
    PsnAnnualCard, PsnDisplayDuration, PsnEdition, PsnGameplayInput, PsnGameplayRow,
    PsnLifetimeEntry, PsnMilestone, PsnTrophyEntry, PsnVersionEntry, PsnWrapUpInput,
};
pub use annual::psn_cards;
pub use switch_notes::{SwitchNote, switch_cards};
pub use serde_json::Value as JsonValue;
pub use steam::{
    ReplayGame, ReplayGameMonth, ReplayMonthShare, SteamOfficialInput, SteamReplayInput,
    SteamScope, extract_top_played_steam_apps,
};
pub use xbox_nintendo::{
    NintendoActivityInput, NintendoDailyPlay, NintendoDeviceLog, NintendoTitleEntry,
    XboxAchievementEntry, XboxSessionEntry, XboxStructuredInput, XboxTitleEntry,
};

pub const DEFAULT_REPORT_ZONE: &str = "Asia/Shanghai";

pub fn utc_now() -> DateTime<Utc> {
    DateTime::<Utc>::from(std::time::SystemTime::now())
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum PlatformError {
    InvalidInput { field: &'static str },
    ForbiddenField { field: &'static str },
    Unbound,
    Unavailable,
    Forbidden,
    VersionConflict,
    StalePreview,
    ConflictingHistory,
    /// 从 1 开始的数据行序号，不返回标题、时间或文件路径。
    GameplayReview { dates: Vec<usize>, skip: Vec<usize> },
    GameplayDate { row: usize },
    AccountMismatch,
    TaskBusy,
    LoginFailed { reason: &'static str },
    BrowserUnavailable,
    RemoteFailed { reason: Failure },
    MissingApiKey,
}

impl PlatformError {
    pub const fn invalid(field: &'static str) -> Self {
        Self::InvalidInput { field }
    }

    pub const fn forbidden_field(field: &'static str) -> Self {
        Self::ForbiddenField { field }
    }
}

impl fmt::Display for PlatformError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput { field } => write!(f, "平台导入字段无效: {field}"),
            Self::ForbiddenField { field } => write!(f, "平台导入包含禁止字段: {field}"),
            other => write!(f, "{other:?}"),
        }
    }
}

impl std::error::Error for PlatformError {}

impl From<StoreError> for PlatformError {
    fn from(error: StoreError) -> Self {
        match error {
            StoreError::ConflictingHistory | StoreError::ConflictingWindow => {
                Self::ConflictingHistory
            }
            StoreError::StaleRefresh => Self::StalePreview,
            StoreError::InvalidSnapshot(_) | StoreError::InvalidSource => {
                Self::invalid("snapshot")
            }
            _ => Self::Unavailable,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CommitMode {
    Accept,
    SupplementPlay,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum PlatformInput {
    SteamOfficial(SteamOfficialInput),
    SteamReplay(SteamReplayInput),
    SteamReplayArchive(ReplayArchiveInput),
    PsnGameplay(PsnGameplayInput),
    PsnWrapUp(PsnWrapUpInput),
    XboxStructured(XboxStructuredInput),
    NintendoActivity(NintendoActivityInput),
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConnectedSource {
    pub source_id: String,
    pub platform: String,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_success_at: Option<String>,
    pub game_count: usize,
    pub lifetime_games: usize,
    pub period_games: usize,
    pub unlock_events: usize,
    pub time_shares: usize,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewSummary {
    pub new_games: usize,
    pub updated_games: usize,
    pub total_source_games: usize,
    pub lifetime_games: usize,
    pub period_play_rows: usize,
    pub time_shares: usize,
    pub dated_unlocks: usize,
    pub undated_unlocks: usize,
    /// 缺绝对时刻、但有明确日窗口。是 undated_unlocks 的子集，不能重复相加。
    pub day_only_unlocks: usize,
    pub manual_overlaps: usize,
    pub unchanged: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewGameRow {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lifetime_seconds: Option<u64>,
    pub period_rows: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub day_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_day: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_day: Option<String>,
    pub active_days: usize,
    pub dated_unlocks: usize,
    pub undated_unlocks: usize,
    pub day_only_unlocks: usize,
    pub is_new: bool,
    pub is_updated: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlatformPreview {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replay: Option<ReplayReview>,
    pub preview_token: String,
    pub platform: String,
    pub source_id: String,
    pub channel_label: String,
    pub commit_mode: CommitMode,
    pub summary: PreviewSummary,
    pub games: Vec<PreviewGameRow>,
    pub notes: Vec<String>,
    pub warnings: Vec<String>,
}

/// 仅保存在宿主当前会话内存中的已核验待提交批次，不含任何密钥或原始第三方回包。
#[derive(Clone)]
pub struct StagedImport {
    pub preview: PlatformPreview,
    pub(crate) patch: Option<Arc<CheckedV2>>,
    pub(crate) baseline_digest: String,
    pub(crate) manual_version: Option<String>,
    // 只在当前内存票据和已确认的 SQLite 游标中使用，不属于可展示的快照。
    steam_account: Option<Vec<u8>>,
    cards: Option<private_cards::CardChange>,
    replay: Option<ReplayPlan>,
}

impl StagedImport {
    pub fn baseline_digest(&self) -> &str {
        &self.baseline_digest
    }

    pub fn manual_version(&self) -> Option<&str> {
        self.manual_version.as_deref()
    }

    pub fn check_account(&self, profile: &ProfileStore) -> Result<(), PlatformError> {
        if let Some(proposed) = &self.steam_account {
            check_account_marker(profile, &self.preview.source_id, proposed)?;
        }
        Ok(())
    }
}

// Steam Web API 的整库读数无分页游标。用该来源的本地私有游标同事务保存账号比对值。
// 不将 SteamID、Web API Key 或登录凭据写入快照。Replay 的补充操作不覆盖游标。
fn steam_marker(subject: &str) -> Result<Vec<u8>, PlatformError> {
    let id = SteamOfficialInput::individual_id(subject).ok_or(PlatformError::invalid("steamId"))?;
    let digest = hex_sha256(&[b"GOdyssey/steam-account/v1", &id.to_be_bytes()]);
    Ok(format!("steam-account-v1:{digest}").into_bytes())
}

/// 月卡写入时只在手填库保存与档案实例绑定的账号比对摘要。
pub fn check_replay_account(
    manual: &ManualStore, slot: Option<u16>, subject: &str,
) -> Result<(), PlatformError> {
    if slot.unwrap_or(1) == 1 {
        manual.check_replay_owner(&steam_marker(subject)?)?;
    }
    Ok(())
}

fn check_account_marker(
    profile: &ProfileStore, source_id: &str, proposed: &[u8],
) -> Result<(), PlatformError> {
    if let Some(previous) = profile.cursor(source_id)? && previous != proposed {
        return Err(PlatformError::AccountMismatch);
    }
    Ok(())
}

/// 先于读取凭据和网络请求核对账号。即使绕过预检，提交阶段仍会核对已绑定的来源。
pub fn check_steam_account(
    profile: Option<&ProfileStore>, slot: Option<u16>, subject: &str,
) -> Result<(), PlatformError> {
    let source = slot_source_id("steam", slot)?;
    let marker = steam_marker(subject)?;
    if let Some(profile) = profile {
        check_account_marker(profile, &source, &marker)?;
    }
    Ok(())
}

pub(crate) struct NormalizedPatch {
    pub platform: &'static str,
    pub source_id: String,
    pub channel_label: &'static str,
    pub commit_mode: CommitMode,
    pub patch: Option<CheckedV2>,
    pub notes: Vec<String>,
    pub warnings: Vec<String>,
}

pub fn connected_sources(snapshot: Option<&CheckedV2>) -> Vec<ConnectedSource> {
    let Some(snapshot) = snapshot else {
        return Vec::new();
    };
    snapshot
        .view()
        .sources
        .iter()
        .map(|source| {
            let lifetime_games = source
                .games
                .iter()
                .filter(|g| g.lifetime_seconds.is_some())
                .count();
            let period_games = source
                .games
                .iter()
                .filter(|g| g.play.as_ref().is_some_and(|p| !p.is_empty()))
                .count();
            let unlock_events = source
                .games
                .iter()
                .flat_map(|g| g.unlocks.iter().flatten())
                .map(|b| b.events.len())
                .sum();
            let time_shares = source.time_shares.as_ref().map_or(0, Vec::len);
            ConnectedSource {
                source_id: source.id.clone(),
                platform: source.platform.clone(),
                state: source.state.clone(),
                last_success_at: source.last_success_at.clone(),
                game_count: source.games.len(),
                lifetime_games,
                period_games,
                unlock_events,
                time_shares,
            }
        })
        .collect()
}

/// 在反序列化之前先拦截严禁携带的隐私/越界属性（例如路径、SQL、PSN 交易/Stars、Nintendo 成就）。
pub fn parse_platform_input(value: &Value) -> Result<PlatformInput, PlatformError> {
    check_forbidden_json(value, None)?;
    PlatformInput::deserialize(value).map_err(|_| PlatformError::invalid("payload"))
}

fn check_forbidden_json(value: &Value, kind_hint: Option<&str>) -> Result<(), PlatformError> {
    let kind = kind_hint.or_else(|| value.get("kind").and_then(Value::as_str));
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                let lower = key.trim().to_ascii_lowercase();
                if matches!(
                    lower.as_str(),
                    "path" | "filepath" | "file" | "sql" | "cookie" | "npsso"
                ) {
                    return Err(PlatformError::forbidden_field("pathOrSecret"));
                }
                if matches!(kind, Some("psnGameplay" | "psnWrapUp"))
                    && matches!(
                        lower.as_str(),
                        "transaction detail"
                            | "transactiondetail"
                            | "transactions"
                            | "purchases"
                            | "stars"
                            | "starspoints"
                    )
                {
                    return Err(PlatformError::forbidden_field("psnDisallowedSection"));
                }
                if kind == Some("nintendoActivity") && lower == "unlocks" {
                    return Err(PlatformError::forbidden_field("unlocks"));
                }
                check_forbidden_json(child, kind)?;
            }
            Ok(())
        }
        Value::Array(items) => {
            for item in items {
                check_forbidden_json(item, kind)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

pub fn snapshot_digest(snapshot: Option<&CheckedV2>) -> Result<String, PlatformError> {
    let bytes = match snapshot {
        Some(value) => {
            if value.view().mode != Mode::Personal {
                return Err(PlatformError::Forbidden);
            }
            let mut buf = Vec::new();
            value.write_to(&mut buf).map_err(|_| PlatformError::Unavailable)?;
            buf
        }
        None => Vec::new(),
    };
    Ok(hex_sha256(&[b"snapshot", &bytes]))
}

pub fn preview_import(
    input: &PlatformInput,
    baseline: Option<&CheckedV2>,
    manual: Option<&mut ManualStore>,
    now: DateTime<Utc>,
    requested_zone: Option<&str>,
) -> Result<StagedImport, PlatformError> {
    preview_import_with_profile(input, baseline, manual, None, now, requested_zone)
}

/// 由持有同一份本机档案的宿主调用。年度卡只在本机来源中核对，不进入共享快照。
pub fn preview_import_with_profile(
    input: &PlatformInput,
    baseline: Option<&CheckedV2>,
    manual: Option<&mut ManualStore>,
    profile: Option<&ProfileStore>,
    now: DateTime<Utc>,
    requested_zone: Option<&str>,
) -> Result<StagedImport, PlatformError> {
    if let Some(old) = baseline {
        if old.view().mode != Mode::Personal {
            return Err(PlatformError::Forbidden);
        }
        let generated = old
            .generated_at()
            .parse::<DateTime<Utc>>()
            .map_err(|_| PlatformError::Unavailable)?;
        if generated > now {
            return Err(PlatformError::StalePreview);
        }
    }
    let zone_name = match baseline {
        Some(old) => {
            if let Some(req) = requested_zone
                && req != old.view().report_zone
            {
                return Err(PlatformError::ConflictingHistory);
            }
            old.view().report_zone.as_str()
        }
        None => requested_zone.unwrap_or(DEFAULT_REPORT_ZONE),
    };
    let zone: Tz = zone_name
        .parse()
        .map_err(|_| PlatformError::invalid("reportZone"))?;

    static SERIAL: AtomicU64 = AtomicU64::new(0);
    if let (PlatformInput::SteamOfficial(live), Some(store)) = (input, manual.as_deref()) {
        check_replay_account(store, live.slot, &live.subject)?;
    }
    let mut normalized = match input {
        PlatformInput::SteamReplayArchive(archive) => {
            let store = manual.ok_or(PlatformError::Unbound)?;
            let marker = steam_marker(&archive.subject)?;
            let source_id = slot_source_id("steam", None)?;
            if let Some(profile) = profile {
                check_account_marker(profile, &source_id, &marker)?;
            }
            let (review, plan, version) = store.plan_replay(
                archive, baseline, now.date_naive(), &marker,
            )?;
            let baseline_digest = snapshot_digest(baseline)?;
            let bytes = serde_json::to_vec(&review).map_err(|_| PlatformError::Unavailable)?;
            let preview_token = hex_sha256(&[
                b"replay-archive-v1", &SERIAL.fetch_add(1, Ordering::Relaxed).to_be_bytes(),
                &now.timestamp().to_be_bytes(), &now.timestamp_subsec_nanos().to_be_bytes(),
                &marker, baseline_digest.as_bytes(), version.as_bytes(), &bytes,
            ]);
            let fresh = review.rows.iter().filter(|r| r.status == "new").count();
            let cursor_bound = profile.and_then(|p| p.cursor(&source_id).ok().flatten()).is_some();
            let mut warnings = Vec::new();
            if !plan.owner_bound && !cursor_bound && plan.has_prior_records && fresh > 0 {
                warnings.push(format!(
                    "已有本机记录尚未核对 Steam 账号归属。确认合并后将在本机绑定账号尾号 {}。",
                    &archive.subject[archive.subject.len().saturating_sub(4)..]
                ));
            }
            let summary = PreviewSummary {
                new_games: plan.new_games, updated_games: plan.updated_games,
                total_source_games: review.rows.iter().map(|r| r.card.app_id)
                    .collect::<BTreeSet<_>>().len(),
                period_play_rows: fresh, unchanged: fresh == 0,
                manual_overlaps: review.rows.iter().filter(|r| r.status == "overlap").count(),
                ..PreviewSummary::default()
            };
            let preview = PlatformPreview {
                preview_token, platform: "steam".into(), source_id,
                channel_label: "Steam 回顾 · 月度足迹".into(),
                commit_mode: CommitMode::SupplementPlay, summary, games: vec![],
                notes: vec![], warnings, replay: Some(review),
            };
            return Ok(StagedImport {
                preview, patch: None, baseline_digest, manual_version: Some(version),
                steam_account: Some(marker), cards: None, replay: Some(plan),
            });
        }
        PlatformInput::SteamOfficial(v) => steam::normalize_official(v, baseline, now, zone)?,
        PlatformInput::SteamReplay(v) => steam::normalize_replay(v, now, zone)?,
        PlatformInput::PsnGameplay(v) => psn::normalize_gameplay(v, baseline, now, zone)?,
        PlatformInput::PsnWrapUp(v) => psn::normalize_wrap_up(v, baseline, now, zone)?,
        PlatformInput::XboxStructured(v) => xbox_nintendo::normalize_xbox(v, baseline, now, zone)?,
        PlatformInput::NintendoActivity(v) => xbox_nintendo::normalize_nintendo(v, baseline, now, zone)?,
    };

    let baseline_digest = snapshot_digest(baseline)?;
    let prior_source = baseline
        .and_then(|b| b.view().sources.iter().find(|s| s.id == normalized.source_id));
    if prior_source.is_some_and(|old| old.platform != normalized.platform) {
        return Err(PlatformError::invalid("sourceId"));
    }
    let cards = match input {
        PlatformInput::PsnWrapUp(_) => annual::prepare(profile, input, &normalized.source_id)?,
        PlatformInput::NintendoActivity(_) => switch_notes::prepare(profile, input, &normalized.source_id)?,
        _ => None,
    };
    if let Some(change) = &cards {
        normalized.notes.extend(change.notes.iter().cloned());
        if change.changed && normalized.patch.is_none() {
            normalized.patch = Some(change.empty_patch(now, zone)?);
        }
    }

    let mut unchanged = false;
    let proposed = if let Some(patch) = &normalized.patch {
        let mut scratch = Refresh::preview_only(Mode::Personal, now, baseline);
        match normalized.commit_mode {
            CommitMode::Accept => scratch.accept(patch, &normalized.source_id, None)?,
            CommitMode::SupplementPlay => {
                if scratch.supplement_play(patch, &normalized.source_id)?
                    == HistoryChange::Unchanged
                {
                    unchanged = true;
                }
            }
        }
        if unchanged {
            baseline.map(|b| {
                let mut bytes = Vec::new();
                b.write_to(&mut bytes).ok();
                crate::validate_v2(&bytes, Mode::Personal)
            }).transpose().map_err(|_| PlatformError::Unavailable)?
        } else {
            scratch.into_proposed()?
        }
    } else {
        unchanged = true;
        None
    };

    let mut manual_version = None;
    let mut manual_overlaps = 0usize;
    if let Some(manual_store) = manual {
        let current_list = manual_store
            .list(baseline)
            .map_err(|_| PlatformError::Unavailable)?;
        manual_version = Some(current_list.version);
        let candidate_ref = proposed.as_ref().or(baseline);
        let projected: ManualList = manual_store
            .list(candidate_ref)
            .map_err(|_| PlatformError::Unavailable)?;
        manual_overlaps = projected
            .entries
            .iter()
            .filter(|e| e.counting == Counting::Review)
            .count();
    }

    let (mut summary, games) = summarize_diff(
        prior_source,
        proposed.as_ref().or(baseline),
        &normalized.source_id,
        manual_overlaps,
        unchanged,
    );
    if cards.as_ref().is_some_and(|a| a.changed) {
        summary.unchanged = false;
    }

    let patch_bytes = match &normalized.patch {
        Some(p) => {
            let mut b = Vec::new();
            p.write_to(&mut b).map_err(|_| PlatformError::Unavailable)?;
            b
        }
        None => Vec::new(),
    };
    let steam_account = match input {
        PlatformInput::SteamOfficial(data) => Some(steam_marker(&data.subject)?),
        _ => None,
    };
    // 相同数据重新预览也要换票，防止取消前的迟到确认命中后一次预览。
    let preview_token = hex_sha256(&[
        b"platform-preview-v2",
        &SERIAL.fetch_add(1, Ordering::Relaxed).to_be_bytes(),
        &now.timestamp().to_be_bytes(),
        &now.timestamp_subsec_nanos().to_be_bytes(),
        steam_account.as_deref().unwrap_or_default(),
        cards.as_ref().map(|a| a.baseline_digest.as_bytes()).unwrap_or_default(),
        cards.as_ref().map(|a| a.candidate_digest.as_bytes()).unwrap_or_default(),
        baseline_digest.as_bytes(),
        manual_version.as_deref().unwrap_or("").as_bytes(),
        normalized.source_id.as_bytes(),
        &patch_bytes,
    ]);

    let preview = PlatformPreview {
        replay: None,
        preview_token,
        platform: normalized.platform.to_owned(),
        source_id: normalized.source_id,
        channel_label: normalized.channel_label.to_owned(),
        commit_mode: normalized.commit_mode,
        summary,
        games,
        notes: normalized.notes,
        warnings: normalized.warnings,
    };

    Ok(StagedImport {
        preview,
        patch: if unchanged { None } else { normalized.patch.map(Arc::new) },
        baseline_digest,
        manual_version,
        steam_account,
        cards,
        replay: None,
    })
}

/// 验证预览令牌和当前档案基线一致后，原子提交至 [`ProfileStore`] 并发布最新快照。
pub fn commit_staged(
    profile: &mut ProfileStore,
    manual: Option<&mut ManualStore>,
    staged: &StagedImport,
    expected_token: &str,
    expected_manual_version: Option<&str>,
    now: DateTime<Utc>,
) -> Result<Option<CheckedV2>, PlatformError> {
    if staged.preview.preview_token != expected_token {
        return Err(PlatformError::StalePreview);
    }
    staged.check_account(profile)?;
    if let Some(change) = &staged.cards {
        change.verify(profile, &staged.preview.source_id)?;
    } else if matches!(staged.preview.platform.as_str(), "psn" | "nintendo")
        && staged.preview.commit_mode == CommitMode::Accept
        && profile.cursor(&staged.preview.source_id)?.is_some_and(|data| !data.is_empty())
    {
        // 旧调用方只给了共享快照，不足以证明该来源没有更晚的本机卡片。
        return Err(PlatformError::StalePreview);
    }
    let loaded = profile.load()?;
    if loaded.pending_error.is_some() {
        return Err(PlatformError::Unavailable);
    }
    let current_digest = snapshot_digest(loaded.snapshot.as_ref())?;
    if current_digest != staged.baseline_digest {
        return Err(PlatformError::StalePreview);
    }
    if let Some(plan) = &staged.replay {
        let store = manual.ok_or(PlatformError::Unbound)?;
        let version = staged.manual_version().ok_or(PlatformError::StalePreview)?;
        if Some(version) != expected_manual_version {
            return Err(PlatformError::VersionConflict);
        }
        let owner = staged.steam_account.as_deref().ok_or(PlatformError::StalePreview)?;
        store.commit_replay(plan, loaded.snapshot.as_ref(), version, owner)?;
        return Ok(loaded.snapshot);
    }
    if let Some(manual_store) = manual {
        if staged.preview.source_id == "steam-local-1"
            && let Some(owner) = &staged.steam_account
        {
            manual_store.check_replay_owner(owner)?;
        }
        let current = manual_store
            .list(loaded.snapshot.as_ref())
            .map_err(|_| PlatformError::Unavailable)?;
        if let Some(expected) = expected_manual_version
            && current.version != expected
        {
            return Err(PlatformError::VersionConflict);
        }
        if let Some(staged_ver) = &staged.manual_version
            && &current.version != staged_ver
        {
            return Err(PlatformError::VersionConflict);
        }
    }
    let Some(patch) = &staged.patch else {
        return Ok(loaded.snapshot);
    };
    let mut refresh = profile.begin(now)?;
    match staged.preview.commit_mode {
        CommitMode::Accept => {
            let private = staged.steam_account.as_deref()
                .or_else(|| staged.cards.as_ref().map(|a| a.cursor.as_slice()).filter(|b| !b.is_empty()));
            refresh.accept(patch, &staged.preview.source_id, private)?;
        }
        CommitMode::SupplementPlay => {
            let change = refresh.supplement_play(patch, &staged.preview.source_id)?;
            if change == HistoryChange::Unchanged {
                return Ok(loaded.snapshot);
            }
        }
    }
    profile.commit(refresh)?;
    let reloaded = profile.load()?;
    if reloaded.pending_error.is_some() {
        return Err(PlatformError::Unavailable);
    }
    Ok(reloaded.snapshot)
}

fn summarize_diff(
    prior: Option<&crate::Source>,
    after_snapshot: Option<&CheckedV2>,
    source_id: &str,
    manual_overlaps: usize,
    unchanged: bool,
) -> (PreviewSummary, Vec<PreviewGameRow>) {
    let prior_games: BTreeMap<&str, &crate::Game> = prior
        .into_iter()
        .flat_map(|s| &s.games)
        .map(|g| (g.id.as_str(), g))
        .collect();
    let after_source = after_snapshot
        .and_then(|s| s.view().sources.iter().find(|src| src.id == source_id));
    let Some(source) = after_source else {
        return (
            PreviewSummary {
                manual_overlaps,
                unchanged: true,
                ..PreviewSummary::default()
            },
            Vec::new(),
        );
    };

    let mut new_games = 0usize;
    let mut updated_games = 0usize;
    let mut lifetime_games = 0usize;
    let mut period_play_rows = 0usize;
    let mut dated_unlocks = 0usize;
    let mut undated_unlocks = 0usize;
    let mut day_only_unlocks = 0usize;
    let mut rows = Vec::with_capacity(source.games.len());

    for game in &source.games {
        let old = prior_games.get(game.id.as_str()).copied();
        let is_new = old.is_none();
        if !unchanged {
            if is_new {
                new_games += 1;
            } else if old != Some(game) {
                updated_games += 1;
            }
        }
        if game.lifetime_seconds.is_some() {
            lifetime_games += 1;
        }
        let p_rows = game.play.as_ref().map_or(0, Vec::len);
        period_play_rows += p_rows;
        let mut dates = BTreeSet::new();
        let mut day_totals = BTreeMap::new();
        let mut unique_days = true;
        for play in game.play.iter().flatten() {
            dates.extend(play.active_dates.iter().flatten().map(String::as_str));
            if let Some(window) = after_snapshot.and_then(|s| s.view().windows.get(&play.window))
                && window.grain == crate::Grain::Day
                && let Some(seconds) = play.seconds
            {
                if seconds > 0 {
                    dates.insert(window.from.as_str());
                }
                if day_totals.insert(window.from.as_str(), seconds).is_some() {
                    unique_days = false;
                }
            }
        }
        // 仅对不重叠的逐日读数求小计。月份、年份及只有打卡的记录不能换算。
        let day_seconds = if unique_days && !day_totals.is_empty() {
            day_totals.values().try_fold(0_u64, |sum, &n| sum.checked_add(n))
        } else {
            None
        };
        let mut g_dated = 0usize;
        let mut g_undated = 0usize;
        let mut g_day_only = 0usize;
        for batch in game.unlocks.iter().flatten() {
            let has_day = after_snapshot.and_then(|s| s.view().windows.get(&batch.window))
                .is_some_and(|w| w.grain == crate::Grain::Day);
            for ev in &batch.events {
                if ev.at.is_some() {
                    g_dated += 1;
                } else {
                    g_undated += 1;
                    g_day_only += usize::from(has_day);
                }
            }
        }
        dated_unlocks += g_dated;
        undated_unlocks += g_undated;
        day_only_unlocks += g_day_only;
        rows.push(PreviewGameRow {
            id: game.id.clone(),
            title: game.title.clone(),
            device: game.device.clone(),
            lifetime_seconds: game.lifetime_seconds,
            period_rows: p_rows,
            active_days: dates.len(),
            day_seconds,
            first_day: dates.first().map(|d| d.to_string()),
            last_day: dates.last().map(|d| d.to_string()),
            dated_unlocks: g_dated,
            undated_unlocks: g_undated,
            day_only_unlocks: g_day_only,
            is_new: !unchanged && is_new,
            is_updated: !unchanged && !is_new && old != Some(game),
        });
    }

    let time_shares = source.time_shares.as_ref().map_or(0, Vec::len);
    let effectively_unchanged =
        unchanged || (new_games == 0 && updated_games == 0 && prior == Some(source));
    (
        PreviewSummary {
            new_games,
            updated_games,
            total_source_games: source.games.len(),
            lifetime_games,
            period_play_rows,
            time_shares,
            dated_unlocks,
            undated_unlocks,
            day_only_unlocks,
            manual_overlaps,
            unchanged: effectively_unchanged,
        },
        rows,
    )
}

pub(crate) fn clean_text(
    raw: &str,
    field: &'static str,
    max_chars: usize,
) -> Result<String, PlatformError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > max_chars
        || trimmed.chars().any(char::is_control)
    {
        return Err(PlatformError::invalid(field));
    }
    Ok(trimmed.to_owned())
}

pub(crate) fn slot_source_id(prefix: &str, slot: Option<u16>) -> Result<String, PlatformError> {
    let slot = slot.unwrap_or(1);
    if slot == 0 || slot > 64 {
        return Err(PlatformError::invalid("slot"));
    }
    Ok(format!("{prefix}-local-{slot}"))
}

pub(crate) fn parse_date(
    text: &str,
    field: &'static str,
    min_year: i32,
    max_date: NaiveDate,
) -> Result<NaiveDate, PlatformError> {
    let normalized = text.trim().replace('/', "-");
    let day: NaiveDate = normalized
        .parse()
        .map_err(|_| PlatformError::invalid(field))?;
    if chrono::Datelike::year(&day) < min_year || day > max_date {
        return Err(PlatformError::invalid(field));
    }
    Ok(day)
}

pub(crate) fn short_slug_hash(tag: &str, text: &str) -> String {
    let normalized = text
        .trim()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let hex = hex_sha256(&[tag.as_bytes(), normalized.as_bytes()]);
    format!("{tag}-{}", &hex[..16])
}

pub(crate) fn hex_sha256(parts: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update((part.len() as u64).to_le_bytes());
        hasher.update(part);
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for byte in digest {
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}
