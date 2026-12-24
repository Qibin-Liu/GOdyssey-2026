//! 同一来源可能以不同 ID 提供年、月、日和独立的日期证据。
//! 只核对已声明完整的时间范围，不根据相交区间分摊、猜测或填补时长。

use std::collections::{BTreeMap, BTreeSet};

use crate::{Coverage, Source, Window};

struct Claim<'a> {
    index: usize,
    window: &'a Window,
    furthest: &'a str,
}

// 同一时区按开始日排序。记录前缀最晚结束日，查询前面的区间时可以提前结束，
// 既不会漏掉嵌套的全年窗口，也不用让一条日记录逐一比较所有历史月份。
#[derive(Default)]
struct Calendar<'a>(BTreeMap<&'a str, Vec<Claim<'a>>>);

impl<'a> Calendar<'a> {
    fn new(claims: impl Iterator<Item = (usize, &'a Window)>) -> Self {
        let mut calendar = Self::default();
        for (index, window) in claims {
            calendar.0.entry(&window.zone).or_default().push(Claim {
                index, window, furthest: &window.until,
            });
        }
        for group in calendar.0.values_mut() {
            group.sort_unstable_by_key(|item| item.window.from.as_str());
            let mut end = "";
            for item in group {
                end = end.max(&item.window.until);
                item.furthest = end;
            }
        }
        calendar
    }

    fn covering(
        &self, zone: &str, from: &str, until: Option<&str>, mut visit: impl FnMut(usize, &Window),
    ) {
        let Some(group) = self.0.get(zone) else { return };
        let stop = group.partition_point(|item| item.window.from.as_str() <= from);
        // 日历日属于 [from, until)，窗口则须整个包含在声明区间内。
        let reaches = |end: &str| until.map_or(from < end, |limit| limit <= end);
        for item in group[..stop].iter().rev() {
            if !reaches(item.furthest) {
                break;
            }
            if reaches(&item.window.until) {
                visit(item.index, item.window);
            }
        }
    }
}

#[derive(Default)]
struct Times<'a> {
    by_game: BTreeMap<&'a str, u64>,
    any_positive: bool,
}

// 时间有交叠或重复时只使用互不相交的一组。以任意一组已知时长超过声明值
// 作为反证。这里得到的数值绝不写回快照，也不作为报告的推算值。
fn exceeds(parts: &mut [(&Window, u64)], limit: u64) -> bool {
    if parts.len() < 2 || parts.iter().map(|(_, n)| *n as u128).sum::<u128>() <= limit as u128 {
        return false;
    }
    parts.sort_unstable_by_key(|(span, _)| span.until.as_str());
    let mut best = Vec::with_capacity(parts.len() + 1);
    best.push(0u128);
    for (i, (span, seconds)) in parts.iter().enumerate() {
        let prior = parts[..i].partition_point(|(other, _)| other.until <= span.from);
        let bound = best[i].max(best[prior] + *seconds as u128);
        if bound > limit as u128 {
            return true;
        }
        best.push(bound);
    }
    false
}

// 反方向只有完整、相邻且恰好覆盖整段的明细才有证明力。每个边界只保留到达该处
// 的最小精确和，以免同一期间的多种划分掩盖矛盾。缺一日也不能用零填补。
fn falls_short(whole: &Window, parts: &mut [(&Window, u64)], claimed: u64) -> bool {
    if parts.len() < 2 || claimed == 0
        || !parts.iter().any(|(p, _)| p.coverage == Coverage::Complete && p.from == whole.from)
        || !parts.iter().any(|(p, _)| p.coverage == Coverage::Complete && p.until == whole.until)
    {
        return false;
    }
    parts.sort_unstable_by_key(|(span, _)| span.from.as_str());
    let mut costs = BTreeMap::from([(whole.from.as_str(), 0u128)]);
    for (span, seconds) in parts {
        if span.coverage != Coverage::Complete {
            continue;
        }
        let Some(&prefix) = costs.get(span.from.as_str()) else { continue };
        let sum = prefix + *seconds as u128;
        if sum >= claimed as u128 {
            continue;
        }
        if span.until == whole.until {
            return true;
        }
        let best = costs.entry(span.until.as_str()).or_insert(sum);
        *best = (*best).min(sum);
    }
    false
}

