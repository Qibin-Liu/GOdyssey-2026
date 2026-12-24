//! 在共享 Schema 的结构约束之上检查稳定键、引用和证据边界。

use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::{DateTime, Datelike, Months, NaiveDate};
use chrono_tz::Tz;

use crate::{Coverage, DataError, Game, Grain, ReadView, Source, Window, pointer_token};

struct Span {
    from: NaiveDate,
    until: NaiveDate,
    zone: Tz,
    coverage: Coverage,
}

impl Span {
    fn parse(window: &Window, key: &str) -> Result<Self, DataError> {
        let path = format!("/windows/{}", pointer_token(key));
        let from = date(&window.from, &format!("{path}/from"))?;
        let until = date(&window.until, &format!("{path}/until"))?;
        let zone = zone(&window.zone, &format!("{path}/zone"))?;
        if from >= until {
            return Err(DataError::new(format!("{path}/until"), "结束日必须晚于开始日"));
        }
        let aligned = match window.grain {
            Grain::Day => from.succ_opt() == Some(until),
            Grain::Month => {
                from.day() == 1 && from.checked_add_months(Months::new(1)) == Some(until)
            }
            Grain::Year => {
                from.ordinal() == 1 && from.checked_add_months(Months::new(12)) == Some(until)
            }
            Grain::Range => true,
        };
        if !aligned {
            return Err(DataError::new(format!("{path}/grain"), "窗口边界与日历粒度不符"));
        }
        Ok(Self {
            from,
            until,
            zone,
            coverage: window.coverage,
        })
    }

    fn contains(&self, day: NaiveDate) -> bool {
        (self.from..self.until).contains(&day)
    }
}

fn zone(name: &str, path: &str) -> Result<Tz, DataError> {
    name.parse().map_err(|_| DataError::new(path, "未知 IANA 时区"))
}

fn date(text: &str, path: &str) -> Result<NaiveDate, DataError> {
    text.parse().map_err(|_| DataError::new(path, "无效日期"))
}

type Windows<'a> = BTreeMap<&'a str, Span>;

fn resolve<'a>(windows: &'a Windows<'_>, id: &str, path: &str) -> Result<&'a Span, DataError> {
    windows.get(id).ok_or_else(|| DataError::new(path, "时间窗不存在"))
}

pub(crate) fn facts(view: &ReadView, generated_at: &str) -> Result<(), DataError> {
    let generated = DateTime::parse_from_rfc3339(generated_at)
        .map_err(|_| DataError::new("/generatedAt", "无效的快照发布时间"))?;
    let report_zone = zone(&view.report_zone, "/reportZone")?;
    let mut windows = Windows::new();
    for (key, window) in &view.windows {
        windows.insert(key, Span::parse(window, key)?);
    }

    let mut source_ids = HashSet::new();
    for (i, source) in view.sources.iter().enumerate() {
        let path = format!("/sources/{i}");
        if !source_ids.insert(&source.id) {
            return Err(DataError::new(format!("{path}/id"), "档案内来源重复"));
        }
        if let Some(last) = &source.last_success_at {
            let field = format!("{path}/lastSuccessAt");
            let success = DateTime::parse_from_rfc3339(last)
                .map_err(|_| DataError::new(&field, "无效的来源成功时间"))?;
            if success > generated {
                return Err(DataError::new(field, "来源成功时间晚于快照发布时间"));
            }
        }
        check_source(source, &windows, report_zone, &path)?;
        if let Some(i) = crate::coverage::unsupported(source, &view.windows, &view.report_zone).first() {
            return Err(DataError::new(
                format!("{path}/completePlayWindows/{i}"),
                "完整时长声明与同一来源的其他日历证据冲突",
            ));
        }
    }
    Ok(())
}

