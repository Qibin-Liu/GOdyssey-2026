#![windows_subsystem = "windows"]
#![forbid(unsafe_code)]

mod host;
mod preflight;

fn main() {
    let exe = std::env::current_exe().ok();
    let local_app_data = dirs::data_local_dir();
    let root = preflight::resolve_data_root(exe.as_deref(), local_app_data.as_deref());
    if let Err(reason) = preflight::ensure_webview2_ready(root.as_deref()) {
        eprintln!("{reason}");
        std::process::exit(3);
    }
    let mut profile = godyssey_desktop::DesktopHost::new().expect("invalid annual demo");
    if let Some(path) = root.as_deref() {
        profile.enable_official_actions();
        profile.enable_diagnostics(path);
    }
    host::launch(profile, root.as_deref(), tauri::generate_context!(), "GOdyssey");
}
