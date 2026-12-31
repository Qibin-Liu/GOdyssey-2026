//! 个人换机文件。只迁移已经核对的业务记录；不打包目录、SQLite 页、凭据或诊断。
//! 在本机新目录逐表重建并以正常入口重开，最后一次重命名才让新档案可见。
use super::super::{Ledger, NotebookContent, ProfileStore, checkpoint::LibraryImage};
use super::*;
use crate::store::{BackupState, platform};
use rusqlite::{Connection, OpenFlags};
use sha2::{Digest, Sha256};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};

const FILE: &str = "GOdyssey.transfer";
const MAGIC: &[u8] = b"GOdyssey.private.transfer.v1\n";
const LIMIT: u64 = 128 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferPreview {
    pub version: String,
    pub created_at: String,
    pub bytes: u64,
    pub entries: usize,
    pub sources: usize,
    pub games: usize,
    pub points: usize,
    pub pages: usize,
    pub links: usize,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Transfer {
    alias: String,
    created_at: String,
    instance: [u8; 16],
    manual: ManualImage,
    points: Vec<(ArchiveSlot, ManualImage)>,
    library: Option<LibraryImage>,
    notebook: NotebookContent,
}

// 还原时只执行内置 schema 和固定参数语句，文件内没有 SQL 或由它决定的路径。
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ManualImage {
    format: i64,
    revision: i64,
    checksum: [u8; 32],
    undo: Option<String>,
    entries: Vec<(i64, String)>,
    receipts: Vec<(String, String)>,
}

impl ManualImage {
    fn read(db: &Connection, stamp: &Stamp) -> Result<Self> {
        if stamp.checksum != db::stored_checksum(db)? {
            return Err(ManualError::VersionConflict);
        }
        let undo = db.query_row("SELECT undo FROM manual_profile", [], |r| r.get(0))?;
        let entries = db
            .prepare("SELECT position, body FROM entries ORDER BY position")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let receipts = db
            .prepare("SELECT request_hash, payload_hash FROM receipts ORDER BY request_hash")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?;
        Ok(Self {
            format: stamp.format,
            revision: stamp.revision,
            checksum: stamp.checksum,
            undo,
            entries,
            receipts,
        })
    }

    fn write(&self, path: &Path, alias: &str, instance: &[u8; 16]) -> Result<()> {
        if !matches!(self.format, db::V1 | db::V2) || self.revision < 0 || self.revision == i64::MAX
        {
            return Err(ManualError::TransferDamaged);
        }
        let mut db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )?;
        db.execute_batch("PRAGMA trusted_schema = OFF; PRAGMA synchronous = FULL;")?;
        let tx = db.transaction()?;
        tx.execute_batch(include_str!("../schema.sql"))?;
        tx.pragma_update(None, "user_version", self.format)?;
        tx.execute(
            "INSERT INTO manual_profile(singleton, alias, instance, revision, undo, checksum)
             VALUES(1, ?1, ?2, ?3, ?4, ?5)",
            (alias, instance, self.revision, &self.undo, self.checksum),
        )?;
        {
            let mut insert = tx.prepare("INSERT INTO entries(position, body) VALUES (?1, ?2)")?;
            for (position, body) in &self.entries {
                if *position > self.revision {
                    return Err(ManualError::TransferDamaged);
                }
                insert.execute((position, body))?;
            }
            let mut insert =
                tx.prepare("INSERT INTO receipts(request_hash, payload_hash) VALUES (?1, ?2)")?;
            for (key, value) in &self.receipts {
                if ![key, value]
                    .iter()
                    .all(|text| text.len() == 64 && text.bytes().all(|c| c.is_ascii_hexdigit()))
                {
                    return Err(ManualError::TransferDamaged);
                }
                insert.execute((key, value))?;
            }
        }
        Ledger::read(&tx, instance)?;
        tx.commit()?;
        Ok(())
    }
}

fn verify_cursors(profile: &ProfileStore, image: &LibraryImage) -> Result<()> {
    for (id, _, cursor) in &image.sources {
        let Some(bytes) = cursor.as_deref().filter(|data| !data.is_empty()) else {
            continue;
        };
        // 未知私有游标可能来自其他宿主，不猜测其格式，也不原样导出。
        if id.starts_with("psn-local-") {
            platform::psn_cards(profile, id).map_err(|_| ManualError::Unavailable)?;
        } else if id.starts_with("nintendo-local-") {
            platform::switch_cards(profile, id).map_err(|_| ManualError::Unavailable)?;
        } else if !id.starts_with("steam-local-")
            || !bytes
                .strip_prefix(b"steam-account-v1:")
                .is_some_and(|s| s.len() == 64 && s.iter().all(u8::is_ascii_hexdigit))
        {
            return Err(ManualError::Unavailable);
        }
    }
    Ok(())
}

