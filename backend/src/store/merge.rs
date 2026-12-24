use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, SecondsFormat, Utc};

use super::{Result, StoreError};
use crate::{Coverage, Game, Play, ReadView, Source, Window, build_v2};

/// 先在临时副本上合并并校验。单个来源被拒绝时，其他已暂存的来源不受影响。
pub(super) fn stage(
    base: &mut Option<ReadView>,
    input: &ReadView,
    id: &str,
    at: DateTime<Utc>,
) -> Result<()> {
    let mut source = input.sources.iter()
        .find(|s| s.id == id && s.state == "ok")
        .ok_or(StoreError::InvalidSource)?
        .clone();
    let old = base.as_ref();
    let windows = resolve_windows(old, input, &source)?;
    let success = source.last_success_at
        .get_or_insert_with(|| at.to_rfc3339_opts(SecondsFormat::AutoSi, true))
        .parse::<DateTime<Utc>>()
        .map_err(|_| StoreError::InvalidSource)?;
    let prior = old.and_then(|view| view.sources.iter().find(|s| s.id == id));
    if let Some(prior) = prior {
        if prior.platform != source.platform {
            return Err(StoreError::InvalidSource);
        }
        if let Some(last) = &prior.last_success_at
            && last.parse::<DateTime<Utc>>().map_err(|_| StoreError::InvalidSource)? > success
        {
            return Err(StoreError::StaleRefresh);
        }
        let refreshed = source.complete_play_windows.clone().unwrap_or_default();
        source = merge_source(prior, source, &windows)?;
        super::history::reconcile_refresh(&mut source, &windows)?;
        // 增量可能使用另一个窗口 ID，或仅提供某一日的证据。只撤回无依据的旧声明。
        // 本轮主动声明完整却与保留事实矛盾时，由后续快照校验拒绝整个来源。
        retract_unsupported(&mut source, &windows, &input.report_zone, &refreshed);
    }
    install(base, input, source, windows, at)
}

pub(super) fn resolve_windows(
    old: Option<&ReadView>, input: &ReadView, source: &Source,
) -> Result<BTreeMap<String, Window>> {
    if old.is_some_and(|v| v.report_zone != input.report_zone) {
        return Err(StoreError::ConflictingWindow);
    }
    let mut windows = old.map(|v| v.windows.clone()).unwrap_or_default();
    for name in window_names(source) {
        let window = &input.windows[name];
        if windows.get(name).is_some_and(|existing| existing != window) {
            // 共享 ID 的日期、来源和覆盖不能随某个平台的更新被重新解释。
            return Err(StoreError::ConflictingWindow);
        }
        windows.insert(name.to_owned(), window.clone());
    }
    Ok(windows)
}

pub(super) fn retract_unsupported(
    source: &mut Source, windows: &BTreeMap<String, Window>, zone: &str, refreshed: &[String],
) {
    let unsupported = crate::coverage::unsupported(source, windows, zone);
    if let Some(claims) = &mut source.complete_play_windows {
        for &i in unsupported.iter().rev() {
            if !refreshed.contains(&claims[i]) {
                claims.remove(i);
            }
        }
    }
}

pub(super) fn install(
    base: &mut Option<ReadView>, input: &ReadView, source: Source,
    windows: BTreeMap<String, Window>, at: DateTime<Utc>,
) -> Result<()> {
    let mut candidate = ReadView {
        mode: input.mode,
        report_zone: input.report_zone.clone(),
        windows,
        sources: vec![source],
    };
    build_v2(&candidate, at)?;
    if let Some(view) = base {
        view.windows = candidate.windows;
        let source = candidate.sources.remove(0);
        if let Some(row) = view.sources.iter_mut().find(|s| s.id == source.id) {
            *row = source;
        } else {
            view.sources.push(source);
        }
    } else {
        *base = Some(candidate);
    }
    Ok(())
}

pub(super) fn window_names(source: &Source) -> BTreeSet<&str> {
    let mut ids = BTreeSet::new();
    ids.extend(source.complete_play_windows.iter().flatten().map(String::as_str));
    for share in source.time_shares.iter().flatten() {
        ids.insert(share.window.as_str());
        ids.insert(share.of_window.as_str());
    }
    for game in &source.games {
        ids.extend(game.play.iter().flatten().map(|p| p.window.as_str()));
        ids.extend(game.unlocks.iter().flatten().map(|b| b.window.as_str()));
    }
    ids
}