/// 调用前已核对窗口引用、日期格式与时区。返回的是 completePlayWindows 中的位置。
pub(crate) fn unsupported(
    source: &Source, windows: &BTreeMap<String, Window>, report_zone: &str,
) -> BTreeSet<usize> {
    let mut bad = BTreeSet::new();
    let Some(claims) = &source.complete_play_windows else { return bad };
    if claims.is_empty() {
        return bad;
    }
    let calendar = Calendar::new(claims.iter().enumerate().map(|(i, id)| (i, &windows[id])));
    let by_id: BTreeMap<_, _> = claims.iter().enumerate().map(|(i, id)| (id, i)).collect();
    let mut times: Vec<_> = claims.iter().map(|_| Times::default()).collect();
    for game in &source.games {
        for play in game.play.iter().flatten() {
            if let Some(&i) = by_id.get(&play.window)
                && let Some(seconds) = play.seconds
            {
                times[i].by_game.insert(&game.id, seconds);
                times[i].any_positive |= seconds > 0;
            }
        }
        // 日期只证明游玩过，不能据此给零时长改值或推算一个最小时长。
        let mut check_day = |zone: &str, day: &str| {
            calendar.covering(zone, day, None, |i, _| {
                if !times[i].by_game.contains_key(game.id.as_str()) {
                    bad.insert(i);
                }
            });
        };
        for day in [&game.first_played_on, &game.last_played_on].into_iter().flatten() {
            check_day(report_zone, day);
        }
        for play in game.play.iter().flatten() {
            for day in play.active_dates.iter().flatten() {
                check_day(&windows[&play.window].zone, day);
            }
        }

        let mut parts: BTreeMap<usize, Vec<(&Window, u64)>> = BTreeMap::new();
        for play in game.play.iter().flatten() {
            let Some(seconds) = play.seconds else { continue };
            let part = &windows[&play.window];
            calendar.covering(&part.zone, &part.from, Some(&part.until), |i, whole| {
                if claims[i] == play.window || bad.contains(&i) {
                    return;
                }
                let total = times[i].by_game.get(game.id.as_str()).copied().unwrap_or(0);
                let same = part.from == whole.from && part.until == whole.until;
                if seconds > total || (same && part.coverage == Coverage::Complete && seconds != total) {
                    bad.insert(i);
                } else if !same && total > 0 && (seconds > 0 || part.coverage == Coverage::Complete) {
                    parts.entry(i).or_default().push((part, seconds));
                }
            });
        }
        for (i, mut detail) in parts {
            let total = times[i].by_game[game.id.as_str()];
            if !bad.contains(&i) && (exceeds(&mut detail, total)
                || falls_short(&windows[&claims[i]], &mut detail, total))
            {
                bad.insert(i);
            }
        }
    }

    for share in source.time_shares.iter().flatten().filter(|s| s.fraction > 0.0) {
        let span = &windows[&share.window];
        calendar.covering(&span.zone, &span.from, Some(&span.until), |i, _| {
            let positive = match &share.game_id {
                Some(game) => times[i].by_game.get(game.as_str()).is_some_and(|n| *n > 0),
                None => times[i].any_positive,
            };
            if !positive {
                bad.insert(i);
            }
        });
    }
    bad
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Grain;

    #[test]
    fn overlap_bound_agrees_with_all_independent_subsets_of_short_calendar_intervals() {
        // 选择所有长 1 到 4 天的短区间。天掩码是独立的穷举判据，与实现的日期排序无关。
        let mut rows = Vec::new();
        for start in 0..4 {
            for end in start + 1..=4 {
                let span = Window {
                    from: format!("2026-01-{:02}", start + 1),
                    until: format!("2026-01-{:02}", end + 1),
                    origin: "synthetic".into(), zone: "UTC".into(),
                    grain: Grain::Range, coverage: Coverage::Partial,
                };
                let mask = (1u32 << end) - (1u32 << start);
                let seconds = (start * 17 + end * 3 + 1) as u64;
                rows.push((span, seconds, mask));
            }
        }
        for available in 1usize..(1 << rows.len()) {
            let mut detail = Vec::new();
            for (i, (span, seconds, _)) in rows.iter().enumerate() {
                if available & (1 << i) != 0 {
                    detail.push((span, *seconds));
                }
            }
            let mut best = 0;
            let mut selected = available;
            while selected != 0 {
                let mut occupied = 0;
                let mut sum = 0;
                for (i, (_, seconds, days)) in rows.iter().enumerate() {
                    if selected & (1 << i) == 0 {
                        continue;
                    }
                    if occupied & days != 0 {
                        sum = 0;
                        break;
                    }
                    occupied |= days;
                    sum += seconds;
                }
                best = best.max(sum);
                selected = (selected - 1) & available;
            }
            assert!(!exceeds(&mut detail, best));
            // 单个片段越界在进入组合检查之前就已处理。
            if detail.len() > 1 {
                assert!(exceeds(&mut detail, best - 1));
            }
        }
    }

    #[test]
    fn exact_cover_agrees_with_all_partitions_of_four_days() {
        let interval = |start: u32, end: u32| Window {
            from: format!("2026-01-{:02}", start + 1),
            until: format!("2026-01-{:02}", end + 1),
            origin: "synthetic".into(), zone: "UTC".into(),
            grain: Grain::Range, coverage: Coverage::Complete,
        };
        let whole = interval(0, 4);
        let mut rows = Vec::new();
        for start in 0..4 {
            for end in start + 1..=4 {
                if (start, end) != (0, 4) {
                    let seconds = ((start * 3 + end) % 5) as u64;
                    rows.push((start, end, interval(start, end), seconds));
                }
            }
        }
        // 9 个严格子区间的任意组合。独立判据直接在三个日界线上选取切分点。
        for available in 0usize..(1 << rows.len()) {
            let mut parts = Vec::new();
            let mut amounts = BTreeMap::new();
            for (i, (a, b, span, seconds)) in rows.iter().enumerate() {
                if available & (1 << i) != 0 {
                    parts.push((span, *seconds));
                    amounts.insert((*a, *b), *seconds);
                }
            }
            let mut best = None;
            for cuts in 1u32..8 {
                let mut start = 0;
                let mut sum = Some(0u64);
                for end in 1..=4 {
                    if end == 4 || cuts & (1 << (end - 1)) != 0 {
                        sum = sum.and_then(|n| amounts.get(&(start, end)).map(|seconds| n + seconds));
                        start = end;
                    }
                }
                if let Some(n) = sum {
                    best = Some(best.unwrap_or(u64::MAX).min(n));
                }
            }
            let limit = best.unwrap_or(u64::MAX);
            assert!(!falls_short(&whole, &mut parts, limit));
            if best.is_some() {
                assert!(falls_short(&whole, &mut parts, limit + 1));
            }
        }
    }
}
