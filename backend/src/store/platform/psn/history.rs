//! 手填和批量粘贴共享本机版本代号。通用合并器允许改名和更新累计值，
//! 这里先核对 PSN 作品、版别与已确认的历史，再让它合并同一版本的增量。

use std::collections::{BTreeMap, BTreeSet};

use chrono::DateTime;
use chrono_tz::Tz;

use super::{CheckedV2, Event, Game, PlatformError, UnlockBatch, Window};

fn title_key(title: &str) -> String {
    title.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn identity(game: &Game) -> (String, String) {
    (title_key(&game.title), game.device.clone().unwrap_or_default())
}

// 与 app/src/manual/psn-identity.ts 共用 UTF-8 FNV-1a 64 测试向量。
// 自动代号回查时仍要核对完整标题和实际版别，不能仅凭散列替换已有记录。
fn automatic_id(title_key: &str, device: &str) -> Option<String> {
    let edition = match device {
        "PS4" => "ps4",
        "PS5" => "ps5",
        "PS4 / PS5" => "combined",
        "PlayStation" => "unspecified",
        _ => return None,
    };
    let hash = title_key.bytes().fold(0xcbf29ce484222325_u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3)
    });
    Some(format!("psn-ver-auto-{edition}-{hash:016x}"))
}

pub(super) fn reconcile(
    games: &mut [Game],
    windows: &mut BTreeMap<String, Window>,
    notes: &mut Vec<String>,
    baseline: Option<&CheckedV2>,
    source_id: &str,
    zone: Tz,
) -> Result<(), PlatformError> {
    // 同档案同槽内的分版记录才可匹配。Gameplay Online 的标题不代表 PS4 / PS5 版别。
    let prior = baseline.and_then(|b| b.view().sources.iter()
        .find(|s| s.id == source_id && s.platform == "psn"));
    let mut by_id = BTreeMap::new();
    let mut by_work = BTreeMap::<_, Vec<_>>::new();
    for old in prior.into_iter().flat_map(|s| &s.games) {
        if old.id.starts_with("psn-ver-") {
            by_id.insert(old.id.as_str(), old);
            by_work.entry(identity(old)).or_default().push(old);
        }
    }

    let mut input_keys = BTreeMap::new();
    let mut reused = 0usize;
    let mut updates = 0usize;
    for game in games.iter_mut() {
        let key = identity(game);
        let automatic = automatic_id(&key.0, &key.1).as_ref() == Some(&game.id);
        if let Some(also_automatic) = input_keys.insert(key.clone(), automatic)
            && (automatic || also_automatic)
        {
            return Err(PlatformError::invalid("psnVersionAmbiguous"));
        }
        let old = if let Some(&exact) = by_id.get(game.id.as_str()) {
            if identity(exact) != key {
                return Err(PlatformError::invalid("psnVersionConflict"));
            }
            exact
        } else if automatic {
            // 旧版 psn-batch-N 和手动指定的历史代号只在唯一匹配时沿用。
            // 多个显式代号代表玩家主动区分的同名作品，不替玩家任选其一。
            match by_work.get(&key).map(Vec::as_slice) {
                Some([only]) => {
                    reused += 1;
                    game.id.clone_from(&only.id);
                    *only
                }
                Some(_) => return Err(PlatformError::invalid("psnVersionAmbiguous")),
                None => continue,
            }
        } else {
            continue;
        };
        if let (Some(before), Some(after)) = (old.lifetime_seconds, game.lifetime_seconds) {
            if after < before {
                return Err(PlatformError::invalid("psnLifetimeConflict"));
            }
            if after == before {
                game.lifetime_seconds = None;
            } else {
                updates += 1;
            }
        }
        if let Some(snapshot) = baseline {
            check_trophies(old, game, &snapshot.view().windows, windows, zone)?;
        }
    }

    // 拦截同名作品在同源内混用“合并版 / 未分版”与“PS4 / PS5 分版”生涯累计时长，防止生涯总时长翻倍。
    let mut lifetime_editions = BTreeMap::<String, BTreeSet<String>>::new();
    let mut incoming_ids = BTreeSet::new();
    for game in games.iter() {
        incoming_ids.insert(game.id.as_str());
        if game.lifetime_seconds.is_some() {
            let (t_key, dev) = identity(game);
            lifetime_editions.entry(t_key).or_default().insert(dev);
        }
    }
    for old in prior.into_iter().flat_map(|s| &s.games) {
        if old.id.starts_with("psn-ver-") && old.lifetime_seconds.is_some() && !incoming_ids.contains(old.id.as_str()) {
            let (t_key, dev) = identity(old);
            lifetime_editions.entry(t_key).or_default().insert(dev);
        }
    }
    for editions in lifetime_editions.values() {
        let has_split = editions.contains("PS4") || editions.contains("PS5");
        let has_combined = editions.contains("PS4 / PS5");
        let has_unspecified = editions.contains("PlayStation");
        if (has_split && (has_combined || has_unspecified)) || (has_combined && has_unspecified) {
            return Err(PlatformError::invalid("psnLifetimeScopeConflict"));
        }
    }

    let used: BTreeSet<_> = games.iter().flat_map(|g| g.unlocks.iter().flatten())
        .map(|batch| &batch.window).collect();
    windows.retain(|key, _| used.contains(key));
    if reused > 0 {
        notes.push(format!(
            "{reused} 款作品按名称和版别沿用了已有代号。若是同名的不同作品，请放弃预览并指定新的版本代号。"
        ));
    }
    if updates > 0 {
        notes.push(format!(
            "{updates} 款作品的累计时长将更新为本次读数，不与旧值相加。请核对查看日和读数。"
        ));
    }
    Ok(())
}

