//! 多平台两阶段导入、手填重叠与快照存储端到端压力与不变式验证。
//! 全程仅使用隔离的合成临时目录与内存载荷，不访问真实账号、网络或个人文件。

use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
};

use chrono::{DateTime, Duration, Utc};
use godyssey_core::{
    CheckedV2, Grain, Mode,
    store::{
        ProfileStore, Revisions,
        manual::{
            Action, Confirmation, Conflict, Counting, Decision, Input as ManualInput, ManualError,
            ManualList, ManualRequest, ManualStore, Precision,
        },
        platform::{
            CommitMode, ConnectedSource, PlatformError, PlatformPreview, StagedImport,
            commit_staged, connected_sources, parse_platform_input, preview_import,
            snapshot_digest,
        },
    },
    validate_v2,
};
use serde_json::{Value, json};
use tempfile::tempdir;

fn base_now() -> DateTime<Utc> {
    "2026-12-25T04:00:00Z".parse().unwrap()
}

fn at_minute(offset: i64) -> DateTime<Utc> {
    base_now() + Duration::minutes(offset)
}

/// 与宿主会话层对齐的本机单档案两阶段导入协调器（`PlatformHub`）：
/// 持有 [`ManualStore`]、按需挂载的 [`ProfileStore`] 以及一次性待提交预览槽位。
struct PlatformHub {
    root: PathBuf,
    alias: String,
    manual: ManualStore,
    profile: Option<ProfileStore>,
    staged: Option<StagedImport>,
}

impl PlatformHub {
    fn open(root: &Path, alias: &str) -> Self {
        let (manual, profile) = ManualStore::open_local(root, alias).expect("open local profile");
        Self {
            root: root.to_path_buf(),
            alias: alias.to_owned(),
            manual,
            profile,
            staged: None,
        }
    }

    fn current_snapshot(&mut self) -> Result<Option<CheckedV2>, PlatformError> {
        match self.profile.as_mut() {
            Some(store) => {
                let loaded = store.load()?;
                if loaded.pending_error.is_some() {
                    return Err(PlatformError::Unavailable);
                }
                Ok(loaded.snapshot)
            }
            None => Ok(None),
        }
    }

    fn manual_list(&mut self) -> ManualList {
        let snap = self.current_snapshot().expect("clean snapshot");
        self.manual.list(snap.as_ref()).expect("manual list")
    }

    fn revisions(&self) -> Option<Revisions> {
        self.profile.as_ref().map(|p| p.revisions().expect("revisions"))
    }

    fn preview(
        &mut self,
        payload: &Value,
        now: DateTime<Utc>,
    ) -> Result<PlatformPreview, PlatformError> {
        let input = parse_platform_input(payload)?;
        let baseline = self.current_snapshot()?;
        let staged = preview_import(
            &input,
            baseline.as_ref(),
            Some(&mut self.manual),
            now,
            None,
        )?;
        let preview = staged.preview.clone();
        self.staged = Some(staged);
        Ok(preview)
    }

    fn apply(
        &mut self,
        preview_token: &str,
        expected_manual_version: &str,
        now: DateTime<Utc>,
    ) -> Result<(ManualList, Vec<ConnectedSource>, Option<CheckedV2>), PlatformError> {
        let staged = self
            .staged
            .as_ref()
            .filter(|s| s.preview.preview_token == preview_token)
            .cloned()
            .ok_or(PlatformError::StalePreview)?;

        if self.profile.is_none() {
            let attached = self.manual.attach_profile(&self.root, &self.alias)?;
            self.profile = Some(attached);
        }
        let profile = self.profile.as_mut().ok_or(PlatformError::Unavailable)?;
        let next_snap = commit_staged(
            profile,
            Some(&mut self.manual),
            &staged,
            preview_token,
            Some(expected_manual_version),
            now,
        )?;
        // 提交成功后立即核销一次性预览令牌，阻断二次重放。
        self.staged = None;
        let list = self
            .manual
            .list(next_snap.as_ref())
            .map_err(|_| PlatformError::Unavailable)?;
        let sources = connected_sources(next_snap.as_ref());
        Ok((list, sources, next_snap))
    }

    /// 模拟预览生成后用户在手填库直接写入新记录（不主动清空 `self.staged`，用于验证底层版本锁拦截）。
    fn mutate_manual_directly(&mut self, request: ManualRequest) -> Result<ManualList, ManualError> {
        let snap = self.current_snapshot().expect("snapshot readable");
        self.manual.apply(request, snap.as_ref())
    }
}

/// 统计已确认快照与手填列表的月度精确秒数、月度有时刻解锁、生涯已知秒数与生涯去重解锁，核对不双计与证据边界。
#[derive(Debug, Default, PartialEq, Eq)]
struct DerivedMetrics {
    monthly_seconds: BTreeMap<String, u64>,
    monthly_unlocks: BTreeMap<String, usize>,
    career_seconds: u64,
    career_unlocks: usize,
    nintendo_unlocks: usize,
}