fn check_source(
    source: &Source,
    windows: &Windows<'_>,
    report_zone: Tz,
    path: &str,
) -> Result<(), DataError> {
    let mut complete = HashSet::new();
    for (i, id) in source.complete_play_windows.iter().flatten().enumerate() {
        let field = format!("{path}/completePlayWindows/{i}");
        if resolve(windows, id, &field)?.coverage != Coverage::Complete {
            return Err(DataError::new(field, "部分覆盖不能声明为完整时长窗口"));
        }
        complete.insert(id.as_str());
    }

    let mut game_dates = HashMap::new();
    let mut positive_times = HashSet::new();
    for (i, game) in source.games.iter().enumerate() {
        let game_path = format!("{path}/games/{i}");
        if game_dates.contains_key(game.id.as_str()) {
            return Err(DataError::new(format!("{game_path}/id"), "来源内游戏重复"));
        }
        let dates = check_play(game, windows, report_zone, &complete, &game_path)?;
        game_dates.insert(game.id.as_str(), dates);
        check_unlocks(game, windows, &game_path)?;
        // 占比的分子可以是单款游戏或整个来源，分别保留同窗正时长的证据。
        if source.time_shares.is_some() {
            for play in game.play.iter().flatten() {
                if play.seconds.is_some_and(|n| n > 0) {
                    positive_times.insert((play.window.as_str(), Some(game.id.as_str())));
                    positive_times.insert((play.window.as_str(), None));
                }
            }
        }
    }

    let mut share_keys = HashSet::new();
    for (i, share) in source.time_shares.iter().flatten().enumerate() {
        let base = format!("{path}/timeShares/{i}");
        if let Some(id) = &share.game_id
            && !game_dates.contains_key(id.as_str())
        {
            return Err(DataError::new(format!("{base}/gameId"), "占比引用了来源外的游戏"));
        }
        let part = resolve(windows, &share.window, &format!("{base}/window"))?;
        let whole = resolve(windows, &share.of_window, &format!("{base}/ofWindow"))?;
        if part.zone != whole.zone || part.from < whole.from || part.until > whole.until {
            return Err(DataError::new(format!("{base}/ofWindow"), "占比分母需在同一日历内覆盖分子"));
        }
        if share.fraction > 0.0 && let Some(id) = &share.game_id
            && game_dates[id.as_str()].outside(part, report_zone)
        {
            return Err(DataError::new(
                format!("{base}/window"), "该游戏的正占比完全越出已确认的首末日期",
            ));
        }
        if share.fraction > 0.0
            && complete.contains(share.window.as_str())
            && !positive_times.contains(&(share.window.as_str(), share.game_id.as_deref()))
        {
            return Err(DataError::new(
                format!("{base}/window"),
                "已声明完整覆盖但正占比缺少对应时长",
            ));
        }
        // 分子在分母区间之内。区间声明完整时，相关游戏或来源不能同时是零时长。
        if share.fraction > 0.0
            && complete.contains(share.of_window.as_str())
            && !positive_times.contains(&(share.of_window.as_str(), share.game_id.as_deref()))
        {
            return Err(DataError::new(
                format!("{base}/ofWindow"),
                "正占比与分母区间内的完整时长记录冲突",
            ));
        }
        let key = (&share.window, &share.game_id, &share.of_window, &share.denominator);
        if !share_keys.insert(key) {
            return Err(DataError::new(base, "同一分子和分母的占比重复"));
        }
    }
    Ok(())
}

struct PlayedDates {
    first: Option<NaiveDate>,
    last: Option<NaiveDate>,
}

impl PlayedDates {
    fn outside(&self, span: &Span, report_zone: Tz) -> bool {
        span.zone == report_zone && (
            self.first.is_some_and(|day| span.until <= day)
                || self.last.is_some_and(|day| span.from > day)
        )
    }
}

fn check_play(
    game: &Game,
    windows: &Windows<'_>,
    report_zone: Tz,
    complete: &HashSet<&str>,
    path: &str,
) -> Result<PlayedDates, DataError> {
    let first = game.first_played_on.as_deref()
        .map(|d| date(d, &format!("{path}/firstPlayedOn"))).transpose()?;
    let last = game.last_played_on.as_deref()
        .map(|d| date(d, &format!("{path}/lastPlayedOn"))).transpose()?;
    if first.zip(last).is_some_and(|(a, b)| a > b) {
        return Err(DataError::new(format!("{path}/lastPlayedOn"), "末次游玩早于首次游玩"));
    }
    let dates = PlayedDates { first, last };

    // 同一游戏的日期和秒数可以分行提供，且不依赖输入顺序。
    let mut timed = HashSet::new();
    for (i, play) in game.play.iter().flatten().enumerate() {
        if play.seconds.is_some() && !timed.insert(play.window.as_str()) {
            return Err(DataError::new(format!("{path}/play/{i}/seconds"), "同窗时长重复"));
        }
    }
    for (i, play) in game.play.iter().flatten().enumerate() {
        let base = format!("{path}/play/{i}");
        let span = resolve(windows, &play.window, &format!("{base}/window"))?;
        if play.seconds.is_some_and(|n| n > 0) && dates.outside(span, report_zone) {
            return Err(DataError::new(format!("{base}/seconds"), "正时长完全越出已确认的首末日期"));
        }
        for (j, text) in play.active_dates.iter().flatten().enumerate() {
            let field = format!("{base}/activeDates/{j}");
            let day = date(text, &field)?;
            if !span.contains(day) {
                return Err(DataError::new(field, "游玩日期越出来源窗口"));
            }
            if span.zone == report_zone
                && (first.is_some_and(|d| day < d) || last.is_some_and(|d| day > d))
            {
                return Err(DataError::new(field, "游玩日期越出已确认的首末日期"));
            }
            if complete.contains(play.window.as_str()) && !timed.contains(play.window.as_str()) {
                return Err(DataError::new(format!("{base}/seconds"), "已声明完整覆盖但缺少该作时长"));
            }
        }
    }
    Ok(dates)
}

