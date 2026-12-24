//! 有稳定批次标识、页序、页数且每款游戏只出现在一页时使用的本机拼装器。
//! 输入是已由调用方归一化的独立单来源 v2 字节，不是第三方原始响应。
//! 模块不登录、不联网、不打开文件，也不接触数据库。全部通过才返回可暂存的批次。

use std::collections::{BTreeSet, btree_map::Entry};

use super::{CompleteBatch, Failure, ReadRequest};
use crate::{Source, Wire, check_wire, validate_v2};

/// 由宿主按具体输入设上限，零预算不调用读取器。字节数含 v2、批次标识、令牌和末页声明。
#[derive(Clone, Copy)]
pub struct PageLimits {
    pub max_pages: usize,
    pub max_bytes: usize,
}

/// 旧的持久化进度只传给第一页，临时分页令牌只用于同一轮的下一次读取。
pub enum Position<'a> {
    First { cursor: Option<&'a [u8]> },
    After { token: &'a [u8] },
}

pub struct PageRequest<'a> {
    pub number: usize,
    pub position: Position<'a>,
    pub remaining_bytes: usize,
}

/// 批次标识和分页令牌仅在内存中比较。刻意不提供日志或序列化实现。
pub struct Page {
    pub number: usize,
    pub total_pages: usize,
    pub generation: Vec<u8>,
    pub body: Vec<u8>,
    pub end: PageEnd,
}

pub enum PageEnd {
    More { token: Vec<u8> },
    /// 末页单独传递完整覆盖声明。只有全批合并后才能判断声明是否成立。
    Complete { next_cursor: Option<Vec<u8>>, complete_play_windows: Option<Vec<String>> },
}

type Result<T> = std::result::Result<T, Failure>;

fn charge(remaining: &mut usize, amount: usize) -> Result<()> {
    *remaining = remaining.checked_sub(amount).ok_or(Failure::Incomplete)?;
    Ok(())
}

impl Page {
    fn charge(&self, remaining: &mut usize) -> Result<()> {
        charge(remaining, self.body.len())?;
        charge(remaining, self.generation.len())?;
        match &self.end {
            PageEnd::More { token } => charge(remaining, token.len()),
            PageEnd::Complete { next_cursor, complete_play_windows } => {
                if let Some(cursor) = next_cursor {
                    charge(remaining, cursor.len())?;
                }
                for name in complete_play_windows.iter().flatten() {
                    if name.is_empty() {
                        return Err(Failure::InvalidData);
                    }
                    charge(remaining, name.len())?;
                }
                Ok(())
            }
        }
    }
}

#[derive(Default)]
struct Assembly {
    first: Option<Wire>,
    game_ids: BTreeSet<String>,
}

impl Assembly {
    fn insert(&mut self, mut page: Wire, source_id: &str) -> Result<()> {
        let [source] = &page.view.sources[..] else { return Err(Failure::InvalidData) };
        if source.id != source_id || source.state != "ok" || source.complete_play_windows.is_some() {
            return Err(Failure::InvalidData);
        }
        // 同一作品可以有多个不同的游戏 ID。跨页重复一个游戏 ID 无法证明分页稳定。
        for game in &source.games {
            if !self.game_ids.insert(game.id.clone()) {
                return Err(Failure::Incomplete);
            }
        }
        let Some(first) = &mut self.first else {
            self.first = Some(page);
            return Ok(());
        };
        let current = &mut first.view.sources[0];
        if first.generated_at != page.generated_at || first.view.report_zone != page.view.report_zone
            || current.platform != source.platform || current.last_success_at != source.last_success_at
        {
            return Err(Failure::InvalidData);
        }
        for (id, span) in page.view.windows {
            match first.view.windows.entry(id) {
                Entry::Occupied(prior) if prior.get() != &span => return Err(Failure::InvalidData),
                Entry::Occupied(_) => {}
                Entry::Vacant(open) => { open.insert(span); }
            }
        }
        let Source { games, time_shares, .. } = page.view.sources.remove(0);
        current.games.extend(games);
        if let Some(shares) = time_shares {
            current.time_shares.get_or_insert_default().extend(shares);
        }
        Ok(())
    }

    fn finish(self, claims: Option<Vec<String>>, next_cursor: Option<Vec<u8>>) -> Result<CompleteBatch> {
        let mut wire = self.first.ok_or(Failure::Incomplete)?;
        wire.view.sources[0].complete_play_windows = claims;
        let snapshot = check_wire(wire).map_err(|_| Failure::InvalidData)?;
        Ok(CompleteBatch { snapshot, next_cursor })
    }
}

/// 顺序调用宿主提供的本地读取器。重试、时限与底层读取过程的取消由读取器负责。
/// 读取器在分配和读取前也须遵守 remaining_bytes，返回后本函数会独立复核。
pub fn read_pages(
    request: &ReadRequest<'_>, limits: PageLimits,
    mut read: impl FnMut(PageRequest<'_>) -> Result<Page>,
) -> Result<CompleteBatch> {
    let check_cancelled = || {
        if (request.cancelled)() { Err(Failure::Cancelled) } else { Ok(()) }
    };
    check_cancelled()?;
    if request.source_id.is_empty() {
        return Err(Failure::InvalidData);
    }
    let mut remaining = limits.max_bytes;
    let mut identity = None;
    let mut token: Option<Vec<u8>> = None;
    let mut seen = BTreeSet::new();
    let mut assembly = Assembly::default();
    for number in 1..=limits.max_pages {
        check_cancelled()?;
        if remaining == 0 {
            return Err(Failure::Incomplete);
        }
        let position = match token.as_deref() {
            None => Position::First { cursor: request.cursor },
            Some(token) => Position::After { token },
        };
        let fetched = read(PageRequest { number, position, remaining_bytes: remaining });
        check_cancelled()?;
        let page = fetched?;
        if page.number != number || page.total_pages < number || page.total_pages > limits.max_pages
            || page.generation.is_empty()
            || matches!(page.end, PageEnd::Complete { .. }) != (number == page.total_pages)
        {
            return Err(Failure::Incomplete);
        }
        page.charge(&mut remaining)?;
        let stamp = (page.total_pages, page.generation);
        match &identity {
            None => identity = Some(stamp),
            Some(expected) if expected != &stamp => return Err(Failure::Incomplete),
            _ => {}
        }
        let checked = validate_v2(&page.body, request.mode).map_err(|_| Failure::InvalidData);
        check_cancelled()?;
        assembly.insert(checked?.0, request.source_id)?;
        match page.end {
            PageEnd::More { token: next } => {
                if next.is_empty() || !seen.insert(next.clone()) {
                    return Err(Failure::Incomplete);
                }
                token = Some(next);
            }
            PageEnd::Complete { next_cursor, complete_play_windows } => {
                check_cancelled()?;
                let result = assembly.finish(complete_play_windows, next_cursor);
                check_cancelled()?;
                return result;
            }
        }
    }
    Err(Failure::Incomplete)
}
