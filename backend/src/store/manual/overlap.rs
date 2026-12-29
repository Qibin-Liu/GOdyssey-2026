//! 每次投影都与当前确认版比对。标题相近仅提示核对，作品合并只认用户选择的 ID。
use std::collections::{BTreeMap, BTreeSet};

use super::{
    Confirmation, Conflict, Counting, Decision, Entry, Input, Ledger, ManualError, ManualList,
    PlatformGame, Precision, Record, Result, Work, digest,
};
use crate::{CheckedV2, Game, ReadView, Source, Window};

pub(super) fn normalized(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn same_time(a: &Input, b: &Input) -> bool {
    match (&a.date, &b.date) {
        (Some(a), Some(b)) => a.starts_with(b) || b.starts_with(a),
        _ => true,
    }
}

fn intersects(input: &Input, window: &Window) -> bool {
    match (input.precision, input.date.as_deref()) {
        (Precision::Day, Some(day)) => window.from.as_str() <= day && day < window.until.as_str(),
        (Precision::Month, Some(month)) => {
            window.from.get(..7).is_some_and(|start| start <= month)
                && format!("{month}-01") < window.until
        }
        _ => true,
    }
}

fn on_day(input: &Input, day: &str) -> bool {
    input.date.as_ref().is_none_or(|date| day.starts_with(date))
}

// 备注、完成状态不构成游玩证据。仅修改它们不应使历史确认失效。
fn facts(record: &Record) -> Result<String> {
    let i = &record.input;
    digest((
        &record.id, &i.work_id, normalized(&i.title), normalized(&i.source), normalized(&i.device),
        i.precision, &i.date, i.minutes, i.days,
    ))
}

pub(super) fn anchor(platform: &str, source: &str, game: &str) -> Result<String> {
    digest(("game", platform, source, game))
}

fn platform_work(source: &Source, game: &Game) -> Result<String> {
    let key = match &game.work_id {
        Some(id) => digest(("linked", id))?,
        None => anchor(&source.platform, &source.id, &game.id)?,
    };
    Ok(format!("p-{key}"))
}

impl Ledger {
    /// 只更新内存投影。游戏改名或后来有了跨来源作品 ID 时，仍能追到原先关联的游戏。
    pub(super) fn resolve_links(&mut self, platform: Option<&CheckedV2>) -> Result<()> {
        let Some(platform) = platform else { return Ok(()) };
        let mut linked = BTreeMap::new();
        let prior = self.undo.iter_mut().filter_map(|u| u.before.as_mut());
        for record in self.entries.values_mut().chain(prior) {
            if let Some(key) = &record.platform_anchor {
                linked.entry(key).or_insert_with(Vec::new).push(&mut record.input.work_id);
            }
        }
        if linked.is_empty() {
            return Ok(());
        }
        for source in &platform.view().sources {
            for game in &source.games {
                let key = anchor(&source.platform, &source.id, &game.id)?;
                if let Some(ids) = linked.remove(&key) {
                    let work = platform_work(source, game)?;
                    for id in ids {
                        *id = Some(work.clone());
                    }
                    if linked.is_empty() {
                        return Ok(());
                    }
                }
            }
        }
        Ok(())
    }
}

struct Platform<'a> {
    source: &'a Source,
    game: &'a Game,
    view: &'a ReadView,
}

// 只比较与本次补录相交的证据。快照重发、成就、标签和游标变化不制造新冲突。
impl Platform<'_> {
    fn evidence(&self, input: &Input) -> Result<Option<String>> {
        let game = self.game;
        let mut evidence = BTreeSet::new();
        if input.minutes.is_some() && let Some(seconds) = game.lifetime_seconds.filter(|&s| s > 0) {
            evidence.insert(digest(("lifetime", seconds))?);
        }
        for day in [&game.first_played_on, &game.last_played_on].into_iter().flatten() {
            if on_day(input, day) {
                evidence.insert(digest(("day", day))?);
            }
        }
        for play in game.play.iter().flatten() {
            let window = &self.view.windows[&play.window];
            if !intersects(input, window) {
                continue;
            }
            if let Some(seconds) = play.seconds.filter(|&s| s > 0) {
                evidence.insert(digest(("duration", &window.from, &window.until, &window.zone, seconds))?);
            }
            for day in play.active_dates.iter().flatten() {
                if on_day(input, day) {
                    evidence.insert(digest(("date", day, &window.zone))?);
                }
            }
        }
        for share in self.source.time_shares.iter().flatten() {
            if share.game_id.as_ref() != Some(&game.id) || share.fraction <= 0.0 {
                continue;
            }
            let window = &self.view.windows[&share.window];
            if intersects(input, window) {
                evidence.insert(digest(("share", window, share))?);
            }
        }
        if evidence.is_empty() {
            Ok(None)
        } else {
            Ok(Some(digest((&self.source.id, &self.source.platform, &game.id, evidence))?))
        }
    }
}