fn check_trophies(
    old: &Game,
    game: &mut Game,
    previous_windows: &BTreeMap<String, Window>,
    windows: &mut BTreeMap<String, Window>,
    zone: Tz,
) -> Result<(), PlatformError> {
    let Some(incoming) = game.unlocks.take() else { return Ok(()) };
    let mut known = BTreeMap::new();
    for batch in old.unlocks.iter().flatten() {
        for event in &batch.events {
            known.insert(event.id.as_str(), (&batch.window, event));
        }
    }
    let mut grouped = BTreeMap::<_, Vec<Event>>::new();
    for batch in incoming {
        for mut event in batch.events {
            let mut target = batch.window.clone();
            if let Some(&(original, prior)) = known.get(event.id.as_str()) {
                let conflict = || PlatformError::invalid("psnTrophyConflict");
                let different_title = match (&prior.title, &event.title) {
                    (Some(a), Some(b)) => title_key(a) != title_key(b),
                    _ => false,
                };
                if prior.kind != event.kind || different_title {
                    return Err(conflict());
                }
                let first = previous_windows.get(original).ok_or_else(conflict)?;
                let next = windows.get(&target).ok_or_else(conflict)?;
                // 仅日期是报告时区日历日。绝对时刻按同一时区核对，不能直接拿 UTC 日期比较。
                let local_day = |at: &str| {
                    DateTime::parse_from_rfc3339(at)
                        .map(|value| value.with_timezone(&zone).date_naive().to_string())
                        .map_err(|_| conflict())
                };
                match (&prior.at, &event.at) {
                    (Some(a), Some(b)) if a != b => return Err(conflict()),
                    (None, None) if first.from != next.from => return Err(conflict()),
                    (None, Some(b)) if first.from != local_day(b)? => return Err(conflict()),
                    (Some(a), None) => {
                        if local_day(a)? != next.from {
                            return Err(conflict());
                        }
                        // 重新填了日期仍保留原先更精确的时刻与 UTC 窗口。
                        event.at.clone_from(&prior.at);
                        target.clone_from(original);
                        windows.entry(target.clone()).or_insert_with(|| first.clone());
                    }
                    _ => {}
                }
                // 不重放已知奖杯，避免把旧事件移到同日列表末尾，造成虚假的修订。
                let adds_time = prior.at.is_none() && event.at.is_some();
                let adds_title = prior.title.is_none() && event.title.is_some();
                if !adds_time && !adds_title {
                    continue;
                }
            }
            grouped.entry(target).or_default().push(event);
        }
    }
    if !grouped.is_empty() {
        game.unlocks = Some(grouped.into_iter()
            .map(|(window, events)| UnlockBatch { window, events })
            .collect());
    }
    Ok(())
}
