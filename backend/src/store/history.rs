//! 补充已归一化的历史游玩证据。宿主负责授权和账号归属，本模块不打开文件或连接平台。

use std::collections::{BTreeMap, BTreeSet};

use super::{Outcome, Refresh, Result, StoreError, merge};
use crate::{CheckedV2, Coverage, Game, Mode, Play, Source, TimeShare, Window};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HistoryChange {
    Staged,
    Unchanged,
}

impl Refresh {
    /// 仅补充指定来源的分期秒数、日期和占比，不代表同步成功，也不声明全库覆盖。
    /// 调用方须先核实来源别名与账号的绑定。输入是单来源的 v2 事实，不接受路径。
    /// 冲突时不暂存该来源，不能改用普通刷新强行覆盖。整轮取消可直接丢弃 Refresh。
    pub fn supplement_play(
        &mut self,
        input: &CheckedV2,
        source_id: &str,
    ) -> Result<HistoryChange> {
        let input = input.view();
        if input.mode != self.mode {
            return Err(StoreError::WrongMode);
        }
        let [patch] = input.sources.as_slice() else {
            return Err(StoreError::InvalidSource);
        };
        if patch.id != source_id || patch.state != "ok" || self.outcomes.contains_key(source_id)
            || (self.mode == Mode::Personal && input.windows.values().any(|w| w.origin != "user-import"))
        {
            return Err(StoreError::InvalidSource);
        }
        check_scope(patch)?;
        let base = self.view.as_ref();
        let prior = base.and_then(|v| v.sources.iter().find(|s| s.id == source_id));
        if prior.is_some_and(|old| old.platform != patch.platform) {
            return Err(StoreError::InvalidSource);
        }
        let mut windows = merge::resolve_windows(base, input, patch)?;
        let mut source = prior.cloned().unwrap_or_else(|| Source {
            id: patch.id.clone(),
            platform: patch.platform.clone(),
            state: "ok".into(),
            last_success_at: None,
            complete_play_windows: None,
            time_shares: None,
            games: Vec::new(),
        });
        let positions: BTreeMap<_, _> = source.games.iter().enumerate()
            .map(|(i, game)| (game.id.clone(), i)).collect();
        for game in &patch.games {
            // 历史名称不能改写当前标题或作品关联。新游戏仅依稳定 ID 入库。
            if let Some(&i) = positions.get(&game.id) {
                if let Some(rows) = &game.play {
                    add_play(&mut source.games[i], rows.clone(), &windows)?;
                }
            } else {
                let mut new = game.clone();
                if let Some(rows) = new.play.take() {
                    add_play(&mut new, rows, &windows)?;
                }
                source.games.push(new);
            }
        }
        if let Some(shares) = &patch.time_shares {
            add_shares(&mut source, shares, &windows)?;
        }
        check_zero_time(&source, &windows)?;
        if prior == Some(&source) {
            return Ok(HistoryChange::Unchanged);
        }
        // 已有事实覆盖了补充数据的一部分时，不为重复项额外留下闲置窗口。
        let used = merge::window_names(&source);
        windows.retain(|id, _| used.contains(id.as_str())
            || base.is_some_and(|v| v.windows.contains_key(id)));
        merge::retract_unsupported(&mut source, &windows, &input.report_zone, &[]);
        merge::install(&mut self.view, input, source, windows, self.at)?;
        self.outcomes.insert(source_id.to_owned(), Outcome::History);
        Ok(HistoryChange::Staged)
    }
}

fn check_scope(patch: &Source) -> Result<()> {
    let shares = patch.time_shares.as_deref().unwrap_or_default();
    let referenced: BTreeSet<_> = shares.iter().filter_map(|s| s.game_id.as_deref()).collect();
    if patch.complete_play_windows.as_ref().is_some_and(|v| !v.is_empty())
        || (patch.games.is_empty() && shares.is_empty())
    {
        return Err(StoreError::InvalidSource);
    }
    for game in &patch.games {
        // 已校验的 play 行至少有时长或日期字段，显式零秒和空日期列表不等于缺失。
        let evidence = game.play.as_ref().is_some_and(|rows| !rows.is_empty());
        if game.work_id.is_some() || game.lifetime_seconds.is_some()
            || game.first_played_on.is_some() || game.last_played_on.is_some()
            || game.unlocks.is_some() || (!evidence && !referenced.contains(game.id.as_str()))
        {
            return Err(StoreError::InvalidSource);
        }
    }
    Ok(())
}

// 对同一指标，窗口名、月/自定义范围的写法和渠道都不能制造第二份等价时长。
// 覆盖不同的记录仍是独立证据。不同日历之间不拆分或换算。
type Period<'a> = (&'a str, &'a str, &'a str, bool);

fn period(w: &Window) -> Period<'_> {
    (&w.zone, &w.from, &w.until, w.coverage == Coverage::Complete)
}

