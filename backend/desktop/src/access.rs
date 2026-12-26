//! 仅允许正式主窗口按固定动作打开官方页面。登录、读库互斥，进度中不含身份或凭据。
mod browser;
#[cfg(test)]
mod tests;

use std::sync::{
    Arc, Mutex, MutexGuard,
    atomic::{AtomicBool, Ordering},
};

use godyssey_core::store::{Failure, platform::PlatformError};
use serde::{Deserialize, Serialize};
use tauri::{Runtime, State, Webview, ipc::{InvokeBody, Request}};

use super::{Cache, platform::bundled_page, steam_login};

#[derive(Clone, Default)]
pub(super) struct AccessRuntime {
    enabled: bool,
    active: Arc<Mutex<Option<Arc<Work>>>>,
}

struct Work {
    id: String,
    cancelled: AtomicBool,
    progress: Mutex<Progress>,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(super) enum Phase {
    Idle,
    Login,
    Library,
    Achievements,
    Finishing,
}

#[derive(Clone, Copy, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(super) struct Progress {
    state: Phase,
    done: usize,
    total: usize,
    cancelled: bool,
}

impl Progress {
    fn new(state: Phase) -> Self {
        Self { state, done: 0, total: 0, cancelled: false }
    }
}

pub(super) struct Job {
    host: AccessRuntime,
    work: Arc<Work>,
}

fn valid_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn cancelled() -> PlatformError {
    PlatformError::RemoteFailed { reason: Failure::Cancelled }
}

impl AccessRuntime {
    pub(super) fn enable(&mut self) {
        self.enabled = true;
    }

    fn require_browser(&self) -> Result<(), PlatformError> {
        if self.enabled { Ok(()) } else { Err(PlatformError::Forbidden) }
    }

    fn lock(&self) -> Result<MutexGuard<'_, Option<Arc<Work>>>, PlatformError> {
        self.active.lock().map_err(|_| PlatformError::Unavailable)
    }

    pub(super) fn start(&self, id: String, state: Phase) -> Result<Job, PlatformError> {
        if !valid_id(&id) {
            return Err(PlatformError::invalid("jobId"));
        }
        let mut slot = self.lock()?;
        if slot.is_some() {
            return Err(PlatformError::TaskBusy);
        }
        let work = Arc::new(Work {
            id,
            cancelled: AtomicBool::new(false),
            progress: Mutex::new(Progress::new(state)),
        });
        *slot = Some(work.clone());
        Ok(Job { host: self.clone(), work })
    }

    fn task(&self, id: &str, action: Action) -> Result<Progress, PlatformError> {
        if !valid_id(id) {
            return Err(PlatformError::invalid("jobId"));
        }
        let active = self.lock()?;
        let Some(work) = active.as_ref().filter(|v| v.id == id) else {
            return Ok(Progress::new(Phase::Idle));
        };
        let mut p = work.progress.lock().map_err(|_| PlatformError::Unavailable)?;
        // 与 finish 争用同一把锁。开始发布预览后不能再承诺撤销凭据保存。
        if matches!(action, Action::Cancel) && p.state != Phase::Finishing {
            p.cancelled = true;
            work.cancelled.store(true, Ordering::Release);
        }
        Ok(*p)
    }

    pub(super) fn stop(&self) {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(work) = active.take() {
            work.cancelled.store(true, Ordering::Release);
        }
    }
}

impl Job {
    pub(super) fn progress(&self, done: usize, total: usize) -> bool {
        let Ok(mut p) = self.work.progress.lock() else { return false };
        if p.state == Phase::Finishing || self.work.cancelled.load(Ordering::Acquire) {
            return false;
        }
        p.state = if total > 0 { Phase::Achievements } else { Phase::Library };
        p.done = done;
        p.total = total;
        true
    }

    pub(super) fn finish(&self) -> Result<(), PlatformError> {
        let mut p = self.work.progress.lock().map_err(|_| PlatformError::Unavailable)?;
        if self.work.cancelled.load(Ordering::Acquire) {
            return Err(cancelled());
        }
        p.state = Phase::Finishing;
        Ok(())
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.host.lock()
            && slot.as_ref().is_some_and(|w| Arc::ptr_eq(w, &self.work))
        {
            *slot = None;
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OpenRequest {
    target: browser::Target,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LoginRequest {
    job_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Identity {
    steam_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    Status,
    Cancel,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TaskRequest {
    job_id: String,
    action: Action,
}

fn read<T: serde::de::DeserializeOwned>(request: &Request<'_>) -> Result<T, PlatformError> {
    let InvokeBody::Json(value) = request.body() else {
        return Err(PlatformError::invalid("request"));
    };
    T::deserialize(value).map_err(|_| PlatformError::invalid("request"))
}

#[tauri::command]
pub(super) async fn platform_open<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<(), PlatformError> {
    bundled_page(&webview)?;
    let req: OpenRequest = read(&request)?;
    let session = cache.manual.platform_session()?;
    cache.access.require_browser()?;
    let manual = cache.manual.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !Arc::ptr_eq(&manual.platform_session()?, &session) {
            return Err(PlatformError::Unbound);
        }
        if browser::open(req.target) {
            Ok(())
        } else {
            Err(PlatformError::BrowserUnavailable)
        }
    }).await.map_err(|_| PlatformError::Unavailable)?
}

#[tauri::command]
pub(super) async fn platform_steam_login<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Identity, PlatformError> {
    bundled_page(&webview)?;
    let req: LoginRequest = read(&request)?;
    let session = cache.manual.platform_session()?;
    cache.access.require_browser()?;
    let job = cache.access.start(req.job_id, Phase::Login)?;
    let cache = cache.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = steam_login::sign_in(&job.work.id, &job.work.cancelled, |url| {
            cache.manual.platform_session().is_ok_and(|s| Arc::ptr_eq(&s, &session))
                && browser::sign_in(url, &|| !job.work.cancelled.load(Ordering::Acquire))
        });
        job.finish()?;
        if !Arc::ptr_eq(&cache.manual.platform_session()?, &session) {
            return Err(PlatformError::Unbound);
        }
        let steam_id = result.map_err(|e| PlatformError::LoginFailed { reason: e.code() })?;
        // 若档案已绑定，换号时在返回验证结果前拒绝。此处不读取 Key。
        cache.manual.verify_steam_account(&cache, &session, None, &steam_id)?;
        Ok(Identity { steam_id })
    }).await.map_err(|_| PlatformError::Unavailable)?
}

#[tauri::command]
pub(super) async fn platform_task<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Progress, PlatformError> {
    bundled_page(&webview)?;
    let req: TaskRequest = read(&request)?;
    cache.manual.platform_session()?;
    cache.access.task(&req.job_id, req.action)
}
