use std::{collections::BTreeMap, path::Path, time::Duration};

use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};

use super::{Failure, Outcome, Refresh, Result, Revisions, StoreError, files, integrity};
use crate::{CheckedV2, Mode, ReadView, Source, build_v2, validate_v2};

const SCHEMA: &str = include_str!("schema.sql");
const INSTANCE_MIGRATION: &str = include_str!("schema_v2.sql");
const CHECKSUM_MIGRATION: &str = include_str!("schema_v3.sql");
pub(super) const PRIMARY: &str = "library.sqlite3";
pub(super) const INSTANCE: &str = "profile.id";

pub(super) fn open(
    directory: &Path,
    alias: &str,
    mode: Mode,
    in_memory: bool,
) -> Result<Connection> {
    let mut db = if in_memory {
        Connection::open_in_memory()?
    } else {
        let path = directory.join(PRIMARY);
        files::check_file(&path)?;
        Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )?
    };
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL;")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if !in_memory && version < 2 && directory.join(INSTANCE).try_exists()? {
        return Err(StoreError::IncompatibleDatabase);
    }
    match version {
        0 => {
            let count: i64 = tx.query_row("SELECT count(*) FROM sqlite_schema", [], |r| r.get(0))?;
            if count != 0 {
                return Err(StoreError::IncompatibleDatabase);
            }
            tx.execute_batch(SCHEMA)?;
            tx.execute(
                "INSERT INTO profile(singleton, alias, mode) VALUES (1, ?1, ?2)",
                (alias, mode_name(mode)),
            )?;
        }
        1..=3 => verify_alias(&tx, alias, mode)?,
        _ => return Err(StoreError::IncompatibleDatabase),
    }
    quick_check(&tx)?;
    if version < 2 {
        tx.execute_batch(INSTANCE_MIGRATION)?;
    }
    if !in_memory {
        let path = directory.join(INSTANCE);
        files::check_file(&path)?;
        if (path.try_exists()? || directory.join(super::recovery::BACKUP).try_exists()?)
            && !files::matches(&path, &instance(&tx)?)?
        {
            return Err(StoreError::IncompatibleDatabase);
        }
    }
    if version < 3 {
        validate_legacy(&tx, mode)?;
        tx.execute_batch(CHECKSUM_MIGRATION)?;
        integrity::record_commit(&tx)?;
        integrity::record_publication(&tx)?;
    }
    tx.commit()?;
    if !in_memory && !directory.join(INSTANCE).try_exists()? {
        // 即使在初始化事务和落盘之间意外退出，也可从尚未备份的主库补齐。
        files::save_instance(directory, &instance(&db)?)?;
    }
    Ok(db)
}

/// 旧版本没有主库校验值。迁移前拒绝给已经互相矛盾的同版事实与快照背书。
fn validate_legacy(db: &Connection, mode: Mode) -> Result<()> {
    let versions = revisions(db)?;
    let snapshot = rebuild(db, mode)?;
    failures(db)?;
    if versions.published != 0 {
        let bytes: Vec<u8> = db.query_row("SELECT confirmed_json FROM profile", [], |r| r.get(0))?;
        let previous = validate_v2(&bytes, mode)?;
        if versions.published == versions.committed {
            let current = snapshot.ok_or(StoreError::RecoveryConflict)?;
            if previous.view() != current.view() || previous.generated_at() != current.generated_at() {
                return Err(StoreError::RecoveryConflict);
            }
        }
    }
    Ok(())
}

fn mode_name(mode: Mode) -> &'static str {
    match mode {
        Mode::Personal => "personal",
        Mode::Synthetic => "synthetic",
    }
}

fn verify_alias(db: &Connection, alias: &str, mode: Mode) -> Result<()> {
    let matches: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM profile WHERE singleton = 1 AND alias = ?1 AND mode = ?2)",
        (alias, mode_name(mode)),
        |r| r.get(0),
    )?;
    if !matches {
        return Err(StoreError::IncompatibleDatabase);
    }
    Ok(())
}

fn instance(db: &Connection) -> Result<[u8; 16]> {
    Ok(db.query_row("SELECT instance FROM profile_instance WHERE singleton = 1", [], |r| {
        r.get(0)
    })?)
}

pub(super) fn verify_identity(
    db: &Connection, directory: &Path, alias: &str, mode: Mode,
) -> Result<()> {
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if !matches!(version, 2 | 3) || !files::matches(&directory.join(INSTANCE), &instance(db)?)? {
        return Err(StoreError::IncompatibleDatabase);
    }
    verify_alias(db, alias, mode)
}

pub(super) fn quick_check(db: &Connection) -> Result<()> {
    let status: String = db.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
    if status != "ok" {
        return Err(StoreError::CorruptDatabase);
    }
    Ok(())
}

