//! 回执按同一来源的提交前后两版计算。保留有变化的示例，避免把整个来源总量标成新增。
use super::Library;
use godyssey_core::{Game, Source, store::platform::PlatformPreview};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Change {
    title: String,
    added: bool,
    month: Option<String>,
    before_seconds: Option<u64>,
    after_seconds: Option<u64>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct ImportReceipt {
    platform: String,
    channel_label: String,
    new_games: usize,
    updated_games: usize,
    added_periods: usize,
    updated_periods: usize,
    added_unlocks: usize,
    updated_unlocks: usize,
    added_shares: usize,
    added_entries: usize,
    changed_cards: Option<usize>,
    overlap_hints: usize,
    changes: Vec<Change>,
}

fn source<'a>(library: &'a Library, id: &str) -> Option<&'a Source> {
    library
        .snapshot
        .as_ref()?
        .view()
        .sources
        .iter()
        .find(|s| s.id == id)
}

impl ImportReceipt {
    fn record_game(&mut self, current: &Game, previous: Option<&Game>) {
        let periods: HashMap<_, _> = previous
            .and_then(|g| g.play.as_ref())
            .into_iter()
            .flatten()
            .map(|p| (&p.window, p))
            .collect();
        for play in current.play.iter().flatten() {
            match periods.get(&play.window) {
                Some(p) if *p == play => {}
                Some(_) => self.updated_periods += 1,
                None => self.added_periods += 1,
            }
        }
        let events: HashMap<_, _> = previous
            .and_then(|g| g.unlocks.as_ref())
            .into_iter()
            .flatten()
            .flat_map(|b| b.events.iter().map(|event| (&event.id, (&b.window, event))))
            .collect();
        for batch in current.unlocks.iter().flatten() {
            for event in &batch.events {
                match events.get(&event.id) {
                    Some(pair) if *pair == (&batch.window, event) => {}
                    Some(_) => self.updated_unlocks += 1,
                    None => self.added_unlocks += 1,
                }
            }
        }
    }

    pub(super) fn compare(before: &Library, after: &Library, preview: &PlatformPreview) -> Self {
        let mut receipt = Self {
            platform: preview.platform.clone(),
            channel_label: preview.channel_label.clone(),
            new_games: preview.summary.new_games,
            updated_games: preview.summary.updated_games,
            overlap_hints: preview.summary.manual_overlaps,
            ..Self::default()
        };
        if let Some(replay) = &preview.replay {
            for row in replay.rows.iter().filter(|r| r.status == "new") {
                receipt.added_entries += 1;
                if receipt.changes.len() < 40
                    && let Some(title) = &row.title
                {
                    receipt.changes.push(Change {
                        title: title.clone(),
                        month: Some(row.card.month.clone()),
                        added: true,
                        before_seconds: None,
                        after_seconds: None,
                    });
                }
            }
            return receipt;
        }
        let id = &preview.source_id;
        let old = source(before, id);
        let Some(live) = source(after, id) else {
            return receipt;
        };
        receipt.added_shares = live
            .time_shares
            .as_ref()
            .map_or(0, Vec::len)
            .saturating_sub(old.and_then(|s| s.time_shares.as_ref()).map_or(0, Vec::len));
        let previous: HashMap<_, _> = old
            .into_iter()
            .flat_map(|s| &s.games)
            .map(|g| (&g.id, g))
            .collect();
        let changes: HashMap<_, _> = preview
            .games
            .iter()
            .filter(|g| g.is_new || g.is_updated)
            .map(|g| (&g.id, g))
            .collect();
        for game in &live.games {
            let prior = previous.get(&game.id).copied();
            if prior != Some(game) {
                receipt.record_game(game, prior);
            }
            if let Some(row) = changes.get(&game.id)
                && receipt.changes.len() < 40
            {
                receipt.changes.push(Change {
                    title: game.title.clone(),
                    added: row.is_new,
                    month: None,
                    before_seconds: prior.and_then(|g| g.lifetime_seconds),
                    after_seconds: game.lifetime_seconds,
                });
            }
        }
        if !before.psn_cards_unavailable
            && !after.psn_cards_unavailable
            && !before.switch_cards_unavailable
            && !after.switch_cards_unavailable
        {
            let psn = after
                .psn_cards
                .iter()
                .filter(|card| {
                    card.source_id == *id
                        && !before
                            .psn_cards
                            .iter()
                            .any(|old| old.source_id == *id && old.card == card.card)
                })
                .count();
            let switch = after
                .switch_cards
                .iter()
                .filter(|card| {
                    card.source_id == *id
                        && !before
                            .switch_cards
                            .iter()
                            .any(|old| old.source_id == *id && old.card == card.card)
                })
                .count();
            receipt.changed_cards = Some(psn + switch);
        }
        receipt
    }
}
