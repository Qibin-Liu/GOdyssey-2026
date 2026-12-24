//! B1 只定义本机来源的交接接口。这里没有平台协议、密钥、网络或文件路径。

use std::{
    collections::BTreeSet,
    sync::{Arc, atomic::{AtomicBool, Ordering}},
};

use chrono::{DateTime, Utc};

use super::{Failure, ProfileStore, Refresh, Result, Revisions, StoreError};
use crate::{CheckedV2, Mode};

/// 游标仅交给本来源的读取器。请求不携带其他平台的记录。
pub struct ReadRequest<'a> {
    pub source_id: &'a str,
    pub mode: Mode,
    pub cursor: Option<&'a [u8]>,
    pub cancelled: &'a dyn Fn() -> bool,
}

/// 仅当所需分页均已到齐时返回此类型。仍须单独声明各指标的时间覆盖。
pub struct CompleteBatch {
    pub snapshot: CheckedV2,
    pub next_cursor: Option<Vec<u8>>,
}

pub trait Connector {
    fn read(&self, request: ReadRequest<'_>) -> std::result::Result<CompleteBatch, Failure>;
}

/// 授权判断归宿主。没有明确可用的来源时，连读取器也不传入。
pub enum Access<'a> {
    Unavailable,
    Expired,
    Denied,
    Granted(&'a dyn Connector),
}

/// 宿主为一次用户操作创建一个对象。整轮取消会丢弃所有暂存结果。
#[derive(Default)]
pub struct SyncRound {
    closed: Arc<AtomicBool>,
}

/// 可交给另一个本机线程。这个句柄没有读档案、调用来源或提交事务的权限。
#[derive(Clone)]
pub struct CancelHandle(Arc<AtomicBool>);

impl CancelHandle {
    /// 只有第一次在提交前成功取消才返回 true。开始提交后，取消不能再改变结果。
    pub fn cancel(&self) -> bool {
        !self.0.swap(true, Ordering::AcqRel)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RoundOutcome {
    Cancelled,
    /// 已提交该轮结果。可能只有失败状态变化。发布仍由宿主调用 load 完成。
    Committed(Revisions),
}

impl SyncRound {
    pub fn cancel_handle(&self) -> CancelHandle {
        CancelHandle(Arc::clone(&self.closed))
    }

    /// 逐个读取授权范围内的来源，最后只提交一次。单个来源失败不撤销其他来源。
    pub fn run<'a>(
        self,
        store: &mut ProfileStore,
        at: DateTime<Utc>,
        sources: impl IntoIterator<Item = (&'a str, Access<'a>)>,
    ) -> Result<RoundOutcome> {
        let cancelled = || self.closed.load(Ordering::Acquire);
        if cancelled() {
            return Ok(RoundOutcome::Cancelled);
        }
        let sources: Vec<_> = sources.into_iter().collect();
        let mut seen = BTreeSet::new();
        if sources.is_empty() || sources.iter().any(|(id, _)| id.is_empty() || !seen.insert(*id)) {
            return Err(StoreError::InvalidSource);
        }
        let mut refresh = store.begin(at)?;
        for (id, access) in sources {
            if cancelled() {
                return Ok(RoundOutcome::Cancelled);
            }
            store.collect(&mut refresh, id, access, &cancelled)?;
        }
        // 取消与进入提交共用一次原子状态切换，避免答复已取消后仍推进游标。
        if self.closed.swap(true, Ordering::AcqRel) {
            return Ok(RoundOutcome::Cancelled);
        }
        store.commit(refresh).map(RoundOutcome::Committed)
    }
}

impl Drop for SyncRound {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::Release);
    }
}

impl ProfileStore {
    /// 暂存一个来源的结果。来源失败只记录原因，数据库或刷新上下文错误直接返回。
    /// 读取期间不持有 SQL 事务。取消整个刷新时，宿主应直接丢弃 Refresh。
    pub fn collect(
        &self,
        refresh: &mut Refresh,
        id: &str,
        access: Access<'_>,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<()> {
        self.require_writable()?;
        if !Arc::ptr_eq(&refresh.owner, &self.owner) {
            return Err(StoreError::StaleRefresh);
        }
        if id.is_empty() || refresh.outcomes.contains_key(id) {
            return Err(StoreError::InvalidSource);
        }
        if cancelled() {
            return refresh.failed(id, Failure::Cancelled);
        }
        let connector = match access {
            Access::Unavailable => return refresh.failed(id, Failure::Unavailable),
            Access::Expired => return refresh.failed(id, Failure::Expired),
            Access::Denied => return refresh.failed(id, Failure::Denied),
            Access::Granted(connector) => connector,
        };
        let cursor = self.cursor(id)?;
        let result = connector.read(ReadRequest {
            source_id: id,
            mode: self.mode,
            cursor: cursor.as_deref(),
            cancelled,
        });
        if cancelled() {
            return refresh.failed(id, Failure::Cancelled);
        }
        let batch = match result {
            Ok(batch) => batch,
            Err(reason) => return refresh.failed(id, reason),
        };
        match refresh.accept(&batch.snapshot, id, batch.next_cursor.as_deref()) {
            Ok(()) => Ok(()),
            Err(
                StoreError::StaleRefresh
                | StoreError::WrongMode
                | StoreError::InvalidSource
                | StoreError::ConflictingWindow
                | StoreError::ConflictingHistory
                | StoreError::InvalidSnapshot(_),
            ) => refresh.failed(id, Failure::InvalidData),
            Err(error) => Err(error),
        }
    }
}
