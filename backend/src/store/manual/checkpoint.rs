//! 本次启动内最近一次实际写入的导入。一次导入只写平台库或月卡库的一方。
//! WebView 只拿到预览和随机回执，不能提供旧记录、账号标记或路径。
use super::{
    Ledger, ManualError, ManualStore, ProfileStore, Result, db, digest, files, recovery, sql,
};
use crate::{
    Mode,
    store::{
        BackupState, integrity,
        platform::{PlatformError, StagedImport, commit_staged},
    },
};
use chrono::{DateTime, Utc};
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{fs, sync::Arc};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LibraryImage {
    pub revision: i64,
    zone: Option<String>,
    generated: Option<String>,
    windows: Vec<(String, String)>,
    pub sources: Vec<(String, String, Option<Vec<u8>>)>,
    failures: Vec<(String, String)>,
}

fn pairs(db: &Connection, statement: &str) -> Result<Vec<(String, String)>> {
    Ok(db
        .prepare(statement)?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?)
}

fn ready(profile: &ProfileStore) -> Result<i64> {
    profile.require_writable()?;
    if profile.mode != Mode::Personal {
        return Err(ManualError::Forbidden);
    }
    let versions = profile.revisions()?;
    if versions.committed != versions.published {
        return Err(ManualError::Unavailable);
    }
    integrity::verify_commit(&profile.db)?;
    integrity::verify_publication(&profile.db)?;
    Ok(versions.committed)
}

impl LibraryImage {
    pub(super) fn capture(profile: &ProfileStore) -> Result<Self> {
        let revision = ready(profile)?;
        let db = &profile.db;
        let (zone, generated) =
            db.query_row("SELECT report_zone, generated_at FROM profile", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })?;
        let sources = db
            .prepare("SELECT id, facts, cursor FROM sources ORDER BY id")?
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Self {
            revision,
            zone,
            generated,
            sources,
            windows: pairs(db, "SELECT id, descriptor FROM windows ORDER BY id")?,
            failures: pairs(
                db,
                "SELECT source_id, reason FROM failures ORDER BY source_id",
            )?,
        })
    }

    // 仅在第一次写入回退到空库时才撤下派生文件。只接收同实例、同修订、同内容，
    // 不能清走恰好放在该位置的其他文件。事务中断后原主库仍能重新发布它们。
    fn retire_first(profile: &ProfileStore) -> Result<tempfile::TempDir> {
        let dir = &profile.directory;
        let current = dir.join(files::CURRENT);
        let backup = dir.join(recovery::BACKUP);
        for name in [files::CURRENT, files::PREVIOUS] {
            files::check_file(&dir.join(name))?;
        }
        recovery::check_paths(dir, recovery::BACKUP, false)?;
        if dir.join(files::PREVIOUS).try_exists()? {
            return Err(ManualError::Unavailable);
        }
        let bytes: Vec<u8> =
            profile
                .db
                .query_row("SELECT confirmed_json FROM profile", [], |row| row.get(0))?;
        if current.try_exists()? && !files::matches(&current, &bytes)? {
            return Err(ManualError::Unavailable);
        }
        if backup.try_exists()? {
            let copy =
                recovery::verified_copy(dir, recovery::BACKUP, &profile.alias, profile.mode)?;
            if sql::backup_checksum(&copy)? != sql::backup_checksum(&profile.db)? {
                return Err(ManualError::Unavailable);
            }
        }
        let retired = tempfile::Builder::new()
            .prefix(".withdraw-")
            .tempdir_in(dir)?;
        for name in [recovery::BACKUP, files::CURRENT] {
            if dir.join(name).try_exists()? {
                fs::rename(dir.join(name), retired.path().join(name))?;
            }
        }
        #[cfg(unix)]
        fs::File::open(dir)?.sync_all()?;
        Ok(retired)
    }

    // 非空回退也发布为一次新修订，不能让旧的刷新票据或恢复副本复活。
    pub(super) fn install(&self, profile: &mut ProfileStore, fresh: bool) -> Result<()> {
        let current = ready(profile)?;
        if (fresh && current != 0)
            || (!fresh
                && current
                    != self
                        .revision
                        .checked_add(1)
                        .ok_or(ManualError::VersionConflict)?)
        {
            return Err(ManualError::VersionConflict);
        }
        let empty = self.revision == 0;
        if self.revision < 0
            || empty != self.sources.is_empty()
            || (empty && !self.windows.is_empty())
        {
            return Err(ManualError::Unavailable);
        }
        let revision = if fresh || empty {
            self.revision
        } else {
            current.checked_add(1).ok_or(ManualError::Unavailable)?
        };
        let _retired = if !fresh && empty {
            Some(Self::retire_first(profile)?)
        } else {
            None
        };
        let tx = profile
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        integrity::verify_commit(&tx)?;
        integrity::verify_publication(&tx)?;
        if sql::revisions(&tx)?.committed != current {
            return Err(ManualError::VersionConflict);
        }
        tx.execute_batch("DELETE FROM sources; DELETE FROM windows; DELETE FROM failures;")?;
        {
            let mut insert = tx.prepare("INSERT INTO windows(id, descriptor) VALUES (?1, ?2)")?;
            for (id, text) in &self.windows {
                insert.execute((id, text))?;
            }
            let mut insert =
                tx.prepare("INSERT INTO sources(id, facts, cursor) VALUES (?1, ?2, ?3)")?;
            for (id, facts, cursor) in &self.sources {
                insert.execute((id, facts, cursor))?;
            }
            let mut insert =
                tx.prepare("INSERT INTO failures(source_id, reason) VALUES (?1, ?2)")?;
            for (id, code) in &self.failures {
                insert.execute((id, code))?;
            }
        }
        if empty {
            tx.execute(
                "UPDATE profile SET published = 0, confirmed_json = NULL",
                [],
            )?;
        }
        tx.execute(
            "UPDATE profile SET revision = ?1, report_zone = ?2, generated_at = ?3",
            (revision, &self.zone, &self.generated),
        )?;
        sql::failures(&tx)?;
        sql::rebuild(&tx, profile.mode)?;
        integrity::record_commit(&tx)?;
        if empty {
            integrity::record_publication(&tx)?;
        }
        tx.commit()?;
        profile.owner = Arc::new(());
        profile.backup = BackupState::Pending;
        profile.publish()?;
        Ok(())
    }
}