pub(super) fn revisions(db: &Connection) -> Result<Revisions> {
    Ok(db.query_row("SELECT revision, published FROM profile", [], |r| {
        Ok(Revisions { committed: r.get(0)?, published: r.get(1)? })
    })?)
}

pub(super) fn cursor(db: &Connection, id: &str) -> Result<Option<Vec<u8>>> {
    Ok(db.query_row("SELECT cursor FROM sources WHERE id = ?1", [id], |r| r.get(0))
        .optional()?.flatten())
}

/// 同一修订的确认内容与各来源游标也必须一致。仅失败状态可独立更新。
pub(super) fn same_publication(left: &Connection, right: &Connection) -> Result<bool> {
    let bytes: Vec<u8> = left.query_row("SELECT confirmed_json FROM profile", [], |r| r.get(0))?;
    if !confirmation_matches(right, &bytes)? {
        return Ok(false);
    }
    let mut query = left.prepare("SELECT id, cursor FROM sources")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        let id: String = row.get(0)?;
        if row.get::<_, Option<Vec<u8>>>(1)? != cursor(right, &id)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// SQLite 页面检查无法识别仍然类型合法的游标、失败状态或事实字节变化。
/// 给本机恢复副本做一致性校验，不作为平台授权或文件签名使用。
pub(super) fn backup_checksum(db: &Connection) -> Result<[u8; 32]> {
    fn field(hash: &mut Sha256, data: &[u8]) {
        hash.update((data.len() as u64).to_le_bytes());
        hash.update(data);
    }

    let mut hash = Sha256::new();
    hash.update(instance(db)?);
    hash.update(revisions(db)?.published.to_le_bytes());
    let bytes: Vec<u8> = db.query_row("SELECT confirmed_json FROM profile", [], |r| r.get(0))?;
    field(&mut hash, &bytes);
    let mut query = db.prepare("SELECT id, cursor FROM sources ORDER BY id")?;
    let mut rows = query.query([])?;
    while let Some(row) = rows.next()? {
        hash.update(b"source");
        field(&mut hash, row.get::<_, String>(0)?.as_bytes());
        match row.get::<_, Option<Vec<u8>>>(1)? {
            Some(cursor) => {
                hash.update([1]);
                field(&mut hash, &cursor);
            }
            None => hash.update([0]),
        }
    }
    for (id, reason) in failures(db)? {
        hash.update(b"failure");
        field(&mut hash, id.as_bytes());
        field(&mut hash, reason.code().as_bytes());
    }
    Ok(hash.finalize().into())
}

impl Failure {
    fn code(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable",
            Self::Expired => "expired",
            Self::Cancelled => "cancelled",
            Self::Denied => "denied",
            Self::Timeout => "timeout",
            Self::RateLimited => "rate_limited",
            Self::Incomplete => "incomplete",
            Self::InvalidData => "invalid_data",
        }
    }

    fn parse(code: &str) -> Result<Self> {
        match code {
            "unavailable" => Ok(Self::Unavailable),
            "expired" => Ok(Self::Expired),
            "cancelled" => Ok(Self::Cancelled),
            "denied" => Ok(Self::Denied),
            "timeout" => Ok(Self::Timeout),
            "rate_limited" => Ok(Self::RateLimited),
            "incomplete" => Ok(Self::Incomplete),
            "invalid_data" => Ok(Self::InvalidData),
            _ => Err(StoreError::IncompatibleDatabase),
        }
    }
}

pub(super) fn failures(db: &Connection) -> Result<BTreeMap<String, Failure>> {
    let mut query = db.prepare("SELECT source_id, reason FROM failures")?;
    let mut rows = query.query([])?;
    let mut failures = BTreeMap::new();
    while let Some(row) = rows.next()? {
        failures.insert(row.get(0)?, Failure::parse(&row.get::<_, String>(1)?)?);
    }
    Ok(failures)
}

/// 只从已归一化的来源和窗口重建，不能用外部 JSON 倒灌事实或游标。
pub(super) fn read(db: &Connection, mode: Mode) -> Result<Option<CheckedV2>> {
    let tx = db.unchecked_transaction()?;
    let snapshot = rebuild(&tx, mode)?;
    integrity::verify_commit(&tx)?;
    tx.commit()?;
    Ok(snapshot)
}

pub(super) fn rebuild(db: &Connection, mode: Mode) -> Result<Option<CheckedV2>> {
    let head: Option<(String, String)> = db.query_row(
        "SELECT generated_at, report_zone FROM profile WHERE revision > 0",
        [],
        |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?;
    let Some((generated, report_zone)) = head else {
        return Ok(None);
    };
    let mut view = ReadView { mode, report_zone, windows: BTreeMap::new(), sources: Vec::new() };
    {
        let mut query = db.prepare("SELECT id, descriptor FROM windows")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let window = serde_json::from_str(&row.get::<_, String>(1)?)
                .map_err(|_| StoreError::IncompatibleDatabase)?;
            view.windows.insert(row.get(0)?, window);
        }
    }
    {
        let mut query = db.prepare("SELECT id, facts FROM sources ORDER BY id")?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let source: Source = serde_json::from_str(&row.get::<_, String>(1)?)
                .map_err(|_| StoreError::IncompatibleDatabase)?;
            if source.id != row.get::<_, String>(0)? {
                return Err(StoreError::IncompatibleDatabase);
            }
            view.sources.push(source);
        }
    }
    let at = generated.parse().map_err(|_| StoreError::IncompatibleDatabase)?;
    Ok(Some(build_v2(&view, at)?))
}

