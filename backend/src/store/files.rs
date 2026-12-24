use std::{
    fs::{self, File, OpenOptions, TryLockError},
    io::{self, Write},
    path::{Component, Path, PathBuf},
};

use super::{ProfileStore, Result, StoreError, sql};
use crate::{CheckedV2, Mode, validate_v2};

pub(super) const CURRENT: &str = "library_snapshot.json";
pub(super) const PREVIOUS: &str = "library_snapshot.previous.json";
pub(super) const STAGING: &str = ".library_snapshot.tmp";

pub(super) fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // 包括符号链接和目录联接点。
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.is_symlink()
    }
}

pub(super) fn validate_alias(alias: &str) -> Result<()> {
    // 只允许单个别名。固定前缀避开 Windows 设备名，统一小写避免大小写别名碰撞。
    let valid = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_';
    if !(1..=64).contains(&alias.len()) || !alias.bytes().all(valid) {
        return Err(StoreError::InvalidProfile);
    }
    Ok(())
}

pub(super) fn local_path(path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return false;
        };
        if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) {
            return false;
        }
        if path.components().any(|c| matches!(c, Component::Normal(s) if s.to_string_lossy().contains(':'))) {
            return false;
        }
    }
    true
}

pub(super) fn check_directories(path: &Path) -> Result<()> {
    // 先检查纯路径，UNC 或设备路径在访问文件系统之前就必须返回。
    if !local_path(path) {
        return Err(StoreError::InvalidProfile);
    }
    let ancestors: Vec<_> = path.ancestors().collect();
    let mut existing = None;
    for directory in ancestors.into_iter().rev() {
        match fs::symlink_metadata(directory) {
            Ok(meta) if meta.is_dir() && !is_link(&meta) => existing = Some(directory),
            Err(e) if e.kind() == io::ErrorKind::NotFound => break,
            _ => return Err(StoreError::InvalidProfile),
        }
    }
    if !local_path(&existing.ok_or(StoreError::InvalidProfile)?.canonicalize()?) {
        return Err(StoreError::InvalidProfile);
    }
    Ok(())
}

pub(super) fn profile_directory(root: &Path, alias: &str) -> Result<PathBuf> {
    validate_alias(alias)?;
    check_directories(root)?;
    fs::create_dir_all(root)?;
    let meta = fs::symlink_metadata(root)?;
    if !meta.is_dir() || is_link(&meta) {
        return Err(StoreError::InvalidProfile);
    }
    let mut directory = root.to_path_buf();
    for child in ["profiles".to_owned(), format!("p-{alias}")] {
        directory.push(child);
        match fs::create_dir(&directory) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
        let meta = fs::symlink_metadata(&directory)?;
        if !meta.is_dir() || is_link(&meta) {
            return Err(StoreError::InvalidProfile);
        }
    }
    Ok(directory)
}

pub(super) fn check_file(path: &Path) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !is_link(&meta) => Ok(()),
        Ok(_) => Err(StoreError::InvalidProfile),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn lock(directory: &Path) -> Result<File> {
    lock_file(directory, "writer.lock", false)
}

pub(super) fn lock_file(directory: &Path, name: &str, shared: bool) -> Result<File> {
    let path = directory.join(name);
    check_file(&path)?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    let result = if shared { file.try_lock_shared() } else { file.try_lock() };
    match result {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => Err(StoreError::Busy),
        Err(TryLockError::Error(error)) => Err(error.into()),
    }
}

fn encode(snapshot: &CheckedV2) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    snapshot.write_to(&mut bytes)?;
    Ok(bytes)
}

pub(super) fn matches(path: &Path, expected: &[u8]) -> Result<bool> {
    check_file(path)?;
    match fs::metadata(path) {
        Ok(meta) if meta.len() == expected.len() as u64 => Ok(fs::read(path)? == expected),
        Ok(_) => Ok(false),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn save_instance(directory: &Path, identity: &[u8; 16]) -> Result<()> {
    save_marker(directory, sql::INSTANCE, identity)
}

pub(super) fn save_marker(directory: &Path, name: &str, identity: &[u8; 16]) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(directory)?;
    temp.write_all(identity)?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(directory.join(name)).map_err(|e| e.error)?;
    #[cfg(unix)]
    File::open(directory)?.sync_all()?;
    Ok(())
}

fn replace(directory: &Path, name: &str, bytes: &[u8], mode: Mode) -> Result<()> {
    let staging = directory.join(STAGING);
    let target = directory.join(name);
    check_file(&target)?;
    check_file(&staging)?;
    // 只有持有档案锁的发布器可清理本档案上次中断遗留的临时文件。
    match fs::remove_file(&staging) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    let mut file = File::create_new(&staging)?;
    let result = (|| -> Result<()> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        let staged = fs::read(&staging)?;
        validate_v2(&staged, mode)?;
        if staged != bytes {
            return Err(StoreError::File(io::ErrorKind::InvalidData));
        }
        #[cfg(test)]
        if name == CURRENT {
            super::tests::checkpoint("before-rename");
        }
        // 同目录替换。失败时不能先删除旧文件再重试。
        fs::rename(&staging, target)?;
        #[cfg(unix)]
        File::open(directory)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(staging);
    }
    result
}

pub(super) fn publish(store: &mut ProfileStore) -> Result<Option<CheckedV2>> {
    let Some(snapshot) = sql::read(&store.db, store.mode)? else {
        return Ok(None);
    };
    let versions = store.revisions()?;
    let pending = versions.committed != versions.published;
    let bytes = encode(&snapshot)?;
    if !matches(&store.directory.join(CURRENT), &bytes)? {
        // 只备份本档案已确认的内容，不能把损坏或来自别处的文件提升成备份。
        if pending && let Some(previous) = store.latest()? {
            let old = encode(&previous)?;
            if !matches(&store.directory.join(PREVIOUS), &old)? {
                replace(&store.directory, PREVIOUS, &old, store.mode)?;
            }
        }
        replace(&store.directory, CURRENT, &bytes, store.mode)?;
    }
    // 文件已正确替换、确认事务尚未提交时，重启只补确认，不轮换备份。
    if pending || !sql::confirmation_matches(&store.db, &bytes)? {
        #[cfg(test)]
        super::tests::checkpoint("before-confirm");
        sql::confirm(&mut store.db, versions.committed, &bytes)?;
    }
    Ok(Some(snapshot))
}
