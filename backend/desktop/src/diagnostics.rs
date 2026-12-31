//! 本机故障定位。没有通用日志、文件路径、日志回读和导出接口。
//! 仅接受枚举事件、非敏感场景和有界耗时，文件全由宿主选择。
use super::{Cache, IpcError, InvokeBody, Request, Runtime, State, Webview, authorize_origin};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, ErrorKind, Write},
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

const LIMIT: u64 = 128 * 1024;
const SLOTS: u8 = 4;
const FORMAT: &str = "# GOdyssey resonance.1\nunix_ms\tevent\tresult\tcue\telapsed_ms\n";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    event: String,
    result: String,
    #[serde(default)]
    cue: Option<String>,
    #[serde(default)]
    ms: Option<u32>,
}

impl Entry {
    fn valid(&self) -> bool {
        let result = self.result.as_str();
        let cue = self.cue.as_deref();
        if self.ms.is_some_and(|ms| ms > 3_600_000) {
            return false;
        }
        // 即使页面误传路径、堆栈、Key、游戏名或玩家数据，也不能写进日志。
        match self.event.as_str() {
            "track" => cue == Some("ink-rain") && matches!(result,
                "draw" | "clash" | "drop" | "drawMissed" | "clashMissed" | "dropMissed"),
            "touch" | "frame" | "sfx" => {
                if !matches!(cue, Some("arcadia-open" | "auto-save" | "one-more-floor" |
                    "lunar-studio" | "snow-turn" | "seventh-window" | "full-sail" |
                    "five-towers" | "autumn-rise" | "ink-rain" | "sunset-radio" |
                    "twelve-chimes" | "chapter-turn" | "gate-in" | "gate-out")) {
                    return false;
                }
                match self.event.as_str() {
                    "touch" => matches!(result, "play" | "still" | "skip"),
                    "frame" => matches!(result, "ready" | "fallback" | "locked" | "splash"),
                    _ => matches!(result, "synth" | "recording" | "fallback" | "cancel" | "error"),
                }
            }
            _ if cue.is_some() => false,
            "app" => matches!(result, "start" | "error" | "unhandled" | "resource" | "overflow"),
            "xlsx" => matches!(result, "start" | "ok" | "error" | "too_large" | "units" |
                "AMBIGUOUS_WORKSHEET" | "DUPLICATE_CELL" | "DUPLICATE_COLUMN" | "DUPLICATE_DURATION" |
                "DUPLICATE_GAMEPLAY_SHEET" | "DUPLICATE_ROW" | "DURATION_UNIT_REQUIRED" |
                "EMPTY_GAMEPLAY" | "ENCRYPTED_ZIP" | "FORBIDDEN_SECTION" |
                "GAMEPLAY_MAX_ROWS_EXCEEDED" | "INCOMPLETE_ROW" | "INVALID_CELL_REF" |
                "INVALID_DATE" | "INVALID_DURATION" | "INVALID_GAMEPLAY_CELL" |
                "INVALID_SHARED_STRING" | "INVALID_TOTAL_SESSION" | "INVALID_ZIP" |
                "INVALID_ZIP_PATH" | "MISSING_GAMEPLAY_ONLINE_SHEET" | "MISSING_HEADER_ROW" |
                "MISSING_REQUIRED_COLUMNS" | "MISSING_WORKSHEET_REL" | "MISSING_ZIP_ENTRY" |
                "UNSUPPORTED_COMPRESSION" | "UNSUPPORTED_ZIP64" | "ZIP_CRC_MISMATCH" |
                "ZIP_MAX_ENTRIES_EXCEEDED" | "ZIP_MAX_SIZE_EXCEEDED"),
            "read_demo" | "read_library" | "manual_list" | "manual_apply" | "manual_backup_status" |
            "manual_backup" | "manual_restore" | "private_notebook" | "private_profile" | "platform_status" | "platform_steam_key" |
            "platform_preview" | "platform_apply" | "platform_discard" | "platform_open" |
            "platform_steam_login" | "platform_task" | "file" | "batch" => matches!(result,
                "start" | "ok" | "error" | "invalidRequest" | "forbidden" | "unavailable" |
                "cancelled" | "conflict" | "invalid" | "stale" | "remoteFailed" | "expired" | "too_large" |
                "accountMismatch" | "taskBusy" | "browserUnavailable" | "loginFailed" | "missingApiKey" |
                "invalidInput" | "forbiddenField" | "conflictingHistory" | "notFound" | "gameplayReview" |
                "gameplayDate" | "stalePreview" | "versionConflict" | "unbound"),
            _ => false,
        }
    }

