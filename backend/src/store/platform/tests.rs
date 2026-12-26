use chrono::{DateTime, Utc};
use serde_json::json;
use tempfile::tempdir;

use super::*;
use crate::store::{
    ProfileStore,
    manual::{Action, Input as ManualInput, ManualRequest, ManualStore, Precision},
};

fn ref_now() -> DateTime<Utc> {
    "2026-12-25T04:00:00Z".parse().unwrap()
}

fn step_now(minutes_offset: i64) -> DateTime<Utc> {
    ref_now() + chrono::Duration::minutes(minutes_offset)
}

#[test]
fn steam_official_single_and_full_scopes_preserve_zero_undated_and_reject_1970_or_future() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("isolated");
    let mut profile = ProfileStore::open(&root, "local").unwrap();

    // 全库同步：125 分钟 + 0 分钟 + 1 带时刻成就 + 1 无时刻成就（unlocktime=0）
    let full_payload = parse_platform_input(&json!({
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
                        { "apiname": "ACH_FIRST", "achieved": 1, "unlocktime": 1773558000 },
                        { "apiname": "ACH_LEGACY_UNDATED", "achieved": 1, "unlocktime": 0 },
                        { "apiname": "ACH_LOCKED", "achieved": 0, "unlocktime": 0 }
                    ]
                }
            })).unwrap()
        }
    }))
    .unwrap();

    let staged = preview_import(&full_payload, None, None, step_now(0), None).unwrap();
    assert_eq!(staged.preview.summary.new_games, 2);
    assert_eq!(staged.preview.summary.dated_unlocks, 1);
    assert_eq!(staged.preview.summary.undated_unlocks, 1);
    let snap1 = commit_staged(
        &mut profile,
        None,
        &staged,
        &staged.preview.preview_token,
        None,
        step_now(0),
    )
    .unwrap()
    .unwrap();

    // 单作更新（AppID 990101 增至 140 分钟），不冲掉 990102 的显式 0 秒
    let single_payload = parse_platform_input(&json!({
        "kind": "steamOfficial",
        "subject": "76561199000000001",
        "scope": { "mode": "singleWithAchievements", "appId": 990101 },
        "ownedJson": serde_json::to_string(&json!({
            "response": {
                "game_count": 1,
                "games": [{ "appid": 990101, "name": "Amber Circuit", "playtime_forever": 140 }]
            }
        })).unwrap(),
        "achievementsJson": {
            "990101": serde_json::to_string(&json!({
                "playerstats": {
                    "steamID": "76561199000000001",
                    "success": true,
                    "achievements": [
                        { "apiname": "ACH_FIRST", "achieved": 1, "unlocktime": 1773558000 },
                        { "apiname": "ACH_LEGACY_UNDATED", "achieved": 1, "unlocktime": 0 }
                    ]
                }
            })).unwrap()
        }
    }))
    .unwrap();
    let staged2 = preview_import(&single_payload, Some(&snap1), None, step_now(5), None).unwrap();
    let snap2 = commit_staged(
        &mut profile,
        None,
        &staged2,
        &staged2.preview.preview_token,
        None,
        step_now(5),
    )
    .unwrap()
    .unwrap();
    let steam = &snap2.view().sources[0];
    assert_eq!(steam.games.len(), 2);
    let g1 = steam.games.iter().find(|g| g.id == "990101").unwrap();
    let g2 = steam.games.iter().find(|g| g.id == "990102").unwrap();
    assert_eq!(g1.lifetime_seconds, Some(8400));
    assert_eq!(g2.lifetime_seconds, Some(0));

    // 1970 非零时间戳和未来时间戳均闭锁拒绝
    for bad_ts in [86_400u64, 1_900_000_000u64] {
        let bad = parse_platform_input(&json!({
            "kind": "steamOfficial",
            "subject": "76561199000000001",
            "scope": { "mode": "singleWithAchievements", "appId": 990101 },
            "ownedJson": serde_json::to_string(&json!({
                "response": { "game_count": 1, "games": [{ "appid": 990101, "playtime_forever": 10 }] }
            })).unwrap(),
            "achievementsJson": {
                "990101": serde_json::to_string(&json!({
                    "playerstats": {
                        "steamID": "76561199000000001",
                        "success": true,
                        "achievements": [{ "apiname": "BAD", "achieved": 1, "unlocktime": bad_ts }]
                    }
                })).unwrap()
            }
        }))
        .unwrap();
        assert_eq!(
            preview_import(&bad, Some(&snap2), None, step_now(10), None).err(),
            Some(PlatformError::invalid("unlocktime"))
        );
    }
}

