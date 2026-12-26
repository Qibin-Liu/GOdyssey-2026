//! 本机侧卡和各平台事实共用一个来源事务。只有已确认的个人档案可以读取私有游标。
//! 载荷类型、来源槽位与预览摘要都需匹配。旧 PSN 格式、字段排列及摘要规则保持不变。

use std::collections::BTreeMap;

use chrono::{DateTime, SecondsFormat, Utc};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize, de::DeserializeOwned};

use super::{PlatformError, ProfileStore, StoreError, hex_sha256, slot_source_id};
use crate::store::integrity;
use crate::{CheckedV2, Mode, ReadView, Source, build_v2};

const MAX_BYTES: usize = 256 * 1024;

#[derive(Clone, Copy)]
pub(super) enum CardKind {
    Psn,
    Switch,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Archive<T> {
    format: String,
    source_id: String,
    cards: Vec<T>,
}

#[derive(Clone)]
pub(super) struct CardChange {
    kind: CardKind,
    source_id: String,
    pub(super) changed: bool,
    pub(super) baseline_digest: String,
    pub(super) candidate_digest: String,
    pub(super) cursor: Vec<u8>,
    pub(super) notes: Vec<String>,
}

impl CardKind {
    fn platform(self) -> &'static str {
        match self {
            Self::Psn => "psn",
            Self::Switch => "nintendo",
        }
    }

    fn format(self) -> &'static str {
        match self {
            Self::Psn => "godyssey.psn.wrap-up.v1",
            Self::Switch => "godyssey.nintendo.display-playtime.v1",
        }
    }

    fn digest(self, source_id: &str, bytes: &[u8]) -> String {
        hex_sha256(&[self.format().as_bytes(), source_id.as_bytes(), bytes])
    }

    pub(super) fn encode<T: Serialize>(
        self, source_id: &str, cards: Vec<T>,
    ) -> Result<Vec<u8>, PlatformError> {
        let data = Archive { format: self.format().into(), source_id: source_id.into(), cards };
        let bytes = serde_json::to_vec(&data).map_err(|_| PlatformError::Unavailable)?;
        if bytes.len() > MAX_BYTES {
            return Err(PlatformError::invalid(match self {
                Self::Psn => "annualLimit",
                Self::Switch => "switchNoteLimit",
            }));
        }
        Ok(bytes)
    }

    pub(super) fn decode<T: DeserializeOwned>(
        self, source_id: &str, bytes: &[u8],
    ) -> Result<Vec<T>, PlatformError> {
        if bytes.is_empty() {
            return Ok(Vec::new());
        }
        if bytes.len() > MAX_BYTES {
            return Err(PlatformError::Unavailable);
        }
        let data: Archive<T> =
            serde_json::from_slice(bytes).map_err(|_| PlatformError::Unavailable)?;
        if data.format != self.format() || data.source_id != source_id || data.cards.is_empty() {
            return Err(PlatformError::Unavailable);
        }
        Ok(data.cards)
    }

    pub(super) fn published_cursor(
        self, profile: &ProfileStore, source_id: &str,
    ) -> Result<Vec<u8>, PlatformError> {
        let valid = source_id.rsplit_once('-')
            .and_then(|(_, s)| s.parse::<u16>().ok())
            .and_then(|slot| slot_source_id(self.platform(), Some(slot)).ok())
            .is_some_and(|canonical| canonical == source_id);
        if !valid {
            return Err(PlatformError::invalid("sourceId"));
        }
        if profile.mode != Mode::Personal {
            return Err(PlatformError::Forbidden);
        }
        // 中断发布后，旧快照不能搭配较新的未发布卡片。
        let versions = profile.revisions()?;
        if versions.committed != versions.published {
            return Err(PlatformError::Unavailable);
        }
        let cursor = profile.cursor(source_id)?.unwrap_or_default();
        if !cursor.is_empty() {
            // cursor() 已校验同步内容。发布序号则由另一份校验值保护。
            integrity::verify_publication(&profile.db)?;
        }
        Ok(cursor)
    }

    pub(super) fn change(
        self,
        source_id: &str,
        previous: Vec<u8>,
        replacement: Option<Vec<u8>>,
        notes: Vec<String>,
    ) -> CardChange {
        let baseline_digest = self.digest(source_id, &previous);
        // 仅补录游戏的 Accept 也必须原样带回游标，否则 SQL 更新会将其清空。
        let cursor = replacement.unwrap_or(previous);
        let candidate_digest = self.digest(source_id, &cursor);
        CardChange {
            kind: self,
            source_id: source_id.to_owned(),
            changed: candidate_digest != baseline_digest,
            baseline_digest,
            candidate_digest,
            cursor,
            notes,
        }
    }
}

impl CardChange {
    pub(super) fn verify(&self, profile: &ProfileStore, source_id: &str) -> Result<(), PlatformError> {
        if self.source_id != source_id
            || self.candidate_digest != self.kind.digest(source_id, &self.cursor)
        {
            return Err(PlatformError::StalePreview);
        }
        let previous = self.kind.published_cursor(profile, source_id)?;
        if self.baseline_digest != self.kind.digest(source_id, &previous) {
            return Err(PlatformError::StalePreview);
        }
        Ok(())
    }

    // 只有侧卡变化时，保留既有作品。新来源没有作品、游玩窗口或解锁。
    pub(super) fn empty_patch(
        &self, now: DateTime<Utc>, zone: Tz,
    ) -> Result<CheckedV2, PlatformError> {
        let view = ReadView {
            mode: Mode::Personal,
            report_zone: zone.name().to_owned(),
            windows: BTreeMap::new(),
            sources: vec![Source {
                id: self.source_id.clone(),
                platform: self.kind.platform().into(),
                state: "ok".into(),
                last_success_at: Some(now.to_rfc3339_opts(SecondsFormat::AutoSi, true)),
                complete_play_windows: None,
                time_shares: None,
                games: Vec::new(),
            }],
        };
        Ok(build_v2(&view, now).map_err(StoreError::from)?)
    }
}
