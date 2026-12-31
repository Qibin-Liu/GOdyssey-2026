//! 数据库副本只由本机已确认发布生成。平面 JSON 缺少档案归属与游标，不能据此重建数据库。
use std::{
    fs::{self, File, OpenOptions},
    io,
    path::Path,
    sync::Arc,
};

use rusqlite::{Connection, OpenFlags, ffi};

use super::{ProfileStore, Result, StoreError, files, integrity, sql};
use crate::Mode;

pub(super) const BACKUP: &str = "library.recovery.sqlite3";
const STAGING: &str = ".library.recovery.tmp";

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupState {
    Empty,
    Pending,
    Current,
    /// 主库和已发布的快照仍可用。下一次 load 会重试。
    Unavailable,
    /// 主库缺失或已损坏。只读备用库，不能刷新或发布。
    ReadOnly,
}

fn corrupt(error: &StoreError) -> bool {
    match error {
        StoreError::CorruptDatabase => true,
        StoreError::Database(Some(code)) => {
            matches!(code & 0xff, ffi::SQLITE_CORRUPT | ffi::SQLITE_NOTADB)
        }
        _ => false,
    }
}

pub(super) fn check_paths(directory: &Path, name: &str, allow_journal: bool) -> Result<()> {
    files::check_file(&directory.join(name))?;
    for suffix in ["-journal", "-wal", "-shm"] {
        let path = directory.join(format!("{name}{suffix}"));
        files::check_file(&path)?;
        if !allow_journal && path.try_exists()? {
            return Err(StoreError::Busy);
        }
    }
    Ok(())
}

pub(super) fn open(
    directory: &Path,
    alias: &str,
    mode: Mode,
    memory: bool,
) -> Result<(Connection, BackupState)> {
    if memory {
        return Ok((sql::open(directory, alias, mode, true)?, BackupState::Empty));
    }
    check_paths(directory, sql::PRIMARY, true)?;
    let path = directory.join(sql::PRIMARY);
    let empty = !path.try_exists()? || fs::metadata(&path)?.len() == 0;
    let existing = directory.join(sql::INSTANCE).try_exists()?
        || directory.join(BACKUP).try_exists()?
        || directory.join(files::CURRENT).try_exists()?
        || directory.join(files::PREVIOUS).try_exists()?;
    if empty && !existing {
        check_paths(directory, sql::PRIMARY, false)?;
    }
    if !empty || !existing {
        match sql::open(directory, alias, mode, false) {
            Ok(db) => {
                // 主库本身可读却落后时，不能让启动补发倒退 JSON 或后续覆盖新版。
                if let Ok(copy) = open_copy(directory, BACKUP, alias, mode)
                    && let Ok(backup) = sql::revisions(&copy)
                    && backup.published > sql::revisions(&db)?.published
                    && verify_contents(&copy, mode).is_ok()
                {
                    return Err(StoreError::RecoveryConflict);
                }
                return Ok((db, BackupState::Pending));
            }
            Err(error) if corrupt(&error) => {}
            Err(error) => return Err(error),
        }
    }
    let db = verified_copy(directory, BACKUP, alias, mode)
        .map_err(|_| StoreError::RecoveryUnavailable)?;
    Ok((db, BackupState::ReadOnly))
}

/// 身份、库版本、SQLite 页、已确认修订、事实和展示内容必须同时匹配。
pub(super) fn verified_copy(directory: &Path, name: &str, alias: &str, mode: Mode) -> Result<Connection> {
    let db = open_copy(directory, name, alias, mode)?;
    verify_contents(&db, mode)?;
    Ok(db)
}