#[test]
fn steam_marker_binds_on_commit_survives_replay_and_is_absent_from_reports() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("isolated");
    let mut profile = ProfileStore::open(&root, "local").unwrap();
    let first = "76561199000000001";
    let second = "76561199000000002";
    let sample = |subject| parse_platform_input(&json!({
        "kind":"steamOfficial", "subject":subject,
        "scope":{"mode":"singleOwned", "appId":990101},
        "ownedJson": json!({"response":{
            "game_count":1, "games":[{"appid":990101,"name":"Amber Circuit","playtime_forever":125}]
        }}).to_string()
    })).unwrap();
    let input = sample(first);
    let preview = preview_import(&input, None, None, step_now(0), None).unwrap();
    let again = preview_import(&input, None, None, step_now(0), None).unwrap();
    assert_ne!(again.preview.preview_token, preview.preview.preview_token);
    assert!(profile.cursor("steam-local-1").unwrap().is_none());
    assert!(check_steam_account(Some(&profile), None, second).is_ok());
    let snap = commit_staged(&mut profile, None, &preview, &preview.preview.preview_token, None, step_now(0))
        .unwrap().unwrap();
    let marker = profile.cursor("steam-local-1").unwrap().unwrap();
    assert_eq!(marker, steam_marker(first).unwrap());
    assert!(!String::from_utf8(marker.clone()).unwrap().contains(first));
    let replay = parse_platform_input(&json!({
        "kind":"steamReplay", "year":2026, "cutoffDate":"2026-12-14",
        "monthlyShares":[{"month":"2026-08","fraction":0.85}],
        "games":[{"appId":990101,"title":"Amber Circuit","months":[{"month":"2026-08","activeDates":["2026-08-12"]}]}]
    })).unwrap();
    let patch = preview_import(&replay, Some(&snap), None, step_now(1), None).unwrap();
    let next = commit_staged(&mut profile, None, &patch, &patch.preview.preview_token, None, step_now(1))
        .unwrap().unwrap();
    let wire = serde_json::to_string(&next).unwrap();
    assert!(!wire.contains(first) && !wire.contains("steam-account-v1"));
    drop(profile);
    let mut profile = ProfileStore::open(&root, "local").unwrap();
    assert_eq!(profile.cursor("steam-local-1").unwrap(), Some(marker));
    assert!(check_steam_account(Some(&profile), Some(1), first).is_ok());
    assert!(check_steam_account(Some(&profile), Some(2), second).is_ok());
    assert_eq!(check_steam_account(Some(&profile), None, second), Err(PlatformError::AccountMismatch));
    let wrong = preview_import(&sample(second), Some(&next), None, step_now(2), None).unwrap();
    assert_eq!(commit_staged(&mut profile, None, &wrong, &wrong.preview.preview_token, None, step_now(2)).err(),
        Some(PlatformError::AccountMismatch));
}

#[test]
fn steam_replay_supports_december_partial_reconciles_with_api_and_rejects_excess_shares() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("isolated");
    let mut profile = ProfileStore::open(&root, "local").unwrap();

    let replay = parse_platform_input(&json!({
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
                "months": [{ "month": "2026-08", "activeDates": ["2026-08-12"] }]
            }
        ]
    }))
    .unwrap();

    let staged = preview_import(&replay, None, None, step_now(0), None).unwrap();
    assert_eq!(staged.preview.commit_mode, CommitMode::SupplementPlay);
    assert_eq!(staged.preview.summary.time_shares, 2);
    let snap = commit_staged(
        &mut profile,
        None,
        &staged,
        &staged.preview.preview_token,
        None,
        step_now(0),
    )
    .unwrap()
    .unwrap();
    assert!(snap
        .view()
        .windows
        .values()
        .all(|w| w.coverage == crate::Coverage::Partial));

    // 月占比总和超过 1.01 闭锁拒绝
    let bad_replay = parse_platform_input(&json!({
        "kind": "steamReplay",
        "year": 2026,
        "monthlyShares": [
            { "month": "2026-01", "fraction": 0.45 },
            { "month": "2026-06", "fraction": 0.40 },
            { "month": "2026-11", "fraction": 0.25 }
        ]
    }))
    .unwrap();
    assert_eq!(
        preview_import(&bad_replay, Some(&snap), None, step_now(2), None).err(),
        Some(PlatformError::invalid("monthlySharesSum"))
    );
}

