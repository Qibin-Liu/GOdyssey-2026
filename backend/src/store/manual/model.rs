use chrono::{Datelike, NaiveDate};
use serde::{Deserialize, Deserializer, Serialize};

use super::Result;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Precision {
    Day,
    Month,
    Lifetime,
}

// 可选字段只能省略。显式 null、浮点分钟以及未知参数都不能静默通过。
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> std::result::Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub title: String,
    pub device: String,
    pub source: String,
    // 该键始终必传。自定义反序列化且不设 default，防止 Serde 将缺键视作 None。
    // Some 仍序列化为原位置的整数，旧记录、确认与请求摘要无需重算。
    #[serde(deserialize_with = "Option::deserialize")]
    pub minutes: Option<u64>,
    pub precision: Precision,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub days: Option<u8>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub work_id: Option<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Decision {
    Independent,
    Covered,
    Reference,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Confirmation {
    pub token: String,
    pub decision: Decision,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Create,
    Update,
    Delete,
    Undo,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManualRequest {
    pub action: Action,
    pub request_id: String,
    pub expected_version: String,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub entry: Option<Input>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, deserialize_with = "present", skip_serializing_if = "Option::is_none")]
    pub confirm: Option<Confirmation>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Conflict {
    PossibleDuplicate { entry_id: String },
    SamePeriod { entry_id: String },
    DayMonth { entry_id: String },
    Lifetime { entry_id: String },
    Platform { source_id: String, game_id: String },
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Counting {
    Include,
    Reference,
    Review,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    #[serde(flatten)]
    pub input: Input,
    pub counting: Counting,
    pub include_lifetime: bool,
    pub conflicts: Vec<Conflict>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformGame {
    pub source_id: String,
    pub game_id: String,
    pub platform: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub id: String,
    pub title: String,
    pub platform_games: Vec<PlatformGame>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualList {
    pub version: String,
    pub can_undo: bool,
    pub entries: Vec<Entry>,
    pub works: Vec<Work>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum ManualError {
    TransferPending,
    TransferExists,
    TransferTooLarge,
    TransferDamaged,
    ProfileExists,
    InvalidInput { field: &'static str },
    Unbound,
    Unavailable,
    Forbidden,
    VersionConflict,
    RequestConflict,
    NotFound,
    NothingToUndo,
    Overlap { token: String, choices: Vec<Decision>, conflicts: Vec<Conflict> },
}

impl ManualError {
    pub fn invalid(field: &'static str) -> Self {
        Self::InvalidInput { field }
    }
}

impl std::fmt::Display for ManualError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // 不向日志复制表单值、冲突详情或数据库错误。
        match self {
            Self::Overlap { .. } => f.write_str("手填记录需要核对"),
            other => write!(f, "{other:?}"),
        }
    }
}

impl std::error::Error for ManualError {}

fn validate_text(value: &str, field: &'static str, max: usize) -> Result<()> {
    if value.chars().count() > max || value.chars().any(|c| {
        c.is_control() && !(field == "note" && matches!(c, '\n' | '\r' | '\t'))
    }) {
        return Err(ManualError::invalid(field));
    }
    Ok(())
}

pub(super) fn valid_key(s: &str) -> bool {
    (1..=96).contains(&s.len())
        && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

impl ManualRequest {
    /// 命令层可以在档案初始化之前拒绝越权或无效的表单。
    pub fn validate(&self) -> Result<()> {
        if !valid_key(&self.request_id) {
            return Err(ManualError::invalid("requestId"));
        }
        if !valid_key(&self.expected_version) {
            return Err(ManualError::invalid("expectedVersion"));
        }
        let edits_input = matches!(self.action, Action::Create | Action::Update);
        if self.entry.is_some() != edits_input {
            return Err(ManualError::invalid("entry"));
        }
        if self.id.is_some() != matches!(self.action, Action::Update | Action::Delete)
            || self.id.as_ref().is_some_and(|id| !valid_key(id))
        {
            return Err(ManualError::invalid("id"));
        }
        if self.confirm.as_ref().is_some_and(|c| !edits_input || !valid_key(&c.token)) {
            return Err(ManualError::invalid("confirm"));
        }
        if let Some(input) = &self.entry {
            input.validate()?;
        }
        Ok(())
    }
}

impl Input {
    pub(super) fn validate(&self) -> Result<()> {
        for (value, field, max) in [
            (&self.title, "title", 200),
            (&self.device, "device", 80),
            (&self.source, "source", 80),
        ] {
            validate_text(value, field, max)?;
            if value.trim().is_empty() {
                return Err(ManualError::invalid(field));
            }
        }
        for (value, field, max) in [(&self.status, "status", 80), (&self.note, "note", 2000)] {
            if let Some(text) = value {
                validate_text(text, field, max)?;
            }
        }
        if self.work_id.as_deref().is_some_and(|id| !valid_key(id)) {
            return Err(ManualError::invalid("workId"));
        }
        // 传给页面后，即便换算成秒也保持 Number 的安全整数精度。
        if self.minutes.is_some_and(|n| n > 9_007_199_254_740_991 / 60)
            || (self.precision == Precision::Lifetime && self.minutes.is_none())
        {
            return Err(ManualError::invalid("minutes"));
        }
        if self.precision != Precision::Month && self.days.is_some() {
            return Err(ManualError::invalid("days"));
        }
        if self.precision == Precision::Lifetime {
            return if self.date.is_none() { Ok(()) } else { Err(ManualError::invalid("date")) };
        }
        let text = self.date.as_deref().ok_or(ManualError::invalid("date"))?;
        let width = if self.precision == Precision::Month { 7 } else { 10 };
        if text.len() != width || !text.is_ascii() {
            return Err(ManualError::invalid("date"));
        }
        let full = if self.precision == Precision::Month {
            format!("{text}-01")
        } else {
            text.to_owned()
        };
        let date = NaiveDate::parse_from_str(&full, "%Y-%m-%d")
            .map_err(|_| ManualError::invalid("date"))?;
        if date.year() < 1 || date.to_string() != full {
            return Err(ManualError::invalid("date"));
        }
        if let Some(days) = self.days
            && ((days == 0 && self.minutes != Some(0)) || (days > 0 && date.with_day(days.into()).is_none()))
        {
            return Err(ManualError::invalid("days"));
        }
        Ok(())
    }

    pub(super) fn normalize(&mut self) {
        for value in [&mut self.title, &mut self.device, &mut self.source] {
            *value = value.trim().to_owned();
        }
        for optional in [&mut self.status, &mut self.note] {
            if optional.as_deref().is_some_and(|text| text.trim().is_empty()) {
                *optional = None;
            }
        }
    }
}
