use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
};

use godyssey_core::store::{
    ProfileStore, StoreError,
    manual::{
        ArchiveSlot, ArchiveStatus, ManualArchive, ManualError, ManualList, ManualRequest, ManualStore,
        Notebook, NotebookContent, ImportPoint, TransferPreview, commit_tracked,
    },
    platform::{
        PlatformError, PlatformInput, PlatformPreview, StagedImport,
        check_replay_account, check_steam_account, connected_sources, preview_import_with_profile, utc_now,
    },
};
use serde::Deserialize;
use tauri::{
    Runtime, State, Webview,
    ipc::{InvokeBody, Request},
};

use super::{
    Cache, IpcError, Library, LibraryState, authorize_origin, empty_body,
    platform::PlatformApplyResponse,
    receipt::ImportReceipt,
};

struct Opened {
    store: ManualStore,
    // 仅惰性打开已有平台库时占用档案锁。正常 bind 时锁归 DesktopHost。
    profile: Option<ProfileStore>,
    staged: Option<StagedImport>,
    last: Option<(ImportPoint, ImportReceipt)>,
}

struct Target {
    session: Arc<()>,
    root: PathBuf,
    alias: String,
    bound: bool,
    opened: Mutex<Option<Opened>>,
}

#[derive(Clone, Default)]
pub(super) struct Service {
    active: Arc<RwLock<Option<Target>>>,
}

impl Service {
    pub fn clear(&self) {
        let mut active = self.active.write().unwrap_or_else(|e| e.into_inner());
        *active = None;
    }

    pub fn configure(&self, root: &Path, alias: &str, bound: bool) -> Result<(), StoreError> {
        ManualStore::validate_target(root, alias)?;
        let mut active = self.active.write().map_err(|_| StoreError::InvalidProfile)?;
        *active = Some(Target {
            session: Arc::new(()),
            root: root.to_owned(),
            alias: alias.to_owned(),
            bound,
            opened: Mutex::new(None),
        });
        Ok(())
    }

    fn session(&self) -> Result<Arc<()>, ManualError> {
        let active = self.active.read().map_err(|_| ManualError::Unavailable)?;
        Ok(Arc::clone(&active.as_ref().ok_or(ManualError::Unbound)?.session))
    }

    pub(super) fn platform_session(&self) -> Result<Arc<()>, PlatformError> {
        let active = self.active.read().map_err(|_| PlatformError::Unavailable)?;
        Ok(Arc::clone(&active.as_ref().ok_or(PlatformError::Unbound)?.session))
    }

    pub(super) fn has_staged_preview(&self, session: &Arc<()>) -> Result<bool, PlatformError> {
        self.with_platform_target(session, |target| {
            let handle = target.opened.lock().map_err(|_| PlatformError::Unavailable)?;
            Ok(handle.as_ref().is_some_and(|o| o.staged.is_some()))
        })
    }

    pub(super) fn verify_steam_account(
        &self, cache: &Cache, session: &Arc<()>, slot: Option<u16>, steam_id: &str,
    ) -> Result<(), PlatformError> {
        check_steam_account(None, slot, steam_id)?;
        self.with_platform_target(session, |target| {
            if target.bound {
                return Err(PlatformError::Forbidden);
            }
            let mut handle = target.opened.lock().map_err(|_| PlatformError::Unavailable)?;
            if handle.is_none() {
                *handle = Some(target.open(cache).map_err(|_| PlatformError::Unavailable)?);
            }
            let opened = handle.as_ref().ok_or(PlatformError::Unavailable)?;
            let library = cache.current().map_err(|_| PlatformError::Unavailable)?;
            if matches!(library.status.state, LibraryState::Recovery | LibraryState::Unavailable) {
                return Err(PlatformError::Unavailable);
            }
            check_replay_account(&opened.store, slot, steam_id)?;
            check_steam_account(opened.profile.as_ref(), slot, steam_id)
        })
    }