#[test]
fn psn_gameplay_deduplicates_sessions_blocks_disallowed_sections_and_wrapup_splits_editions() {
    // 禁止携带 Transaction Detail 或 Stars
    for bad in [
        json!({
            "kind": "psnGameplay",
            "Transaction Detail": [{ "order": "1" }],
            "rows": [{ "title": "Glass Harbor", "playedAt": "2026-04-10", "durationSeconds": 1800 }]
        }),
        json!({
            "kind": "psnGameplay",
            "Stars": { "points": 100 },
            "rows": [{ "title": "Glass Harbor", "playedAt": "2026-04-10", "durationSeconds": 1800 }]
        }),
    ] {
        assert_eq!(
            parse_platform_input(&bad).err(),
            Some(PlatformError::forbidden_field("psnDisallowedSection"))
        );
    }

    // Gameplay Online：重复会话行消重 + 跨时区归入 Asia/Shanghai 日期
    let gameplay = parse_platform_input(&json!({
        "kind": "psnGameplay",
        "ignoredSheets": ["Transaction Detail", "Stars"],
        "rows": [
            { "title": "Glass Harbor", "playedAt": "2026-04-10T17:30:00Z", "durationSeconds": 2700 },
            { "title": "Glass Harbor", "playedAt": "2026-04-10T17:30:00Z", "durationSeconds": 2700 },
            { "title": "Glass Harbor", "playedAt": "2026-04-11T00:20:00+09:00", "durationSeconds": 1800 }
        ]
    }))
    .unwrap();
    let staged_gp = preview_import(&gameplay, None, None, step_now(0), None).unwrap();
    assert_eq!(staged_gp.preview.summary.new_games, 1);
    assert_eq!(staged_gp.preview.summary.period_play_rows, 2);

    // Wrap-Up 修订 1 -> 2 + PS4 (0 min) 与 PS5 (39.0 h = 140400s) 分版保留 + +10:00 跨日奖杯
    let wrap = parse_platform_input(&json!({
        "kind": "psnWrapUp",
        "annual": [
            {
                "year": 2026, "revision": 1, "viewedOn": "2026-12-10",
                "duration": { "value": "64", "unit": "hours" }
            },
            {
                "year": 2026, "revision": 2, "viewedOn": "2026-12-20",
                "duration": { "value": "71", "unit": "hours" },
                "trophyMilestones": [{ "kind": "all", "count": 25 }]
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
                "version": "harbor-ps5", "group": "base", "id": "tr1",
                "grade": "silver", "earnedOn": "2026-07-19"
            },
            {
                "version": "harbor-ps5", "group": "base", "id": "tr2",
                "grade": "gold", "earnedAt": "2026-08-01T00:45:00+10:00"
            }
        ]
    }))
    .unwrap();
    let staged_wrap = preview_import(&wrap, None, None, step_now(5), None).unwrap();
    assert_eq!(staged_wrap.preview.summary.new_games, 2);
    assert_eq!(staged_wrap.preview.summary.dated_unlocks, 1);
    assert_eq!(staged_wrap.preview.summary.undated_unlocks, 1);
    let ps4 = staged_wrap
        .preview
        .games
        .iter()
        .find(|g| g.id == "psn-ver-harbor-ps4")
        .unwrap();
    let ps5 = staged_wrap
        .preview
        .games
        .iter()
        .find(|g| g.id == "psn-ver-harbor-ps5")
        .unwrap();
    assert_eq!(ps4.lifetime_seconds, Some(0));
    assert_eq!(ps5.lifetime_seconds, Some(140_400));
}

