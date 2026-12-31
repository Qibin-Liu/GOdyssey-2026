//! 独立的本机手填备份。自动轮换与用户保留的还原点分别管理，任何恢复都需要明确确认。
mod inspect;
mod portable;
mod transfer;
pub use transfer::TransferPreview;
mod write;

pub use portable::PortablePreview;

use std::{
    collections::BTreeMap,
    fs::{self, File},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};

use super::{ManualError, ManualStore, Result, db, digest};
use crate::store::{StoreError, files, recovery};

const PUBLISH_LOCK: &str = "manual.backup.lock";
const LIVE_LOCK: &str = "manual.live.lock";
const V1_HISTORY: &str = "manual.before-v2";

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ArchiveSlot {
    AutoA,
    AutoB,
    Saved,
    BeforeRestore,
    BeforeReturn,
}

impl ArchiveSlot {
    const ALL: [Self; 5] = [
        Self::AutoA, Self::AutoB, Self::Saved, Self::BeforeRestore, Self::BeforeReturn,
    ];
    const AUTO: [Self; 2] = [Self::AutoA, Self::AutoB];

    fn filename(self) -> &'static str {
        match self {
            Self::AutoA => "manual.auto-a.sqlite3",
            Self::AutoB => "manual.auto-b.sqlite3",
            Self::Saved => "manual.saved.sqlite3",
            Self::BeforeRestore => "manual.before-restore.sqlite3",
            Self::BeforeReturn => "manual.before-return.sqlite3",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PrimaryState {
    Empty,
    Ready,
    Missing,
    Damaged,
    Behind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AutomaticState {
    Empty,
    Current,
    Outdated,
    Recoverable,
    Unavailable,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivePoint {
    pub slot: ArchiveSlot,
    pub revision: String,
    pub entries: usize,
    pub can_undo: bool,
    pub modified_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveStatus {
    pub version: String,
    pub primary: PrimaryState,
    pub automatic: AutomaticState,
    pub revision: Option<String>,
    pub entries: Option<usize>,
    pub points: Vec<ArchivePoint>,
    pub unusable: Vec<ArchiveSlot>,
}

#[derive(Clone, PartialEq, Eq, Serialize)]
struct Stamp {
    format: i64,
    revision: i64,
    checksum: [u8; 32],
    entries: usize,
    can_undo: bool,
}

struct Scan {
    instance: Option<[u8; 16]>,
    current: Option<Stamp>,
    damaged: Option<[u8; 32]>,
    copies: BTreeMap<ArchiveSlot, Stamp>,
    status: ArchiveStatus,
}

impl Scan {
    fn ensure_version(&self, version: &str) -> Result<()> {
        if version != self.status.version {
            return Err(ManualError::VersionConflict);
        }
        Ok(())
    }

    fn ready(&self) -> Result<(&[u8; 16], &Stamp)> {
        if self.status.primary != PrimaryState::Ready {
            return Err(ManualError::Unavailable);
        }
        Ok((
            self.instance.as_ref().ok_or(ManualError::Unavailable)?,
            self.current.as_ref().ok_or(ManualError::Unavailable)?,
        ))
    }
}

/// 仅接受可信 Rust 宿主指定的档案。页面只可使用固定槽位和状态版本。
pub struct ManualArchive {
    pub(super) directory: PathBuf,
    alias: String,
    _owner: Option<File>,
}

impl ManualArchive {
    pub fn new(root: &Path, alias: &str) -> Result<Self> {
        ManualStore::validate_target(root, alias)?;
        Ok(Self::at(&files::profile_directory(root, alias)?, alias))
    }

    pub(super) fn at(directory: &Path, alias: &str) -> Self {
        Self { directory: directory.to_owned(), alias: alias.to_owned(), _owner: None }
    }

    /// 独立工具在替换文件前额外取得宿主写锁，兼容还没有手填连接锁的旧版应用。
    /// 已经通过 DesktopHost 绑定的应用由宿主持锁，不可重复申请此锁。
    pub fn standalone(root: &Path, alias: &str) -> Result<Self> {
        let mut archive = Self::new(root, alias)?;
        archive._owner = Some(files::lock(&archive.directory)?);
        Ok(archive)
    }

    pub(super) fn guard(&self, exclusive: bool) -> Result<File> {
        files::check_directories(&self.directory)?;
        Ok(files::lock_file(&self.directory, LIVE_LOCK, !exclusive)?)
    }

    pub(super) fn verify_live(&self, expected: &[u8; 16]) -> Result<()> {
        // 已打开的 SQLite 连接仍可能读写原文件。外部移走标识或整个档案后，
        // 不能继续把连接上的变更当成当前目录里的一次成功保存。
        files::check_directories(&self.directory)?;
        recovery::check_paths(&self.directory, db::FILE, true)?;
        if self.marker()?.as_ref() != Some(expected) || !self.directory.join(db::FILE).try_exists()? {
            return Err(ManualError::Unavailable);
        }
        Ok(())
    }

    fn publisher(&self) -> Result<File> {
        // 常规轮换在提交后申请锁。首次升级在写入任何页之前持锁保全 v1，
        // 发布者只读取主库，不在持锁期间申请主库写事务。
        let start = Instant::now();
        loop {
            match files::lock_file(&self.directory, PUBLISH_LOCK, false) {
                Ok(lock) => return Ok(lock),
                Err(StoreError::Busy) if start.elapsed() < Duration::from_secs(2) => {
                    std::thread::sleep(Duration::from_millis(15));
                }
                Err(e) => return Err(e.into()),
            }
        }
    }

    pub(super) fn has_history(&self) -> Result<bool> {
        // 只探测保留目录，不枚举用户文件。标识与常规槽位全丢失时仍不能认领旧档案。
        let history = self.directory.join(V1_HISTORY);
        files::check_directories(&history)?;
        if history.try_exists()? {
            return Ok(true);
        }
        for slot in ArchiveSlot::ALL {
            // 即使主文件丢失，也不能在残留日志或无法辨认的链接旁初始化另一份同名档案。
            recovery::check_paths(&self.directory, slot.filename(), false)?;
            if self.directory.join(slot.filename()).try_exists()? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// 仅返回计数、版本和可用性，不返回档案路径、标题、备注、来源或内部实例标识。
    pub fn status(&self) -> Result<ArchiveStatus> {
        let _live = self.guard(false)?;
        let _publisher = self.publisher()?;
        Ok(self.scan()?.status)
    }

    /// 保存一个独立的用户还原点。自动备份不占用此槽位。
    pub fn save(&self, expected_version: &str) -> Result<ArchiveStatus> {
        let _live = self.guard(false)?;
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        scan.ensure_version(expected_version)?;
        self.publish(&scan, ArchiveSlot::Saved)?;
        Ok(self.scan()?.status)
    }

    /// 对照已展示的备份状态，拒绝旧确认。调用前释放此档案所有 ManualStore 连接。
    pub fn restore(&self, slot: ArchiveSlot, expected_version: &str) -> Result<ArchiveStatus> {
        let _exclusive = self.guard(true)?;
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        scan.ensure_version(expected_version)?;
        let selected = scan.copies.get(&slot).ok_or(ManualError::NotFound)?;
        let id = scan.instance.as_ref().ok_or(ManualError::Unavailable)?;
        let source = self.source(slot.filename(), id, selected)?;
        self.restore_from(&scan, Some(slot), source, id, selected)?;
        self.after_restore(Some(slot))
    }

    fn after_restore(&self, selected: Option<ArchiveSlot>) -> Result<ArchiveStatus> {
        let updated = self.scan()?;
        // 主库替换已成功，补做自动备份不应把恢复报告成失败。
        if self.rotate(&updated, selected).is_ok() {
            return Ok(self.scan()?.status);
        }
        Ok(updated.status)
    }

    // 批量导入前必须保全当前版本（包括空档），也要留一槽用于提交后的轮换。
    // 不占用用户固定还原点和“回到恢复前”槽位。
    pub(super) fn protect_batch(
        &self, instance: &[u8; 16], revision: i64, checksum: [u8; 32],
    ) -> Result<()> {
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        let (id, current) = scan.ready()?;
        if id != instance || current.revision != revision || current.checksum != checksum {
            return Err(ManualError::VersionConflict);
        }
        if ArchiveSlot::AUTO.iter().any(|s| scan.status.unusable.contains(s)) {
            return Err(ManualError::Unavailable);
        }
        if ArchiveSlot::AUTO.iter().any(|s| scan.copies.get(s) == Some(current)) {
            return Ok(());
        }
        let slot = ArchiveSlot::AUTO.into_iter()
            .min_by_key(|s| scan.copies.get(s).map(|p| p.revision))
            .ok_or(ManualError::Unavailable)?;
        self.publish(&scan, slot)
    }

    fn rotate(&self, scan: &Scan, selected: Option<ArchiveSlot>) -> Result<()> {
        let (_, current) = scan.ready()?;
        if current.revision == 0 || scan.status.automatic == AutomaticState::Current {
            return Ok(());
        }
        // 跨版本恢复不能用刚升级的 v2 覆盖所选的 v1 自动副本。同版本仍正常轮换。
        // 若另一槽是唯一的更新版本（例如原库已丢失），本次不强行轮换。
        let protected = selected.filter(|s| {
            ArchiveSlot::AUTO.contains(s) && current.format == db::V2
                && scan.copies.get(s).is_some_and(|old| old.format == db::V1)
        });
        let slot = ArchiveSlot::AUTO.into_iter()
            .filter(|s| Some(*s) != protected && !scan.status.unusable.contains(s))
            .min_by_key(|s| scan.copies.get(s).map(|p| p.revision))
            .ok_or(ManualError::Unavailable)?;
        if let Some(original) = protected.and_then(|s| scan.copies.get(&s))
            && let Some(other) = scan.copies.get(&slot)
            && other.revision > original.revision
            && !scan.copies.iter().any(|(&s, p)| s != slot && p == other)
        {
            return Err(ManualError::Unavailable);
        }
        self.publish(scan, slot)
    }
}

impl ManualStore {
    /// 备份状态与手填列表独立，备份不可用也能区分已提交和未提交。
    pub fn backup_status(&self) -> Result<ArchiveStatus> {
        self.archive.status()
    }

    pub(super) fn on_open(&self) -> Result<()> {
        let publisher = self.archive.publisher().ok();
        let scan = self.archive.scan()?;
        if scan.status.primary != PrimaryState::Ready || scan.instance != Some(self.instance) {
            return Err(ManualError::Unavailable);
        }
        if publisher.is_some() {
            self.archive.clear_staging();
            let _ = self.archive.rotate(&scan, None);
        }
        Ok(())
    }

    pub(super) fn refresh_automatic(&self) {
        if let Ok(_publisher) = self.archive.publisher()
            && let Ok(scan) = self.archive.scan()
            && scan.instance == Some(self.instance)
        {
            let _ = self.archive.rotate(&scan, None);
        }
    }
}
