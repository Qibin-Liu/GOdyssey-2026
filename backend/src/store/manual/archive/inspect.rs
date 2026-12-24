use std::{collections::BTreeSet, io::Read};

use rusqlite::{Connection, OpenFlags, ffi};
use sha2::{Digest, Sha256};

use super::*;
use crate::store::{manual::{Ledger, Record, model}, sql};

// 不能把操作系统拒绝访问、未知格式或另一档案当成“可以覆盖的损坏”。
#[derive(Debug)]
pub(super) enum Fault {
    Damaged,
    Protected,
}

impl From<rusqlite::Error> for Fault {
    fn from(error: rusqlite::Error) -> Self {
        match error.sqlite_error().map(|e| e.extended_code & 0xff) {
            Some(ffi::SQLITE_NOTADB | ffi::SQLITE_CORRUPT) => Self::Damaged,
            _ => Self::Protected,
        }
    }
}

impl From<ManualError> for Fault {
    fn from(_: ManualError) -> Self {
        Self::Protected
    }
}

type Checked<T> = std::result::Result<T, Fault>;

fn verify_record(record: &Record, revision: i64) -> Checked<()> {
    let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
    if !model::valid_key(&record.id)
        || !record.input.work_id.as_deref().is_some_and(model::valid_key)
        || !(1..=revision).contains(&record.facts_revision)
        || record.platform_anchor.as_deref().is_some_and(|key| !hash(key))
        || record.approvals.keys().any(|key| !hash(key))
    {
        return Err(Fault::Damaged);
    }
    Ok(())
}

fn verify_ledger(ledger: &Ledger) -> Checked<()> {
    let mut seen = BTreeSet::new();
    for (position, record) in &ledger.entries {
        if !(1..=ledger.revision).contains(position) || !seen.insert(&record.id) {
            return Err(Fault::Damaged);
        }
        verify_record(record, ledger.revision)?;
    }
    if let Some(undo) = &ledger.undo {
        if !(1..=ledger.revision).contains(&undo.position) {
            return Err(Fault::Damaged);
        }
        let current = ledger.entries.get(&undo.position);
        match &undo.before {
            Some(before) => {
                verify_record(before, ledger.revision)?;
                if current.is_some_and(|now| now.id != before.id)
                    || (current.is_none() && seen.contains(&before.id))
                {
                    return Err(Fault::Damaged);
                }
            }
            None if current.is_none() => return Err(Fault::Damaged),
            None => {}
        }
    }
    Ok(())
}