struct ReplayFloor {
    revision: i64,
    undo: Option<String>,
    bound: bool,
}
impl ReplayFloor {
    fn capture(manual: &ManualStore) -> Result<Self> {
        let owner = digest(("replay-owner", manual.instance))?;
        let (revision, undo, bound) = manual.db.query_row(
            "SELECT revision, undo, EXISTS(SELECT 1 FROM receipts WHERE request_hash=?1)
             FROM manual_profile",
            [owner],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        Ok(Self {
            revision,
            undo,
            bound,
        })
    }

    fn undo(&self, manual: &mut ManualStore, expected: [u8; 32]) -> Result<()> {
        let instance = &manual.instance;
        manual.archive.verify_live(instance)?;
        let tx = manual
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = Ledger::read(&tx, instance)?;
        if db::stored_checksum(&tx)? != expected || state.revision <= self.revision {
            return Err(ManualError::VersionConflict);
        }
        let deleted = tx.execute("DELETE FROM entries WHERE position > ?1", [self.revision])?;
        if deleted as i64 != state.revision - self.revision {
            return Err(ManualError::VersionConflict);
        }
        if !self.bound {
            let owner = digest(("replay-owner", instance))?;
            if tx.execute("DELETE FROM receipts WHERE request_hash = ?1", [owner])? != 1 {
                return Err(ManualError::VersionConflict);
            }
        }
        let next = state
            .revision
            .checked_add(1)
            .ok_or(ManualError::Unavailable)?;
        tx.execute(
            "UPDATE manual_profile SET revision=?1, undo=?2",
            (next, &self.undo),
        )?;
        db::update_checksum(&tx)?;
        Ledger::read(&tx, instance)?;
        manual.archive.verify_live(instance)?;
        manual
            .archive
            .check_baseline(instance, state.revision, expected)?;
        tx.commit()?;
        manual.refresh_automatic();
        Ok(())
    }
}

enum Before {
    Replay(ReplayFloor),
    Platform(LibraryImage),
}

pub struct ImportPoint {
    before: Before,
    live: Arc<()>,
    version: [u8; 32],
    token: String,
}

impl ImportPoint {
    pub fn token(&self) -> &str {
        &self.token
    }

    pub fn undo(
        &self,
        manual: &mut ManualStore,
        profile: &mut ProfileStore,
        token: &str,
    ) -> Result<()> {
        if self.token != token
            || !Arc::ptr_eq(&self.live, &profile.owner)
            || manual.archive.directory != profile.directory
        {
            return Err(ManualError::VersionConflict);
        }
        ready(profile)?;
        // 即使同时有旧版手填窗口，平台回退也必须和核对手填版本互斥。
        manual.archive.verify_live(&manual.instance)?;
        match &self.before {
            Before::Replay(floor) => floor.undo(manual, self.version),
            Before::Platform(image) => {
                let tx = manual
                    .db
                    .transaction_with_behavior(TransactionBehavior::Immediate)?;
                let state = Ledger::read(&tx, &manual.instance)?;
                if db::stored_checksum(&tx)? != self.version {
                    return Err(ManualError::VersionConflict);
                }
                manual
                    .archive
                    .check_baseline(&manual.instance, state.revision, self.version)?;
                image.install(profile, false)?;
                tx.commit()?;
                Ok(())
            }
        }
    }
}

pub fn commit_tracked(
    profile: &mut ProfileStore,
    manual: &mut ManualStore,
    staged: &StagedImport,
    token: &str,
    expected: &str,
    now: DateTime<Utc>,
) -> std::result::Result<Option<ImportPoint>, PlatformError> {
    let unavailable = |_| PlatformError::Unavailable;
    if manual.archive.directory != profile.directory {
        return Err(PlatformError::Forbidden);
    }
    let before = if staged.preview.replay.is_some() {
        Before::Replay(ReplayFloor::capture(manual).map_err(unavailable)?)
    } else {
        Before::Platform(LibraryImage::capture(profile).map_err(unavailable)?)
    };
    let nonce: String = manual
        .db
        .query_row("SELECT lower(hex(randomblob(32)))", [], |r| r.get(0))
        .map_err(|_| PlatformError::Unavailable)?;
    commit_staged(profile, Some(manual), staged, token, Some(expected), now)?;
    let changed = match &before {
        Before::Replay(floor) => {
            ReplayFloor::capture(manual).map_err(unavailable)?.revision != floor.revision
        }
        Before::Platform(image) => profile.revisions()?.committed != image.revision,
    };
    Ok(if changed {
        Some(ImportPoint {
            before,
            live: Arc::clone(&profile.owner),
            version: db::stored_checksum(&manual.db).map_err(unavailable)?,
            token: nonce,
        })
    } else {
        None
    })
}