// 同一作品多年按日记录时，日、月只需与当月及累计比对。平台的窗口可以跨月，
// 所以平台候选始终保留，下一步再按实际窗口逐个检查。
#[derive(Default)]
struct Periods<K> {
    unbounded: Vec<K>,
    months: BTreeMap<String, Vec<K>>,
}

#[derive(Default)]
struct Index<K> {
    titles: BTreeMap<String, Periods<K>>,
    works: BTreeMap<String, Periods<K>>,
}

impl<K: Ord + Copy + Default> Index<K> {
    fn insert(&mut self, title: &str, work: &str, date: Option<&str>, key: K) {
        for periods in [
            self.titles.entry(normalized(title)).or_default(),
            self.works.entry(work.to_string()).or_default(),
        ] {
            if let Some(month) = date.and_then(|s| s.get(..7)) {
                periods.months.entry(month.to_owned()).or_default().push(key);
            } else {
                periods.unbounded.push(key);
            }
        }
    }

    fn matching(&self, record: &Record) -> BTreeSet<K> {
        let by_title = self.titles.get(&normalized(&record.input.title));
        let by_id = record.input.work_id.as_deref().and_then(|id| self.works.get(id));
        let month = record.input.date.as_deref().and_then(|s| s.get(..7));
        let mut result = BTreeSet::new();
        for periods in by_title.into_iter().chain(by_id) {
            result.extend(&periods.unbounded);
            if let Some(month) = month {
                if let Some(items) = periods.months.get(month) {
                    result.extend(items);
                }
            } else {
                result.extend(periods.months.values().flatten());
            }
        }
        result
    }
}

pub(super) struct Catalog<'a> {
    state: &'a Ledger,
    works: BTreeMap<String, Work>,
    manual: Index<i64>,
    platforms: Vec<Platform<'a>>,
    games: Index<usize>,
}

impl<'a> Catalog<'a> {
    pub fn new(state: &'a Ledger, platform: Option<&'a CheckedV2>) -> Result<Self> {
        let mut works = BTreeMap::new();
        let mut platforms = Vec::new();
        let mut games = Index::default();
        if let Some(snapshot) = platform {
            let view = snapshot.view();
            for source in &view.sources {
                for game in &source.games {
                    let id = platform_work(source, game)?;
                    games.insert(&game.title, &id, None, platforms.len());
                    platforms.push(Platform { source, game, view });
                    works.entry(id.clone()).or_insert_with(|| Work {
                        id, title: game.title.clone(), platform_games: Vec::new(),
                    }).platform_games.push(PlatformGame {
                        source_id: source.id.clone(), game_id: game.id.clone(),
                        platform: source.platform.clone(),
                    });
                }
            }
        }
        let mut manual = Index::default();
        for (&position, record) in &state.entries {
            let id = record.input.work_id.as_ref().ok_or(ManualError::Unavailable)?;
            manual.insert(&record.input.title, id, record.input.date.as_deref(), position);
            works.entry(id.clone()).or_insert_with(|| Work {
                id: id.clone(), title: record.input.title.clone(), platform_games: Vec::new(),
            });
        }
        Ok(Self { state, works, manual, platforms, games })
    }

    pub fn contains(&self, work: &str) -> bool {
        self.works.contains_key(work)
    }