    pub(super) fn discard_platform(
        &self, session: &Arc<()>, preview_token: &str,
    ) -> Result<bool, PlatformError> {
        self.with_platform_target(session, |target| {
            let mut handle = target.opened.lock().map_err(|_| PlatformError::Unavailable)?;
            if let Some(opened) = handle.as_mut()
                && opened.staged.as_ref().is_some_and(|s| s.preview.preview_token == preview_token)
            {
                opened.staged = None;
                return Ok(true);
            }
            Ok(false)
        })
    }

    pub(super) fn preview_platform(
        &self,
        cache: &Cache,
        session: Arc<()>,
        input: &PlatformInput,
    ) -> Result<PlatformPreview, PlatformError> {
        self.with_platform_target(&session, |target| target.preview_platform(cache, input))
    }

    pub(super) fn apply_platform(
        &self,
        cache: &Cache,
        session: Arc<()>,
        preview_token: &str,
        expected_manual_version: &str,
    ) -> Result<PlatformApplyResponse, PlatformError> {
        self.with_platform_target(&session, |target| {
            target.apply_platform(cache, preview_token, expected_manual_version)
        })
    }

    fn with_platform_target<T>(
        &self,
        session: &Arc<()>,
        run: impl FnOnce(&Target) -> Result<T, PlatformError>,
    ) -> Result<T, PlatformError> {
        let active = self.active.read().map_err(|_| PlatformError::Unavailable)?;
        let target = active
            .as_ref()
            .filter(|t| Arc::ptr_eq(session, &t.session))
            .ok_or(PlatformError::Unbound)?;
        run(target)
    }

    fn execute(
        &self, cache: &Cache, session: Arc<()>, request: Option<ManualRequest>,
    ) -> Result<ManualList, ManualError> {
        self.with_target(&session, |target| target.entries(cache, request))
    }

    fn with_target<T>(
        &self, session: &Arc<()>, run: impl FnOnce(&Target) -> Result<T, ManualError>,
    ) -> Result<T, ManualError> {
        // 排队期间可能已换档。持有当前绑定的读锁到事务完成，旧任务不能落到新档案。
        let active = self.active.read().map_err(|_| ManualError::Unavailable)?;
        let target = active.as_ref().filter(|t| Arc::ptr_eq(session, &t.session))
            .ok_or(ManualError::Unbound)?;
        run(target)
    }
}

impl Target {
    fn check_incoming(&self) -> Result<(), ManualError> {
        if !self.bound && ManualStore::transfer_pending(&self.root, &self.alias)? {
            return Err(ManualError::TransferPending);
        }
        Ok(())
    }

    fn open(&self, cache: &Cache) -> Result<Opened, ManualError> {
        self.check_incoming()?;
        let unavailable = matches!(
            cache.current().map_err(permission)?.status.state, LibraryState::Unavailable
        );
        let (store, mut profile) = if self.bound {
            if unavailable {
                return Err(ManualError::Unavailable);
            }
            (ManualStore::open(&self.root, &self.alias)?, None)
        } else {
            ManualStore::open_local(&self.root, &self.alias)?
        };
        if let Some(profile) = profile.as_mut() {
            let library = Library::load(profile)?;
            // 提交后补发仍受阻时，不能把旧确认版固定在句柄中。保留下一次重新打开的机会。
            if unavailable && matches!(library.status.state, LibraryState::Stale) {
                return Err(ManualError::Unavailable);
            }
            cache.replace(library);
        } else if unavailable {
            return Err(ManualError::Unavailable);
        }
        Ok(Opened { store, profile, staged: None, last: None })
    }

    fn entries(&self, cache: &Cache, request: Option<ManualRequest>) -> Result<ManualList, ManualError> {
        let mut handle = self.opened.lock().map_err(|_| ManualError::Unavailable)?;
        if handle.is_none() {
            *handle = Some(self.open(cache)?);
        }
        // reload 只能在事务之外切换确认版。不可用的档案不能当成没有平台历史。
        let library = cache.library.read().map_err(|_| ManualError::Unavailable)?;
        if matches!(library.status.state, LibraryState::Unavailable) {
            return Err(ManualError::Unavailable);
        }
        let opened = handle.as_mut().ok_or(ManualError::Unavailable)?;
        match request {
            Some(request) => {
                opened.staged = None;
                let list = opened.store.apply(request, library.snapshot.as_ref())?;
                opened.last = None;
                Ok(list)
            }
            None => opened.store.list(library.snapshot.as_ref()),
        }
    }

