//! v2 的传输类型。可选字段原样保留，写出时不把缺失值替换成 null、空数组或零。

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Synthetic,
    Personal,
}

/// 调用方提供的同一版事实。快照版本和发布时间由发布入口写入。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadView {
    pub mode: Mode,
    pub report_zone: String,
    #[serde(deserialize_with = "unique_windows")]
    pub windows: BTreeMap<String, Window>,
    pub sources: Vec<Source>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct Window {
    pub origin: String,
    pub from: String,
    pub until: String,
    pub zone: String,
    pub grain: Grain,
    pub coverage: Coverage,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Grain {
    Day,
    Month,
    Year,
    Range,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Coverage {
    Complete,
    Partial,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub platform: String,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_success_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub complete_play_windows: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_shares: Option<Vec<TimeShare>>,
    pub games: Vec<Game>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub work_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tags: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_played_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_played_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lifetime_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play: Option<Vec<Play>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unlocks: Option<Vec<UnlockBatch>>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Play {
    pub window: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_dates: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeShare {
    pub window: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_id: Option<String>,
    pub of_window: String,
    pub denominator: String,
    pub fraction: f64,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct UnlockBatch {
    pub window: String,
    pub events: Vec<Event>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct Event {
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
}

// serde 对结构体字段自动查重，普通 Map 却会静默覆盖同名窗口。
fn unique_windows<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<BTreeMap<String, Window>, D::Error> {
    struct Windows;

    impl<'de> serde::de::Visitor<'de> for Windows {
        type Value = BTreeMap<String, Window>;

        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("时间窗对象")
        }

        fn visit_map<A: serde::de::MapAccess<'de>>(
            self,
            mut map: A,
        ) -> Result<Self::Value, A::Error> {
            let mut windows = BTreeMap::new();
            while let Some((key, value)) = map.next_entry()? {
                if windows.insert(key, value).is_some() {
                    return Err(serde::de::Error::custom("重复窗口键"));
                }
            }
            Ok(windows)
        }
    }
    deserializer.deserialize_map(Windows)
}
