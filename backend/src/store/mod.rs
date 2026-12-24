//! 一个档案一个写入者。数据库事务只提交已校验的事实，JSON 发布可独立重试。
//!
//! 宿主在打开后先调用 [`ProfileStore::load`]。下例给出一次已取完分页的同步。
//! `source` 是连接器构造并通过校验的单一来源，不能包含凭据。
//!
//! ```no_run
//! use chrono::{DateTime, Utc};
//! use godyssey_core::{CheckedV2, store::{Loaded, ProfileStore, StoreError}};
//!
//! fn sync(store: &mut ProfileStore, at: DateTime<Utc>, source: &CheckedV2,
//!         alias: &str, cursor: Option<&[u8]>) -> Result<Loaded, StoreError> {
//!     let mut refresh = store.begin(at)?;
//!     refresh.accept(source, alias, cursor)?;
//!     store.commit(refresh)?;
//!     store.load()
//! }
//! ```

mod connector;
mod files;
mod history;
mod integrity;
pub mod manual;
mod merge;
pub mod pages;
pub mod platform;
mod recovery;
mod sql;

#[cfg(any(test, feature = "personal-preview"))]
pub mod steam_preview;

#[cfg(test)]
mod tests;

use std::{
    collections::BTreeMap,
    fmt, fs, io,
    path::{Path, PathBuf},
    sync::Arc,
};

use chrono::{DateTime, Utc};
use rusqlite::Connection;

use crate::{CheckedV2, DataError, Mode, ReadView};

pub use connector::{
    Access, CancelHandle, CompleteBatch, Connector, ReadRequest, RoundOutcome, SyncRound,
};
pub use history::HistoryChange;
pub use recovery::BackupState;

#[derive(Debug, PartialEq, Eq)]
pub enum StoreError {
    InvalidProfile,
    Busy,
    IncompatibleDatabase,
    CorruptDatabase,
    RecoveryConflict,
    RecoveryUnavailable,
    ReadOnlyRecovery,
    NotInRecovery,
    WrongMode,
    StaleRefresh,
    InvalidSource,
    ConflictingWindow,
    ConflictingHistory,
    InvalidSnapshot(DataError),
    Database(Option<i32>),
    File(io::ErrorKind),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // 不将 SQLite 原始消息、目录或游标放进日志。
        match self {
            Self::InvalidSnapshot(_) => f.write_str("快照校验失败"),
            other => write!(f, "{other:?}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<DataError> for StoreError {
    fn from(error: DataError) -> Self {
        Self::InvalidSnapshot(error)
    }
}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error.sqlite_error().map(|e| e.extended_code))
    }
}

impl From<io::Error> for StoreError {
    fn from(error: io::Error) -> Self {
        Self::File(error.kind())
    }
}

type Result<T> = std::result::Result<T, StoreError>;

