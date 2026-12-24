//! 两种返回体的最小候选形状。未知的附带字段不保留，解码错误不包含原文。
use serde::{Deserialize, Deserializer};

use super::{Failure, Result};

// 本机单个内存回包的防误用上限，不代表平台的实际分页或返回上限。
const MAX_BYTES: usize = 8 * 1024 * 1024;

fn decode<T: for<'de> Deserialize<'de>>(bytes: &[u8]) -> Result<T> {
    if bytes.len() > MAX_BYTES {
        return Err(Failure::InvalidData);
    }
    serde_json::from_slice(bytes).map_err(|_| Failure::InvalidData)
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(super) enum Number {
    #[default]
    Missing,
    Invalid,
    Value(u64),
}

impl<'de> Deserialize<'de> for Number {
    fn deserialize<D: Deserializer<'de>>(de: D) -> std::result::Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(de)?;
        Ok(if value.is_null() {
            Self::Missing
        } else {
            value.as_u64().map_or(Self::Invalid, Self::Value)
        })
    }
}

#[derive(Deserialize)]
struct Owned {
    response: Catalogue,
}

#[derive(Deserialize)]
struct Catalogue {
    game_count: Option<usize>,
    games: Option<Vec<OwnedGame>>,
}

#[derive(Deserialize)]
pub(super) struct OwnedGame {
    pub appid: u32,
    pub name: Option<String>,
    #[serde(default)]
    pub playtime_forever: Number,
}

pub(super) fn catalogue(bytes: &[u8]) -> Result<Vec<OwnedGame>> {
    let Owned { response } = decode(bytes)?;
    let count = response.game_count.ok_or(Failure::Incomplete)?;
    let games = response.games.ok_or(Failure::Incomplete)?;
    if count != games.len() {
        return Err(Failure::Incomplete);
    }
    Ok(games)
}

#[derive(Deserialize)]
struct Stats {
    playerstats: Player,
}

#[derive(Deserialize)]
pub(super) struct Player {
    #[serde(rename = "steamID")]
    pub subject: Option<String>,
    // 不依赖回包一定有 AppID，若附带则必须与请求一致。
    pub appid: Option<u32>,
    pub success: Option<bool>,
    pub achievements: Option<Vec<Achievement>>,
}

#[derive(Deserialize)]
pub(super) struct Achievement {
    pub apiname: String,
    pub achieved: u8,
    #[serde(default)]
    pub unlocktime: Number,
}

pub(super) fn player(bytes: &[u8]) -> Result<Player> {
    let Stats { playerstats } = decode(bytes)?;
    Ok(playerstats)
}