    fn line(&self) -> String {
        let clock = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
        format!("{}\t{}\t{}\t{}\t{}\n", clock.as_millis(), self.event, self.result,
            self.cue.as_deref().unwrap_or("-"), self.ms.map_or_else(|| "-".to_string(), |ms| ms.to_string()))
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    Write { entry: Entry },
    Status {},
    Pause {},
    Resume {},
    Clear {},
}

#[derive(Serialize)]
pub(super) struct Status {
    paused: bool,
    portable: bool,
    slot: Option<u8>,
}

fn regular(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x0400 != 0 { return false; }
    }
    !meta.file_type().is_symlink()
}

fn blocked() -> io::Error {
    ErrorKind::PermissionDenied.into()
}

fn ensure_folder(path: &Path) -> io::Result<()> {
    if !path.is_absolute() || path.components().any(|p| p == Component::ParentDir) {
        return Err(blocked());
    }
    #[cfg(windows)]
    if !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),
        std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))) {
        return Err(blocked());
    }
    // 逐级检查，不能先调用 create_dir_all 穿过联接点。
    let chain: Vec<_> = path.ancestors().collect();
    for dir in chain.iter().rev() {
        let meta = match fs::symlink_metadata(dir) {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => {
                fs::create_dir(dir)?;
                fs::symlink_metadata(dir)?
            }
            Err(e) => return Err(e),
        };
        if !regular(&meta) || !meta.is_dir() { return Err(blocked()); }
    }
    Ok(())
}

