//! 手填档案用独立 SQLite 库。记录、上一笔的逆操作、版本和幂等回执同事务提交。
use std::{collections::BTreeMap, path::Path, time::Duration};

use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};

use super::{Decision, Input, ManualArchive, ManualError, ManualStore, Result};
use crate::store::{StoreError, files, integrity, sql};

pub(super) const FILE: &str = "manual.sqlite3";
pub(super) const MARKER: &str = "manual.id";
pub(super) const V1: i64 = 1;
pub(super) const V2: i64 = 2;
const TABLES: &[&str] = &[
    "PRAGMA user_version",
    "SELECT alias, instance, revision, undo FROM manual_profile",
    "SELECT position, body FROM entries ORDER BY position",
    "SELECT request_hash, payload_hash FROM receipts ORDER BY request_hash",
];

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Record {
    pub id: String,
    pub input: Input,
    // 稳定游戏键的摘要只用来重新定位显式关联，不把标题当成关联依据。
    pub platform_anchor: Option<String>,
    pub facts_revision: i64,
    pub reference: bool,
    // 只存用户对这组证据的决定，不拷贝平台记录。
    pub approvals: BTreeMap<String, Decision>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Undo {
    pub position: i64,
    pub before: Option<Record>,
}

pub(super) struct Ledger {
    pub revision: i64,
    pub entries: BTreeMap<i64, Record>,
    pub undo: Option<Undo>,
}

impl From<StoreError> for ManualError {
    fn from(_: StoreError) -> Self {
        Self::Unavailable
    }
}

impl From<rusqlite::Error> for ManualError {
    fn from(_: rusqlite::Error) -> Self {
        Self::Unavailable
    }
}

impl From<serde_json::Error> for ManualError {
    fn from(_: serde_json::Error) -> Self {
        Self::Unavailable
    }
}

impl From<std::io::Error> for ManualError {
    fn from(_: std::io::Error) -> Self {
        Self::Unavailable
    }
}

pub(super) fn format(db: &Connection) -> Result<i64> {
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    match version {
        V1 | V2 => Ok(version),
        _ => Err(ManualError::Unavailable),
    }
}

fn checksum(db: &Connection) -> Result<[u8; 32]> {
    // v1 保持原字节和旧回执。v2 将格式版本也纳入校验，避免撤销后仅剩数字时
    // 误将修改过头部的 v2 文件当成旧库。
    let queries = if format(db)? == V1 { &TABLES[1..] } else { TABLES };
    Ok(integrity::checksum(db, queries)?)
}

pub(super) fn update_checksum(db: &Connection) -> Result<()> {
    if db.execute("UPDATE manual_profile SET checksum = ?1 WHERE singleton = 1", [checksum(db)?])? != 1 {
        return Err(ManualError::Unavailable);
    }
    Ok(())
}

pub(super) fn checksum_matches(db: &Connection, instance: &[u8; 16]) -> Result<bool> {
    let (id, stored): ([u8; 16], Option<[u8; 32]>) = db.query_row(
        "SELECT instance, checksum FROM manual_profile WHERE singleton = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    Ok(&id == instance && stored == Some(checksum(db)?))
}

fn verify(db: &Connection, instance: &[u8; 16]) -> Result<()> {
    if !checksum_matches(db, instance)? {
        return Err(ManualError::Unavailable);
    }
    Ok(())
}

pub(super) fn open(directory: &Path, alias: &str) -> Result<ManualStore> {
    let archive = ManualArchive::at(directory, alias);
    let guard = archive.guard(false)?;
    let path = directory.join(FILE);
    let marker = directory.join(MARKER);
    files::check_file(&path)?;
    files::check_file(&marker)?;
    for suffix in ["-journal", "-wal", "-shm"] {
        let sidecar = directory.join(format!("{FILE}{suffix}"));
        files::check_file(&sidecar)?;
        if !path.try_exists()? && sidecar.try_exists()? {
            return Err(ManualError::Unavailable);
        }
    }
    if !path.try_exists()? && (marker.try_exists()? || archive.has_history()?) {
        return Err(ManualError::Unavailable);
    }
    let mut db = Connection::open_with_flags(
        path, OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
    )?;
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    match version {
        0 => {
            let count: i64 = tx.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get(0))?;
            if count != 0 || marker.try_exists()? || archive.has_history()? {
                return Err(ManualError::Unavailable);
            }
            tx.execute_batch(include_str!("schema.sql"))?;
            tx.execute(
                "INSERT INTO manual_profile(singleton, alias, instance) VALUES(1, ?1, randomblob(16))",
                [alias],
            )?;
            update_checksum(&tx)?;
        }
        V1 | V2 => {}
        _ => return Err(ManualError::Unavailable),
    }
    sql::quick_check(&tx)?;
    let (instance, revision): ([u8; 16], i64) = tx.query_row(
        "SELECT instance, revision FROM manual_profile WHERE singleton = 1 AND alias = ?1",
        [alias],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    verify(&tx, &instance)?;
    // 仅允许首次初始化中断后补齐标记，已有历史时不接纳来路不明的同名库。
    if (revision != 0 || marker.try_exists()? || archive.has_history()?)
        && !files::matches(&marker, &instance)?
    {
        return Err(ManualError::Unavailable);
    }
    tx.commit()?;
    if !marker.try_exists()? && files::save_marker(directory, MARKER, &instance).is_err()
        && !files::matches(&marker, &instance)?
    {
        return Err(ManualError::Unavailable);
    }
    let store = ManualStore { db, instance, archive, _guard: guard, _lock: None };
    store.on_open()?;
    Ok(store)
}

pub(super) fn stored_checksum(db: &Connection) -> Result<[u8; 32]> {
    Ok(db.query_row("SELECT checksum FROM manual_profile WHERE singleton = 1", [], |r| r.get(0))?)
}

impl Ledger {
    pub fn read(db: &Connection, instance: &[u8; 16]) -> Result<Self> {
        verify(db, instance)?;
        Self::read_verified(db)
    }

    /// 仅供同一读事务已核对过实例和校验值的调用方使用。
    pub(super) fn read_verified(db: &Connection) -> Result<Self> {
        let version = format(db)?;
        let validate = |record: &Record| -> Result<()> {
            if record.input.work_id.is_none() || (version == V1 && record.input.minutes.is_none())
                || record.input.validate().is_err()
            {
                return Err(ManualError::Unavailable);
            }
            Ok(())
        };
        let (revision, previous): (i64, Option<String>) = db.query_row(
            "SELECT revision, undo FROM manual_profile", [], |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let undo: Option<Undo> = previous.as_deref().map(serde_json::from_str).transpose()?;
        if let Some(before) = undo.as_ref().and_then(|u| u.before.as_ref()) {
            validate(before)?;
        }
        let mut entries = BTreeMap::new();
        let mut statement = db.prepare("SELECT position, body FROM entries ORDER BY position")?;
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            let body: String = row.get(1)?;
            let record: Record = serde_json::from_str(&body)?;
            validate(&record)?;
            entries.insert(row.get(0)?, record);
        }
        Ok(Self { revision, entries, undo })
    }

    pub fn persist(
        &self, tx: &rusqlite::Transaction<'_>, position: i64, request: &str, payload: &str,
    ) -> Result<()> {
        if let Some(record) = self.entries.get(&position) {
            tx.execute(
                "INSERT INTO entries(position, body) VALUES(?1, ?2)
                 ON CONFLICT(position) DO UPDATE SET body = excluded.body",
                (position, serde_json::to_string(record)?),
            )?;
        } else if tx.execute("DELETE FROM entries WHERE position = ?1", [position])? != 1 {
            return Err(ManualError::Unavailable);
        }
        let undo = self.undo.as_ref().map(serde_json::to_string).transpose()?;
        if tx.execute(
            "UPDATE manual_profile SET revision = ?1, undo = ?2 WHERE revision = ?3",
            (self.revision, undo, self.revision - 1),
        )? != 1 {
            return Err(ManualError::VersionConflict);
        }
        tx.execute(
            "INSERT INTO receipts(request_hash, payload_hash) VALUES(?1, ?2)", (request, payload),
        )?;
        update_checksum(tx)
    }
}

pub(super) fn replay(db: &Connection, request: &str, payload: &str) -> Result<bool> {
    let prior: Option<String> = db.query_row(
        "SELECT payload_hash FROM receipts WHERE request_hash = ?1", [request], |r| r.get(0),
    ).optional()?;
    match prior {
        None => Ok(false),
        Some(value) if value == payload => Ok(true),
        Some(_) => Err(ManualError::RequestConflict),
    }
}