fn merge_source(old: &Source, new: Source, windows: &BTreeMap<String, Window>) -> Result<Source> {
    let mut merged = old.clone();
    preserve_supported_coverage(old, &new, &mut merged.complete_play_windows);
    merged.state = new.state;
    merged.last_success_at = new.last_success_at;
    if let Some(incoming) = new.complete_play_windows {
        // 只有完整时长范围才允许撤回未再出现的时长。日期和解锁有各自的覆盖。
        for game in &mut merged.games {
            if let Some(plays) = &mut game.play {
                for play in plays.iter_mut().filter(|p| incoming.contains(&p.window)) {
                    play.seconds = None;
                }
                plays.retain(|p| p.seconds.is_some() || p.active_dates.is_some());
            }
        }
        let complete = merged.complete_play_windows.get_or_insert_default();
        for id in incoming {
            if !complete.contains(&id) {
                complete.push(id);
            }
        }
    }
    if let Some(incoming) = new.time_shares {
        let shares = merged.time_shares.get_or_insert_default();
        for item in incoming {
            if let Some(old) = shares.iter_mut().find(|s| {
                s.game_id == item.game_id && s.window == item.window
                    && s.denominator == item.denominator && s.of_window == item.of_window
            }) {
                *old = item;
            } else {
                shares.push(item);
            }
        }
    }
    let positions: BTreeMap<_, _> = merged.games.iter().enumerate()
        .map(|(i, g)| (g.id.clone(), i)).collect();
    for game in new.games {
        if let Some(&i) = positions.get(&game.id) {
            merge_game(&mut merged.games[i], game, windows)?;
        } else {
            merged.games.push(game);
        }
    }
    Ok(merged)
}

/// 未重新声明全量覆盖的窗口，只有原先的时长集合仍有依据时才能继续显示总数。
/// 相同记录重放、只改元数据或补解锁不影响该声明。
fn preserve_supported_coverage(old: &Source, patch: &Source, complete: &mut Option<Vec<String>>) {
    let Some(complete) = complete else { return };
    let refreshed: BTreeSet<_> = patch.complete_play_windows.iter().flatten().collect();
    let mut prior = BTreeMap::new();
    for window in complete.iter().filter(|id| !refreshed.contains(id)) {
        prior.insert(window.as_str(), BTreeMap::new());
    }
    if prior.is_empty() {
        return;
    }
    for game in &old.games {
        for play in game.play.iter().flatten() {
            if let Some(seconds) = play.seconds
                && let Some(games) = prior.get_mut(play.window.as_str())
            {
                games.insert(game.id.as_str(), seconds);
            }
        }
    }
    let mut changed = BTreeSet::new();
    for game in &patch.games {
        for play in game.play.iter().flatten() {
            let Some(games) = prior.get(play.window.as_str()) else { continue };
            let known = games.get(game.id.as_str()).copied();
            let revised = match (play.seconds, known) {
                (Some(current), Some(previous)) => current != previous,
                (Some(current), None) => current > 0,
                _ => false,
            };
            let new_dates = known.is_none() && play.active_dates.as_ref().is_some_and(|d| !d.is_empty());
            if revised || new_dates {
                changed.insert(&play.window);
            }
        }
    }
    for share in patch.time_shares.iter().flatten().filter(|s| s.fraction > 0.0) {
        for window in [&share.window, &share.of_window] {
            let Some(games) = prior.get(window.as_str()) else { continue };
            let supported = match &share.game_id {
                Some(id) => games.get(id.as_str()).is_some_and(|n| *n > 0),
                None => games.values().any(|n| *n > 0),
            };
            if !supported {
                changed.insert(window);
            }
        }
    }
    complete.retain(|id| !changed.contains(id));
}

