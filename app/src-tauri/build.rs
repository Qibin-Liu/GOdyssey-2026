fn main() {
    println!("cargo:rerun-if-changed=../dist");
    if std::env::var_os("CARGO_FEATURE_LOCAL_EXPERIENCE").is_some() {
        println!("cargo:rerun-if-changed=../.checks/experience-native");
        println!("cargo:rerun-if-changed=review/tauri.conf.json");
    }
    tauri_build::build();
}