fn derive_metrics(list: &ManualList, snapshot: Option<&CheckedV2>) -> DerivedMetrics {
    let mut out = DerivedMetrics::default();

    if let Some(snap) = snapshot {
        let view = snap.view();
        for source in &view.sources {
            for game in &source.games {
                let mut game_month_secs = 0u64;
                for play in game.play.iter().flatten() {
                    let win = &view.windows[&play.window];
                    if win.zone == view.report_zone
                        && matches!(win.grain, Grain::Day | Grain::Month)
                        && let Some(secs) = play.seconds
                    {
                        let month_key = win.from[..7].to_owned();
                        *out.monthly_seconds.entry(month_key).or_insert(0) += secs;
                        game_month_secs += secs;
                    }
                }
                if let Some(life) = game.lifetime_seconds {
                    out.career_seconds += life;
                } else {
                    out.career_seconds += game_month_secs;
                }

                let mut seen_unlocks: BTreeMap<String, Option<String>> = BTreeMap::new();
                for batch in game.unlocks.iter().flatten() {
                    if source.platform == "nintendo" {
                        out.nintendo_unlocks += batch.events.len();
                    }
                    let win = &view.windows[&batch.window];
                    let win_month = (win.zone == view.report_zone
                        && matches!(win.grain, Grain::Day | Grain::Month))
                    .then(|| win.from[..7].to_owned());

                    for ev in &batch.events {
                        let ev_month = if let Some(at) = &ev.at {
                            let parsed: DateTime<Utc> = at.parse().expect("valid rfc3339");
                            let tz: chrono_tz::Tz = view.report_zone.parse().unwrap();
                            Some(parsed.with_timezone(&tz).format("%Y-%m").to_string())
                        } else {
                            win_month.clone()
                        };
                        seen_unlocks.insert(ev.id.clone(), ev_month);
                    }
                }
                out.career_unlocks += seen_unlocks.len();
                for month in seen_unlocks.into_values().flatten() {
                    *out.monthly_unlocks.entry(month).or_insert(0) += 1;
                }
            }
        }
    }

    for entry in &list.entries {
        if entry.counting != Counting::Include {
            continue;
        }
        let Some(mins) = entry.input.minutes else {
            continue;
        };
        let secs = mins * 60;
        if entry.input.precision != Precision::Lifetime
            && let Some(date) = &entry.input.date
        {
            let month_key = date[..7].to_owned();
            *out.monthly_seconds.entry(month_key).or_insert(0) += secs;
        }
        if entry.include_lifetime {
            out.career_seconds += secs;
        }
    }

    out
}

