//! 本机手动补录。平台快照只读，访问范围由可信宿主提供，手填备注永远不进入 v2。
mod archive;
mod checkpoint;
pub use checkpoint::{ImportPoint, commit_tracked};
mod db;
mod model;
pub(crate) mod notebook;
pub use notebook::{Notebook, NotebookContent};
mod overlap;
pub(crate) mod replay;

#[cfg(test)]
mod tests;

use std::{fmt::Write, fs::File, path::Path};

use rusqlite::{Connection, TransactionBehavior};
use serde::Serialize;
use sha2::{Digest, Sha256};

use self::db::{Ledger, Record, Undo};
use super::{ProfileStore, StoreError, files, recovery, sql};
use crate::{CheckedV2, Mode};

pub use model::{
    Action, Confirmation, Conflict, Counting, Decision, Entry, Input, ManualError, ManualList,
    ManualRequest, PlatformGame, Precision, Work,
};
pub use archive::{
    ArchivePoint, ArchiveSlot, ArchiveStatus, AutomaticState, ManualArchive, PortablePreview, TransferPreview,
    PrimaryState,
};

type Result<T> = std::result::Result<T, ManualError>;

fn digest(value: impl Serialize) -> Result<String> {
    let bytes = Sha256::digest(serde_json::to_vec(&value)?);
    let mut text = String::with_capacity(64);
    for byte in bytes {
        write!(&mut text, "{byte:02x}").map_err(|_| ManualError::Unavailable)?;
    }
    Ok(text)
}

pub struct ManualStore {
    db: Connection,
    instance: [u8; 16],
    archive: ManualArchive,
    // 每个打开的手填连接持有共享锁。恢复必须在所有旧连接都释放后独占同一把锁。
    _guard: File,
    _lock: Option<File>,
}

fn has_platform_history(directory: &Path) -> Result<bool> {
    for name in [sql::PRIMARY, sql::INSTANCE, recovery::BACKUP, files::CURRENT, files::PREVIOUS] {
        let path = directory.join(name);
        files::check_file(&path)?;
        if path.try_exists()? {
            return Ok(true);
        }
    }
    // 平台主文件缺失、日志仍在的目录不能被当作全新目标。
    for name in [sql::PRIMARY, recovery::BACKUP] {
        recovery::check_paths(directory, name, false)?;
    }
    Ok(false)
}

impl ManualStore {
    /// 仅校验宿主配置，不创建目录或打开数据库。
    pub fn validate_target(root: &Path, alias: &str) -> std::result::Result<(), StoreError> {
        if !files::local_path(root) {
            return Err(StoreError::InvalidProfile);
        }
        files::validate_alias(alias)
    }

    /// 已由宿主绑定平台档案时使用。list 与 apply 应传入同一档案当前已确认的个人快照。
    pub fn open(root: &Path, alias: &str) -> Result<Self> {
        Self::validate_target(root, alias)?;
        db::open(&files::profile_directory(root, alias)?, alias)
    }

    /// 无需平台账号。首次进入手填功能才获取档案锁，无平台数据时不创建平台库。
    /// 同一目录已有平台历史时一并打开，避免将未知覆盖误认成空档案。
    pub fn open_local(root: &Path, alias: &str) -> Result<(Self, Option<ProfileStore>)> {
        Self::validate_target(root, alias)?;
        let directory = files::profile_directory(root, alias)?;
        let lock = files::lock(&directory)?;
        if has_platform_history(&directory)? {
            let profile = ProfileStore::open_locked(
                directory.clone(), lock, alias, Mode::Personal, false,
            )?;
            return Ok((db::open(&directory, alias)?, Some(profile)));
        }
        let mut manual = db::open(&directory, alias)?;
        manual._lock = Some(lock);
        Ok((manual, None))
    }

    /// 将 open_local 持有的排他档案锁无间隙移交给同目录的 ProfileStore。
    pub fn attach_profile(
        &mut self, root: &Path, alias: &str,
    ) -> std::result::Result<ProfileStore, StoreError> {
        Self::validate_target(root, alias)?;
        let directory = files::profile_directory(root, alias)?;
        let lock = self._lock.take().ok_or(StoreError::Busy)?;
        ProfileStore::open_locked(directory, lock, alias, Mode::Personal, false)
    }

    pub fn list(&mut self, platform: Option<&CheckedV2>) -> Result<ManualList> {
        let platform_version = platform_version(platform)?;
        self.archive.verify_live(&self.instance)?;
        let tx = self.db.transaction()?;
        let mut state = Ledger::read(&tx, &self.instance)?;
        let checksum = db::stored_checksum(&tx)?;
        self.archive.check_baseline(&self.instance, state.revision, checksum)?;
        let version = state.version(&self.instance, &platform_version, checksum)?;
        tx.commit()?;
        state.resolve_links(platform)?;
        let result = state.project(platform, version)?;
        self.archive.verify_live(&self.instance)?;
        Ok(result)
    }

