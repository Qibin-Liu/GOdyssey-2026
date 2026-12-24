//! 仅在临时目录验证档案路径，禁止将任何网络名称交给文件系统。
use super::*;
use crate::store::manual::{ManualArchive, ManualStore};

fn refuses(root: &Path) {
    assert!(matches!(ProfileStore::open(root, ALIAS), Err(StoreError::InvalidProfile)));
    assert!(ManualStore::open(root, ALIAS).is_err());
    assert!(ManualStore::open_local(root, ALIAS).is_err());
    assert!(ManualArchive::new(root, ALIAS).is_err());
    assert!(ManualArchive::standalone(root, ALIAS).is_err());
}

#[test]
fn root_and_all_supplied_ancestors_are_checked_before_profile_creation() {
    let temp = tempdir().unwrap();
    let untouched = temp.path().join("unused");
    let root = untouched.join("..").join("unexpected");
    refuses(&root);
    assert!(!untouched.exists());
    assert!(!temp.path().join("unexpected").exists());

    let regular = temp.path().join("ordinary");
    fs::write(&regular, b"only synthetic data").unwrap();
    refuses(&regular.join("child"));
    assert_eq!(fs::read(regular).unwrap(), b"only synthetic data");
    let fresh = temp.path().join("valid").join("nested");
    assert!(ManualStore::validate_target(&fresh, ALIAS).is_ok());
    assert!(!fresh.exists());
    let mut store = ProfileStore::open(&fresh, ALIAS).unwrap();
    assert!(store.load().unwrap().snapshot.is_none());
}

#[cfg(windows)]
#[test]
fn windows_network_and_device_names_are_rejected_by_the_pure_validator() {
    for text in [
        r"\\example.invalid\share\archive", r"\\?\UNC\example.invalid\share\folder",
        r"\\.\pipe\not-a-profile", r"C:\example\file:stream", r"C:relative",
    ] {
        let name = Path::new(text);
        assert!(!files::local_path(name));
        assert_eq!(ManualStore::validate_target(name, ALIAS), Err(StoreError::InvalidProfile));
    }
    assert!(files::local_path(Path::new(r"\\?\C:\test\example")));
}