fn known_schema(db: &Connection) -> Checked<()> {
    let mut sql = db.prepare(
        "SELECT sql FROM sqlite_schema WHERE substr(name, 1, 7) != 'sqlite_' ORDER BY name",
    )?;
    let actual = sql.query_map([], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<BTreeSet<_>>>()?;
    let ddl = include_str!("../schema.sql").lines()
        .filter(|line| !line.trim_start().starts_with("--")).collect::<Vec<_>>().join("\n");
    let expected: BTreeSet<_> = ddl.split(';').map(str::trim)
        .filter(|text| text.starts_with("CREATE TABLE")).map(str::to_owned).collect();
    // 同时允许不同平台检出代码时的 CRLF 与 LF。
    let actual: BTreeSet<_> = actual.into_iter().map(|s| s.replace("\r\n", "\n")).collect();
    if actual != expected {
        return Err(Fault::Protected);
    }
    Ok(())
}

type Verified = (Connection, [u8; 16], Stamp);
type Revision = (i64, [u8; 32]);

fn conflicts_with_primary((revision, checksum): Revision, (current, original): Revision) -> bool {
    revision > current || (revision == current && checksum != original)
}

pub(super) fn verify(path: &Path, alias: &str, expected: Option<&[u8; 16]>) -> Checked<Verified> {
    verify_candidate(path, alias, expected, None)?.ok_or(Fault::Protected)
}

fn verify_candidate(
    path: &Path, alias: &str, expected: Option<&[u8; 16]>, baseline: Option<Revision>,
) -> Checked<Option<Verified>> {
    files::check_file(path).map_err(|_| Fault::Protected)?;
    if fs::metadata(path).map_err(|_| Fault::Protected)?.len() == 0 {
        return Err(Fault::Damaged);
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")?;
    let tx = db.unchecked_transaction()?;
    // 保留损坏文件的 SQLITE_NOTADB / SQLITE_CORRUPT 分类，不能吞成通用的不可用。
    let format: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if !matches!(format, db::V1 | db::V2) {
        return Err(Fault::Protected);
    }
    known_schema(&tx)?;
    let (owner, instance): (String, [u8; 16]) = tx.query_row(
        "SELECT alias, instance FROM manual_profile WHERE singleton = 1", [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if owner != alias || expected.is_some_and(|id| id != &instance) {
        return Err(Fault::Protected);
    }
    if let Some(current) = baseline {
        // 活跃连接只需排除已落后的主库。修订号和校验值只能用于跳过旧版或同版，
        // 不能凭副本自报的较新修订阻止用户操作。可疑副本仍在同一读事务内完整核验。
        let candidate: Revision = tx.query_row(
            "SELECT revision, checksum FROM manual_profile WHERE singleton = 1", [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        if !conflicts_with_primary(candidate, current) {
            return Ok(None);
        }
    }
    sql::quick_check(&tx).map_err(|e| match e {
        StoreError::CorruptDatabase => Fault::Damaged,
        StoreError::Database(Some(code)) if matches!(code & 0xff, ffi::SQLITE_CORRUPT | ffi::SQLITE_NOTADB) => {
            Fault::Damaged
        }
        _ => Fault::Protected,
    })?;
    // 明确不匹配才标为损坏。读取失败或当前版本不认识的有效内容，不能据此授权替换。
    if !db::checksum_matches(&tx, &instance)? {
        return Err(Fault::Damaged);
    }
    let ledger = Ledger::read_verified(&tx)?;
    verify_ledger(&ledger)?;
    let stamp = Stamp {
        format, revision: ledger.revision, checksum: db::stored_checksum(&tx)?,
        entries: ledger.entries.len(), can_undo: ledger.undo.is_some(),
    };
    tx.commit()?;
    Ok(Some((db, instance, stamp)))
}

fn file_digest(path: &Path) -> Result<[u8; 32]> {
    let mut file = File::open(path)?;
    let mut buffer = [0u8; 32 * 1024];
    let mut hash = Sha256::new();
    loop {
        let count = file.read(&mut buffer)?;
        if count == 0 {
            return Ok(hash.finalize().into());
        }
        hash.update(&buffer[..count]);
    }
}

impl ManualArchive {
    pub(super) fn marker(&self) -> Result<Option<[u8; 16]>> {
        let marker = self.directory.join(db::MARKER);
        files::check_file(&marker)?;
        if !marker.try_exists()? {
            return Ok(None);
        }
        if fs::metadata(&marker)?.len() != 16 {
            return Err(ManualError::Unavailable);
        }
        Ok(Some(fs::read(marker)?.try_into().map_err(|_| ManualError::Unavailable)?))
    }

    fn point(
        &self, slot: ArchiveSlot, instance: &[u8; 16], baseline: Option<Revision>,
    ) -> Result<Option<(Stamp, ArchivePoint)>> {
        let name = slot.filename();
        recovery::check_paths(&self.directory, name, false)?;
        let path = self.directory.join(name);
        if !path.try_exists()? {
            return Ok(None);
        }
        let Some((_, _, stamp)) = verify_candidate(&path, &self.alias, Some(instance), baseline)
            .map_err(|_| ManualError::Unavailable)? else {
            return Ok(None);
        };
        let at: DateTime<Utc> = fs::metadata(&path)?.modified()?.into();
        let point = ArchivePoint {
            slot,
            revision: stamp.revision.to_string(),
            entries: stamp.entries,
            can_undo: stamp.can_undo,
            modified_at: at.to_rfc3339_opts(SecondsFormat::Secs, true),
        };
        Ok(Some((stamp, point)))
    }

    pub(in crate::store::manual) fn check_baseline(
        &self, instance: &[u8; 16], revision: i64, checksum: [u8; 32],
    ) -> Result<()> {
        // 与 scan 使用同一套槽位、归属和内容检查。失效副本单列为 unusable，
        // 不能让健康的主库停止工作。只有可恢复的版本才会令主库落后。
        for slot in ArchiveSlot::ALL {
            if let Ok(Some(_)) = self.point(slot, instance, Some((revision, checksum))) {
                return Err(ManualError::Unavailable);
            }
        }
        Ok(())
    }

    pub(super) fn scan(&self) -> Result<Scan> {
        let instance = self.marker()?;
        recovery::check_paths(&self.directory, db::FILE, true)?;
        let path = self.directory.join(db::FILE);
        if !path.try_exists()? {
            recovery::check_paths(&self.directory, db::FILE, false)?;
        }
        let mut current = None;
        let mut original = None;
        let mut copies = BTreeMap::new();
        let mut points = vec![];
        let mut unusable = vec![];
        let mut primary = PrimaryState::Empty;
        if let Some(id) = &instance {
            primary = if !path.try_exists()? {
                PrimaryState::Missing
            } else {
                match verify(&path, &self.alias, Some(id)) {
                    Ok((_, _, stamp)) => {
                        current = Some(stamp);
                        PrimaryState::Ready
                    }
                    Err(Fault::Damaged) => {
                        original = Some(file_digest(&path)?);
                        PrimaryState::Damaged
                    }
                    Err(Fault::Protected) => return Err(ManualError::Unavailable),
                }
            };
            for slot in ArchiveSlot::ALL {
                match self.point(slot, id, None) {
                    Ok(None) => {}
                    Ok(Some((stamp, point))) => {
                        copies.insert(slot, stamp);
                        points.push(point);
                    }
                    Err(_) => unusable.push(slot),
                }
            }
        } else if path.try_exists()? || self.has_history()? {
            // 没有独立实例标识时无法证明归属。不能认领这批文件，也不能初始化覆盖。
            return Err(ManualError::Unavailable);
        }
        if let Some(now) = &current
            && copies.values().any(|p| {
                conflicts_with_primary((p.revision, p.checksum), (now.revision, now.checksum))
            })
        {
            primary = PrimaryState::Behind;
        }
        let autos: Vec<_> = ArchiveSlot::AUTO.iter().filter_map(|s| copies.get(s)).collect();
        let automatic = match &current {
            None if primary == PrimaryState::Empty => AutomaticState::Empty,
            None if !autos.is_empty() => AutomaticState::Recoverable,
            Some(_) if primary == PrimaryState::Behind && !autos.is_empty() => AutomaticState::Recoverable,
            Some(now) if autos.contains(&now) => AutomaticState::Current,
            Some(now) if now.revision == 0 && autos.is_empty() => AutomaticState::Empty,
            Some(_) if !autos.is_empty() => AutomaticState::Outdated,
            _ => AutomaticState::Unavailable,
        };
        let version = digest((
            "manual-backups", &self.directory, &self.alias, instance, primary, &current, original,
            &copies, &unusable,
        ))?;
        let status = ArchiveStatus {
            version, primary, automatic,
            revision: current.as_ref().map(|s| s.revision.to_string()),
            entries: current.as_ref().map(|s| s.entries),
            points, unusable,
        };
        Ok(Scan { instance, current, damaged: original, copies, status })
    }
}