// 明确的零解锁只在本游戏、本时区声明的日历范围内有效。合并相邻范围后，
// 可以判断未知时刻的事件是否仍有可能出现在某个没有被排除的日期。
#[derive(Default)]
struct EmptyUnlocks(HashMap<Tz, Vec<(NaiveDate, NaiveDate)>>);

impl EmptyUnlocks {
    fn combine(&mut self) {
        for days in self.0.values_mut() {
            days.sort_unstable();
            for (from, until) in std::mem::take(days) {
                if let Some((_, end)) = days.last_mut() && *end >= from {
                    *end = (*end).max(until);
                } else {
                    days.push((from, until));
                }
            }
        }
    }

    fn covers(&self, span: &Span) -> bool {
        self.0.get(&span.zone).is_some_and(|days| {
            let start = days.partition_point(|(_, end)| *end <= span.from);
            days.get(start).is_some_and(|&(a, b)| a <= span.from && span.until <= b)
        })
    }

    fn excludes(&self, at: &DateTime<chrono::FixedOffset>) -> bool {
        self.0.iter().any(|(zone, days)| {
            let day = at.with_timezone(zone).date_naive();
            let start = days.partition_point(|(_, end)| *end <= day);
            days.get(start).is_some_and(|&(a, _)| a <= day)
        })
    }
}

fn check_unlocks(game: &Game, windows: &Windows<'_>, path: &str) -> Result<(), DataError> {
    let Some(batches) = &game.unlocks else { return Ok(()) };
    let mut empty_batches = BTreeMap::new();
    let mut zero = EmptyUnlocks::default();
    for (i, batch) in batches.iter().enumerate() {
        let base = format!("{path}/unlocks/{i}");
        let span = resolve(windows, &batch.window, &format!("{base}/window"))?;
        if span.coverage == Coverage::Complete
            && let Some(empty) = empty_batches.insert(&batch.window, batch.events.is_empty())
            && empty != batch.events.is_empty()
        {
            return Err(DataError::new(
                format!("{base}/events"),
                "同一完整窗口不能同时声明零解锁和已解锁事件",
            ));
        }
        if span.coverage == Coverage::Complete && batch.events.is_empty() {
            zero.0.entry(span.zone).or_default().push((span.from, span.until));
        }
    }
    zero.combine();
    let mut event_ids = HashSet::new();
    for (i, batch) in batches.iter().enumerate() {
        let base = format!("{path}/unlocks/{i}");
        let span = &windows[batch.window.as_str()];
        for (j, event) in batch.events.iter().enumerate() {
            let field = format!("{base}/events/{j}");
            if !event_ids.insert(&event.id) {
                return Err(DataError::new(format!("{field}/id"), "游戏内解锁事件重复"));
            }
            if let Some(text) = &event.at {
                // 先按原始窗口时区核对来源。报告归月使用原始 UTC 时刻和 reportZone。
                let at = DateTime::parse_from_rfc3339(text)
                    .map_err(|_| DataError::new(format!("{field}/at"), "无效解锁时间"))?;
                if !span.contains(at.with_timezone(&span.zone).date_naive()) {
                    return Err(DataError::new(format!("{field}/at"), "解锁时刻越出来源窗口"));
                }
                if zero.excludes(&at) {
                    return Err(DataError::new(format!("{field}/at"), "解锁时刻落在明确零解锁的范围内"));
                }
            } else if zero.covers(span) {
                return Err(DataError::new(field, "事件的全部可能日期都已明确为零解锁"));
            }
        }
    }
    Ok(())
}