#[test]
fn four_platforms_six_channels_isolate_sources_preserve_siblings_on_refresh_and_stay_idempotent() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("isolated");
    let mut hub = PlatformHub::open(&root, "local");

    // 1. Steam Official Web API（含正时长、显式 0 分钟作品、带时刻成就与无时刻成就 unlocktime=0）
    let steam_api_payload = json!({
        "kind": "steamOfficial",
        "subject": "76561199000000001",
        "scope": { "mode": "fullLibrary", "includeAchievements": true },
        "ownedJson": serde_json::to_string(&json!({
            "response": {
                "game_count": 2,
                "games": [
                    { "appid": 990101, "name": "Amber Circuit", "playtime_forever": 125 },
                    { "appid": 990102, "name": "Silent Beacon", "playtime_forever": 0 }
                ]
            }
        })).unwrap(),
        "achievementsJson": {
            "990101": serde_json::to_string(&json!({
                "playerstats": {
                    "steamID": "76561199000000001",
                    "success": true,
                    "achievements": [
                        { "apiname": "ACH_AUG", "achieved": 1, "unlocktime": 1786356000 },
                        { "apiname": "ACH_UNDATED", "achieved": 1, "unlocktime": 0 },
                        { "apiname": "ACH_LOCKED", "achieved": 0, "unlocktime": 0 }
                    ]
                }
            })).unwrap()
        }
    });

    // 2. Steam Replay 年度回顾（合并至同一 steam-local-1 来源，补充月份占比与活跃日）
    let steam_replay_payload = json!({
        "kind": "steamReplay",
        "year": 2026,
        "decemberPartial": true,
        "cutoffDate": "2026-12-14",
        "monthlyShares": [
            { "month": "2026-08", "fraction": 0.55 },
            { "month": "2026-12", "fraction": 0.45 }
        ],
        "games": [
            {
                "appId": 990101,
                "title": "Amber Circuit",
                "months": [
                    {
                        "month": "2026-08",
                        "shareFraction": 0.80,
                        "activeDates": ["2026-08-10", "2026-08-12"]
                    }
                ]
            }
        ]
    });

    // 3. PSN Gameplay Online（含重复行自动消重与 UTC -> Asia/Shanghai 跨日会话）
    let psn_gameplay_payload = json!({
        "kind": "psnGameplay",
        "ignoredSheets": ["Transaction Detail", "Stars"],
        "rows": [
            { "title": "Glass Harbor", "playedAt": "2026-08-15T12:30:00Z", "durationSeconds": 5400 },
            { "title": "Glass Harbor", "playedAt": "2026-08-15T12:30:00Z", "durationSeconds": 5400 },
            { "title": "Paper Station", "playedAt": "2026-09-05", "durationSeconds": 2730 }
        ]
    });

    // 4. PSN Wrap-Up（同源 psn-local-1 补入 PS4/PS5 分版累计时长与奖杯，保留 Gameplay Online 日会话）
    let psn_wrapup_payload = json!({
        "kind": "psnWrapUp",
        "annual": [
            {
                "year": 2026, "revision": 1, "viewedOn": "2026-12-12",
                "duration": { "value": "64", "unit": "hours" }
            },
            {
                "year": 2026, "revision": 2, "viewedOn": "2026-12-20",
                "duration": { "value": "71", "unit": "hours" },
                "trophyMilestones": [{ "kind": "all", "count": 18 }]
            }
        ],
        "versions": [
            { "id": "harbor-ps4", "title": "Glass Harbor", "edition": "ps4" },
            { "id": "harbor-ps5", "title": "Glass Harbor", "edition": "ps5" }
        ],
        "lifetime": [
            {
                "version": "harbor-ps4", "viewedOn": "2026-12-20",
                "duration": { "value": "0", "unit": "minutes" }
            },
            {
                "version": "harbor-ps5", "viewedOn": "2026-12-20",
                "duration": { "value": "39.0", "unit": "hours" }
            }
        ],
        "trophies": [
            {
                "version": "harbor-ps5", "group": "base", "id": "tr_aug",
                "grade": "silver", "earnedOn": "2026-08-15"
            },
            {
                "version": "harbor-ps5", "group": "base", "id": "tr_sep",
                "grade": "gold", "earnedAt": "2026-09-02T10:00:00+08:00"
            }
        ]
    });

    // 5. Xbox Structured（Play Anywhere 同 SCID 跨 PC / Series X 消重 + 已撤销成就剔除 + Xbox 360 无时刻离线成就）
    let xbox_payload = json!({
        "kind": "xboxStructured",
        "titles": [
            {
                "scid": "00000000-0000-4000-a000-000000000401",
                "title": "Driftwood Signal",
                "device": "PC",
                "minutesPlayed": 960,
                "sessions": [{ "date": "2026-08-20", "minutes": 120 }],
                "achievements": [
                    { "id": "ach_dw_1", "timeUnlocked": "2026-08-20T14:00:00Z" }
                ]
            },
            {
                "scid": "00000000-0000-4000-a000-000000000401",
                "title": "Driftwood Signal",
                "device": "XboxSeriesX",
                "minutesPlayed": 960,
                "achievements": [
                    { "id": "ach_dw_1", "timeUnlocked": "2026-08-20T14:00:00Z" },
                    { "id": "ach_dw_revoked", "isRevoked": true, "timeUnlocked": "2026-08-21T10:00:00Z" }
                ]
            },
            {
                "scid": "00000000-0000-4000-a000-000000000402",
                "title": "Velvet Lantern",
                "device": "Xbox360",
                "minutesPlayed": 420,
                "achievements": [
                    { "id": "x360_offline_1", "timeUnlocked": null },
                    { "id": "x360_offline_2" }
                ]
            }
        ]
    });

    // 6. Nintendo Switch / Switch 2（双机同账号累计时长取 max 消重 + 跨机每日时长累加 + 约数门槛扣留精确秒数）
    let nintendo_payload = json!({
        "kind": "nintendoActivity",
        "titles": [
            {
                "titleId": "0100999000001000",
                "title": "Clockwork Orchard",
                "firstPlayedOn": "2026-09-01",
                "lastPlayedOn": "2026-09-03",
                "deviceLogs": [
                    {
                        "hardware": "Switch",
                        "reportedCumulativeMinutes": 155,
                        "activeDates": ["2026-09-01", "2026-09-02"],
                        "daily": [
                            { "date": "2026-09-01", "minutes": 45 },
                            { "date": "2026-09-02", "minutes": 30 }
                        ]
                    },
                    {
                        "hardware": "Switch 2",
                        "reportedCumulativeMinutes": 155,
                        "activeDates": ["2026-09-02", "2026-09-03"],
                        "daily": [
                            { "date": "2026-09-02", "minutes": 20 },
                            { "date": "2026-09-03", "minutes": 60 }
                        ]
                    }
                ]
            },
            {
                "titleId": "0100999000002000",
                "title": "Marigold Rail",
                "device": "Switch 2",
                "displayPlaytimeText": "至少 50 小时",
                "cumulativeMinutes": 3000,
                "activeDates": ["2026-09-10"]
            }
        ]
    });

    let batches = [
        (0, &steam_api_payload, CommitMode::Accept),
        (2, &steam_replay_payload, CommitMode::SupplementPlay),
        (4, &psn_gameplay_payload, CommitMode::SupplementPlay),
        (6, &psn_wrapup_payload, CommitMode::Accept),
        (8, &xbox_payload, CommitMode::Accept),
        (10, &nintendo_payload, CommitMode::Accept),
    ];

    let mut latest_sources = Vec::new();
    for (minute_offset, payload, expected_mode) in batches {
        let ver = hub.manual_list().version;
        let preview = hub.preview(payload, at_minute(minute_offset)).unwrap();
        assert_eq!(preview.commit_mode, expected_mode);
        let (_, sources, _) = hub
            .apply(&preview.preview_token, &ver, at_minute(minute_offset))
            .unwrap();
        latest_sources = sources;
    }

    assert_eq!(latest_sources.len(), 4);
    let by_id: BTreeMap<&str, &ConnectedSource> = latest_sources
        .iter()
        .map(|s| (s.source_id.as_str(), s))
        .collect();
    assert_eq!(by_id["steam-local-1"].game_count, 2);
    assert_eq!(by_id["steam-local-1"].time_shares, 3); // 2 source shares + 1 game share
    assert_eq!(by_id["steam-local-1"].unlock_events, 2);
    assert_eq!(by_id["psn-local-1"].game_count, 4); // 2 xlsx games + 2 wrap-up edition entries
    assert_eq!(by_id["psn-local-1"].unlock_events, 2);
    assert_eq!(by_id["xbox-local-1"].game_count, 2);
    assert_eq!(by_id["xbox-local-1"].unlock_events, 3); // 1 dated + 2 xbox360 offline undated
    assert_eq!(by_id["nintendo-local-1"].game_count, 2);
    assert_eq!(by_id["nintendo-local-1"].unlock_events, 0);

    // 记录 PSN、Xbox、Nintendo 三个兄弟来源的完整序列化快照，用于核对单源重刷零污染
    let snap_before_refresh = hub.current_snapshot().unwrap().unwrap();
    let sibling_sources_before: BTreeMap<String, Value> = snap_before_refresh
        .view()
        .sources
        .iter()
        .filter(|s| s.id != "steam-local-1")
        .map(|s| (s.id.clone(), serde_json::to_value(s).unwrap()))
        .collect();

    // 单源重刷 Steam（AppID 990101 增至 150 分钟并新增 1 项成就）
    let steam_single_refresh = json!({
        "kind": "steamOfficial",
        "subject": "76561199000000001",
        "scope": { "mode": "singleWithAchievements", "appId": 990101 },
        "ownedJson": serde_json::to_string(&json!({
            "response": {
                "game_count": 1,
                "games": [{ "appid": 990101, "name": "Amber Circuit", "playtime_forever": 150 }]
            }
        })).unwrap(),
        "achievementsJson": {
            "990101": serde_json::to_string(&json!({
                "playerstats": {
                    "steamID": "76561199000000001",
                    "success": true,
                    "achievements": [
                        { "apiname": "ACH_AUG", "achieved": 1, "unlocktime": 1786356000 },
                        { "apiname": "ACH_NEW_SEP", "achieved": 1, "unlocktime": 1788429600 }
                    ]
                }
            })).unwrap()
        }
    });
    let ver_refresh = hub.manual_list().version;
    let prev_refresh = hub.preview(&steam_single_refresh, at_minute(15)).unwrap();
    assert_eq!(prev_refresh.summary.new_games, 0);
    assert_eq!(prev_refresh.summary.updated_games, 1);
    let (_, _, snap_after_refresh) = hub
        .apply(&prev_refresh.preview_token, &ver_refresh, at_minute(15))
        .unwrap();
    let snap_after_refresh = snap_after_refresh.unwrap();

    // 验证其他三个平台来源分毫不差，且 Steam 自身的 0 秒作品、无时刻成就与 Replay 占比完整保留
    for source in &snap_after_refresh.view().sources {
        if source.id != "steam-local-1" {
            assert_eq!(
                &serde_json::to_value(source).unwrap(),
                sibling_sources_before.get(&source.id).unwrap(),
                "single-source Steam refresh must not pollute sibling source {}",
                source.id
            );
        } else {
            assert_eq!(source.games.len(), 2);
            assert_eq!(source.time_shares.as_ref().map(Vec::len), Some(3));
            let amber = source.games.iter().find(|g| g.id == "990101").unwrap();
            let beacon = source.games.iter().find(|g| g.id == "990102").unwrap();
            assert_eq!(amber.lifetime_seconds, Some(150 * 60));
            assert_eq!(beacon.lifetime_seconds, Some(0));
            let total_amber_unlocks: usize = amber
                .unlocks
                .iter()
                .flatten()
                .map(|b| b.events.len())
                .sum();
            assert_eq!(total_amber_unlocks, 3); // 原 1 有时刻 + 原 1 无时刻 + 新 1 有时刻
        }
    }

    // 验证相同载荷重复导入的完全幂等性：
    // (a) SupplementPlay 渠道（PSN Gameplay & Steam Replay）预览即标 unchanged=true 且提交不增加数据库修订号
    let rev_before_idempotent = hub.revisions().unwrap();
    for (offset, replay_payload) in [(20, &psn_gameplay_payload), (22, &steam_replay_payload)] {
        let ver = hub.manual_list().version;
        let preview = hub.preview(replay_payload, at_minute(offset)).unwrap();
        assert!(preview.summary.unchanged);
        assert_eq!(preview.summary.new_games, 0);
        assert_eq!(preview.summary.updated_games, 0);
        let _ = hub
            .apply(&preview.preview_token, &ver, at_minute(offset))
            .unwrap();
        assert_eq!(hub.revisions().unwrap(), rev_before_idempotent);
    }

    // (b) Accept 渠道（Nintendo 与 Xbox）相同载荷在相同或推进时刻重复导入：0 新增作品，所有业务事实完全幂等无重复
    for (offset, accept_payload, src_id) in [
        (25, &xbox_payload, "xbox-local-1"),
        (26, &nintendo_payload, "nintendo-local-1"),
    ] {
        let before_src = hub
            .current_snapshot()
            .unwrap()
            .unwrap()
            .view()
            .sources
            .iter()
            .find(|s| s.id == src_id)
            .cloned()
            .unwrap();
        let ver = hub.manual_list().version;
        let preview = hub.preview(accept_payload, at_minute(offset)).unwrap();
        assert_eq!(preview.summary.new_games, 0);
        assert_eq!(preview.summary.updated_games, 0);
        let (_, _, after_snap) = hub
            .apply(&preview.preview_token, &ver, at_minute(offset))
            .unwrap();
        let after_src = after_snap
            .unwrap()
            .view()
            .sources
            .iter()
            .find(|s| s.id == src_id)
            .cloned()
            .unwrap();
        assert_eq!(before_src.games, after_src.games);
        assert_eq!(before_src.time_shares, after_src.time_shares);
    }

    // 冷重启校验：释放句柄后重新从磁盘加载并经内嵌 v2 Schema 严格复核
    let final_digest = snapshot_digest(hub.current_snapshot().unwrap().as_ref()).unwrap();
    drop(hub);
    let mut reopened = ProfileStore::open(&root, "local").unwrap();
    let loaded = reopened.load().unwrap();
    assert!(loaded.pending_error.is_none());
    let snap = loaded.snapshot.unwrap();
    let mut raw_bytes = Vec::new();
    snap.write_to(&mut raw_bytes).unwrap();
    let revalidated = validate_v2(&raw_bytes, Mode::Personal).unwrap();
    assert_eq!(snapshot_digest(Some(&revalidated)).unwrap(), final_digest);
}