fn target(root: &Path, alias: &str) -> Result<PathBuf> {
    ManualStore::validate_target(root, alias)?;
    let dir = root.join("profiles").join(format!("p-{alias}"));
    files::check_directories(&dir)?;
    Ok(dir)
}

fn check_empty(root: &Path, alias: &str) -> Result<PathBuf> {
    let dir = target(root, alias)?;
    if dir.try_exists()? {
        return Err(ManualError::ProfileExists);
    }
    Ok(dir)
}

struct Staged {
    _container: tempfile::TempDir,
    profile: PathBuf,
    preview: TransferPreview,
}

struct LimitedWriter<'a> {
    file: &'a mut File,
    written: u64,
    hash: Sha256,
}
impl Write for LimitedWriter<'_> {
    fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
        self.written += data.len() as u64;
        if self.written > LIMIT {
            return Err(std::io::ErrorKind::FileTooLarge.into());
        }
        self.file.write_all(data)?;
        self.hash.update(data);
        Ok(data.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}

fn read_file(path: &Path) -> Result<(Transfer, [u8; 32], u64)> {
    files::check_file(path)?;
    let file = File::open(path)?;
    if file.metadata()?.len() > LIMIT {
        return Err(ManualError::TransferTooLarge);
    }
    let mut data = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut data)?;
    let len = data.len() as u64;
    if len > LIMIT {
        return Err(ManualError::TransferTooLarge);
    }
    let bytes = data
        .strip_prefix(MAGIC)
        .ok_or(ManualError::TransferDamaged)?;
    let (expected, json) = bytes
        .split_at_checked(32)
        .ok_or(ManualError::TransferDamaged)?;
    let hash: [u8; 32] = Sha256::digest(json).into();
    if expected != hash {
        return Err(ManualError::TransferDamaged);
    }
    let payload = serde_json::from_slice(json).map_err(|_| ManualError::TransferDamaged)?;
    Ok((payload, hash, len))
}

fn stage(root: &Path, alias: &str, path: &Path) -> Result<Staged> {
    let (data, hash, bytes) = read_file(path)?;
    if data.alias != alias
        || data.points.len() > ArchiveSlot::ALL.len()
        || data.created_at.parse::<DateTime<Utc>>().is_err()
    {
        return Err(ManualError::TransferDamaged);
    }
    data.notebook.validate()?;
    let (pages, links) = data.notebook.counts();
    let staging = tempfile::Builder::new()
        .prefix(".godyssey-transfer-")
        .tempdir_in(root)?;
    let profile = files::profile_directory(staging.path(), alias)?;
    files::save_marker(&profile, db::MARKER, &data.instance)?;
    data.manual
        .write(&profile.join(db::FILE), alias, &data.instance)?;
    let mut seen = std::collections::BTreeSet::new();
    for (slot, copy) in &data.points {
        if !seen.insert(*slot) {
            return Err(ManualError::TransferDamaged);
        }
        copy.write(&profile.join(slot.filename()), alias, &data.instance)?;
    }
    if let Some(image) = &data.library {
        let mut library = ProfileStore::open(staging.path(), alias)?;
        image.install(&mut library, true)?;
        verify_cursors(&library, image)?;
        if image.revision > 0 && library.backup_state() != BackupState::Current {
            return Err(ManualError::Unavailable);
        }
    }
    // 与正常应用走同一套重开、自动备份、平台确认版以及手填重叠核对。
    let (mut store, mut library) = ManualStore::open_local(staging.path(), alias)?;
    let loaded = library.as_mut().map(|p| p.load()).transpose()?;
    if loaded.as_ref().is_some_and(|l| l.pending_error.is_some()) {
        return Err(ManualError::Unavailable);
    }
    let snapshot = loaded.and_then(|l| l.snapshot);
    let list = store.list(snapshot.as_ref())?;
    let sources = platform::connected_sources(snapshot.as_ref());
    let status = store.backup_status()?;
    if !status.unusable.is_empty()
        || !seen
            .iter()
            .all(|slot| status.points.iter().any(|p| p.slot == *slot))
        || list.entries.len() != data.manual.entries.len()
    {
        return Err(ManualError::TransferDamaged);
    }
    if pages + links > 0 {
        store.save_notebook(&store.notebook()?.revision, data.notebook)?;
        if store.notebook()?.content.counts() != (pages, links) {
            return Err(ManualError::TransferDamaged);
        }
    }
    drop((store, library));
    let preview = TransferPreview {
        version: digest(("transfer-v1", root, alias, hash))?,
        created_at: data.created_at,
        bytes,
        entries: list.entries.len(),
        sources: sources.len(),
        games: sources.iter().map(|s| s.game_count).sum(),
        points: data.points.len(),
        pages,
        links,
    };
    #[cfg(unix)]
    File::open(&profile)?.sync_all()?;
    Ok(Staged {
        _container: staging,
        profile,
        preview,
    })
}