fn existing(path: &Path) -> io::Result<Option<Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(m) if regular(&m) && m.is_file() => Ok(Some(m)),
        Ok(_) => Err(blocked()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

struct Part {
    file: File,
    slot: u8,
    bytes: u64,
}

struct Journal {
    folder: PathBuf,
    writer: Option<File>,
    part: Option<Part>,
    stopped: bool,
}

impl Journal {
    fn slot(&self, slot: u8) -> PathBuf {
        self.folder.join(format!("session-{slot}.log"))
    }

    fn next(&mut self) -> io::Result<Part> {
        // 每次启动和写满后都新建文件，绝不打开旧内容追加或截断潜在的硬链接目标。
        let mut oldest = None;
        for slot in 1..=SLOTS {
            let path = self.slot(slot);
            let date = existing(&path)?.map(|m| m.modified()).transpose()?;
            if oldest.is_none_or(|(prev, _)| date < prev) {
                oldest = Some((date, slot));
            }
        }
        let (date, slot) = oldest.ok_or_else(blocked)?;
        self.part.take();
        let path = self.slot(slot);
        if date.is_some() { fs::remove_file(&path)?; }
        let mut file = File::create_new(path)?;
        file.write_all(FORMAT.as_bytes())?;
        Ok(Part { file, slot, bytes: FORMAT.len() as u64 })
    }

    fn run(&mut self, action: Action) -> io::Result<Status> {
        if self.stopped { return Err(blocked()); }
        ensure_folder(&self.folder)?;
        if self.writer.is_none() {
            let path = self.folder.join("writer.lock");
            existing(&path)?;
            // 不改写锁文件，另一个进程若正在写就停止本进程的日志，不阻塞应用。
            let lock = OpenOptions::new().read(true).write(true).create(true).truncate(false).open(path)?;
            lock.try_lock()?;
            self.writer = Some(lock);
        }
        let flag = self.folder.join("paused");
        let mut paused = existing(&flag)?.is_some();
        match action {
            Action::Pause {} if !paused => {
                File::create_new(flag)?;
                paused = true;
            }
            Action::Resume {} if paused => {
                fs::remove_file(flag)?;
                paused = false;
            }
            Action::Clear {} => {
                self.part.take();
                for slot in 1..=SLOTS {
                    let path = self.slot(slot);
                    if existing(&path)?.is_some() { fs::remove_file(path)?; }
                }
            }
            Action::Write { entry } if !paused => {
                if !entry.valid() { return Err(blocked()); }
                let line = entry.line();
                let len = line.len() as u64;
                if self.part.as_ref().is_none_or(|part| part.bytes + len > LIMIT) {
                    self.part = Some(self.next()?);
                }
                let part = self.part.as_mut().ok_or_else(blocked)?;
                part.file.write_all(line.as_bytes())?;
                part.bytes += len;
            }
            _ => {}
        }
        Ok(Status {
            paused,
            portable: self.folder.parent().is_some_and(|p| p.ends_with("GOdyssey-Data")),
            slot: self.part.as_ref().map(|part| part.slot),
        })
    }
}

#[derive(Clone)]
pub(super) struct Service(Arc<Mutex<Journal>>);

impl Service {
    pub(super) fn new(root: &Path) -> Self {
        Self(Arc::new(Mutex::new(Journal {
            folder: root.join("diagnostics"), writer: None, part: None, stopped: false,
        })))
    }

    // 桌面运行时可暂留 State 的克隆。旧宿主关闭时撤销全部旧请求并释放写锁。
    pub(super) fn shutdown(&self) {
        let mut journal = self.0.lock().unwrap_or_else(|p| p.into_inner());
        journal.stopped = true;
        journal.part.take();
        journal.writer.take();
    }
}

#[tauri::command]
pub(super) async fn local_diagnostics<R: Runtime>(
    webview: Webview<R>, request: Request<'_>, cache: State<'_, Cache>,
) -> Result<Status,IpcError> {
    let url = authorize_origin(&webview)?;
    if !matches!(url.path(), "/" | "/index.html") || url.query().is_some() || url.fragment().is_some() {
        return Err(IpcError::Forbidden);
    }
    let service = cache.diagnostics.clone().ok_or(IpcError::Unavailable)?;
    let InvokeBody::Json(value) = request.body() else { return Err(IpcError::InvalidRequest) };
    let action = Action::deserialize(value).map_err(|_| IpcError::InvalidRequest)?;
    if matches!(&action, Action::Write {entry} if !entry.valid()) {
        return Err(IpcError::InvalidRequest);
    }
    tauri::async_runtime::spawn_blocking(move || {
        service.0.lock().map_err(|_| IpcError::Unavailable)?
            .run(action).map_err(|_| IpcError::Unavailable)
    }).await.map_err(|_| IpcError::Unavailable)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry() -> Action {
        Action::Write { entry: Entry {
            event: "frame".into(), result: "locked".into(), cue: Some("ink-rain".into()), ms: Some(1502),
        }}
    }

    #[test]
    fn reject_unlisted_fields_and_free_form_text() {
        for input in [
            json!({"action":"write","entry":{"event":"app","result":"error","text":"detail"}}),
            json!({"action":"write","entry":{"event":"touch","result":"play","cue":"private"}}),
            json!({"action":"write","entry":{"event":"read_demo","result":"ok","cue":"ink-rain"}}),
            json!({"action":"write","entry":{"event":"touch","result":"play","cue":"ink-rain","ms":-1}}),
            json!({"action":"write","entry":{"event":"read_demo","result":"ok","ms":3600001}}),
            json!({"action":"write","entry":{"event":"app","result":"start\nsecret"}}),
            json!({"action":"write","entry":{"event":"xlsx","result":"secret"}}),
            json!({"action":"clear","path":"outside"}),
            json!({"action":"read"}),
        ] {
            match Action::deserialize(&input) {
                Err(_) => continue,
                Ok(Action::Write { entry }) if !entry.valid() => continue,
                _ => panic!("invalid input accepted"),
            }
        }
    }

    #[test]
    fn rotation_is_bounded_and_never_appends_to_an_existing_link() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().join("GOdyssey-Data");
        let service = Service::new(&base);
        let mut journal = service.0.lock().unwrap();
        let first = journal.run(entry()).unwrap();
        assert!(first.portable);
        assert_eq!(first.slot,Some(1));
        let other = temp.path().join("unrelated.txt");
        fs::write(&other,"untouched").unwrap();
        // 强制跨过每个轮换边界，不必写入数万行。
        for slot in 2..=SLOTS {
            journal.part.as_mut().unwrap().bytes = LIMIT - 1;
            assert_eq!(journal.run(entry()).unwrap().slot,Some(slot));
        }
        let target = journal.slot(1);
        fs::remove_file(&target).unwrap();
        fs::hard_link(&other,&target).unwrap();
        OpenOptions::new().write(true).open(&other).unwrap().set_modified(UNIX_EPOCH).unwrap();
        journal.part.as_mut().unwrap().bytes = LIMIT;
        assert_eq!(journal.run(entry()).unwrap().slot,Some(1));
        assert_eq!(fs::read_to_string(&other).unwrap(),"untouched");
        for slot in 1..=SLOTS {
            let text = fs::read_to_string(journal.slot(slot)).unwrap();
            assert_eq!(text.lines().count(),3);
            assert!(text.ends_with("\tframe\tlocked\tink-rain\t1502\n"));
            assert!(text.len() as u64 <= LIMIT);
        }
        assert!(!base.join("profiles").exists());
    }

    #[test]
    fn independent_runs_keep_pause_and_clear_only_owned_slots() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let dir = base.join("diagnostics");
        {
            let service = Service::new(base);
            let mut journal = service.0.lock().unwrap();
            assert!(!dir.exists());
            assert_eq!(journal.run(entry()).unwrap().slot, Some(1));
            journal.run(Action::Pause {}).unwrap();
            let other = Service::new(base);
            assert!(other.0.lock().unwrap().run(Action::Clear {}).is_err());
        }
        fs::write(dir.join("unrelated.log"), "untouched").unwrap();
        let service = Service::new(base);
        let mut journal = service.0.lock().unwrap();
        let status = journal.run(entry()).unwrap();
        assert!(status.paused && status.slot.is_none());
        journal.run(Action::Resume {}).unwrap();
        assert_eq!(journal.run(entry()).unwrap().slot,Some(2));
        journal.run(Action::Clear {}).unwrap();
        assert!(!journal.slot(1).exists() && !journal.slot(2).exists());
        assert_eq!(fs::read_to_string(dir.join("unrelated.log")).unwrap(),"untouched");
    }

    #[test]
    fn releasing_the_host_revokes_late_writes_and_unlocks_the_next_session() {
        let temp = tempfile::tempdir().unwrap();
        let mut host = crate::DesktopHost::new().unwrap();
        host.enable_diagnostics(temp.path());
        let late = host.cache.diagnostics.clone().unwrap();
        late.0.lock().unwrap().run(entry()).unwrap();
        drop(host);
        let next = Service::new(temp.path());
        assert_eq!(next.0.lock().unwrap().run(entry()).unwrap().slot,Some(2));
        assert!(late.0.lock().unwrap().run(Action::Clear {}).is_err());
    }

    #[test]
    #[cfg(windows)]
    fn windows_junction_cannot_redirect_log_creation_or_clear() {
        use std::os::windows::process::CommandExt;
        let temp = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let sentinel = outside.path().join("session-1.log");
        fs::write(&sentinel,"untouched").unwrap();
        let link = temp.path().join("diagnostics");
        let result = std::process::Command::new("cmd.exe")
            .args(["/D", "/C", "mklink", "/J"]).arg(&link).arg(outside.path())
            .creation_flags(0x0800_0000).output().unwrap();
        assert!(result.status.success());
        let service = Service::new(temp.path());
        let mut journal = service.0.lock().unwrap();
        assert!(journal.run(entry()).is_err());
        assert!(journal.run(Action::Clear {}).is_err());
        assert_eq!(fs::read_to_string(sentinel).unwrap(),"untouched");
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(),1);
        fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn invalid_targets_never_get_replaced() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let dir = base.join("diagnostics");
        fs::write(&dir,"untouched").unwrap();
        let service = Service::new(base);
        let mut journal = service.0.lock().unwrap();
        assert!(journal.run(entry()).is_err());
        assert_eq!(fs::read_to_string(&dir).unwrap(),"untouched");
        assert!(ensure_folder(Path::new("relative")).is_err());
        #[cfg(unix)]
        {
            fs::remove_file(&dir).unwrap();
            let other = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(other.path(), &dir).unwrap();
            assert!(journal.run(entry()).is_err());
            assert_eq!(fs::read_dir(other.path()).unwrap().count(),0);
        }
    }
}