    fn conflicts(&self, record: &Record) -> Result<Vec<Match>> {
        let mut matches = vec![];
        let input = &record.input;
        let own = digest((record.facts_revision, facts(record)?))?;
        for position in self.manual.matching(record) {
            let other = &self.state.entries[&position];
            if other.id == record.id || other.reference || !same_time(input, &other.input) {
                continue;
            }
            let linked = input.work_id == other.input.work_id;
            let same_source = normalized(&input.source) == normalized(&other.input.source);
            let lifetime = input.precision == Precision::Lifetime;
            let other_lifetime = other.input.precision == Precision::Lifetime;
            // 仅足迹没有可与生涯总量比较的数值。日/月之间仍核对重复和相交，
            // 同名未关联的候选仍提示，后续补上分钟时按新证据重算。
            if linked && (lifetime || other_lifetime)
                && (input.minutes.is_none() || other.input.minutes.is_none())
            {
                continue;
            }
            let entry_id = other.id.clone();
            let conflict = if !linked {
                Conflict::PossibleDuplicate { entry_id }
            } else if lifetime || other_lifetime {
                Conflict::Lifetime { entry_id }
            } else if input.precision != other.input.precision {
                Conflict::DayMonth { entry_id }
            } else {
                Conflict::SamePeriod { entry_id }
            };
            let rule = if linked && same_source && (lifetime || other_lifetime) {
                if lifetime && other_lifetime { Rule::ReferenceOnly } else { Rule::Covered }
            } else {
                Rule::Independent
            };
            let other_facts = digest((other.facts_revision, facts(other)?))?;
            let mut pair = [&own, &other_facts];
            pair.sort();
            let key = digest(("manual", pair))?;
            let approved_by_other = other.approvals.get(&key).copied();
            matches.push(Match { key, conflict, rule, approved_by_other });
        }
        for index in self.games.matching(record) {
            let platform = &self.platforms[index];
            if let Some(evidence) = platform.evidence(input)? {
                matches.push(Match {
                    key: digest(("platform", &own, evidence))?,
                    conflict: Conflict::Platform {
                        source_id: platform.source.id.clone(), game_id: platform.game.id.clone(),
                    },
                    rule: Rule::Independent,
                    approved_by_other: None,
                });
            }
        }
        Ok(matches)
    }

    fn fits_lifetime(&self, record: &Record) -> bool {
        let mut total = None;
        let mut details = 0u128;
        let source = normalized(&record.input.source);
        // 累计能否覆盖明细必须看这个来源的所有月份。
        let others = self.state.entries.values().filter(|other| {
            !other.reference && other.id != record.id && other.input.work_id == record.input.work_id
                && normalized(&other.input.source) == source
        });
        for item in std::iter::once(record).chain(others) {
            let Some(minutes) = item.input.minutes else { continue };
            if item.input.precision == Precision::Lifetime {
                if total.replace(minutes).is_some() {
                    return false;
                }
            } else {
                details += minutes as u128;
            }
        }
        total.is_some_and(|minutes| details <= minutes as u128)
    }