#[test]
fn preview_token_blocks_replay_forged_cross_instance_tokens_and_post_preview_manual_mutations() {
    let dir_a = tempdir().unwrap();
    let dir_b = tempdir().unwrap();
    let root_a = dir_a.path().join("isolated_a");
    let root_b = dir_b.path().join("isolated_b");

    let mut hub_a = PlatformHub::open(&root_a, "local");
    let mut hub_b = PlatformHub::open(&root_b, "local");

    let psn_batch_1 = json!({
        "kind": "psnGameplay",
        "rows": [{ "title": "Glass Harbor", "playedAt": "2026-08-15", "durationSeconds": 3600 }]
    });

    // 1. 跨实例伪造与移植 Token 必拒：即使实例 A 与实例 B 初始状态均为空并预览完全相同的载荷，
    // 因每个 ManualStore 拥有独立的 16 字节随机实例标识，manual_version 与 preview_token 绝不互通！
    let ver_a0 = hub_a.manual_list().version;
    let ver_b0 = hub_b.manual_list().version;
    assert_ne!(ver_a0, ver_b0);

    let prev_a1 = hub_a.preview(&psn_batch_1, at_minute(0)).unwrap();
    let prev_b1 = hub_b.preview(&psn_batch_1, at_minute(0)).unwrap();
    assert_ne!(prev_a1.preview_token, prev_b1.preview_token);

    // 伪造 64 位十六进制令牌必拒
    let forged_hex = "f".repeat(64);
    assert_eq!(
        hub_a.apply(&forged_hex, &ver_a0, at_minute(0)).err(),
        Some(PlatformError::StalePreview)
    );
    // 将实例 B 签发的真实 preview_token 拿到实例 A 提交必拒
    assert_eq!(
        hub_a
            .apply(&prev_b1.preview_token, &ver_a0, at_minute(0))
            .err(),
        Some(PlatformError::StalePreview)
    );
    // 甚至直接绕过 Hub 将实例 B 的 StagedImport 强行交给实例 A 的底层 commit_staged，也必因 manual_version 不匹配被拒！
    let staged_b_clone = hub_b.staged.clone().unwrap();
    let mut profile_a_attached = hub_a.manual.attach_profile(&root_a, "local").unwrap();
    assert_eq!(
        commit_staged(
            &mut profile_a_attached,
            Some(&mut hub_a.manual),
            &staged_b_clone,
            &staged_b_clone.preview.preview_token,
            Some(&ver_a0),
            at_minute(0),
        )
        .err(),
        Some(PlatformError::VersionConflict)
    );
    assert_eq!(profile_a_attached.revisions().unwrap().committed, 0);
    hub_a.profile = Some(profile_a_attached);

    // 2. 一次性 previewToken 防重放：首次 apply 成功，第二次 apply（无论经 Hub 还是直接调底层 commit_staged）必拒！
    let staged_a1_clone = hub_a.staged.clone().unwrap();
    let (_, _, snap_a1) = hub_a
        .apply(&prev_a1.preview_token, &ver_a0, at_minute(1))
        .unwrap();
    assert!(snap_a1.is_some());
    let rev_after_a1 = hub_a.revisions().unwrap();
    assert_eq!(rev_after_a1.committed, 1);

    // Hub 层重放同一 token -> StalePreview
    let ver_a1 = hub_a.manual_list().version;
    assert_eq!(
        hub_a
            .apply(&prev_a1.preview_token, &ver_a1, at_minute(2))
            .err(),
        Some(PlatformError::StalePreview)
    );
    // 底层 commit_staged 直接重放已提交过的 StagedImport -> 因 baseline_digest 已推进，同样返回 StalePreview！
    assert_eq!(
        commit_staged(
            hub_a.profile.as_mut().unwrap(),
            Some(&mut hub_a.manual),
            &staged_a1_clone,
            &staged_a1_clone.preview.preview_token,
            None,
            at_minute(2),
        )
        .err(),
        Some(PlatformError::StalePreview)
    );
    // 即使是 unchanged=true 的幂等预览，消费一次后第二次重放也必被 Hub 拒绝
    let prev_noop = hub_a.preview(&psn_batch_1, at_minute(3)).unwrap();
    assert!(prev_noop.summary.unchanged);
    let _ = hub_a
        .apply(&prev_noop.preview_token, &ver_a1, at_minute(3))
        .unwrap();
    assert_eq!(
        hub_a
            .apply(&prev_noop.preview_token, &ver_a1, at_minute(3))
            .err(),
        Some(PlatformError::StalePreview)
    );
    assert_eq!(hub_a.revisions().unwrap(), rev_after_a1);

    // 3. preview 之后 ManualStore 发生手填写入导致 expectedManualVersion 变化时，apply 必拒且零半写入！
    let xbox_batch = json!({
        "kind": "xboxStructured",
        "titles": [{ "scid": "scid-777", "title": "Driftwood Signal", "minutesPlayed": 240 }]
    });
    let ver_before_manual_write = hub_a.manual_list().version;
    let prev_xbox = hub_a.preview(&xbox_batch, at_minute(5)).unwrap();
    let staged_xbox_clone = hub_a.staged.clone().unwrap();
    let digest_before = snapshot_digest(hub_a.current_snapshot().unwrap().as_ref()).unwrap();

    // 在 apply 之前插入一条手填记录，推进 ManualStore 版本号
    let updated_manual_list = hub_a
        .mutate_manual_directly(ManualRequest {
            action: Action::Create,
            request_id: "req-interleaved-manual".into(),
            expected_version: ver_before_manual_write.clone(),
            entry: Some(ManualInput {
                title: "Driftwood Signal".into(),
                device: "PC".into(),
                source: "Xbox".into(),
                minutes: Some(60),
                precision: Precision::Month,
                date: Some("2026-08".into()),
                days: None,
                status: None,
                note: Some("并发手填备注".into()),
                work_id: None,
            }),
            id: None,
            confirm: None,
        })
        .unwrap();
    assert_ne!(updated_manual_list.version, ver_before_manual_write);

    // (a) 携带旧 expectedManualVersion 提交 -> VersionConflict
    assert_eq!(
        hub_a
            .apply(
                &prev_xbox.preview_token,
                &ver_before_manual_write,
                at_minute(6),
            )
            .err(),
        Some(PlatformError::VersionConflict)
    );
    // (b) 即便调用方篡改为最新 manual version 企图绕过，staged 内部锁定的 manual_version 依然拦截并返回 VersionConflict！
    assert_eq!(
        hub_a
            .apply(
                &prev_xbox.preview_token,
                &updated_manual_list.version,
                at_minute(6),
            )
            .err(),
        Some(PlatformError::VersionConflict)
    );
    assert_eq!(
        commit_staged(
            hub_a.profile.as_mut().unwrap(),
            Some(&mut hub_a.manual),
            &staged_xbox_clone,
            &staged_xbox_clone.preview.preview_token,
            None,
            at_minute(6),
        )
        .err(),
        Some(PlatformError::VersionConflict)
    );

    // 验证零半写入：ProfileStore 修订号、快照摘要、失败表与手填记录全部保持一致完好
    assert_eq!(hub_a.revisions().unwrap(), rev_after_a1);
    assert_eq!(
        snapshot_digest(hub_a.current_snapshot().unwrap().as_ref()).unwrap(),
        digest_before
    );
    assert!(hub_a.profile.as_ref().unwrap().failures().unwrap().is_empty());
    let check_list = hub_a.manual_list();
    assert_eq!(check_list.entries.len(), 1);
    assert_eq!(check_list.entries[0].input.title, "Driftwood Signal");
}

