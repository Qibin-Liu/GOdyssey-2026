use std::{fs::OpenOptions, io};
use rusqlite::{Connection, OpenFlags, TransactionBehavior};

use super::*;

const COPY_TEMP: &str = ".manual.backup.tmp";
const RESTORE_TEMP: &str = ".manual.restore.tmp";

// 保留固定名称便于进程异常退出后清理。临时库从不作为可选择的恢复来源。
struct Stage {
    directory: PathBuf,
    name: &'static str,
}

impl Stage {
    fn clear(&self) -> Result<()> {
        for suffix in ["-journal", "-wal", "-shm", ""] {
            let file = self.directory.join(format!("{}{suffix}", self.name));
            files::check_file(&file)?;
            match fs::remove_file(file) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(())
    }

    fn path(&self) -> PathBuf {
        self.directory.join(self.name)
    }

    fn copy(directory: &Path, name: &'static str, source: &Connection) -> Result<Self> {
        let stage = Self { directory: directory.to_owned(), name };
        stage.clear()?;
        File::create_new(stage.path())?;
        source.backup(rusqlite::MAIN_DB, stage.path(), None)?;
        Ok(stage)
    }

    fn check(&self, alias: &str, id: &[u8; 16], expected: &Stamp) -> Result<()> {
        recovery::check_paths(&self.directory, self.name, false)?;
        let (_, _, stored) = inspect::verify(&self.path(), alias, Some(id))
            .map_err(|_| ManualError::Unavailable)?;
        if expected != &stored {
            return Err(ManualError::VersionConflict);
        }
        OpenOptions::new().write(true).open(self.path())?.sync_all()?;
        Ok(())
    }

    fn publish(self, target: &str) -> Result<()> {
        recovery::check_paths(&self.directory, target, false)?;
        fs::rename(self.path(), self.directory.join(target))?;
        #[cfg(unix)]
        File::open(&self.directory)?.sync_all()?;
        Ok(())
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        let _ = self.clear();
    }
}

impl ManualArchive {
    pub(super) fn clear_staging(&self) {
        // 只在持有发布锁时清理约定的两组暂存文件，不扫描目录，不触碰主库的日志。
        for name in [COPY_TEMP, RESTORE_TEMP] {
            drop(Stage { directory: self.directory.clone(), name });
        }
    }

    pub(super) fn source(&self, name: &str, id: &[u8; 16], stamp: &Stamp) -> Result<Connection> {
        recovery::check_paths(&self.directory, name, name == db::FILE)?;
        let (connection, _, found) = inspect::verify(&self.directory.join(name), &self.alias, Some(id))
            .map_err(|_| ManualError::Unavailable)?;
        if &found != stamp {
            return Err(ManualError::VersionConflict);
        }
        Ok(connection)
    }

    pub(super) fn publish(&self, scan: &Scan, slot: ArchiveSlot) -> Result<()> {
        if scan.status.primary != PrimaryState::Ready {
            return Err(ManualError::Unavailable);
        }
        self.preserve(scan, slot)
    }

    fn preserve(&self, scan: &Scan, slot: ArchiveSlot) -> Result<()> {
        let current = scan.current.as_ref().ok_or(ManualError::Unavailable)?;
        let id = scan.instance.as_ref().ok_or(ManualError::Unavailable)?;
        if scan.status.unusable.contains(&slot) {
            return Err(ManualError::Unavailable);
        }
        if scan.copies.get(&slot) == Some(current) {
            return Ok(());
        }
        let source = self.source(db::FILE, id, current)?;
        let stage = Stage::copy(&self.directory, COPY_TEMP, &source)?;
        drop(source);
        stage.check(&self.alias, id, current)?;
        // 发布时再检查目标，禁止覆盖中途放入的其他档案、损坏库或未知文件。
        if self.marker()?.as_ref() != Some(id) {
            return Err(ManualError::Unavailable);
        }
        let name = slot.filename();
        match scan.copies.get(&slot) {
            Some(prior) => drop(self.source(name, id, prior)?),
            None if self.directory.join(name).try_exists()? => return Err(ManualError::VersionConflict),
            None => {}
        }
        #[cfg(test)]
        crate::store::tests::checkpoint("manual-before-backup-publish");
        stage.publish(name)
    }

