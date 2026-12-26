#![windows_subsystem = "windows"]

// 测试程序只访问它旁边的隔离测试目录，不解析本机个人目录。
#[path = "../src/host.rs"]
mod host;

fn main() {
    let exe = std::env::current_exe().unwrap();
    let root = exe.parent().unwrap().join("isolated-test-data");
    if let Some(flag) = std::env::args().nth(1) {
        let (seconds, at) = match flag.as_str() {
            "--fixture" => (10800, "2026-10-01T00:05:00Z"),
            "--refresh" => (14400, "2026-10-02T00:05:00Z"),
            _ => panic!("unexpected test option"),
        };
        let fixture = serde_json::json!({
            "schemaVersion": 2, "mode": "personal", "generatedAt": at,
            "reportZone": "Asia/Shanghai",
            "windows": { "m": {
                "grain": "month", "origin": "user-import", "from": "2026-08-01", "until": "2026-09-01",
                "zone": "Asia/Shanghai", "coverage": "complete"
            }},
            "sources": [{ "id": "fixture", "platform": "steam", "state": "ok",
                "lastSuccessAt":at, "completePlayWindows": ["m"],
                "games": [{"id":"paper","title":"纸月航行","tags":["深海"],
                    "play":[{"window":"m","seconds":seconds}]}]
            }]
        });
        let input = godyssey_core::validate_v2(
            &serde_json::to_vec(&fixture).unwrap(), godyssey_core::Mode::Personal,
        ).unwrap();
        let mut store = godyssey_core::store::ProfileStore::open(&root, "local").unwrap();
        let mut update = store.begin(at.parse().unwrap()).unwrap();
        update.accept(&input, "fixture", None).unwrap();
        store.commit(update).unwrap();
        return;
    }
    let mut host = godyssey_desktop::DesktopHost::new().expect("invalid annual demo");
    host.enable_diagnostics(&root);
    host::launch(host, Some(&root), tauri::generate_context!(), "GOdyssey");
}