#[test]
fn xbox_deduplicates_play_anywhere_scid_blocks_sentinels_excludes_revoked_and_keeps_360_undated() {
    let xbox = parse_platform_input(&json!({
        "kind": "xboxStructured",
        "titles": [
            {
                "scid": "00000000-0000-4000-a000-000000000401",
                "title": "Driftwood Signal",
                "device": "PC",
                "minutesPlayed": 960,
                "achievements": [
                    { "id": "ach_dw_01", "timeUnlocked": "2026-06-12T10:00:00Z" }
                ]
            },
            {
                "scid": "00000000-0000-4000-a000-000000000401",
                "title": "Driftwood Signal",
                "device": "XboxSeriesX",
                "minutesPlayed": 960,
                "achievements": [
                    { "id": "ach_dw_01", "timeUnlocked": "2026-06-12T10:00:00Z" },
                    { "id": "ach_revoked", "isRevoked": true, "timeUnlocked": "2026-06-13T10:00:00Z" }
                ]
            },
            {
                "scid": "00000000-0000-4000-a000-000000000402",
                "title": "Velvet Lantern",
                "device": "Xbox360",
                "minutesPlayed": 420,
                "achievements": [
                    { "id": "ach_360_offline", "timeUnlocked": null }
                ]
            }
        ]
    }))
    .unwrap();

    let staged = preview_import(&xbox, None, None, step_now(0), None).unwrap();
    assert_eq!(staged.preview.summary.new_games, 2);
    assert_eq!(staged.preview.summary.dated_unlocks, 1);
    assert_eq!(staged.preview.summary.undated_unlocks, 1);
    let dw = staged
        .preview
        .games
        .iter()
        .find(|g| g.title == "Driftwood Signal")
        .unwrap();
    assert_eq!(dw.lifetime_seconds, Some(57_600));
    assert_eq!(dw.device.as_deref(), Some("PC / XboxSeriesX"));

    for sentinel in ["0001-01-01T00:00:00Z", "1970-01-01T00:00:00Z"] {
        let bad = parse_platform_input(&json!({
            "kind": "xboxStructured",
            "titles": [{
                "scid": "00000000-0000-4000-a000-000000000401",
                "title": "Driftwood Signal",
                "achievements": [{ "id": "bad", "timeUnlocked": sentinel }]
            }]
        }))
        .unwrap();
        assert_eq!(
            preview_import(&bad, None, None, step_now(0), None).err(),
            Some(PlatformError::invalid("sentinelTimeUnlocked"))
        );
    }
}