fn merge_game(old: &mut Game, new: Game, windows: &BTreeMap<String, Window>) -> Result<()> {
    old.title = new.title;
    old.work_id = new.work_id.or_else(|| old.work_id.take());
    old.tags = new.tags.or_else(|| old.tags.take());
    old.device = new.device.or_else(|| old.device.take());
    old.first_played_on = new.first_played_on.or_else(|| old.first_played_on.take());
    old.last_played_on = new.last_played_on.or_else(|| old.last_played_on.take());
    old.lifetime_seconds = new.lifetime_seconds.or(old.lifetime_seconds);
    if let Some(incoming) = new.play {
        let plays = old.play.get_or_insert_default();
        *plays = group_plays(std::mem::take(plays));
        for item in group_plays(incoming) {
            let complete = windows[&item.window].coverage == Coverage::Complete;
            if let Some(row) = plays.iter_mut().find(|p| p.window == item.window) {
                merge_play(row, item, complete);
            } else {
                plays.push(item);
            }
        }
    }
    if let Some(mut incoming) = new.unlocks {
        let batches = old.unlocks.get_or_insert_default();
        let complete: BTreeSet<_> = incoming.iter()
            .filter(|b| windows[&b.window].coverage == Coverage::Complete)
            .map(|b| b.window.clone()).collect();
        let mut known = BTreeMap::new();
        for batch in batches.iter_mut() {
            for event in &mut batch.events {
                known.insert(event.id.clone(), (batch.window.as_str(), event));
            }
        }
        // 两次都没有时间戳时，只有同一日历内相互包含的窗口可以安全保留或缩小范围。
        // 明确重报原完整窗口时，允许用撤回和纠正后的另一窗口一起更新。
        for batch in &incoming {
            let next = &windows[&batch.window];
            for event in batch.events.iter().filter(|event| event.at.is_none()) {
                let Some(&(id, ref prior)) = known.get(&event.id) else { continue };
                if prior.at.is_some() || complete.contains(id) || id == batch.window {
                    continue;
                }
                let prev = &windows[id];
                let nested = (prev.from <= next.from && next.until <= prev.until)
                    || (next.from <= prev.from && prev.until <= next.until);
                if prev.zone != next.zone || !nested {
                    return Err(StoreError::ConflictingWindow);
                }
            }
        }
        incoming.retain_mut(|batch| {
            let was_empty = batch.events.is_empty();
            let span = &windows[&batch.window];
            batch.events.retain_mut(|event| {
                let Some((id, previous)) = known.remove(&event.id) else { return true };
                let original = &windows[id];
                let wider = span.zone == original.zone
                    && span.from <= original.from && original.until <= span.until
                    && (span.from < original.from || original.until < span.until);
                let undated = event.at.is_none();
                event.at = event.at.take().or_else(|| previous.at.clone());
                event.title = event.title.take().or_else(|| previous.title.clone());
                if undated && wider && !complete.contains(id) {
                    // 粗粒度重放只能补充描述。禁止将已知月份丢失，或制造一个空的年度批次。
                    *previous = event.clone();
                    return false;
                }
                true
            });
            was_empty || !batch.events.is_empty()
        });
        let keys: BTreeSet<_> = incoming.iter()
            .flat_map(|b| b.events.iter().map(|e| &e.id))
            .collect();
        // 完整批可明确给出零解锁。部分批按游戏内事件 ID 更新，不删除未返回的项。
        batches.retain(|b| !complete.contains(b.window.as_str()));
        batches.retain_mut(|batch| {
            let was_empty = batch.events.is_empty();
            batch.events.retain(|event| !keys.contains(&event.id));
            // 被移动到另一窗口的事件不等于原窗口明确报告零项。
            was_empty || !batch.events.is_empty()
        });
        for batch in incoming {
            if let Some(existing) = batches.iter_mut().find(|b| b.window == batch.window) {
                existing.events.extend(batch.events);
            } else {
                batches.push(batch);
            }
        }
    }
    Ok(())
}

// 同一批里可以分多行提供日期和秒数。先对每一批独立求并集，再按覆盖更新。
pub(super) fn group_plays(input: Vec<Play>) -> Vec<Play> {
    let mut positions = BTreeMap::new();
    let mut rows = Vec::with_capacity(input.len());
    for item in input {
        if let Some(&index) = positions.get(&item.window) {
            merge_play(&mut rows[index], item, false);
        } else {
            positions.insert(item.window.clone(), rows.len());
            rows.push(item);
        }
    }
    rows
}

fn merge_play(row: &mut Play, item: Play, complete: bool) {
    if let Some(seconds) = item.seconds {
        row.seconds = Some(seconds);
    }
    if let Some(mut days) = item.active_dates {
        if !complete {
            days.extend(row.active_dates.take().into_iter().flatten());
            days.sort_unstable();
            days.dedup();
        }
        row.active_dates = Some(days);
    }
}