pub(super) fn commit(db: &mut Connection, refresh: Refresh) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    integrity::verify_commit(&tx)?;
    integrity::verify_publication(&tx)?;
    if revisions(&tx)?.committed != refresh.revision {
        return Err(StoreError::StaleRefresh);
    }
    let mut changed = false;
    for (id, outcome) in &refresh.outcomes {
        match outcome {
            Outcome::Success(_) => {
                tx.execute("DELETE FROM failures WHERE source_id = ?1", [id])?;
                changed = true;
            }
            Outcome::History => changed = true,
            Outcome::Failed(reason) => {
                tx.execute(
                    "INSERT INTO failures VALUES (?1, ?2)
                     ON CONFLICT(source_id) DO UPDATE SET reason = excluded.reason",
                    (id, reason.code()),
                )?;
            }
        }
    }
    if changed {
        let mut view = refresh.view.ok_or(StoreError::InvalidSource)?;
        let failures = failures(&tx)?;
        for source in &mut view.sources {
            if let Some(reason) = failures.get(&source.id) {
                source.state = match reason {
                    Failure::Incomplete => "partial",
                    _ => "failed",
                }.into();
            }
        }
        let checked = build_v2(&view, refresh.at)?;
        for (id, window) in &view.windows {
            let data = serde_json::to_string(window).map_err(|_| StoreError::InvalidSource)?;
            tx.execute(
                "INSERT INTO windows VALUES (?1, ?2) ON CONFLICT(id) DO NOTHING",
                (id, data),
            )?;
        }
        for source in &view.sources {
            let data = serde_json::to_string(source).map_err(|_| StoreError::InvalidSource)?;
            match refresh.outcomes.get(&source.id) {
                Some(Outcome::Success(cursor)) => {
                    tx.execute(
                        "INSERT INTO sources VALUES (?1, ?2, ?3)
                         ON CONFLICT(id) DO UPDATE SET facts = excluded.facts, cursor = excluded.cursor",
                        params![source.id, data, cursor],
                    )?;
                }
                Some(Outcome::History) => {
                    tx.execute(
                        "INSERT INTO sources(id, facts) VALUES (?1, ?2)
                         ON CONFLICT(id) DO UPDATE SET facts = excluded.facts",
                        (&source.id, data),
                    )?;
                }
                _ if failures.contains_key(&source.id) => {
                    tx.execute("UPDATE sources SET facts = ?2 WHERE id = ?1", (&source.id, data))?;
                }
                _ => {}
            }
        }
        tx.execute(
            "UPDATE profile SET revision = revision + 1, report_zone = ?1, generated_at = ?2",
            (view.report_zone, checked.generated_at()),
        )?;
    }
    integrity::record_commit(&tx)?;
    #[cfg(test)]
    super::tests::checkpoint("before-commit");
    tx.commit()?;
    Ok(())
}

pub(super) fn confirmed(db: &Connection, mode: Mode) -> Result<Option<CheckedV2>> {
    let tx = db.unchecked_transaction()?;
    integrity::verify_publication(&tx)?;
    let bytes: Option<Vec<u8>> =
        tx.query_row("SELECT confirmed_json FROM profile", [], |r| r.get(0))?;
    tx.commit()?;
    Ok(bytes.map(|json| validate_v2(&json, mode)).transpose()?)
}

pub(super) fn confirmation_matches(db: &Connection, bytes: &[u8]) -> Result<bool> {
    match integrity::verify_publication(db) {
        Ok(()) => {}
        Err(StoreError::CorruptDatabase) => return Ok(false),
        Err(error) => return Err(error),
    }
    Ok(db.query_row(
        "SELECT confirmed_json IS ?1 FROM profile",
        [bytes],
        |row| row.get(0),
    )?)
}

pub(super) fn confirm(db: &mut Connection, revision: i64, bytes: &[u8]) -> Result<()> {
    // 仅在文件替换后确认。中断重试时按已提交修订检查，不能误确认其他版本。
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    integrity::verify_commit(&tx)?;
    let updated = tx.execute(
        "UPDATE profile SET published = revision, confirmed_json = ?2 WHERE revision = ?1",
        (revision, bytes),
    )?;
    if updated != 1 {
        return Err(StoreError::StaleRefresh);
    }
    integrity::record_publication(&tx)?;
    tx.commit()?;
    Ok(())
}
