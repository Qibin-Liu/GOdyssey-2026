//! 仅供可信本机宿主或离线工具使用。WebView 不接收文件名，也不能选择路径。
use rusqlite::Connection;

use super::*;
use crate::store::manual::has_platform_history;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortablePreview {
    pub version: String,
    pub primary: PrimaryState,
    pub current_entries: Option<usize>,
    pub backup_revision: String,
    pub backup_entries: usize,
    pub can_undo: bool,
}

fn file_parent(path: &Path) -> Result<&Path> {
    if !files::local_path(path) || path.extension().is_none_or(|ext| ext != "godyssey-backup") {
        return Err(ManualError::invalid("file"));
    }
    let parent = path.parent().ok_or(ManualError::invalid("file"))?;
    files::check_directories(parent)?;
    let name = path.file_name().and_then(|n| n.to_str()).ok_or(ManualError::invalid("file"))?;
    recovery::check_paths(parent, name, false)?;
    Ok(parent)
}

impl ManualArchive {
    /// 向已存在的本机目录写入一个新文件。调用方负责让用户选择本机非同步目录。
    pub fn export_to(&self, output: &Path, expected_version: &str) -> Result<()> {
        let parent = file_parent(output)?;
        if output.try_exists()? || parent.canonicalize()?.starts_with(self.directory.canonicalize()?) {
            return Err(ManualError::invalid("file"));
        }
        let _live = self.guard(false)?;
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        scan.ensure_version(expected_version)?;
        let (id, stamp) = scan.ready()?;
        self.write_portable(output, parent, id, stamp)
    }

    /// 调用者已持有主库的 IMMEDIATE 写事务，尚未修改任何页。独立保留经核验的
    /// 原版，自动轮换和用户保存的还原点均不占用。重试只接受同一份 v1。
    pub(in crate::store::manual) fn protect_v1(
        &self, instance: &[u8; 16], revision: i64, checksum: [u8; 32],
    ) -> Result<()> {
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        let (id, current) = scan.ready()?;
        if id != instance || current.format != db::V1
            || current.revision != revision || current.checksum != checksum
        {
            return Err(ManualError::VersionConflict);
        }
        let history = self.directory.join(V1_HISTORY);
        files::check_directories(&history)?;
        if !history.try_exists()? {
            fs::create_dir(&history)?;
            #[cfg(unix)]
            File::open(&self.directory)?.sync_all()?;
        }
        let name = format!("{V1_HISTORY}/r{revision}.godyssey-backup");
        let output = self.directory.join(&name);
        let parent = file_parent(&output)?;
        if !output.try_exists()? {
            self.write_portable(&output, parent, id, current)?;
        }
        // 校验已发布的文件，不依赖暂存文件曾经成功写入。
        files::check_directories(parent)?;
        drop(self.source(&name, id, current)?);
        Ok(())
    }

    fn write_portable(
        &self, output: &Path, parent: &Path, id: &[u8; 16], stamp: &Stamp,
    ) -> Result<()> {
        let source = self.source(db::FILE, id, stamp)?;
        let temp = tempfile::Builder::new().prefix(".godyssey-").suffix(".part")
            .tempfile_in(parent)?.into_temp_path();
        source.backup(rusqlite::MAIN_DB, &temp, None)?;
        drop(source);
        let (_, _, check) = inspect::verify(&temp, &self.alias, Some(id))
            .map_err(|_| ManualError::Unavailable)?;
        if &check != stamp {
            return Err(ManualError::VersionConflict);
        }
        fs::OpenOptions::new().write(true).open(&temp)?.sync_all()?;
        temp.persist_noclobber(output).map_err(|e| e.error)?;
        #[cfg(unix)]
        File::open(parent)?.sync_all()?;
        Ok(())
    }

    fn inspect_portable(
        &self, input: &Path, scan: &Scan,
    ) -> Result<(PortablePreview, Connection, [u8; 16], Stamp)> {
        file_parent(input)?;
        // 只有真正空白的新档案可接纳一个原实例。不能借“全新档案”认领已有平台历史。
        if scan.instance.is_none() && has_platform_history(&self.directory)? {
            return Err(ManualError::Unavailable);
        }
        let (source, id, stamp) = inspect::verify(input, &self.alias, scan.instance.as_ref())
            .map_err(|_| ManualError::Unavailable)?;
        let version = digest((
            "portable-restore", &scan.status.version, &self.directory, input, id, &stamp,
        ))?;
        let preview = PortablePreview {
            version, primary: scan.status.primary, current_entries: scan.status.entries,
            backup_revision: stamp.revision.to_string(), backup_entries: stamp.entries,
            can_undo: stamp.can_undo,
        };
        Ok((preview, source, id, stamp))
    }

    /// 只读预览既有的独立备份，令牌绑定原件、目标档案、当前状态与备份内容。
    pub fn preview_file(&self, input: &Path) -> Result<PortablePreview> {
        let _live = self.guard(false)?;
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        Ok(self.inspect_portable(input, &scan)?.0)
    }

    pub fn restore_file(&self, input: &Path, expected_version: &str) -> Result<ArchiveStatus> {
        let _exclusive = self.guard(true)?;
        let _publisher = self.publisher()?;
        let scan = self.scan()?;
        let (preview, source, id, selected) = self.inspect_portable(input, &scan)?;
        if preview.version != expected_version {
            return Err(ManualError::VersionConflict);
        }
        self.restore_from(&scan, None, source, &id, &selected)?;
        self.after_restore(None)
    }
}