    fn preview_platform(
        &self,
        cache: &Cache,
        input: &PlatformInput,
    ) -> Result<PlatformPreview, PlatformError> {
        let mut handle = self.opened.lock().map_err(|_| PlatformError::Unavailable)?;
        if handle.is_none() {
            *handle = Some(self.open(cache).map_err(|_| PlatformError::Unavailable)?);
        }
        let opened = handle.as_mut().ok_or(PlatformError::Unavailable)?;
        let library = cache
            .library
            .read()
            .map(|v| Arc::clone(&v))
            .map_err(|_| PlatformError::Unavailable)?;
        if matches!(
            library.status.state,
            LibraryState::Unavailable | LibraryState::Recovery
        ) {
            return Err(PlatformError::Unavailable);
        }
        // 重算（如补名）先作废旧票，即使新一轮识别失败也不能再提交旧批次。
        if matches!(input, PlatformInput::SteamReplayArchive(_))
            || opened.staged.as_ref().is_some_and(|p| p.preview.replay.is_some())
        {
            opened.staged = None;
        }
        let mut staged = preview_import_with_profile(
            input,
            library.snapshot.as_ref(),
            Some(&mut opened.store),
            opened.profile.as_ref(),
            utc_now(),
            None,
        )?;
        if matches!(input, PlatformInput::SteamReplay(_)) {
            staged.preview.warnings.push(
                "登录只能核对当前 Steam 身份，无法验证回顾文件。请确认回顾属于本档案同一位玩家。".to_owned()
            );
        }
        if let Some(profile) = &opened.profile {
            staged.check_account(profile)?;
            if matches!(input, PlatformInput::SteamOfficial(_))
                && library.snapshot.as_ref().is_some_and(|snapshot|
                    snapshot.view().sources.iter().any(|s| s.id == staged.preview.source_id))
                && profile.cursor(&staged.preview.source_id)?.is_none()
            {
                staged.preview.warnings.push(
                    "已有 Steam 记录未核对账号归属。请确认来自同一账号，写入新游戏库记录后会在本机记住账号比对值。".to_owned()
                );
            }
        }
        let preview = staged.preview.clone();
        opened.staged = Some(staged);
        Ok(preview)
    }

    fn apply_platform(
        &self,
        cache: &Cache,
        preview_token: &str,
        expected_manual_version: &str,
    ) -> Result<PlatformApplyResponse, PlatformError> {
        if self.bound {
            return Err(PlatformError::Forbidden);
        }
        let mut handle = self.opened.lock().map_err(|_| PlatformError::Unavailable)?;
        let opened = handle.as_mut().ok_or(PlatformError::StalePreview)?;
        let staged = opened
            .staged
            .as_ref()
            .filter(|s| s.preview.preview_token == preview_token)
            .cloned()
            .ok_or(PlatformError::StalePreview)?;

        let library = cache
            .library
            .read()
            .map(|v| Arc::clone(&v))
            .map_err(|_| PlatformError::Unavailable)?;
        if matches!(
            library.status.state,
            LibraryState::Unavailable | LibraryState::Recovery
        ) {
            return Err(PlatformError::Unavailable);
        }
        // 纯重复或全部待核对时没有待写的足迹，避免为这次确认创建空平台库。
        if staged.preview.replay.is_some() && staged.preview.summary.unchanged {
            let list = opened.store.list(library.snapshot.as_ref()).map_err(|_| PlatformError::Unavailable)?;
            if list.version != expected_manual_version || staged.manual_version() != Some(&list.version) {
                return Err(PlatformError::VersionConflict);
            }
            opened.staged = None;
            return Ok(PlatformApplyResponse { list, sources: connected_sources(library.snapshot.as_ref()) });
        }

        if opened.profile.is_none() {
            match opened.store.attach_profile(&self.root, &self.alias) {
                Ok(profile) => {
                    opened.profile = Some(profile);
                }
                Err(err) => {
                    *handle = None;
                    cache.replace(Library::without_profile(LibraryState::Unavailable));
                    return Err(PlatformError::from(err));
                }
            }
        }
        let profile = opened.profile.as_mut().ok_or(PlatformError::Unavailable)?;
        let committed = match commit_tracked(
            profile,
            &mut opened.store,
            &staged,
            preview_token,
            expected_manual_version,
            utc_now(),
        ) {
            // 已知的写前冲突仍由调用方核对，不撤下当前确认版。
            Err(error @ (
                PlatformError::VersionConflict
                | PlatformError::StalePreview
                | PlatformError::AccountMismatch
                | PlatformError::ConflictingHistory
            )) => return Err(error),
            result => result,
        };
        opened.staged = None;
        let response = committed.and_then(|point| {
            let next_library = Library::load(profile)?;
            if matches!(next_library.status.state, LibraryState::Stale | LibraryState::Recovery) {
                return Err(PlatformError::Unavailable);
            }
            let list = opened
                .store
                .list(next_library.snapshot.as_ref())
                .map_err(|_| PlatformError::Unavailable)?;
            let sources = connected_sources(next_library.snapshot.as_ref());
            if let Some(point) = point {
                let receipt = ImportReceipt::compare(&library, &next_library, &staged.preview);
                opened.last = Some((point, receipt));
            }
            cache.replace(next_library);
            Ok(PlatformApplyResponse { list, sources })
        });
        if response.is_err() {
            // SQLite 可能已经提交。撤下旧快照与连接，由下次 manual_list 从磁盘核对。
            cache.replace(Library::without_profile(LibraryState::Unavailable));
            *handle = None;
        }
        response
    }

