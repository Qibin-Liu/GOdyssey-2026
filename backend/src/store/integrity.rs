//! 仅用于检测本机意外损坏。三个集合随各自的写事务更新，确认版可独立于待发布事实验证。
use rusqlite::{Connection, types::ValueRef};
use sha2::{Digest, Sha256};

use super::{Result, StoreError};

const IDENTITY: &str = "SELECT instance, alias, mode FROM profile_instance JOIN profile USING(singleton)";
const FACTS: &[&str] = &[
    IDENTITY,
    "SELECT revision, generated_at, report_zone FROM profile",
    "SELECT id, descriptor FROM windows ORDER BY id",
    "SELECT id, facts FROM sources ORDER BY id",
];
const SYNC: &[&str] = &[
    IDENTITY,
    "SELECT revision FROM profile",
    "SELECT id, cursor FROM sources ORDER BY id",
    "SELECT source_id, reason FROM failures ORDER BY source_id",
];
const PUBLICATION: &[&str] = &[IDENTITY, "SELECT published, confirmed_json FROM profile"];

// 稳定排序并区分表、行、字段类型及长度。直接读取 SQLite 原字节，避免复制大游戏库。
pub(super) fn checksum(db: &Connection, queries: &[&str]) -> Result<[u8; 32]> {
    let mut hash = Sha256::new();
    for sql in queries {
        hash.update(b"T");
        let mut statement = db.prepare(sql)?;
        let width = statement.column_count();
        let mut rows = statement.query([])?;
        while let Some(row) = rows.next()? {
            hash.update(b"R");
            for column in 0..width {
                let value = row.get_ref(column)?;
                match value {
                    ValueRef::Null => hash.update(b"N"),
                    ValueRef::Integer(n) => {
                        hash.update(b"I");
                        hash.update(n.to_le_bytes());
                    }
                    ValueRef::Text(bytes) | ValueRef::Blob(bytes) => {
                        hash.update(if matches!(value, ValueRef::Blob(_)) { b"B" } else { b"S" });
                        hash.update((bytes.len() as u64).to_le_bytes());
                        hash.update(bytes);
                    }
                    ValueRef::Real(_) => return Err(StoreError::CorruptDatabase),
                }
            }
        }
    }
    Ok(hash.finalize().into())
}

fn check(db: &Connection, select: &str, queries: &[&str]) -> Result<()> {
    // 主库在打开事务内迁移到 v3。v2 仅保留旧只读副本兼容，由副本校验流程核对全文。
    match db.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))? {
        2 if db.is_readonly(rusqlite::MAIN_DB)? => return Ok(()),
        3 => {}
        _ => return Err(StoreError::IncompatibleDatabase),
    }
    let expected: Option<[u8; 32]> = db.query_row(select, [], |row| row.get(0))?;
    if expected != Some(checksum(db, queries)?) {
        return Err(StoreError::CorruptDatabase);
    }
    Ok(())
}

pub(super) fn verify_sync(db: &Connection) -> Result<()> {
    check(db, "SELECT sync_checksum FROM profile_instance", SYNC)
}

pub(super) fn verify_commit(db: &Connection) -> Result<()> {
    check(db, "SELECT facts_checksum FROM profile_instance", FACTS)?;
    verify_sync(db)
}

pub(super) fn verify_publication(db: &Connection) -> Result<()> {
    check(db, "SELECT publication_checksum FROM profile_instance", PUBLICATION)
}

pub(super) fn record_commit(tx: &rusqlite::Transaction<'_>) -> Result<()> {
    tx.execute(
        "UPDATE profile_instance SET facts_checksum = ?1, sync_checksum = ?2",
        (checksum(tx, FACTS)?, checksum(tx, SYNC)?),
    )?;
    Ok(())
}

pub(super) fn record_publication(tx: &rusqlite::Transaction<'_>) -> Result<()> {
    tx.execute(
        "UPDATE profile_instance SET publication_checksum = ?1",
        [checksum(tx, PUBLICATION)?],
    )?;
    Ok(())
}