    /// 先取得写事务再比较版本。成功重试返回当前视图，撤销后的迟到重试不能复活记录。
    pub fn apply(&mut self, request: ManualRequest, platform: Option<&CheckedV2>) -> Result<ManualList> {
        request.validate()?;
        let platform_version = platform_version(platform)?;
        let key = digest(("request", self.instance, &request.request_id))?;
        let payload = digest(("payload", self.instance, &request))?;
        self.archive.verify_live(&self.instance)?;
        let tx = self.db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut state = Ledger::read(&tx, &self.instance)?;
        let revision = state.revision;
        let checksum = db::stored_checksum(&tx)?;
        state.resolve_links(platform)?;
        let mut version = state.version(&self.instance, &platform_version, checksum)?;
        if !db::replay(&tx, &key, &payload)? {
            if request.expected_version != version {
                return Err(ManualError::VersionConflict);
            }
            let unknown = request.entry.as_ref().is_some_and(|input| input.minutes.is_none());
            let position = state.change(request, &key, platform)?;
            // 表单、重放、过期版本和重叠核对先完成。旧版保全失败或事务中断时，
            // 版本、记录、撤销、回执和校验值一起留在旧状态。
            if unknown && db::format(&tx)? == db::V1 {
                self.archive.protect_v1(&self.instance, revision, checksum)?;
                tx.pragma_update(None, "user_version", db::V2)?;
                #[cfg(test)]
                super::tests::checkpoint("manual-after-format-upgrade");
            }
            state.persist(&tx, position, &key, &payload)?;
            version = state.version(&self.instance, &platform_version, db::stored_checksum(&tx)?)?;
        }
        let result = state.project(platform, version)?;
        self.archive.verify_live(&self.instance)?;
        // 比较的是此次写入前的版本。新操作不能让已经落后的主库追平并覆盖外部放回的副本。
        self.archive.check_baseline(&self.instance, revision, checksum)?;
        #[cfg(test)]
        super::tests::checkpoint("manual-before-commit");
        tx.commit()?;
        #[cfg(test)]
        super::tests::checkpoint("manual-after-commit");
        // 主库已经提交。备份失败不能把成功操作报告为失败，下次打开或重试时补做。
        self.refresh_automatic();
        Ok(result)
    }
}

fn platform_version(platform: Option<&CheckedV2>) -> Result<String> {
    if platform.is_some_and(|s| s.view().mode != Mode::Personal) {
        return Err(ManualError::Forbidden);
    }
    digest(("platform", platform))
}

impl Ledger {
    fn version(&self, instance: &[u8; 16], platform_version: &str, checksum: [u8; 32]) -> Result<String> {
        digest(("version", instance, self.revision, checksum, platform_version))
    }

    fn change(
        &mut self, mut request: ManualRequest, key: &str, platform: Option<&CheckedV2>,
    ) -> Result<i64> {
        self.revision = self.revision.checked_add(1).ok_or(ManualError::Unavailable)?;
        if request.action == Action::Undo {
            let undo = self.undo.take().ok_or(ManualError::NothingToUndo)?;
            if let Some(before) = undo.before {
                self.entries.insert(undo.position, before);
            } else if self.entries.remove(&undo.position).is_none() {
                return Err(ManualError::Unavailable);
            }
            return Ok(undo.position);
        }
        let position = match &request.id {
            None => self.revision,
            Some(id) => self.entries.iter().find_map(|(&k, r)| (&r.id == id).then_some(k))
                .ok_or(ManualError::NotFound)?,
        };
        let before = self.entries.get(&position).cloned();
        if request.action == Action::Delete {
            self.entries.remove(&position);
        } else {
            let confirmation = request.confirm.take();
            let challenge = digest(("confirmation", key, &request))?;
            let mut input = request.entry.take().ok_or(ManualError::invalid("entry"))?;
            input.normalize();
            let catalog = overlap::Catalog::new(self, platform)?;
            if let Some(work) = &input.work_id {
                if !catalog.contains(work) {
                    return Err(ManualError::invalid("workId"));
                }
            } else {
                input.work_id = match &before {
                    Some(old) => old.input.work_id.clone(),
                    None => Some(format!("m-{}", digest(("work", key))?)),
                };
            }
            let id = match &before {
                Some(old) => old.id.clone(),
                None => format!("e-{}", digest(("entry", key))?),
            };
            let mut record = Record {
                id, input, reference: false, approvals: Default::default(),
                platform_anchor: None, facts_revision: self.revision,
            };
            catalog.confirm(&mut record, before.as_ref(), &challenge, confirmation)?;
            self.entries.insert(position, record);
        }
        self.undo = Some(Undo { position, before });
        Ok(position)
    }

    fn project(&self, platform: Option<&CheckedV2>, version: String) -> Result<ManualList> {
        overlap::Catalog::new(self, platform)?.project(version)
    }
}