    fn backup(&self, cache: &Cache, action: BackupAction) -> Result<ArchiveStatus, ManualError> {
        let mut handle = self.opened.lock().map_err(|_| ManualError::Unavailable)?;
        self.check_incoming()?;
        let archive = ManualArchive::new(&self.root, &self.alias)?;
        match action {
            BackupAction::Status => archive.status(),
            BackupAction::Save(request) => archive.save(&request.expected_version),
            BackupAction::Restore(request) => {
                if archive.status()?.version != request.expected_version {
                    return Err(ManualError::VersionConflict);
                }
                // 先撤下旧手填连接。未显式绑定平台库的宿主，下次读取时重新核对同档平台。
                *handle = None;
                let archive = if self.bound {
                    // 已绑定的宿主持有档案写锁。
                    archive
                } else {
                    cache.replace(Library::without_profile(LibraryState::Unbound));
                    // 仅配置手填时，放下旧连接会连同档案写锁一起释放。恢复须重新取得它，
                    // 防止并行的旧版宿主还持有一个不会申请手填连接锁的写端。
                    ManualArchive::standalone(&self.root, &self.alias)?
                };
                archive.restore(request.slot, &request.expected_version)
            }
        }
    }
}

async fn dispatch(cache: Cache, request: Option<ManualRequest>) -> Result<ManualList, ManualError> {
    let session = cache.manual.session()?;
    tauri::async_runtime::spawn_blocking(move || cache.manual.execute(&cache, session, request))
        .await.map_err(|_| ManualError::Unavailable)?
}

fn permission(error: IpcError) -> ManualError {
    match error {
        IpcError::Forbidden => ManualError::Forbidden,
        IpcError::InvalidRequest => ManualError::invalid("request"),
        IpcError::Unavailable => ManualError::Unavailable,
    }
}

fn bundled_page<R: Runtime>(webview: &Webview<R>) -> Result<(), ManualError> {
    let url = authorize_origin(webview).map_err(permission)?;
    if !matches!(url.path(), "/" | "/index.html") || url.query().is_some() || url.fragment().is_some() {
        return Err(ManualError::Forbidden);
    }
    Ok(())
}

#[tauri::command]
pub(super) async fn manual_list<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<ManualList, ManualError> {
    bundled_page(&webview)?;
    empty_body(&request).map_err(permission)?;
    dispatch(cache.inner().clone(), None).await
}