fn add_play(target: &mut Game, rows: Vec<Play>, windows: &BTreeMap<String, Window>) -> Result<()> {
    let mut times = BTreeMap::new();
    let mut days = BTreeMap::<_, BTreeSet<_>>::new();
    let mut positions = BTreeMap::new();
    for (index, row) in target.play.iter().flatten().enumerate() {
        positions.insert(row.window.clone(), index);
        let key = period(&windows[&row.window]);
        if let Some(seconds) = row.seconds {
            times.entry(key).or_insert_with(BTreeSet::new).insert(seconds);
        }
        if let Some(dates) = &row.active_dates {
            days.entry(key).or_default().extend(dates.iter().cloned());
        }
    }
    for row in merge::group_plays(rows) {
        let window = &windows[&row.window];
        let key = period(window);
        let seconds = match row.seconds {
            Some(n) if times.contains_key(&key) => {
                let known = &times[&key];
                if known.len() != 1 || !known.contains(&n) {
                    return Err(StoreError::ConflictingHistory);
                }
                None
            }
            Some(n) => {
                times.insert(key, BTreeSet::from([n]));
                Some(n)
            }
            None => None,
        };
        let mut active_dates = None;
        if let Some(mut dates) = row.active_dates {
            if window.coverage == Coverage::Complete && let Some(prior) = days.get(&key)
                && (prior.len() != dates.len() || dates.iter().any(|day| !prior.contains(day)))
            {
                return Err(StoreError::ConflictingHistory);
            }
            let first = !days.contains_key(&key);
            let known = days.entry(key).or_default();
            dates.retain(|day| known.insert(day.clone()));
            if first || !dates.is_empty() {
                active_dates = Some(dates);
            }
        }
        if seconds.is_none() && active_dates.is_none() {
            continue;
        }
        let plays = target.play.get_or_insert_default();
        if let Some(&index) = positions.get(&row.window) {
            let old = &mut plays[index];
            if seconds.is_some() {
                old.seconds = seconds;
            }
            if let Some(dates) = active_dates {
                old.active_dates.get_or_insert_default().extend(dates);
            }
        } else {
            // group_plays 已合并批内同窗行，后续不会再收到这一 ID。
            plays.push(Play { window: row.window, seconds, active_dates });
        }
    }
    Ok(())
}

type ShareKey<'a> = (Option<String>, Period<'a>, String, Period<'a>);

fn share_key<'a>(s: &TimeShare, windows: &'a BTreeMap<String, Window>) -> ShareKey<'a> {
    (s.game_id.clone(), period(&windows[&s.window]),
        s.denominator.clone(), period(&windows[&s.of_window]))
}

fn add_shares(source: &mut Source, shares: &[TimeShare], windows: &BTreeMap<String, Window>) -> Result<()> {
    let mut known = BTreeMap::new();
    for share in source.time_shares.iter().flatten() {
        let value = known.entry(share_key(share, windows)).or_insert(Some(share.fraction));
        if *value != Some(share.fraction) {
            *value = None;
        }
    }
    for share in shares {
        match known.insert(share_key(share, windows), Some(share.fraction)) {
            Some(Some(old)) if old == share.fraction => {}
            Some(_) => return Err(StoreError::ConflictingHistory),
            None => source.time_shares.get_or_insert_default().push(share.clone()),
        }
    }
    Ok(())
}

// 全库覆盖不明时，单款完整的零秒仍能排除同一期间的正占比。
// 反向不能成立，显示为 0% 的占比可能经过舍入。
fn check_zero_time(source: &Source, windows: &BTreeMap<String, Window>) -> Result<()> {
    let Some(shares) = &source.time_shares else { return Ok(()) };
    let mut zero = BTreeSet::new();
    for game in &source.games {
        for play in game.play.iter().flatten().filter(|p| p.seconds == Some(0)) {
            let w = &windows[&play.window];
            if w.coverage == Coverage::Complete {
                zero.insert((&game.id, &w.zone, &w.from, &w.until));
            }
        }
    }
    for share in shares.iter().filter(|s| s.fraction > 0.0) {
        let Some(id) = &share.game_id else { continue };
        for w in [&windows[&share.window], &windows[&share.of_window]] {
            if zero.contains(&(id, &w.zone, &w.from, &w.until)) {
                return Err(StoreError::ConflictingHistory);
            }
        }
    }
    Ok(())
}

// 先补历史、后同步时，仍按同一套规则核对。仅重新合并与 API 同期的补充行。
// 不移除支撑全量声明的窗口。日期、时长与占比分开比对，保留各自独有的证据。
pub(super) fn reconcile_refresh(source: &mut Source, windows: &BTreeMap<String, Window>) -> Result<()> {
    if !windows.values().any(|w| w.origin == "user-import")
        || !windows.values().any(|w| w.origin == "official-api")
    {
        return Ok(());
    }
    let claims: BTreeSet<_> = source.complete_play_windows.iter().flatten().collect();
    for game in &mut source.games {
        let Some(rows) = &mut game.play else { continue };
        if !rows.iter().any(|p| windows[&p.window].origin == "user-import") {
            continue;
        }
        let api: BTreeSet<_> = rows.iter().map(|p| &windows[&p.window])
            .filter(|w| w.origin == "official-api").map(period).collect();
        let overlaps = |row: &Play| {
            let w = &windows[&row.window];
            w.origin == "user-import" && !claims.contains(&row.window) && api.contains(&period(w))
        };
        if rows.iter().any(overlaps) {
            let (history, other) = std::mem::take(rows).into_iter().partition(overlaps);
            *rows = other;
            add_play(game, history, windows)?;
        }
    }
    if let Some(shares) = &mut source.time_shares {
        let api: BTreeSet<_> = shares.iter().filter(|s| windows[&s.window].origin == "official-api")
            .map(|s| share_key(s, windows)).collect();
        let overlaps = |s: &TimeShare| windows[&s.window].origin == "user-import"
            && api.contains(&share_key(s, windows));
        if shares.iter().any(overlaps) {
            let (history, other): (Vec<_>, _) = std::mem::take(shares).into_iter().partition(overlaps);
            *shares = other;
            add_shares(source, &history, windows)?;
        }
    }
    check_zero_time(source, windows)
}
