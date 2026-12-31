use std::sync::{Arc, Mutex, MutexGuard};

use godyssey_core::store::{
    manual::ManualList,
    platform::{
        ConnectedSource, JsonValue, PlatformError, PlatformInput, PlatformPreview, SteamScope,
        connected_sources, parse_platform_input,
    },
};
use serde::{Deserialize, Serialize};
use tauri::{
    Runtime, State, Webview,
    ipc::{InvokeBody, Request},
};

use super::{
    Cache, IpcError, LibraryState, authorize_origin, empty_body,
    access::Phase,
    steam_live::{
        SteamTransport, SystemSteamTransport, fetch_live_steam_batch_controlled, validate_steam_api_key,
    },
};

#[derive(Clone)]
pub(super) struct PlatformRuntime {
    pub(super) transport: Arc<dyn SteamTransport>,
    pub(super) transport_enabled: bool,
    pub(super) catalog_enabled: bool,
    pub(super) cached_key_saved: Arc<Mutex<Option<bool>>>,
    // 手填服务在核验成功时即暂存预览。保存失败的票据不能经状态或提交命令重新启用。
    preview_blocked: Arc<Mutex<bool>>,
}

impl Default for PlatformRuntime {
    fn default() -> Self {
        Self {
            transport: Arc::new(SystemSteamTransport),
            transport_enabled: false,
            catalog_enabled: false,
            cached_key_saved: Arc::new(Mutex::new(None)),
            preview_blocked: Arc::new(Mutex::new(false)),
        }
    }
}