#[tauri::command]
pub(super) async fn manual_apply<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<ManualList, ManualError> {
    bundled_page(&webview)?;
    let InvokeBody::Json(value) = request.body() else {
        return Err(ManualError::invalid("request"));
    };
    let input = ManualRequest::deserialize(value).map_err(|_| ManualError::invalid("request"))?;
    input.validate()?;
    dispatch(cache.inner().clone(), Some(input)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, tag = "action", rename_all = "camelCase")]
enum ProfileRequest {
    LastImport {},
    UndoImport { token: String, confirm: bool },
    ExportTransfer { #[serde(rename = "expectedVersion")] expected_version: String, confirm: bool },
    InspectTransfer {},
    ReceiveTransfer { #[serde(rename = "expectedVersion")] expected_version: String, confirm: bool },
}

#[derive(serde::Serialize)]
#[serde(untagged)]
pub(super) enum ProfileReply {
    Transfer(TransferPreview),
    Receipt { token: String, receipt: Box<ImportReceipt> },
    Empty,
}

impl Target {
    fn profile_action(&self, cache: &Cache, input: ProfileRequest) -> Result<ProfileReply, ManualError> {
        if self.bound { return Err(ManualError::Forbidden); }
        let mut handle = self.opened.lock().map_err(|_| ManualError::Unavailable)?;
        match input {
            ProfileRequest::InspectTransfer {} => {
                if handle.is_some() { return Err(ManualError::ProfileExists); }
                ManualStore::inspect_transfer(&self.root, &self.alias).map(ProfileReply::Transfer)
            }
            ProfileRequest::ReceiveTransfer { expected_version, confirm } => {
                if !confirm { return Err(ManualError::invalid("confirm")); }
                if handle.is_some() { return Err(ManualError::ProfileExists); }
                let received = ManualStore::receive_transfer(&self.root, &self.alias, &expected_version)?;
                // 目标原本没有连接。下次列表请求走正常打开流程，不沿用旧的缓存。
                cache.replace(Library::without_profile(LibraryState::Unbound));
                Ok(ProfileReply::Transfer(received))
            }
            ProfileRequest::ExportTransfer { expected_version, confirm } => {
                if !confirm { return Err(ManualError::invalid("confirm")); }
                let opened = handle.as_mut().ok_or(ManualError::Unbound)?;
                if opened.staged.is_some() { return Err(ManualError::VersionConflict); }
                opened.store.export_transfer(opened.profile.as_ref(), &expected_version).map(ProfileReply::Transfer)
            }
            ProfileRequest::LastImport {} => Ok(match &handle.as_ref().ok_or(ManualError::Unbound)?.last {
                Some((point, receipt)) => ProfileReply::Receipt {
                    token: point.token().to_owned(), receipt: Box::new(receipt.clone()),
                },
                None => ProfileReply::Empty,
            }),
            ProfileRequest::UndoImport { token, confirm } => {
                if !confirm { return Err(ManualError::invalid("confirm")); }
                let opened = handle.as_mut().ok_or(ManualError::Unbound)?;
                let (point, _) = opened.last.as_ref().ok_or(ManualError::NothingToUndo)?;
                if opened.staged.is_some() || point.token() != token {
                    return Err(ManualError::VersionConflict);
                }
                let profile = opened.profile.as_mut().ok_or(ManualError::Unavailable)?;
                let result = point.undo(&mut opened.store, profile, &token).and_then(|()| {
                    let library = Library::load(profile)?;
                    if matches!(library.status.state, LibraryState::Stale | LibraryState::Recovery) {
                        return Err(ManualError::Unavailable);
                    }
                    opened.store.list(library.snapshot.as_ref())?;
                    cache.replace(library);
                    opened.last = None;
                    Ok(ProfileReply::Empty)
                });
                if result.is_err() {
                    // 和普通导入相同，写后补发失败时强制从磁盘核对，不能显示旧缓存。
                    cache.replace(Library::without_profile(LibraryState::Unavailable));
                    *handle = None;
                }
                result
            }
        }
    }
}

#[tauri::command]
pub(super) async fn private_profile<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<ProfileReply, ManualError> {
    bundled_page(&webview)?;
    let input: ProfileRequest = backup_input(&request)?;
    let cache = cache.inner().clone();
    let session = cache.manual.session()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = cache.platform.preview_guard().map_err(|_| ManualError::Unavailable)?;
        cache.manual.with_target(&session, |target| target.profile_action(&cache, input))
    }).await.map_err(|_| ManualError::Unavailable)?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, tag = "action", rename_all = "camelCase")]