/// 不附加第三方响应、凭据或文件路径。
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Failure {
    Unavailable,
    Expired,
    Cancelled,
    Denied,
    Timeout,
    RateLimited,
    Incomplete,
    InvalidData,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Revisions {
    pub committed: i64,
    pub published: i64,
}

enum Outcome {
    Success(Option<Vec<u8>>),
    // 补入历史事实不代表一次同步成功，不触碰游标和失败原因。
    History,
    Failed(Failure),
}

/// 由当前档案生成的一次刷新。游标只在完整同步成功时交给仓库。
pub struct Refresh {
    owner: Arc<()>,
    revision: i64,
    mode: Mode,
    at: DateTime<Utc>,
    view: Option<ReadView>,
    outcomes: BTreeMap<String, Outcome>,
}

impl Refresh {
    /// 只接受已取得全部分页的来源。只合并这个来源引用的时间窗。
    pub fn accept(
        &mut self,
        input: &CheckedV2,
        source_id: &str,
        cursor: Option<&[u8]>,
    ) -> Result<()> {
        if self.outcomes.contains_key(source_id) {
            return Err(StoreError::InvalidSource);
        }
        if input.view().mode != self.mode {
            return Err(StoreError::WrongMode);
        }
        merge::stage(&mut self.view, input.view(), source_id, self.at)?;
        self.outcomes.insert(
            source_id.to_owned(),
            Outcome::Success(cursor.map(<[u8]>::to_vec)),
        );
        Ok(())
    }

    /// 缺页、超时等仅记原因。调用方不能同时带入新事实或游标。
    pub fn failed(&mut self, source_id: &str, reason: Failure) -> Result<()> {
        if source_id.is_empty() || self.outcomes.contains_key(source_id) {
            return Err(StoreError::InvalidSource);
        }
        self.outcomes.insert(source_id.to_owned(), Outcome::Failed(reason));
        Ok(())
    }

    pub(crate) fn preview_only(
        mode: Mode, at: DateTime<Utc>, baseline: Option<&CheckedV2>,
    ) -> Self {
        Self {
            owner: Arc::new(()),
            revision: 0,
            mode,
            at,
            view: baseline.map(|snapshot| snapshot.view().clone()),
            outcomes: BTreeMap::new(),
        }
    }

    pub(crate) fn into_proposed(self) -> Result<Option<CheckedV2>> {
        match self.view {
            Some(view) => Ok(Some(crate::build_v2(&view, self.at)?)),
            None => Ok(None),
        }
    }
}

/// 打开档案时的结果。发布未成功时仍可使用上一次确认的快照。
pub struct Loaded {
    pub snapshot: Option<CheckedV2>,
    pub pending_error: Option<StoreError>,
}

pub struct ProfileStore {
    db: Connection,
    directory: PathBuf,
    alias: String,
    mode: Mode,
    backup: BackupState,
    owner: Arc<()>,
    // 最后释放，确保 SQLite 和文件发布共用同一把跨进程锁。
    _lock: fs::File,
}

impl ProfileStore {
    /// root 由本机宿主指定，alias 为本地别名。随包演示不经过个人仓库。
    pub fn open(root: &Path, alias: &str) -> Result<Self> {
        Self::open_at(root, alias, Mode::Personal, false)
    }

    fn open_at(root: &Path, alias: &str, mode: Mode, in_memory: bool) -> Result<Self> {
        // 保留既有 Rust 宿主的相对目录用法。所有实际建档路径都经过同一套本机检查。
        let root = if root.is_absolute() {
            root.to_path_buf()
        } else {
            std::path::absolute(root)?
        };
        let directory = files::profile_directory(&root, alias)?;
        let lock = files::lock(&directory)?;
        Self::open_locked(directory, lock, alias, mode, in_memory)
    }

    fn open_locked(
        directory: PathBuf, lock: fs::File, alias: &str, mode: Mode, in_memory: bool,
    ) -> Result<Self> {
        let (db, backup) = recovery::open(&directory, alias, mode, in_memory)?;
        Ok(Self {
            db,
            directory,
            alias: alias.to_owned(),
            mode,
            backup,
            owner: Arc::new(()),
            _lock: lock,
        })
    }

    pub fn revisions(&self) -> Result<Revisions> {
        sql::revisions(&self.db)
    }

    pub fn cursor(&self, source_id: &str) -> Result<Option<Vec<u8>>> {
        self.verify_binding()?;
        integrity::verify_sync(&self.db)?;
        sql::cursor(&self.db, source_id)
    }

    pub fn failures(&self) -> Result<BTreeMap<String, Failure>> {
        self.verify_binding()?;
        integrity::verify_sync(&self.db)?;
        sql::failures(&self.db)
    }

    pub fn begin(&self, at: DateTime<Utc>) -> Result<Refresh> {
        self.require_writable()?;
        let previous = sql::read(&self.db, self.mode)?;
        if let Some(snapshot) = previous.as_ref()
            && snapshot.generated_at().parse::<DateTime<Utc>>()
                .map_err(|_| StoreError::IncompatibleDatabase)? > at
        {
            return Err(StoreError::StaleRefresh);
        }
        Ok(Refresh {
            owner: Arc::clone(&self.owner),
            revision: self.revisions()?.committed,
            mode: self.mode,
            at,
            view: previous.map(|snapshot| snapshot.0.view),
            outcomes: BTreeMap::new(),
        })
    }

    /// 同一轮中至少一个来源成功才产生新修订。全部失败只写入尝试状态。
    pub fn commit(&mut self, refresh: Refresh) -> Result<Revisions> {
        self.require_writable()?;
        if !Arc::ptr_eq(&refresh.owner, &self.owner) {
            return Err(StoreError::StaleRefresh);
        }
        sql::commit(&mut self.db, refresh)?;
        self.backup = BackupState::Pending;
        // 即使只有失败状态变化，先前签发的刷新也不能覆盖这次尝试。
        self.owner = Arc::new(());
        self.revisions()
    }

    /// 只读最近一次已确认的发布，不会暴露尚未发布的事务。
    pub fn latest(&self) -> Result<Option<CheckedV2>> {
        self.verify_binding()?;
        sql::confirmed(&self.db, self.mode)
    }

    /// 提交后和离线重启时共用此入口。缺失或损坏的 JSON 从数据库重建。
    pub fn publish(&mut self) -> Result<Option<CheckedV2>> {
        self.require_writable()?;
        let snapshot = files::publish(self)?;
        if snapshot.is_some() {
            self.ensure_backup();
        } else {
            self.backup = BackupState::Empty;
        }
        Ok(snapshot)
    }

    /// 启动时尝试修复。磁盘不可写时保留可读旧版和可重试错误。
    pub fn load(&mut self) -> Result<Loaded> {
        match self.publish() {
            Ok(snapshot) => Ok(Loaded {
                snapshot,
                pending_error: None,
            }),
            Err(StoreError::CorruptDatabase) if self.use_matching_backup() => Ok(Loaded {
                snapshot: self.latest()?,
                pending_error: Some(StoreError::ReadOnlyRecovery),
            }),
            Err(error) => match self.latest()? {
                Some(snapshot) => Ok(Loaded {
                    snapshot: Some(snapshot),
                    pending_error: Some(error),
                }),
                None => Err(error),
            },
        }
    }
}