#[test]
fn career_lifetime_and_untimed_unlocks_never_double_count_manual_or_monthly_and_nintendo_stays_zero_unlocks() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("isolated");
    let mut hub = PlatformHub::open(&root, "local");

    // 阶段一：在接入任何平台前录入 4 条手填记录：
    // M1: Amber Circuit（2026-08，90 分钟，Steam）-> 稍后接入同名 Steam 生涯累计时长时须自动转入 Review 防双计
    // M2: Indie Chronicle（2026-08-20，45 分钟，GOG）-> 独立手填作品，始终保持计入
    // M3: Retro Cartridge（生涯累计 300 分钟，GBA）
    // M4: Retro Cartridge（2026-08，60 分钟，GBA，关联至 M3 并确认为 Covered 已包含在累计内 -> 月报计 60m、生涯不重复加 60m）
    let v0 = hub.manual_list().version;
    let l1 = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Create,
            request_id: "m1-amber".into(),
            expected_version: v0,
            entry: Some(ManualInput {
                title: "Amber Circuit".into(),
                device: "PC".into(),
                source: "Steam".into(),
                minutes: Some(90),
                precision: Precision::Month,
                date: Some("2026-08".into()),
                days: Some(3),
                status: None,
                note: None,
                work_id: None,
            }),
            id: None,
            confirm: None,
        })
        .unwrap();

    let l2 = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Create,
            request_id: "m2-indie".into(),
            expected_version: l1.version,
            entry: Some(ManualInput {
                title: "Indie Chronicle".into(),
                device: "PC".into(),
                source: "GOG".into(),
                minutes: Some(45),
                precision: Precision::Day,
                date: Some("2026-08-20".into()),
                days: None,
                status: None,
                note: None,
                work_id: None,
            }),
            id: None,
            confirm: None,
        })
        .unwrap();

    let l3 = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Create,
            request_id: "m3-retro-life".into(),
            expected_version: l2.version,
            entry: Some(ManualInput {
                title: "Retro Cartridge".into(),
                device: "GBA".into(),
                source: "GBA".into(),
                minutes: Some(300),
                precision: Precision::Lifetime,
                date: None,
                days: None,
                status: None,
                note: None,
                work_id: None,
            }),
            id: None,
            confirm: None,
        })
        .unwrap();
    let retro_work_id = l3
        .entries
        .iter()
        .find(|e| e.input.title == "Retro Cartridge")
        .unwrap()
        .input
        .work_id
        .clone();

    let m4_entry = ManualInput {
        title: "Retro Cartridge".into(),
        device: "GBA".into(),
        source: "GBA".into(),
        minutes: Some(60),
        precision: Precision::Month,
        date: Some("2026-08".into()),
        days: None,
        status: None,
        note: None,
        work_id: retro_work_id,
    };
    let overlap_err = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Create,
            request_id: "m4-retro-aug".into(),
            expected_version: l3.version.clone(),
            entry: Some(m4_entry.clone()),
            id: None,
            confirm: None,
        })
        .err()
        .unwrap();
    let ManualError::Overlap { token, choices, .. } = overlap_err else {
        panic!("expected overlap confirmation for covered lifetime entry");
    };
    assert!(choices.contains(&Decision::Covered));

    let l4 = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Create,
            request_id: "m4-retro-aug".into(),
            expected_version: l3.version,
            entry: Some(m4_entry),
            id: None,
            confirm: Some(Confirmation {
                token,
                decision: Decision::Covered,
            }),
        })
        .unwrap();

    // 核对平台补入前的基线指标：
    // 2026-08 月度精确秒数 = (90 + 45 + 60) * 60 = 11_700s
    // 生涯已知秒数 = (90 + 45 + 300) * 60 = 26_100s（M4 的 60m 因 Covered 不重复计入生涯）
    let before_metrics = derive_metrics(&l4, None);
    assert_eq!(before_metrics.monthly_seconds.get("2026-08"), Some(&11_700));
    assert_eq!(before_metrics.career_seconds, 26_100);
    assert_eq!(before_metrics.career_unlocks, 0);

    // 阶段二：补入四平台的生涯累计时长、有时刻/无时刻成就与精确日记录
    // 先确认任何企图向 Nintendo 注入 unlocks 的载荷都被协议层阻断
    assert_eq!(
        hub.preview(
            &json!({
                "kind": "nintendoActivity",
                "titles": [{ "title": "Clockwork Orchard", "activeDates": ["2026-09-03"], "unlocks": [] }]
            }),
            at_minute(1)
        )
        .err(),
        Some(PlatformError::forbidden_field("unlocks"))
    );

    let steam_in = json!({
        "kind": "steamOfficial",
        "subject": "76561199000000001",
        "scope": { "mode": "fullLibrary", "includeAchievements": true },
        "ownedJson": serde_json::to_string(&json!({
            "response": {
                "game_count": 1,
                "games": [{ "appid": 990101, "name": "Amber Circuit", "playtime_forever": 120 }]
            }
        })).unwrap(),
        "achievementsJson": {
            "990101": serde_json::to_string(&json!({
                "playerstats": {
                    "steamID": "76561199000000001",
                    "success": true,
                    "achievements": [
                        { "apiname": "STEAM_AUG_1", "achieved": 1, "unlocktime": 1786356000 },
                        { "apiname": "STEAM_OLD_1", "achieved": 1, "unlocktime": 0 },
                        { "apiname": "STEAM_OLD_2", "achieved": 1 }
                    ]
                }
            })).unwrap()
        }
    });
    let prev_steam = hub.preview(&steam_in, at_minute(2)).unwrap();
    // 预览阶段立即捕获 M1（Amber Circuit）与 Steam 累计时长的潜在双计冲突
    assert_eq!(prev_steam.summary.manual_overlaps, 1);
    assert_eq!(prev_steam.summary.dated_unlocks, 1);
    assert_eq!(prev_steam.summary.undated_unlocks, 2);
    let (list_after_steam, _, _) = hub
        .apply(&prev_steam.preview_token, &l4.version, at_minute(2))
        .unwrap();

    // M1 自动挂起为 Review（include_lifetime = false），阻断与 Steam 120m 累计时长的静默双计
    let m1_projected = list_after_steam
        .entries
        .iter()
        .find(|e| e.input.title == "Amber Circuit")
        .unwrap();
    assert_eq!(m1_projected.counting, Counting::Review);
    assert!(!m1_projected.include_lifetime);
    assert_eq!(
        m1_projected.conflicts,
        vec![Conflict::Platform {
            source_id: "steam-local-1".into(),
            game_id: "990101".into(),
        }]
    );

    // 继续导入 PSN 日会话、Xbox 360 无时刻离线成就 + 生涯累计时长、以及 Nintendo 跨机记录
    for (offset, payload) in [
        (
            4,
            json!({
                "kind": "psnGameplay",
                "rows": [{ "title": "Glass Harbor", "playedAt": "2026-08-15", "durationSeconds": 3600 }]
            }),
        ),
        (
            6,
            json!({
                "kind": "xboxStructured",
                "titles": [{
                    "scid": "00000000-0000-4000-a000-000000000402",
                    "title": "Velvet Lantern",
                    "device": "Xbox360",
                    "minutesPlayed": 420,
                    "achievements": [
                        { "id": "x360_1", "timeUnlocked": null },
                        { "id": "x360_2", "timeUnlocked": null },
                        { "id": "x360_3" }
                    ]
                }]
            }),
        ),
        (
            8,
            json!({
                "kind": "nintendoActivity",
                "titles": [{
                    "titleId": "0100999000001000",
                    "title": "Clockwork Orchard",
                    "deviceLogs": [
                        {
                            "hardware": "Switch",
                            "reportedCumulativeMinutes": 155,
                            "daily": [{ "date": "2026-09-03", "minutes": 25 }]
                        },
                        {
                            "hardware": "Switch 2",
                            "reportedCumulativeMinutes": 155,
                            "daily": [{ "date": "2026-09-03", "minutes": 20 }]
                        }
                    ]
                }]
            }),
        ),
    ] {
        let ver = hub.manual_list().version;
        let prev = hub.preview(&payload, at_minute(offset)).unwrap();
        let _ = hub
            .apply(&prev.preview_token, &ver, at_minute(offset))
            .unwrap();
    }

    let snap_mid = hub.current_snapshot().unwrap().unwrap();
    let list_mid = hub.manual_list();
    let mid_metrics = derive_metrics(&list_mid, Some(&snap_mid));

    // 验证月度与生涯指标：
    // 1) 无时刻历史窗口（2003-09-12.. 与 2005-11-22..）绝不生成幽灵月份，仅有 2026-08 与 2026-09 两个精确月份
    let months: BTreeSet<&str> = mid_metrics
        .monthly_seconds
        .keys()
        .chain(mid_metrics.monthly_unlocks.keys())
        .map(String::as_str)
        .collect();
    assert_eq!(months, BTreeSet::from(["2026-08", "2026-09"]));

    // 2) 2026-08 精确秒数 = PSN Glass Harbor (3600s) + M2 Indie (2700s) + M4 Retro (3600s) = 9_900s
    //    （M1 Amber Circuit 90m=5400s 处于 Review 核对态不双计；Steam 7200s 与 Xbox 25200s 生涯累计绝不混入月报！）
    assert_eq!(mid_metrics.monthly_seconds.get("2026-08"), Some(&9_900));
    // 3) 2026-09 精确秒数 = Nintendo 双机当日合并 (25m + 20m = 45m = 2700s)，不混入 155m 生涯累计
    assert_eq!(mid_metrics.monthly_seconds.get("2026-09"), Some(&2_700));

    // 4) 月度解锁仅含带确切 2026-08 时刻的 1 项；生涯解锁完整保留 1 (Steam 有时刻) + 2 (Steam 无时刻) + 3 (Xbox 360 无时刻) = 6 项！
    assert_eq!(mid_metrics.monthly_unlocks.get("2026-08"), Some(&1));
    assert_eq!(mid_metrics.monthly_unlocks.get("2026-09"), None);
    assert_eq!(mid_metrics.career_unlocks, 6);

    // 5) 生涯总秒数 = Steam (7200) + PSN 日小计 (3600) + Xbox (25200) + Nintendo 双机消重累计 (9300)
    //              + M2 Indie (2700) + M3 Retro 生涯累计 (18000) = 66_000s（M1 Review 与 M4 Covered 均零双计！）
    assert_eq!(mid_metrics.career_seconds, 66_000);

    // 6) Nintendo 永远 0 解锁
    assert_eq!(mid_metrics.nintendo_unlocks, 0);
    let nsw_src = snap_mid
        .view()
        .sources
        .iter()
        .find(|s| s.platform == "nintendo")
        .unwrap();
    assert!(nsw_src.games.iter().all(|g| g.unlocks.is_none()));

    // 阶段三：用户显式将 M1 核对为 Reference（仅作备注参考，不参与统计），随后 Steam 再次增量同步累计时长至 180 分钟
    let m1_id = m1_projected.id.clone();
    let m1_input = m1_projected.input.clone();
    let ManualError::Overlap {
        token: resolve_tok,
        choices: resolve_choices,
        ..
    } = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Update,
            request_id: "m1-resolve-ref".into(),
            expected_version: list_mid.version.clone(),
            entry: Some(m1_input.clone()),
            id: Some(m1_id.clone()),
            confirm: None,
        })
        .err()
        .unwrap()
    else {
        panic!("expected platform overlap prompt when updating M1");
    };
    assert!(resolve_choices.contains(&Decision::Reference));

    let list_resolved = hub
        .mutate_manual_directly(ManualRequest {
            action: Action::Update,
            request_id: "m1-resolve-ref".into(),
            expected_version: list_mid.version,
            entry: Some(m1_input),
            id: Some(m1_id),
            confirm: Some(Confirmation {
                token: resolve_tok,
                decision: Decision::Reference,
            }),
        })
        .unwrap();

    // Steam 二次同步：累计时长从 120m 增至 180m，且部分成就回包仅带 1 项新成就 + 1 项无时刻重报原已带时刻成就
    // 验证：既不丢失原有 2 项无时刻生涯成就，也不会把已知 2026-08 时刻的成就退化为无时刻！
    let steam_resync = json!({
        "kind": "steamOfficial",
        "subject": "76561199000000001",
        "scope": { "mode": "singleWithAchievements", "appId": 990101 },
        "ownedJson": serde_json::to_string(&json!({
            "response": {
                "game_count": 1,
                "games": [{ "appid": 990101, "name": "Amber Circuit", "playtime_forever": 180 }]
            }
        })).unwrap(),
        "achievementsJson": {
            "990101": serde_json::to_string(&json!({
                "playerstats": {
                    "steamID": "76561199000000001",
                    "success": true,
                    "achievements": [
                        { "apiname": "STEAM_AUG_1", "achieved": 1, "unlocktime": 0 },
                        { "apiname": "STEAM_SEP_NEW", "achieved": 1, "unlocktime": 1788429600 }
                    ]
                }
            })).unwrap()
        }
    });
    let prev_resync = hub.preview(&steam_resync, at_minute(12)).unwrap();
    // M1 已归档为 Reference，不再计为待核对重叠
    assert_eq!(prev_resync.summary.manual_overlaps, 0);
    let (list_final, sources_final, snap_final) = hub
        .apply(
            &prev_resync.preview_token,
            &list_resolved.version,
            at_minute(12),
        )
        .unwrap();
    let snap_final = snap_final.unwrap();
    let final_metrics = derive_metrics(&list_final, Some(&snap_final));

    // 2026-08 与 2026-09 的精确秒数毫发无损（9_900s 与 2_700s），STEAM_AUG_1 依旧保留在 2026-08，新增 STEAM_SEP_NEW 归入 2026-09
    assert_eq!(final_metrics.monthly_seconds.get("2026-08"), Some(&9_900));
    assert_eq!(final_metrics.monthly_seconds.get("2026-09"), Some(&2_700));
    assert_eq!(final_metrics.monthly_unlocks.get("2026-08"), Some(&1));
    assert_eq!(final_metrics.monthly_unlocks.get("2026-09"), Some(&1));
    // 生涯总解锁 = 6 + 1 = 7（无任何无时刻成就丢失），生涯总秒数仅增加 Steam 增量 (180 - 120) * 60 = +3600s -> 69_600s
    assert_eq!(final_metrics.career_unlocks, 7);
    assert_eq!(final_metrics.career_seconds, 69_600);
    assert_eq!(final_metrics.nintendo_unlocks, 0);
    assert_eq!(
        sources_final
            .iter()
            .find(|s| s.platform == "nintendo")
            .unwrap()
            .unlock_events,
        0
    );
}
