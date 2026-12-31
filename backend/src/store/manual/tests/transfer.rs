use super::*;
use std::fs;

#[test]
fn transfer_of_manual_only_profile_keeps_unknown_zero_undo_and_pinned_point() {
    let (dir, mut store) = setup();
    let mut unknown = month();
    unknown["minutes"] = Value::Null;
    save(&mut store, "manual-unknown", unknown);
    let archive = ManualArchive::new(dir.path(), ALIAS).unwrap();
    archive.save(&archive.status().unwrap().version).unwrap();
    let zero = input("month", Some("2026-09"), 0);
    let current = save(&mut store, "manual-zero", zero);
    assert!(matches!(
        store.export_transfer(None, "stale"),
        Err(ManualError::VersionConflict)
    ));
    let output = dir.path().join("GOdyssey.transfer");
    assert!(!output.exists());
    store.export_transfer(None, &current.version).unwrap();
    let dir2 = tempdir().unwrap();
    let root = dir2.path();
    let copy = root.join("GOdyssey.transfer");
    fs::copy(&output, &copy).unwrap();
    assert!(ManualStore::inspect_transfer(root, "another").is_err());
    let preview = ManualStore::inspect_transfer(root, ALIAS).unwrap();
    assert_eq!(preview.sources, 0);
    ManualStore::receive_transfer(root, ALIAS, &preview.version).unwrap();
    let (mut store, profile) = ManualStore::open_local(root, ALIAS).unwrap();
    assert!(profile.is_none());
    let list = store.list(None).unwrap();
    assert!(list.can_undo);
    assert_eq!(list.entries[0].input.minutes, None);
    assert_eq!(list.entries[1].input.minutes, Some(0));
    let after = store
        .apply(command(&list, "undo-move-1", Action::Undo, None), None)
        .unwrap();
    assert_eq!(after.entries.len(), 1);
    drop(store);
    let archive = ManualArchive::standalone(root, ALIAS).unwrap();
    archive
        .restore(ArchiveSlot::Saved, &archive.status().unwrap().version)
        .unwrap();
}

#[test]
fn transfer_rejects_opaque_content_and_refuses_a_profile_created_after_review() {
    let (dir, mut store) = setup();
    let current = save(&mut store, "manual-first", month());
    let preview = store.export_transfer(None, &current.version).unwrap();
    let target = tempdir().unwrap();
    let copy = target.path().join("GOdyssey.transfer");
    fs::copy(dir.path().join("GOdyssey.transfer"), &copy).unwrap();
    let pre = ManualStore::inspect_transfer(target.path(), ALIAS).unwrap();
    assert_eq!(preview.entries, pre.entries);
    let mut live = ManualStore::open(target.path(), ALIAS).unwrap();
    let list = save(
        &mut live,
        "other-record",
        input("month", Some("2023-08"), 1),
    );
    assert!(matches!(
        ManualStore::receive_transfer(target.path(), ALIAS, &pre.version),
        Err(ManualError::ProfileExists)
    ));
    assert_eq!(list.version, live.list(None).unwrap().version);
    let empty = tempdir().unwrap();
    let bad = empty.path().join("GOdyssey.transfer");
    fs::write(&bad, b"not a transfer").unwrap();
    assert!(matches!(
        ManualStore::inspect_transfer(empty.path(), ALIAS),
        Err(ManualError::TransferDamaged)
    ));
    fs::File::create(&bad)
        .unwrap()
        .set_len(128 * 1024 * 1024 + 1)
        .unwrap();
    assert!(matches!(
        ManualStore::inspect_transfer(empty.path(), ALIAS),
        Err(ManualError::TransferTooLarge)
    ));
    assert!(!empty.path().join("profiles").exists());
}

#[test]
#[cfg(unix)]
fn transfer_never_follows_reserved_file_or_destination_links() {
    let (dir, mut store) = setup();
    let value = save(&mut store, "manual-test-a", month());
    let other = tempdir().unwrap();
    let file = other.path().join("elsewhere");
    fs::write(&file, b"untouched").unwrap();
    std::os::unix::fs::symlink(&file, dir.path().join("GOdyssey.transfer")).unwrap();
    assert!(store.export_transfer(None, &value.version).is_err());
    let fresh = tempdir().unwrap();
    std::os::unix::fs::symlink(&file, fresh.path().join("GOdyssey.transfer")).unwrap();
    assert!(ManualStore::transfer_pending(fresh.path(), ALIAS).unwrap());
    assert!(ManualStore::inspect_transfer(fresh.path(), ALIAS).is_err());
    assert_eq!(fs::read(&file).unwrap(), b"untouched");
    std::os::unix::fs::symlink(other.path(), fresh.path().join("profiles")).unwrap();
    assert!(ManualStore::transfer_pending(fresh.path(), ALIAS).is_err());
}