impl ManualStore {
    /// 检查文件名是否存在，不读取内容，不提前创建目标档案或认领档案。
    pub fn transfer_pending(root: &Path, alias: &str) -> Result<bool> {
        if target(root, alias)?.try_exists()? {
            return Ok(false);
        }
        match fs::symlink_metadata(root.join(FILE)) {
            Ok(_) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e.into()),
        }
    }

    pub fn inspect_transfer(root: &Path, alias: &str) -> Result<TransferPreview> {
        check_empty(root, alias)?;
        let staged = stage(root, alias, &root.join(FILE))?;
        Ok(staged.preview)
    }

    /// 仅新解压、未初始化过的个人档案可接收。保留原件，拒绝合并或替换。
    pub fn receive_transfer(root: &Path, alias: &str, expected: &str) -> Result<TransferPreview> {
        check_empty(root, alias)?;
        let _guard = files::lock_file(root, "transfer.lock", false)?;
        let staged = stage(root, alias, &root.join(FILE))?;
        if staged.preview.version != expected {
            return Err(ManualError::VersionConflict);
        }
        let profiles = root.join("profiles");
        files::check_directories(&profiles)?;
        fs::create_dir_all(&profiles)?;
        let destination = check_empty(root, alias)?;
        fs::rename(&staged.profile, &destination)?;
        #[cfg(unix)]
        File::open(&profiles)?.sync_all()?;
        Ok(staged.preview)
    }

    pub fn export_transfer(
        &mut self,
        library: Option<&ProfileStore>,
        expected: &str,
    ) -> Result<TransferPreview> {
        let dir = &self.archive.directory;
        let alias = &self.archive.alias;
        let root = dir
            .parent()
            .and_then(Path::parent)
            .ok_or(ManualError::Unavailable)?;
        if &target(root, alias)? != dir
            || library.is_some_and(|p| p.directory != *dir)
            || library.is_none() && super::super::has_platform_history(dir)?
        {
            return Err(ManualError::Unavailable);
        }
        let output = root.join(FILE);
        files::check_file(&output)?;
        if output.try_exists()? {
            return Err(ManualError::TransferExists);
        }
        let snapshot = library.map(ProfileStore::latest).transpose()?.flatten();
        let platform_version = super::super::platform_version(snapshot.as_ref())?;
        let _notes = files::lock_file(dir, "memories.lock", false)?;
        let notebook = self.notebook()?.content;
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let _publisher = self.archive.publisher()?;
        let scan = self.archive.scan()?;
        let (id, stamp) = scan.ready()?;
        if *id != self.instance || !scan.status.unusable.is_empty() {
            return Err(ManualError::Unavailable);
        }
        let ledger = Ledger::read(&tx, id)?;
        if ledger.version(id, &platform_version, stamp.checksum)? != expected {
            return Err(ManualError::VersionConflict);
        }
        let manual = ManualImage::read(&tx, stamp)?;
        let mut points = Vec::new();
        for (&slot, stamp) in &scan.copies {
            let copy = self.archive.source(slot.filename(), id, stamp)?;
            points.push((slot, ManualImage::read(&copy, stamp)?));
        }
        let image = library.map(LibraryImage::capture).transpose()?;
        if let (Some(profile), Some(image)) = (library, &image) {
            verify_cursors(profile, image)?;
        }
        let data = Transfer {
            alias: alias.clone(),
            instance: *id,
            notebook,
            manual,
            points,
            library: image,
            created_at: platform::utc_now().to_rfc3339_opts(SecondsFormat::Secs, true),
        };
        let mut file = tempfile::Builder::new()
            .prefix(".godyssey-")
            .suffix(".part")
            .tempfile_in(root)?;
        file.write_all(MAGIC)?;
        file.write_all(&[0; 32])?;
        let mut sink = LimitedWriter {
            file: file.as_file_mut(),
            written: MAGIC.len() as u64 + 32,
            hash: Sha256::new(),
        };
        let result = {
            let mut writer = BufWriter::new(&mut sink);
            serde_json::to_writer(&mut writer, &data)
                .and_then(|_| writer.flush().map_err(serde_json::Error::io))
        };
        drop(data);
        if sink.written > LIMIT {
            return Err(ManualError::TransferTooLarge);
        }
        result?;
        let hash = sink.hash;
        file.seek(SeekFrom::Start(MAGIC.len() as u64))?;
        file.write_all(&hash.finalize())?;
        file.as_file().sync_all()?;
        let preview = stage(root, alias, file.path())?.preview;
        self.archive.verify_live(&self.instance)?;
        tx.commit()?;
        file.persist_noclobber(&output).map_err(|e| e.error)?;
        #[cfg(unix)]
        File::open(root)?.sync_all()?;
        Ok(preview)
    }
}