    pub(super) fn restore_from(
        &self, scan: &Scan, slot: Option<ArchiveSlot>, source: Connection, id: &[u8; 16],
        selected: &Stamp,
    ) -> Result<()> {
        recovery::check_paths(&self.directory, db::FILE, false)?;
        let stage = Stage::copy(&self.directory, RESTORE_TEMP, &source)?;
        drop(source);
        stage.check(&self.alias, id, selected)?;
        let restored = self.advance(&stage, scan, selected, id)?;
        stage.check(&self.alias, id, &restored)?;
        self.scan()?.ensure_version(&scan.status.version)?;
        match scan.status.primary {
            PrimaryState::Ready | PrimaryState::Behind => {
                // 恢复“恢复前”的副本时，不能在成功切换前就覆盖用户选择的唯一来源。
                let prior = if slot == Some(ArchiveSlot::BeforeRestore) {
                    ArchiveSlot::BeforeReturn
                } else {
                    ArchiveSlot::BeforeRestore
                };
                self.preserve(scan, prior)?;
            }
            PrimaryState::Damaged => recovery::archive(
                &self.directory, &self.directory.join(db::FILE), "manual.damaged-", ".sqlite3",
            )?,
            PrimaryState::Missing => {}
            PrimaryState::Empty if slot.is_none() => {
                // 首次从独立备份恢复到空目录。若标识落盘后退出，可以用同一备份继续。
                files::save_marker(&self.directory, db::MARKER, id)?;
            }
            PrimaryState::Empty => return Err(ManualError::Unavailable),
        }
        if self.marker()?.as_ref() != Some(id) {
            return Err(ManualError::Unavailable);
        }
        #[cfg(test)]
        crate::store::tests::checkpoint("manual-before-restore-publish");
        // 保存回退点本身会改变备份目录。最后只重核主库和实例，防止覆盖后来放回的新原件。
        let final_check = self.scan()?;
        if final_check.instance.as_ref() != Some(id)
            || final_check.current != scan.current || final_check.damaged != scan.damaged
        {
            return Err(ManualError::VersionConflict);
        }
        stage.publish(db::FILE)?;
        #[cfg(test)]
        crate::store::tests::checkpoint("manual-after-restore-publish");
        Ok(())
    }

    fn advance(
        &self, stage: &Stage, scan: &Scan, selected: &Stamp, id: &[u8; 16],
    ) -> Result<Stamp> {
        let mut db = Connection::open_with_flags(stage.path(), OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL;")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // 回滚到较旧的内容时沿用已处理请求的摘要，重放不能在恢复后的库里重做旧操作。
        if let Some(previous) = &scan.current {
            let live = self.source(db::FILE, id, previous)?;
            let mut keys = live.prepare("SELECT request_hash, payload_hash FROM receipts")?;
            let mut rows = keys.query([])?;
            let mut add = tx.prepare(
                "INSERT OR IGNORE INTO receipts(request_hash, payload_hash) VALUES(?1, ?2)",
            )?;
            while let Some(row) = rows.next()? {
                let key: String = row.get(0)?;
                let payload: String = row.get(1)?;
                add.execute((key, payload))?;
            }
        }
        let stamps = scan.current.iter().chain(scan.copies.values()).chain([selected]);
        // 恢复旧内容不能让已升级档案降版。只在已核验的暂存库中修改版本，
        // 仅有 v1 历史的档案继续沿用 v1，所选副本始终只读。
        let format = stamps.clone().map(|s| s.format).max().ok_or(ManualError::Unavailable)?;
        if format != selected.format {
            tx.pragma_update(None, "user_version", format)?;
        }
        let revision = stamps.map(|s| s.revision).max().ok_or(ManualError::Unavailable)?
            .checked_add(1).ok_or(ManualError::Unavailable)?;
        tx.execute("UPDATE manual_profile SET revision = ?1", [revision])?;
        // 恢复是一笔新操作。即使主库丢失且原修订号未知，旧窗口的版本也不会重新有效。
        let receipt = digest(("restore", &scan.status.version, selected))?;
        tx.execute(
            "INSERT INTO receipts(request_hash, payload_hash) VALUES(lower(hex(randomblob(32))), ?1)",
            [receipt],
        )?;
        db::update_checksum(&tx)?;
        let checksum = db::stored_checksum(&tx)?;
        tx.commit()?;
        Ok(Stamp { format, revision, checksum, entries: selected.entries, can_undo: selected.can_undo })
    }
}
