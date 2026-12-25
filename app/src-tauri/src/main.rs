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
    host::run(root.as_deref());
}