fn open_copy(directory: &Path, name: &str, alias: &str, mode: Mode) -> Result<Connection> {
    check_paths(directory, name, false)?;
    let db = Connection::open_with_flags(directory.join(name), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")?;
    sql::verify_identity(&db, directory, alias, mode)?;
    Ok(db)
}

fn verify_contents(db: &Connection, mode: Mode) -> Result<()> {
    sql::quick_check(db)?;
    let versions = sql::revisions(db)?;
    if versions.published == 0 || versions.published != versions.committed {
        return Err(StoreError::RecoveryUnavailable);
    }
    let view = sql::read(db, mode)?.ok_or(StoreError::RecoveryUnavailable)?;
    let mut bytes = Vec::new();
    view.write_to(&mut bytes)?;
    if !sql::confirmation_matches(db, &bytes)? {
        return Err(StoreError::RecoveryUnavailable);
    }
    let saved: Option<[u8; 32]> = db.query_row(
        "SELECT backup_checksum FROM profile_instance WHERE singleton = 1", [], |r| r.get(0),
    )?;
    if saved != Some(sql::backup_checksum(db)?) {
        return Err(StoreError::RecoveryUnavailable);
    }
    Ok(())
}

impl ProfileStore {
    /// 逻辑损坏时主库也许仍有可读确认版，只有同一已发布修订的可信副本才能自动接替。
    pub(super) fn use_matching_backup(&mut self) -> bool {
        self.backup = BackupState::Unavailable;
        let Ok(copy) = verified_copy(&self.directory, BACKUP, &self.alias, self.mode) else {
            return false;
        };
        let (Ok(previous), Ok(current)) = (sql::revisions(&copy), self.revisions()) else {
            return false;
        };
        if previous.published != current.published {
            return false;
        }
        self.db = copy;
        self.owner = Arc::new(());
        self.backup = BackupState::ReadOnly;
        true
    }

    pub fn backup_state(&self) -> BackupState {
        self.backup
    }

    pub(super) fn verify_binding(&self) -> Result<()> {
        if self.db.path().is_none_or(str::is_empty) {
            return Ok(());
        }
        files::check_directories(&self.directory)?;
        let live = if self.backup == BackupState::ReadOnly { BACKUP } else { sql::PRIMARY };
        check_paths(&self.directory, live, live == sql::PRIMARY)?;
        if !self.directory.join(live).try_exists()? {
            return Err(StoreError::IncompatibleDatabase);
        }
        sql::verify_identity(&self.db, &self.directory, &self.alias, self.mode)
    }

    pub(super) fn require_writable(&self) -> Result<()> {
        if self.backup == BackupState::ReadOnly {
            return Err(StoreError::ReadOnlyRecovery);
        }
        self.verify_binding()
    }

    pub(super) fn ensure_backup(&mut self) {
        if self.db.path().is_none_or(str::is_empty) {
            return;
        }
        self.backup = match self.check_or_refresh() {
            Ok(()) => BackupState::Current,
            Err(_) => BackupState::Unavailable,
        };
    }

    fn check_or_refresh(&self) -> Result<()> {
        let target = self.directory.join(BACKUP);
        if target.try_exists()? {
            // 不覆盖错放、版本未知或比当前主库更新的文件。
            let previous = verified_copy(&self.directory, BACKUP, &self.alias, self.mode)?;
            let before = sql::revisions(&previous)?;
            let now = self.revisions()?;
            if before.published > now.published {
                return Err(StoreError::StaleRefresh);
            }
            if before == now {
                if !sql::same_publication(&self.db, &previous)? {
                    return Err(StoreError::RecoveryUnavailable);
                }
                if sql::failures(&previous)? == self.failures()? {
                    return Ok(());
                }
            }
        }
        check_paths(&self.directory, BACKUP, false)?;
        self.copy_and_replace(BACKUP)
    }

    fn copy_and_replace(&self, target: &str) -> Result<()> {
        let staging = self.directory.join(STAGING);
        // 仅清理写锁保护下的固定暂存文件。绝不使用孤立的临时副本恢复。
        for suffix in ["-journal", "-wal", "-shm", ""] {
            let part = self.directory.join(format!("{STAGING}{suffix}"));
            files::check_file(&part)?;
            match fs::remove_file(part) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        self.db.backup(rusqlite::MAIN_DB, &staging, None)?;
        if target == BACKUP {
            let copy = Connection::open_with_flags(&staging, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
            copy.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL;")?;
            copy.execute(
                "UPDATE profile_instance SET backup_checksum = ?1 WHERE singleton = 1",
                [sql::backup_checksum(&self.db)?],
            )?;
        }
        let check = verified_copy(&self.directory, STAGING, &self.alias, self.mode)?;
        if sql::revisions(&check)? != self.revisions()?
            || !sql::same_publication(&self.db, &check)?
            || sql::failures(&check)? != self.failures()?
        {
            return Err(StoreError::StaleRefresh);
        }
        drop(check);
        OpenOptions::new().write(true).open(&staging)?.sync_all()?;
        check_paths(&self.directory, target, false)?;
        #[cfg(test)]
        if target == BACKUP {
            super::tests::checkpoint("before-backup-rename");
        }
        fs::rename(&staging, self.directory.join(target))?;
        #[cfg(unix)]
        File::open(&self.directory)?.sync_all()?;
        Ok(())
    }

    /// 仅供本机宿主显式调用。原库可读取的字节留在同目录的独立文件，禁止覆盖健康库。
    pub fn restore_primary(&mut self) -> Result<()> {
        if self.backup != BackupState::ReadOnly {
            return Err(StoreError::NotInRecovery);
        }
        self.verify_binding()?;
        check_paths(&self.directory, sql::PRIMARY, false)?;
        let primary = self.directory.join(sql::PRIMARY);
        if primary.try_exists()? {
            if fs::metadata(&primary)?.len() > 0 {
                let probe = Connection::open_with_flags(&primary, OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(StoreError::from)
                    .and_then(|db| {
                        db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")?;
                        sql::quick_check(&db)?;
                        sql::verify_identity(&db, &self.directory, &self.alias, self.mode)?;
                        integrity::verify_commit(&db)
                    });
                match probe {
                    Err(error) if corrupt(&error) => {}
                    Err(error) => return Err(error),
                    Ok(()) => return Err(StoreError::NotInRecovery),
                }
            }
            archive(&self.directory, &primary, "library.damaged-", ".sqlite3")?;
        }
        // 副本可能比最后写出的 JSON 早一版。保留不同内容供本机人工核对，绝不导入。
        let current = self.directory.join(files::CURRENT);
        files::check_file(&current)?;
        if current.try_exists()? {
            let snapshot = self.latest()?.ok_or(StoreError::RecoveryUnavailable)?;
            let mut bytes = Vec::new();
            snapshot.write_to(&mut bytes)?;
            if !files::matches(&current, &bytes)? {
                archive(&self.directory, &current, "library.unverified-", ".json")?;
            }
        }
        self.copy_and_replace(sql::PRIMARY)?;
        self.db = sql::open(&self.directory, &self.alias, self.mode, false)?;
        self.owner = Arc::new(());
        self.backup = BackupState::Current;
        Ok(())
    }
}

pub(super) fn archive(directory: &Path, original: &Path, prefix: &str, suffix: &str) -> Result<()> {
    let mut input = File::open(original)?;
    let mut saved = tempfile::Builder::new().prefix(prefix).suffix(suffix).tempfile_in(directory)?;
    io::copy(&mut input, &mut saved)?;
    saved.as_file().sync_all()?;
    saved.keep().map_err(|e| e.error)?;
    Ok(())
}
