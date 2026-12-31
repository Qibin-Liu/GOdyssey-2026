#![doc = include_str!("../README.md")]
#![forbid(unsafe_code)]

mod access;
mod diagnostics;
mod manual;
mod platform;
mod replay_catalog;
mod receipt;
pub mod steam_live;
mod steam_login;
#[cfg(windows)]
mod system_tools;

use std::{
    collections::BTreeSet,
    path::Path,
    sync::{Arc, RwLock},
};

use godyssey_core::{
    CheckedV2, DataError, Mode,
    store::{BackupState, Failure, ProfileStore, StoreError, platform::{PsnAnnualCard, SwitchNote, psn_cards, switch_cards}},
    validate_v2,
};
use serde::Serialize;
use tauri::{
    Builder, Runtime, State, Webview,
    ipc::{InvokeBody, Request},
};

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum LibraryState {
    Unbound,
    Empty,
    Ready,
    Stale,
    Recovery,
    Unavailable,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SourceIssue {
    /// 只有已出现在同一版 v2 中的展示别名才允许出现在状态里。
    #[serde(skip_serializing_if = "Option::is_none")]
    source_id: Option<String>,
    reason: Failure,
}

#[derive(Clone, Serialize)]
struct Status {
    state: LibraryState,
    backup: Option<BackupState>,
    failures: Vec<SourceIssue>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalCard<T> {
    source_id: String,
    #[serde(flatten)]
    card: T,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Library {
    status: Status,
    snapshot: Option<CheckedV2>,
    // 仅随个人 read_library 返回。补充卡从不写入 v2 快照、只读演示或分享包。
    #[serde(skip_serializing_if = "Vec::is_empty")]
    psn_cards: Vec<LocalCard<PsnAnnualCard>>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    psn_cards_unavailable: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    switch_cards: Vec<LocalCard<SwitchNote>>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    switch_cards_unavailable: bool,
}

impl Library {
    fn without_profile(state: LibraryState) -> Self {
        Self {
            status: Status { state, backup: None, failures: vec![] },
            snapshot: None,
            psn_cards: Vec::new(),
            psn_cards_unavailable: false,
            switch_cards: Vec::new(),
            switch_cards_unavailable: false,
        }
    }

    fn load(store: &mut ProfileStore) -> Result<Self, StoreError> {
        let loaded = store.load()?;
        if loaded.snapshot.as_ref().is_some_and(|s| s.view().mode != Mode::Personal) {
            return Err(StoreError::WrongMode);
        }
        let state = match (&loaded.snapshot, loaded.pending_error) {
            (None, _) => LibraryState::Empty,
            (_, Some(StoreError::ReadOnlyRecovery)) => LibraryState::Recovery,
            (_, Some(_)) => LibraryState::Stale,
            (_, None) => LibraryState::Ready,
        };
        let visible: BTreeSet<_> = loaded.snapshot.iter()
            .flat_map(|s| &s.view().sources)
            .map(|source| source.id.as_str())
            .collect();
        let mut cards = Vec::new();
        let mut psn_cards_unavailable = false;
        let mut notes = Vec::new();
        let mut switch_cards_unavailable = false;
        if matches!(state, LibraryState::Ready | LibraryState::Recovery) {
            for source in loaded.snapshot.iter().flat_map(|s| &s.view().sources)
                .filter(|s| s.platform == "nintendo" && s.id.starts_with("nintendo-local-"))
            {
                match switch_cards(store, &source.id) {
                    Ok(items) => notes.extend(items.into_iter().map(|card| LocalCard {
                        source_id: source.id.clone(), card,
                    })),
                    Err(_) => switch_cards_unavailable = true,
                }
            }
            for source in loaded.snapshot.iter().flat_map(|s| &s.view().sources)
                .filter(|s| s.platform == "psn" && s.id.starts_with("psn-local-"))
            {
                match psn_cards(store, &source.id) {
                    Ok(items) => cards.extend(items.into_iter().map(|card| LocalCard {
                        source_id: source.id.clone(), card,
                    })),
                    Err(_) => psn_cards_unavailable = true,
                }
            }
        }
        let failures = store.failures()?.into_iter()
            .map(|(id, reason)| SourceIssue {
                source_id: visible.contains(id.as_str()).then_some(id),
                reason,
            })
            .collect();
        Ok(Self {
            status: Status {
                state,
                backup: Some(store.backup_state()),
                failures,
            },
            snapshot: loaded.snapshot,
            psn_cards: cards,
            psn_cards_unavailable,
            switch_cards: notes,
            switch_cards_unavailable,
        })
    }
}

/// 三个读取命令仅使用快照缓存。独立手填服务只能使用宿主已选择的档案。
#[derive(Clone)]
struct Cache {
    demo: Option<Arc<CheckedV2>>,
    library: Arc<RwLock<Arc<Library>>>,
    manual: manual::Service,
    platform: platform::PlatformRuntime,
    access: access::AccessRuntime,
    diagnostics: Option<diagnostics::Service>,
}

impl Cache {
    fn replace(&self, value: Library) {
        let mut active = self.library.write().unwrap_or_else(|e| e.into_inner());
        *active = Arc::new(value);
    }

    fn current(&self) -> Result<Arc<Library>, IpcError> {
        self.library.read().map(|value| Arc::clone(&value)).map_err(|_| IpcError::Unavailable)
    }
}

/// 可信 Rust 宿主持有唯一写端。绑定、数据库读写与重新发布应放在宿主的后台线程。
pub struct DesktopHost {
    cache: Cache,
    profile: Option<ProfileStore>,
}

impl DesktopHost {
    // 将快照放到实际使用它的入口。MinGW 链接共享对象时会连带保留同一只读段中的其他样本。
    /// 普通版使用完整年度演示，不打开或创建个人目录。
    #[inline(always)]
    pub fn new() -> Result<Self, DataError> {
        Self::from_demo(include_bytes!("../../../docs/contracts/annual.synthetic.json"))
    }

    /// 独立声画试演沿用八、九月基准，十月声画不算作游玩。
    #[inline(always)]
    pub fn exhibition() -> Result<Self, DataError> {
        Self::from_demo(include_bytes!("../../../docs/contracts/example.synthetic.json"))
    }

    fn from_demo(bytes: &[u8]) -> Result<Self, DataError> {
        let mut host = Self::personal_only();
        host.cache.demo = Some(Arc::new(validate_v2(bytes, Mode::Synthetic)?));
        Ok(host)
    }

    /// 独立个人窗口没有演示源。档案不可用时只返回原有的恢复入口。
    pub fn personal_only() -> Self {
        Self {
            cache: Cache {
                demo: None,
                library: Arc::new(RwLock::new(Arc::new(Library::without_profile(
                    LibraryState::Unbound,
                )))),
                manual: manual::Service::default(),
                platform: platform::PlatformRuntime::default(),
                access: access::AccessRuntime::default(),
                diagnostics: None,
            },
            profile: None,
        }
    }

    pub fn has_demo(&self) -> bool {
        self.cache.demo.is_some()
    }

    /// 注入自定义 Steam 传输与凭据实现（供离线测试模拟官方 Web API 与凭据保管，不触碰真实网络或系统凭据库）。
    pub fn set_steam_transport(&mut self, transport: Arc<dyn steam_live::SteamTransport>) {
        self.cache.platform.transport = transport;
        self.cache.platform.transport_enabled = true;
        if let Ok(mut guard) = self.cache.platform.cached_key_saved.lock() {
            *guard = None;
        }
    }

    /// 只由正式个人版宿主在 install 前启用。演示、预览和离线测试不打开浏览器。
    pub fn enable_official_actions(&mut self) {
        self.cache.access.enable();
        self.cache.platform.transport_enabled = true;
        self.cache.platform.catalog_enabled = true;
    }

    /// 仅供可信桌面宿主配置。不会打开玩家档案或在此处创建目录。
    pub fn enable_diagnostics(&mut self, root: &Path) {
        self.cache.diagnostics = Some(diagnostics::Service::new(root));
    }

    pub fn diagnostics_enabled(&self) -> bool {
        self.cache.diagnostics.is_some()
    }

    /// 一次注册全部命令。默认不允许访问个人档案。
    pub fn install<R: Runtime>(&self, builder: Builder<R>) -> Builder<R> {
        builder
            .manage(self.cache.clone())
            .invoke_handler(tauri::generate_handler![
                read_demo, read_library, library_status, manual::manual_list, manual::manual_apply,
                manual::manual_backup_status, manual::manual_backup, manual::manual_restore, manual::private_notebook, manual::private_profile,
                platform::platform_status, platform::platform_steam_key,
                platform::platform_preview, platform::platform_apply, platform::platform_discard,
                access::platform_open, access::platform_steam_login, access::platform_task,
                diagnostics::local_diagnostics,
            ])
    }

    /// 仅配置本机路径。用户首次请求手填数据时才打开档案，演示路径不触发个人读写。
    pub fn configure_manual(&mut self, root: &Path, alias: &str) -> Result<(), StoreError> {
        self.unbind();
        self.cache.manual.configure(root, alias, false)
    }

    /// 先撤下旧档案，再尝试打开新档案。切换失败时不会继续提供前一份数据。
    pub fn bind(&mut self, root: &Path, alias: &str) -> Result<(), StoreError> {
        self.unbind();
        self.cache.replace(Library::without_profile(LibraryState::Unavailable));
        let target = std::path::absolute(root)?;
        let profile = ProfileStore::open(&target, alias)?;
        self.cache.manual.configure(&target, alias, true)?;
        // 已打开但首版暂时无法发布时保留仓库，供宿主解除阻塞后原地重试 reload。
        self.profile = Some(profile);
        self.reload()
    }

    pub fn unbind(&mut self) {
        self.cache.access.stop();
        self.cache.manual.clear();
        self.cache.replace(Library::without_profile(LibraryState::Unbound));
        self.profile = None;
    }

    /// 仅 Rust 宿主可访问仓库。提交事实或明确恢复主库后，调用 reload 更新页面可见版本。
    pub fn profile_mut(&mut self) -> Option<&mut ProfileStore> {
        self.profile.as_mut()
    }

    pub fn reload(&mut self) -> Result<(), StoreError> {
        let Some(store) = self.profile.as_mut() else {
            return Err(StoreError::InvalidProfile);
        };
        match Library::load(store) {
            Ok(library) => {
                self.cache.replace(library);
                Ok(())
            }
            Err(error) => {
                self.cache.replace(Library::without_profile(LibraryState::Unavailable));
                Err(error)
            }
        }
    }
}

impl Drop for DesktopHost {
    fn drop(&mut self) {
        if let Some(service) = self.cache.diagnostics.take() {
            service.shutdown();
        }
        self.unbind();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum IpcError {
    Forbidden,
    InvalidRequest,
    Unavailable,
}

fn authorize_origin<R: Runtime>(webview: &Webview<R>) -> Result<tauri::Url, IpcError> {
    if webview.label() != "main" {
        return Err(IpcError::Forbidden);
    }
    // Tauri 同时检查调用来源。额外限定当前主页面为随包协议，不接受开发服务器。
    let url = webview.url().map_err(|_| IpcError::Forbidden)?;
    let origin = if cfg!(windows) {
        ("http", Some("tauri.localhost"))
    } else {
        ("tauri", Some("localhost"))
    };
    if (url.scheme(), url.host_str()) != origin
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(IpcError::Forbidden);
    }
    Ok(url)
}

fn authorize<R: Runtime>(webview: &Webview<R>, request: &Request<'_>) -> Result<(), IpcError> {
    authorize_origin(webview)?;
    empty_body(request)
}

fn empty_body(request: &Request<'_>) -> Result<(), IpcError> {
    match request.body() {
        InvokeBody::Json(value) if value.as_object().is_some_and(|args| args.is_empty()) => Ok(()),
        _ => Err(IpcError::InvalidRequest),
    }
}

#[tauri::command]
fn read_demo<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Arc<CheckedV2>, IpcError> {
    authorize(&webview, &request)?;
    cache.demo.clone().ok_or(IpcError::Unavailable)
}

#[tauri::command]
fn read_library<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Arc<Library>, IpcError> {
    authorize(&webview, &request)?;
    cache.current()
}

#[tauri::command]
fn library_status<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Status, IpcError> {
    authorize(&webview, &request)?;
    Ok(cache.current()?.status.clone())
}