    pub fn confirm(
        &self, record: &mut Record, previous: Option<&Record>, challenge: &str,
        confirmation: Option<Confirmation>,
    ) -> Result<()> {
        if let Some(old) = previous {
            if old.input.work_id == record.input.work_id {
                record.platform_anchor = old.platform_anchor.clone();
            }
            if !old.reference && facts(old)? == facts(record)? {
                record.facts_revision = old.facts_revision;
            }
        }
        if record.platform_anchor.is_none()
            && let Some(work) = record.input.work_id.as_ref().and_then(|id| self.works.get(id))
            && let Some(game) = work.platform_games.iter()
                .min_by_key(|game| (&game.source_id, &game.game_id))
        {
            record.platform_anchor = Some(anchor(&game.platform, &game.source_id, &game.game_id)?);
        }
        let matches = self.conflicts(record)?;
        let mut pending = vec![];
        for m in matches {
            let prior = previous.and_then(|p| p.approvals.get(&m.key)).copied();
            if let Some(decision) = prior {
                record.approvals.insert(m.key, decision);
            } else if m.approved_by_other.is_none() {
                pending.push(m);
            }
        }
        if pending.is_empty() {
            if confirmation.is_some() {
                return Err(ManualError::invalid("confirm"));
            }
            if let Some(old) = previous
                && old.reference && facts(old)? == facts(record)?
            {
                record.reference = true;
            }
            return Ok(());
        }
        let needs = |rule| pending.iter().any(|m| m.rule == rule);
        let blocked = needs(Rule::ReferenceOnly)
            || (needs(Rule::Covered) && !self.fits_lifetime(record));
        let first = if blocked {
            Rule::ReferenceOnly
        } else if needs(Rule::Independent) {
            Rule::Independent
        } else {
            Rule::Covered
        };
        let mixed = first == Rule::Independent && needs(Rule::Covered);
        let keys: Vec<_> = pending.iter().map(|m| &m.key).collect();
        let token = digest((challenge, &keys, "first"))?;
        // 两种含义不同的决定分步询问。第二张令牌绑定完整请求与两组证据，
        // 不需要持久化半成品，任一步取消都不产生记录或回执。
        let second = mixed.then(|| digest((challenge, &keys, "confirmed-independent"))).transpose()?;
        let prompt = |rule: Rule, token| ManualError::Overlap {
            token, choices: rule.choices(),
            conflicts: pending.iter().filter(|m| rule == Rule::ReferenceOnly || m.rule == rule)
                .map(|m| m.conflict.clone()).collect(),
        };
        let Some(answer) = confirmation else {
            return Err(prompt(first, token));
        };
        let stage = if answer.token == token {
            first
        } else if second.as_ref() == Some(&answer.token) {
            Rule::Covered
        } else {
            return Err(prompt(first, token));
        };
        if !stage.choices().contains(&answer.decision) {
            return Err(ManualError::invalid("confirm"));
        }
        if answer.decision == Decision::Reference {
            record.reference = true;
            record.approvals.clear();
        } else if stage == Rule::Independent && let Some(next) = second {
            return Err(prompt(Rule::Covered, next));
        } else {
            for m in pending {
                let decision = if m.rule == Rule::Covered { Decision::Covered } else { Decision::Independent };
                record.approvals.insert(m.key, decision);
            }
        }
        Ok(())
    }

    pub fn project(self, version: String) -> Result<ManualList> {
        let mut entries = Vec::with_capacity(self.state.entries.len());
        let mut covered_by = Vec::new();
        let mut included_totals = BTreeSet::new();
        for record in self.state.entries.values() {
            let mut conflicts = Vec::new();
            if !record.reference {
                for m in self.conflicts(record)? {
                    let prior = record.approvals.get(&m.key).copied().or(m.approved_by_other);
                    match prior {
                        Some(Decision::Independent) if m.rule == Rule::Independent => {}
                        Some(Decision::Covered) if m.rule == Rule::Covered => {
                            if record.input.precision != Precision::Lifetime
                                && let Conflict::Lifetime { entry_id } = m.conflict
                            {
                                covered_by.push((entries.len(), entry_id));
                            }
                        }
                        _ => conflicts.push(m.conflict),
                    }
                }
            }
            let counting = if record.reference {
                Counting::Reference
            } else if conflicts.is_empty() {
                Counting::Include
            } else {
                Counting::Review
            };
            if counting == Counting::Include && record.input.precision == Precision::Lifetime {
                included_totals.insert(record.id.as_str());
            }
            entries.push(Entry {
                id: record.id.clone(), input: record.input.clone(), counting,
                include_lifetime: counting == Counting::Include, conflicts,
            });
        }
        // 累计本身待核对时不能压掉未受影响的明细。确认恢复后再按累计去重。
        for (index, total) in covered_by {
            if included_totals.contains(total.as_str()) {
                entries[index].include_lifetime = false;
            }
        }
        Ok(ManualList {
            version, can_undo: self.state.undo.is_some(), entries,
            works: self.works.into_values().collect(),
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Rule {
    Independent,
    Covered,
    ReferenceOnly,
}

impl Rule {
    fn choices(self) -> Vec<Decision> {
        match self {
            Self::Independent => vec![Decision::Independent, Decision::Reference],
            Self::Covered => vec![Decision::Covered, Decision::Reference],
            Self::ReferenceOnly => vec![Decision::Reference],
        }
    }
}

struct Match {
    key: String,
    conflict: Conflict,
    rule: Rule,
    approved_by_other: Option<Decision>,
}