#[test]
fn nintendo_merges_switch_generations_withholds_approximate_seconds_and_forbids_unlocks() {
    // 携带任何 unlocks 属性（含空数组）必须闭锁拒绝
    assert_eq!(
        parse_platform_input(&json!({
            "kind": "nintendoActivity",
            "titles": [{ "title": "Clockwork Orchard", "activeDates": ["2026-05-01"], "unlocks": [] }]
        }))
        .err(),
        Some(PlatformError::forbidden_field("unlocks"))
    );

    let nsw = parse_platform_input(&json!({
        "kind": "nintendoActivity",
        "titles": [
            {
                "titleId": "0100999000001000",
                "title": "Clockwork Orchard",
                "deviceLogs": [
                    {
                        "hardware": "Switch",
                        "reportedCumulativeMinutes": 155,
                        "activeDates": ["2026-05-01", "2026-05-02"],
                        "daily": [
                            { "date": "2026-05-01", "minutes": 45 },
                            { "date": "2026-05-02", "minutes": 30 }
                        ]
                    },
                    {
                        "hardware": "Switch 2",
                        "reportedCumulativeMinutes": 155,
                        "activeDates": ["2026-05-02", "2026-05-03"],
                        "daily": [
                            { "date": "2026-05-02", "minutes": 20 },
                            { "date": "2026-05-03", "minutes": 60 }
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
    }))
    .unwrap();

    let staged = preview_import(&nsw, None, None, step_now(0), None).unwrap();
    assert_eq!(staged.preview.summary.new_games, 2);
    assert_eq!(staged.preview.summary.dated_unlocks, 0);
    assert_eq!(staged.preview.summary.undated_unlocks, 0);
    let orchard = staged
        .preview
        .games
        .iter()
        .find(|g| g.title == "Clockwork Orchard")
        .unwrap();
    assert_eq!(orchard.device.as_deref(), Some("Switch / Switch 2"));
    assert_eq!(orchard.lifetime_seconds, Some(155 * 60));
    assert_eq!(orchard.active_days, 3);

    let rail = staged
        .preview
        .games
        .iter()
        .find(|g| g.title == "Marigold Rail")
        .unwrap();
    // 约数文案不写入精确秒数，仅保留活跃日足迹
    assert_eq!(rail.lifetime_seconds, None);
    assert_eq!(rail.active_days, 1);
    assert!(!staged.preview.warnings.is_empty());
}

#[test]
fn four_platforms_coexist_with_manual_overlap_detection_and_stale_token_protection() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("isolated");
    let (mut manual, none_profile) = ManualStore::open_local(&root, "local").unwrap();
    assert!(none_profile.is_none());

    // 先写入一条手填记录：Amber Circuit，2026-08，90 分钟
    let list0 = manual.list(None).unwrap();
    let list1 = manual
        .apply(
            ManualRequest {
                action: Action::Create,
                request_id: "req-manual-1".into(),
                expected_version: list0.version,
                entry: Some(ManualInput {
                    title: "Amber Circuit".into(),
                    device: "PC".into(),
                    source: "Steam".into(),
                    minutes: Some(90),
                    precision: Precision::Month,
                    date: Some("2026-08".into()),
                    days: None,
                    status: None,
                    note: None,
                    work_id: None,
                }),
                id: None,
                confirm: None,
            },
            None,
        )
        .unwrap();
    assert_eq!(list1.entries.len(), 1);

    // 预览 Steam 官方导入（同名 Amber Circuit 正累计时长 -> 预览即检出 1 条手填待核对重叠！）
    let steam_in = parse_platform_input(&json!({
        "kind": "steamOfficial",
        "subject": "76561199000000001",
        "scope": { "mode": "singleOwned", "appId": 990101 },
        "ownedJson": serde_json::to_string(&json!({
            "response": {
                "game_count": 1,
                "games": [{ "appid": 990101, "name": "Amber Circuit", "playtime_forever": 120 }]
            }
        })).unwrap()
    }))
    .unwrap();
    let staged_steam =
        preview_import(&steam_in, None, Some(&mut manual), step_now(0), None).unwrap();
    assert_eq!(staged_steam.preview.summary.manual_overlaps, 1);

    // 无间隙附加 ProfileStore 并验证错误令牌被拒
    let mut profile = manual.attach_profile(&root, "local").unwrap();
    assert_eq!(
        commit_staged(
            &mut profile,
            Some(&mut manual),
            &staged_steam,
            "wrong-token",
            Some(&list1.version),
            step_now(0)
        )
        .err(),
        Some(PlatformError::StalePreview)
    );

    let snap = commit_staged(
        &mut profile,
        Some(&mut manual),
        &staged_steam,
        &staged_steam.preview.preview_token,
        Some(&list1.version),
        step_now(0),
    )
    .unwrap();

    // 再依次写入 PSN、Xbox、Nintendo，验证同一 ProfileStore 四平台并存
    let mut current = snap;
    for (offset, payload) in [
        (
            2,
            json!({
                "kind": "psnGameplay",
                "rows": [{ "title": "Glass Harbor", "playedAt": "2026-08-15", "durationSeconds": 3600 }]
            }),
        ),
        (
            4,
            json!({
                "kind": "xboxStructured",
                "titles": [{ "scid": "scid-1", "title": "Driftwood Signal", "minutesPlayed": 180 }]
            }),
        ),
        (
            6,
            json!({
                "kind": "nintendoActivity",
                "titles": [{ "titleId": "nsw-1", "title": "Clockwork Orchard", "activeDates": ["2026-09-02"] }]
            }),
        ),
    ] {
        let parsed = parse_platform_input(&payload).unwrap();
        let staged = preview_import(
            &parsed,
            current.as_ref(),
            Some(&mut manual),
            step_now(offset),
            None,
        )
        .unwrap();
        current = commit_staged(
            &mut profile,
            Some(&mut manual),
            &staged,
            &staged.preview.preview_token,
            staged.manual_version(),
            step_now(offset),
        )
        .unwrap();
    }

    let sources = connected_sources(current.as_ref());
    assert_eq!(sources.len(), 4);
    let platforms: Vec<_> = sources.iter().map(|s| s.platform.as_str()).collect();
    assert!(platforms.contains(&"steam"));
    assert!(platforms.contains(&"psn"));
    assert!(platforms.contains(&"xbox"));
    assert!(platforms.contains(&"nintendo"));
}
