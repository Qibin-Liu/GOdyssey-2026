//! 合成档案专用。只验证公开的本机存储入口，不使用任何已有数据目录。
#![cfg(any(windows, unix))]
use std::{fs, path::Path};
use godyssey_core::store::{ProfileStore, StoreError, manual::{ManualStore, ManualArchive}};
use tempfile::tempdir;

const ALIAS: &str = "junction-test";

#[cfg(windows)]
fn link_directory(temp: &Path) {
    use std::os::windows::process::CommandExt;
    // 仅测试时创建 NTFS 目录联接点。固定同一个隔离目录内的两个名称，不需要开发者模式。
    let system = std::env::var_os("SystemRoot").unwrap();
    let shell = Path::new(&system).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    let result = std::process::Command::new(shell)
        .current_dir(temp)
        .creation_flags(0x08000000)
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command",
            "New-Item -ItemType Junction -Path 'link' -Target (Join-Path -Path (Get-Location).Path -ChildPath 'target') -ErrorAction Stop | Out-Null"])
        .output().unwrap();
    assert!(result.status.success(), "未能在隔离临时目录创建联接点");
}

#[cfg(unix)]
fn link_directory(temp: &Path) {
    std::os::unix::fs::symlink(temp.join("target"), temp.join("link")).unwrap();
}

#[test]
#[cfg_attr(windows, ignore = "创建本机 NTFS 联接点需要文件系统允许，见 backend/verify.ps1 -Junction")]
fn no_store_or_export_may_follow_a_redirected_ancestor() {
    let temp = tempdir().unwrap();
    let target = temp.path().join("target");
    fs::create_dir(&target).unwrap();
    link_directory(temp.path());
    let link = temp.path().join("link");
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        assert_ne!(fs::symlink_metadata(&link).unwrap().file_attributes() & 0x400, 0);
    }
    #[cfg(unix)]
    assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
    assert_eq!(link.canonicalize().unwrap(), target.canonicalize().unwrap());
    for root in [&link, &link.join("new-root")] {
        assert!(matches!(ProfileStore::open(root, ALIAS), Err(StoreError::InvalidProfile)));
        assert!(ManualStore::open(root, ALIAS).is_err());
        assert!(ManualStore::open_local(root, ALIAS).is_err());
        assert!(ManualArchive::new(root, ALIAS).is_err());
        assert!(ManualArchive::standalone(root, ALIAS).is_err());
    }
    let safe = temp.path().join("normal");
    let (mut store, _platform) = ManualStore::open_local(&safe, ALIAS).unwrap();
    let archive = ManualArchive::new(&safe, ALIAS).unwrap();
    let status = archive.status().unwrap();
    let outside = link.join("redirected.godyssey-backup");
    assert!(archive.export_to(&outside, &status.version).is_err());
    assert!(archive.preview_file(&outside).is_err());
    assert_eq!(fs::read_dir(&target).unwrap().count(), 0);

    // 打开正常档案后，升级副本目录被重定向也不能写出文件或先改动主库。
    let upgrade = safe.join("profiles").join(format!("p-{ALIAS}")).join("manual.before-v2");
    assert!(upgrade.starts_with(temp.path()) && !upgrade.exists());
    fs::rename(&link, &upgrade).unwrap();
    assert_eq!(upgrade.canonicalize().unwrap(), target.canonicalize().unwrap());
    let original = store.list(None).unwrap();
    let request = serde_json::from_value(serde_json::json!({
        "action":"create","requestId":"isolated","expectedVersion":original.version,
        "entry":{"title":"合成记录","device":"PC","source":"测试",
            "precision":"month","date":"2026-09","minutes":null}
    })).unwrap();
    assert!(store.apply(request, None).is_err());
    assert_eq!(store.list(None).unwrap().version, original.version);
    assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
    #[cfg(windows)]
    fs::remove_dir(&upgrade).unwrap();
    #[cfg(unix)]
    fs::remove_file(&upgrade).unwrap();
    assert!(target.is_dir());
}