enum NotesRequest {
    Read {},
    Save { #[serde(rename = "expectedRevision")] expected_revision: String, content: NotebookContent },
}

// 跟随已打开的本机个人档案，不接受路径、档案名或用户标识。
#[tauri::command]
pub(super) async fn private_notebook<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Notebook, ManualError> {
    bundled_page(&webview)?;
    let input: NotesRequest = backup_input(&request)?;
    let cache = cache.inner().clone();
    let session = cache.manual.session()?;
    tauri::async_runtime::spawn_blocking(move || {
        cache.manual.with_target(&session, |target| {
            let mut handle = target.opened.lock().map_err(|_| ManualError::Unavailable)?;
            let opened = handle.as_mut().ok_or(ManualError::Unbound)?;
            match input {
                NotesRequest::Read {} => opened.store.notebook(),
                NotesRequest::Save { expected_revision, content } => {
                    let book = opened.store.save_notebook(&expected_revision, content)?;
                    opened.last = None;
                    Ok(book)
                }
            }
        })
    }).await.map_err(|_| ManualError::Unavailable)?
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct SaveRequest {
    expected_version: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct RestoreRequest {
    slot: ArchiveSlot,
    expected_version: String,
    confirm: bool,
}

enum BackupAction {
    Status,
    Save(SaveRequest),
    Restore(RestoreRequest),
}

fn backup_input<T: serde::de::DeserializeOwned>(request: &Request<'_>) -> Result<T, ManualError> {
    let InvokeBody::Json(value) = request.body() else {
        return Err(ManualError::invalid("request"));
    };
    T::deserialize(value).map_err(|_| ManualError::invalid("request"))
}

async fn backup_dispatch(cache: Cache, action: BackupAction) -> Result<ArchiveStatus, ManualError> {
    let version = match &action {
        BackupAction::Status => None,
        BackupAction::Save(r) => Some(&r.expected_version),
        BackupAction::Restore(r) if r.confirm => Some(&r.expected_version),
        BackupAction::Restore(_) => return Err(ManualError::invalid("confirm")),
    };
    if version.is_some_and(|v| v.len() != 64 || !v.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Err(ManualError::invalid("expectedVersion"));
    }
    let session = cache.manual.session()?;
    tauri::async_runtime::spawn_blocking(move || {
        cache.manual.with_target(&session, |target| target.backup(&cache, action))
    }).await.map_err(|_| ManualError::Unavailable)?
}

#[tauri::command]
pub(super) async fn manual_backup_status<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<ArchiveStatus, ManualError> {
    bundled_page(&webview)?;
    empty_body(&request).map_err(permission)?;
    backup_dispatch(cache.inner().clone(), BackupAction::Status).await
}

#[tauri::command]
pub(super) async fn manual_backup<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<ArchiveStatus, ManualError> {
    bundled_page(&webview)?;
    backup_dispatch(cache.inner().clone(), BackupAction::Save(backup_input(&request)?)).await
}

#[tauri::command]
pub(super) async fn manual_restore<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<ArchiveStatus, ManualError> {
    bundled_page(&webview)?;
    backup_dispatch(cache.inner().clone(), BackupAction::Restore(backup_input(&request)?)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::DesktopHost;

    #[test]
    fn queued_jobs_from_a_revoked_binding_cannot_open_a_new_or_reselected_profile() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("isolated");
        let mut host = DesktopHost::new().unwrap();
        host.configure_manual(&root, "first").unwrap();
        let cache = host.cache.clone();
        let queued = cache.manual.session().unwrap();
        for alias in ["second", "first"] {
            host.configure_manual(&root, alias).unwrap();
            assert!(matches!(
                cache.manual.execute(&cache, Arc::clone(&queued), None),
                Err(ManualError::Unbound)
            ));
        }
        assert!(!root.exists());
    }
}