impl PlatformRuntime {
    pub(super) fn preview_guard(&self) -> Result<MutexGuard<'_, bool>, PlatformError> {
        self.preview_blocked.lock().map_err(|_| PlatformError::Unavailable)
    }

    fn save_key(&self, validated: &str) -> Result<(), PlatformError> {
        self.transport.save_key(validated)?;
        if let Ok(mut guard) = self.cached_key_saved.lock() {
            *guard = Some(true);
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PlatformHubStatus {
    pub library_state: LibraryState,
    pub sources: Vec<ConnectedSource>,
    pub has_staged_preview: bool,
    pub steam_key_saved: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SteamKeyStatus {
    pub steam_key_saved: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PlatformApplyResponse {
    pub list: ManualList,
    pub sources: Vec<ConnectedSource>,
}

#[derive(Serialize)]
struct AchievementBatch {
    page: usize,
    pages: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PreviewResponse {
    #[serde(flatten)]
    preview: PlatformPreview,
    #[serde(skip_serializing_if = "Option::is_none")]
    remembered_key: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    achievement_batch: Option<AchievementBatch>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum SteamKeyAction {
    Status,
    Save,
    Clear,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SteamKeyRequest {
    action: SteamKeyAction,
    #[serde(default)]
    api_key: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LiveSteamRequest {
    kind: String,
    #[serde(default)]
    job_id: Option<String>,
    #[serde(default)]
    slot: Option<u16>,
    steam_id: String,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    use_saved_key: bool,
    #[serde(default)]
    remember_key: bool,
    scope: SteamScope,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ApplyRequest {
    preview_token: String,
    expected_manual_version: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DiscardRequest {
    preview_token: String,
}

fn platform_permission(error: IpcError) -> PlatformError {
    match error {
        IpcError::Forbidden => PlatformError::Forbidden,
        IpcError::InvalidRequest => PlatformError::invalid("request"),
        IpcError::Unavailable => PlatformError::Unavailable,
    }
}

pub(super) fn bundled_page<R: Runtime>(webview: &Webview<R>) -> Result<(), PlatformError> {
    let url = authorize_origin(webview).map_err(platform_permission)?;
    if !matches!(url.path(), "/" | "/index.html")
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(PlatformError::Forbidden);
    }
    Ok(())
}

fn valid_hex64(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

#[tauri::command]
pub(super) async fn platform_status<R: Runtime>(
    webview: Webview<R>,
    request: Request<'_>,
    cache: State<'_, Cache>,
) -> Result<PlatformHubStatus, PlatformError> {
    bundled_page(&webview)?;
    empty_body(&request).map_err(platform_permission)?;
    let session = cache.manual.platform_session()?;
    let library = cache.current().map_err(platform_permission)?;
    let has_staged_preview = {
        let blocked = cache.platform.preview_guard()?;
        !*blocked && cache.manual.has_staged_preview(&session).unwrap_or(false)
    };
    let steam_key_saved = cache
        .platform
        .cached_key_saved
        .lock()
        .ok()
        .and_then(|g| *g);
    Ok(PlatformHubStatus {
        library_state: library.status.state,
        sources: connected_sources(library.snapshot.as_ref()),
        has_staged_preview,
        steam_key_saved,
    })
}

#[tauri::command]
pub(super) async fn platform_steam_key<R: Runtime>(
    webview: Webview<R>,
    request: Request<'_>,
    cache: State<'_, Cache>,
) -> Result<SteamKeyStatus, PlatformError> {
    bundled_page(&webview)?;
    let InvokeBody::Json(value) = request.body() else {
        return Err(PlatformError::invalid("request"));
    };
    let req = SteamKeyRequest::deserialize(value).map_err(|_| PlatformError::invalid("request"))?;
    let _session = cache.manual.platform_session()?;
    let runtime = cache.platform.clone();
    if !runtime.transport_enabled {
        return Err(PlatformError::Forbidden);
    }
    if !matches!(req.action, SteamKeyAction::Save) && req.api_key.is_some() {
        return Err(PlatformError::invalid("apiKey"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let saved = match req.action {
            SteamKeyAction::Status => {
                if let Ok(guard) = runtime.cached_key_saved.lock()
                    && let Some(cached) = *guard
                {
                    return Ok(SteamKeyStatus {
                        steam_key_saved: cached,
                    });
                }
                let exists = runtime.transport.has_saved_key()?;
                if let Ok(mut guard) = runtime.cached_key_saved.lock() {
                    *guard = Some(exists);
                }
                exists
            }
            SteamKeyAction::Save => {
                let raw = req
                    .api_key
                    .as_deref()
                    .ok_or(PlatformError::invalid("apiKey"))?;
                let validated = validate_steam_api_key(raw)?;
                runtime.save_key(&validated)?;
                true
            }
            SteamKeyAction::Clear => {
                runtime.transport.clear_key()?;
                if let Ok(mut guard) = runtime.cached_key_saved.lock() {
                    *guard = Some(false);
                }
                false
            }
        };
        Ok(SteamKeyStatus {
            steam_key_saved: saved,
        })
    })
    .await
    .map_err(|_| PlatformError::Unavailable)?
}

#[tauri::command]
pub(super) async fn platform_preview<R: Runtime>(
    webview: Webview<R>,
    request: Request<'_>,
    cache: State<'_, Cache>,
) -> Result<PreviewResponse, PlatformError> {
    bundled_page(&webview)?;
    let InvokeBody::Json(value) = request.body() else {
        return Err(PlatformError::invalid("request"));
    };
    let payload: JsonValue = value.clone();
    let session = cache.manual.platform_session()?;
    let cache = cache.inner().clone();
    let live = if payload.get("kind").and_then(JsonValue::as_str) == Some("steamOfficialLive") {
        if !cache.platform.transport_enabled {
            return Err(PlatformError::Forbidden);
        }
        let mut live = LiveSteamRequest::deserialize(&payload)
            .map_err(|_| PlatformError::invalid("request"))?;
        if live.kind != "steamOfficialLive" || (live.use_saved_key && live.api_key.is_some()) {
            return Err(PlatformError::invalid("request"));
        }
        // 旧的离线模拟宿主没有 jobId，仍使用互斥与绑定保护。
        let job = cache.access.start(live.job_id.take().unwrap_or_else(|| "0".repeat(64)), Phase::Library)?;
        Some((live, job))
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut remembered_key = None;
        let mut achievement_batch = None;
        let (input, key_to_save) = if let Some((live, job)) = live.as_ref() {
            let result = (|| {
                cache.manual.verify_steam_account(&cache, &session, live.slot, &live.steam_id)?;
                if !job.progress(0, 0) {
                    return Err(PlatformError::RemoteFailed { reason: super::Failure::Cancelled });
                }
                let (key, remember) = match live
                    .api_key
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    Some(provided) => (validate_steam_api_key(provided)?, live.remember_key),
                    None if live.use_saved_key => (
                        cache
                            .platform
                            .transport
                            .read_saved_key()?
                            .ok_or(PlatformError::MissingApiKey)?,
                        false,
                    ),
                    None => return Err(PlatformError::MissingApiKey),
                };
                let batch = fetch_live_steam_batch_controlled(
                    cache.platform.transport.as_ref(),
                    live.slot,
                    &live.steam_id,
                    &key,
                    live.scope.clone(),
                    |done, total| job.progress(done, total),
                )?;
                if remember {
                    remembered_key = Some(batch.has_verifiable_facts()?);
                }
                achievement_batch = batch.achievement_pages()?.map(|(page, pages)| AchievementBatch { page, pages });
                Ok((PlatformInput::SteamOfficial(batch), (remembered_key == Some(true)).then_some(key)))
            })();
            // 取消与网络失败同时发生时，已确认的取消优先。成功则等取得预览锁再结束。
            if result.is_err() {
                job.finish()?;
            }
            result?
        } else {
            let mut offline = parse_platform_input(&payload)?;
            if let PlatformInput::SteamReplayArchive(archive) = &mut offline
                && archive.use_catalog && cache.platform.catalog_enabled
            {
                if !(1..=10).contains(&archive.reports.len()) ||
                    archive.reports.iter().map(|r| r.cards.len()).sum::<usize>() > 4096
                {
                    return Err(PlatformError::invalid("replayArchive"));
                }
                let ids = archive.reports.iter().flat_map(|r| &r.cards).map(|c| c.app_id).collect();
                archive.catalog = super::replay_catalog::installed(&ids);
            }
            (offline, None)
        };
        // 拉取不持锁。串行核验、可选保存和票据发布，防止并发提交抢在保存结果之前。
        let mut blocked = cache.platform.preview_guard()?;
        if let Some((_, job)) = live.as_ref() {
            job.finish()?;
        }
        let mut preview = cache.manual.preview_platform(&cache, session, &input)?;
        if let Some(key) = key_to_save {
            *blocked = true;
            cache.platform.save_key(&key)?;
        }
        if remembered_key == Some(false) {
            preview.warnings.push("没有可核验的本次记录，未保存或替换本机密钥。".to_owned());
        }
        *blocked = false;
        Ok(PreviewResponse { preview, remembered_key, achievement_batch })
    })
    .await
    .map_err(|_| PlatformError::Unavailable)?
}

#[tauri::command]
pub(super) async fn platform_discard<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<bool, PlatformError> {
    bundled_page(&webview)?;
    let InvokeBody::Json(value) = request.body() else {
        return Err(PlatformError::invalid("request"));
    };
    let req = DiscardRequest::deserialize(value).map_err(|_| PlatformError::invalid("request"))?;
    if !valid_hex64(&req.preview_token) {
        return Err(PlatformError::invalid("previewToken"));
    }
    let session = cache.manual.platform_session()?;
    let cache = cache.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _blocked = cache.platform.preview_guard()?;
        cache.manual.discard_platform(&session, &req.preview_token)
    }).await.map_err(|_| PlatformError::Unavailable)?
}

#[tauri::command]
pub(super) async fn platform_apply<R: Runtime>(
    webview: Webview<R>,
    request: Request<'_>,
    cache: State<'_, Cache>,
) -> Result<PlatformApplyResponse, PlatformError> {
    bundled_page(&webview)?;
    let InvokeBody::Json(value) = request.body() else {
        return Err(PlatformError::invalid("request"));
    };
    let req = ApplyRequest::deserialize(value).map_err(|_| PlatformError::invalid("request"))?;
    if !valid_hex64(&req.preview_token) {
        return Err(PlatformError::invalid("previewToken"));
    }
    if !valid_hex64(&req.expected_manual_version) {
        return Err(PlatformError::invalid("expectedManualVersion"));
    }
    let session = cache.manual.platform_session()?;
    let cache = cache.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let blocked = cache.platform.preview_guard()?;
        if *blocked {
            return Err(PlatformError::StalePreview);
        }
        cache.manual.apply_platform(
            &cache,
            session,
            &req.preview_token,
            &req.expected_manual_version,
        )
    })
    .await
    .map_err(|_| PlatformError::Unavailable)?
}
