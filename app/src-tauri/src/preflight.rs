use std::{
    fs,
    io::{self, Write},
    path::{Component, Path, PathBuf},
};

/// 便携模式数据目录名：位于可执行文件同级且为真实普通目录时自动启用。
pub const PORTABLE_DATA_DIR_NAME: &str = "GOdyssey-Data";

/// 默认本机应用数据子目录名（位于 `%LOCALAPPDATA%\GOdyssey`）。
pub const LOCAL_APP_DATA_DIR_NAME: &str = "GOdyssey";

/// WebView2 运行时缺失时的离线中文诊断说明文件名。
pub const WEBVIEW2_GUIDE_FILENAME: &str = "GOdyssey-WebView2-缺失说明.txt";

#[cfg(any(windows, test))]
const WEBVIEW2_EXE_NAME: &str = "msedgewebview2.exe";

#[cfg(windows)]
const WEBVIEW2_CLIENT_GUID: &str = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    if meta.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT (0x0400) 同时覆盖符号链接与 NTFS 目录联接点（Junction）。
        if (meta.file_attributes() & 0x0400) != 0 {
            return true;
        }
    }
    false
}

fn is_supported_local_path(path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir)) {
        return false;
    }
    #[cfg(windows)]
    {
        use std::path::Prefix;
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return false;
        };
        if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) {
            return false;
        }
        if path
            .components()
            .any(|c| matches!(c, Component::Normal(s) if s.to_string_lossy().contains(':')))
        {
            return false;
        }
    }
    true
}

/// 解析本机个人数据根目录：
/// 1. 若 `exe_path` 所在真实父目录（非符号链接/重解析点）下存在 `GOdyssey-Data`：
///    - 若 `GOdyssey-Data` 为真实普通目录，优先作为便携模式数据根目录返回；
///    - 若 `GOdyssey-Data` 为符号链接、目录联接点或非常规目录，返回 `None`（降级为只读合成演示，严防目录劫持）。
/// 2. 若不存在 `GOdyssey-Data`，回退至 `local_app_data.map(|p| p.join("GOdyssey"))`
///    （仅解析路径不提前建库；若父目录或目标已存在且为符号链接/重解析点或非目录，同样返回 `None`）。
pub fn resolve_data_root(exe_path: Option<&Path>, local_app_data: Option<&Path>) -> Option<PathBuf> {
    if let Some(exe) = exe_path {
        if let Ok(exe_meta) = fs::symlink_metadata(exe)
            && is_reparse_or_symlink(&exe_meta)
        {
            return None;
        }
        if let Some(parent) = exe.parent()
            && !parent.as_os_str().is_empty()
        {
            match fs::symlink_metadata(parent) {
                Ok(parent_meta) => {
                    if !parent_meta.is_dir() || is_reparse_or_symlink(&parent_meta) {
                        return None;
                    }
                    let portable = parent.join(PORTABLE_DATA_DIR_NAME);
                    match fs::symlink_metadata(&portable) {
                        Ok(meta) => {
                            if meta.is_dir()
                                && !is_reparse_or_symlink(&meta)
                                && is_supported_local_path(&portable)
                            {
                                return Some(portable);
                            }
                            return None;
                        }
                        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                        Err(_) => return None,
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(_) => return None,
            }
        }
    }

    let base = local_app_data?;
    if base.as_os_str().is_empty() || !is_supported_local_path(base) {
        return None;
    }
    match fs::symlink_metadata(base) {
        Ok(base_meta) => {
            if !base_meta.is_dir() || is_reparse_or_symlink(&base_meta) {
                return None;
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(_) => return None,
    }

    let fallback = base.join(LOCAL_APP_DATA_DIR_NAME);
    if !is_supported_local_path(&fallback) {
        return None;
    }
    match fs::symlink_metadata(&fallback) {
        Ok(meta) => {
            if meta.is_dir() && !is_reparse_or_symlink(&meta) {
                Some(fallback)
            } else {
                None
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => Some(fallback),
        Err(_) => None,
    }
}

/// 无进程开销扫描给定的 Evergreen WebView2 `Application` 根目录列表，
/// 判断任意有效版本子目录（非 `0.0.0.0` 且非符号链接/重解析点）下是否存在 `msedgewebview2.exe`。
pub fn check_webview2_installed_in(roots: &[PathBuf]) -> bool {
    for root in roots {
        if root.as_os_str().is_empty() {
            continue;
        }
        let Ok(root_meta) = fs::symlink_metadata(root) else {
            continue;
        };
        if !root_meta.is_dir() || is_reparse_or_symlink(&root_meta) {
            continue;
        }
        let Ok(entries) = fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_lossy = name.to_string_lossy();
            if name_lossy == "0.0.0.0" || name_lossy.eq_ignore_ascii_case("SetupMetrics") {
                continue;
            }
            let sub_path = entry.path();
            let Ok(sub_meta) = fs::symlink_metadata(&sub_path) else {
                continue;
            };
            if !sub_meta.is_dir() || is_reparse_or_symlink(&sub_meta) {
                continue;
            }
            let candidate = sub_path.join(WEBVIEW2_EXE_NAME);
            if let Ok(exe_meta) = fs::symlink_metadata(&candidate)
                && exe_meta.is_file()
                && !is_reparse_or_symlink(&exe_meta)
            {
                return true;
            }
        }
    }
    false
}

/// 生成 WebView2 Evergreen Runtime 缺失时的离线 UTF-8 中文指引全文。
pub fn webview2_missing_guide_text() -> String {
    [
        "GOdyssey 启动预检提示：未检测到 Microsoft Edge WebView2 运行时",
        "================================================================",
        "",
        "当前 Windows 系统缺少官方界面渲染组件 Microsoft Edge WebView2 Evergreen Runtime（常青版运行时），",
        "程序已安全退出，未改动任何个人文件或系统设置。",
        "",
        "【如何解决】",
        "1. Windows 10 / Windows 11 请安装微软官方「Microsoft Edge WebView2 Evergreen Runtime」（x64 常青版运行时）。",
        "   - 官方下载页：https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/",
        "   - 若目标电脑处于离线环境，可在任意联网设备上下载官方 x64 独立离线安装包（Evergreen Standalone Installer）拷入本机安装。",
        "2. 安装完成后，重新双击 GOdyssey.exe 即可直接进入编年史。",
        "",
        "【使用说明】",
        "- 玩家无需安装 Node.js、Python、Rust 或任何开发者工具。",
        "- 无需注册或登录联网账号，也无需申请 API Key，首次启动即可离线浏览完整演示，或进入「我的报告」在本机记录游戏足迹。",
        "- 安装好 WebView2 运行时后，本说明文件（GOdyssey-WebView2-缺失说明.txt）可随时删除。",
        "",
    ]
    .join("\r\n")
}

#[cfg(any(windows, test))]
fn parse_reg_pv_version(stdout: &str) -> Option<&str> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        let mut parts = trimmed.split_whitespace();
        let Some(name) = parts.next() else {
            continue;
        };
        let Some(reg_type) = parts.next() else {
            continue;
        };
        if !name.eq_ignore_ascii_case("pv") || !reg_type.eq_ignore_ascii_case("REG_SZ") {
            continue;
        }
        let Some(version) = parts.next() else {
            continue;
        };
        if !version.is_empty()
            && version != "0.0.0.0"
            && version.chars().any(|c| c.is_ascii_digit() && c != '0')
        {
            return Some(version);
        }
    }
    None
}

#[cfg(windows)]
fn default_webview2_roots() -> Vec<PathBuf> {
    let mut roots = Vec::with_capacity(3);
    for var in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(var)
            && !base.is_empty()
        {
            let candidate = PathBuf::from(base)
                .join("Microsoft")
                .join("EdgeWebView")
                .join("Application");
            if !roots.contains(&candidate) {
                roots.push(candidate);
            }
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        let candidate = local
            .join("Microsoft")
            .join("EdgeWebView")
            .join("Application");
        if !roots.contains(&candidate) {
            roots.push(candidate);
        }
    }
    roots
}

#[cfg(windows)]
fn check_webview2_registry() -> bool {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let reg_program = std::env::var_os("SystemRoot")
        .filter(|v| !v.is_empty())
        .map(|root| PathBuf::from(root).join("System32").join("reg.exe"))
        .unwrap_or_else(|| PathBuf::from("reg.exe"));

    let keys = [
        format!(r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\ClientState\{WEBVIEW2_CLIENT_GUID}"),
        format!(r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\ClientState\{WEBVIEW2_CLIENT_GUID}"),
        format!(r"HKCU\Software\Microsoft\EdgeUpdate\ClientState\{WEBVIEW2_CLIENT_GUID}"),
        format!(r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}"),
        format!(r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}"),
        format!(r"HKCU\Software\Microsoft\EdgeUpdate\Clients\{WEBVIEW2_CLIENT_GUID}"),
    ];

    for key in &keys {
        let output = Command::new(&reg_program)
            .args(["query", key.as_str(), "/v", "pv"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        if let Ok(out) = output
            && out.status.success()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            if parse_reg_pv_version(&text).is_some() {
                return true;
            }
        }
    }
    false
}

fn try_write_guide_in_dir(dir: &Path, create_if_missing: bool, content: &[u8]) -> Option<PathBuf> {
    if dir.as_os_str().is_empty() || !is_supported_local_path(dir) {
        return None;
    }
    match fs::symlink_metadata(dir) {
        Ok(meta) => {
            if !meta.is_dir() || is_reparse_or_symlink(&meta) {
                return None;
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound && create_if_missing => {
            for ancestor in dir.ancestors() {
                if let Ok(anc_meta) = fs::symlink_metadata(ancestor)
                    && (!anc_meta.is_dir() || is_reparse_or_symlink(&anc_meta))
                {
                    return None;
                }
            }
            fs::create_dir_all(dir).ok()?;
            let created_meta = fs::symlink_metadata(dir).ok()?;
            if !created_meta.is_dir() || is_reparse_or_symlink(&created_meta) {
                return None;
            }
        }
        Err(_) => return None,
    }

    let target = dir.join(WEBVIEW2_GUIDE_FILENAME);
    if let Ok(existing) = fs::symlink_metadata(&target)
        && (existing.is_dir() || is_reparse_or_symlink(&existing))
    {
        return None;
    }

    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&target)
        .ok()?;
    file.write_all(content).ok()?;
    file.flush().ok()?;
    Some(target)
}

pub(crate) fn write_missing_webview2_guide(
    exe_path: Option<&Path>,
    data_root: Option<&Path>,
) -> Option<PathBuf> {
    let guide = webview2_missing_guide_text();
    let bytes = guide.as_bytes();

    if let Some(exe) = exe_path
        && let Some(exe_dir) = exe.parent()
        && let Some(written) = try_write_guide_in_dir(exe_dir, false, bytes)
    {
        return Some(written);
    }

    if let Some(root) = data_root
        && let Some(written) = try_write_guide_in_dir(root, true, bytes)
    {
        return Some(written);
    }

    None
}

/// 平台启动前检查官方 Microsoft Edge WebView2 Evergreen Runtime 是否就绪：
/// - 在 Windows 上先无进程开销扫描标准安装目录，未命中时再以 `CREATE_NO_WINDOW` 静默查询官方 ClientState `pv` 注册表键值；
/// - 若确认缺失，优先在 `exe` 同级（不可写时回退至 `data_root`）落盘 UTF-8 中文说明 `GOdyssey-WebView2-缺失说明.txt`，
///   并在非自动化会话（未声明 `GODYSSEY_NATIVE_TEST_SESSION`）下直接以退出码 `3` 安静退出，绝不弹窗抢占桌面焦点。
pub fn ensure_webview2_ready(data_root: Option<&Path>) -> Result<(), String> {
    #[cfg(not(windows))]
    {
        let _ = data_root;
        Ok(())
    }
    #[cfg(windows)]
    {
        let roots = default_webview2_roots();
        if check_webview2_installed_in(&roots) || check_webview2_registry() {
            return Ok(());
        }

        let exe = std::env::current_exe().ok();
        let written = write_missing_webview2_guide(exe.as_deref(), data_root);
        if std::env::var_os("GODYSSEY_NATIVE_TEST_SESSION").is_none() {
            std::process::exit(3);
        }
        match written {
            Some(path) => Err(format!(
                "missing Microsoft Edge WebView2 Evergreen Runtime; wrote diagnostic guide to {}",
                path.display()
            )),
            None => Err(
                "missing Microsoft Edge WebView2 Evergreen Runtime; diagnostic location unavailable"
                    .to_owned(),
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[cfg(windows)]
    fn create_directory_junction(link: &Path, target: &Path) {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        let out = Command::new("cmd.exe")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .expect("failed to invoke cmd mklink /J");
        assert!(
            out.status.success(),
            "mklink /J failed: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    #[cfg(unix)]
    fn create_directory_junction(link: &Path, target: &Path) {
        std::os::unix::fs::symlink(target, link).expect("failed to create unix symlink");
    }

    #[test]
    fn portable_data_directory_takes_precedence_over_local_app_data() {
        let temp = tempdir().unwrap();
        let exe_dir = temp.path().join("usb-bundle");
        let portable = exe_dir.join(PORTABLE_DATA_DIR_NAME);
        let local_app = temp.path().join("local-app-data");
        fs::create_dir_all(&portable).unwrap();
        fs::create_dir_all(local_app.join(LOCAL_APP_DATA_DIR_NAME)).unwrap();

        let exe_path = exe_dir.join("GOdyssey.exe");
        fs::write(&exe_path, b"MZ").unwrap();

        let resolved = resolve_data_root(Some(&exe_path), Some(&local_app));
        assert_eq!(resolved, Some(portable));
    }

    #[test]
    fn falls_back_to_local_app_data_lazily_when_portable_dir_is_absent() {
        let temp = tempdir().unwrap();
        let exe_dir = temp.path().join("normal-install");
        let local_app = temp.path().join("local-app-data");
        fs::create_dir_all(&exe_dir).unwrap();
        fs::create_dir_all(&local_app).unwrap();

        let exe_path = exe_dir.join("GOdyssey.exe");
        let expected = local_app.join(LOCAL_APP_DATA_DIR_NAME);

        let resolved = resolve_data_root(Some(&exe_path), Some(&local_app));
        assert_eq!(resolved, Some(expected.clone()));
        assert!(
            !expected.exists(),
            "resolve_data_root must remain lazy and not create %LOCALAPPDATA%\\GOdyssey on startup"
        );

        fs::create_dir_all(&expected).unwrap();
        assert_eq!(
            resolve_data_root(Some(&exe_path), Some(&local_app)),
            Some(expected)
        );
        assert_eq!(resolve_data_root(None, None), None);
    }

    #[test]
    fn blocks_symlink_or_junction_hijack_in_portable_and_fallback_paths() {
        let temp = tempdir().unwrap();
        let hijack_target = temp.path().join("hijack-target");
        fs::create_dir_all(&hijack_target).unwrap();

        // 1) GOdyssey-Data 是符号链接/联接点：即使 local_app_data 合法也必须返回 None 降级只读演示
        let exe_dir = temp.path().join("bundle-a");
        let local_app = temp.path().join("valid-local-app");
        fs::create_dir_all(&exe_dir).unwrap();
        fs::create_dir_all(&local_app).unwrap();
        create_directory_junction(&exe_dir.join(PORTABLE_DATA_DIR_NAME), &hijack_target);

        assert_eq!(
            resolve_data_root(Some(&exe_dir.join("GOdyssey.exe")), Some(&local_app)),
            None
        );

        // 2) exe 所在父目录本身是符号链接/联接点：必须拒绝并返回 None
        let real_bundle = temp.path().join("real-bundle");
        fs::create_dir_all(real_bundle.join(PORTABLE_DATA_DIR_NAME)).unwrap();
        let linked_bundle = temp.path().join("linked-bundle");
        create_directory_junction(&linked_bundle, &real_bundle);
        assert_eq!(
            resolve_data_root(Some(&linked_bundle.join("GOdyssey.exe")), Some(&local_app)),
            None
        );

        // 3) GOdyssey-Data 被同名普通文件占据：拒绝并返回 None
        let file_clash_dir = temp.path().join("bundle-file-clash");
        fs::create_dir_all(&file_clash_dir).unwrap();
        fs::write(file_clash_dir.join(PORTABLE_DATA_DIR_NAME), b"not-a-dir").unwrap();
        assert_eq!(
            resolve_data_root(Some(&file_clash_dir.join("GOdyssey.exe")), Some(&local_app)),
            None
        );

        // 4) 无便携目录回退至 %LOCALAPPDATA%\GOdyssey 时，目标为符号链接/联接点：同样返回 None
        let clean_exe_dir = temp.path().join("clean-exe");
        let hijacked_local = temp.path().join("hijacked-local");
        fs::create_dir_all(&clean_exe_dir).unwrap();
        fs::create_dir_all(&hijacked_local).unwrap();
        create_directory_junction(&hijacked_local.join(LOCAL_APP_DATA_DIR_NAME), &hijack_target);
        assert_eq!(
            resolve_data_root(
                Some(&clean_exe_dir.join("GOdyssey.exe")),
                Some(&hijacked_local)
            ),
            None
        );
    }

    #[test]
    fn check_webview2_installed_in_detects_valid_version_and_rejects_empty_or_redirected() {
        let temp = tempdir().unwrap();
        let empty_root = temp.path().join("empty-app");
        let metrics_only_root = temp.path().join("metrics-only");
        fs::create_dir_all(&empty_root).unwrap();
        fs::create_dir_all(metrics_only_root.join("SetupMetrics")).unwrap();
        fs::write(
            metrics_only_root.join("SetupMetrics").join(WEBVIEW2_EXE_NAME),
            b"MZ",
        )
        .unwrap();
        fs::create_dir_all(metrics_only_root.join("0.0.0.0")).unwrap();
        fs::write(
            metrics_only_root.join("0.0.0.0").join(WEBVIEW2_EXE_NAME),
            b"MZ",
        )
        .unwrap();

        assert!(!check_webview2_installed_in(&[]));
        assert!(!check_webview2_installed_in(&[
            temp.path().join("missing-root"),
            empty_root.clone(),
            metrics_only_root.clone(),
        ]));

        // 版本子目录为联接点时不予信任
        let external_ver = temp.path().join("external-ver");
        fs::create_dir_all(&external_ver).unwrap();
        fs::write(external_ver.join(WEBVIEW2_EXE_NAME), b"MZ").unwrap();
        let redirected_root = temp.path().join("redirected-app");
        fs::create_dir_all(&redirected_root).unwrap();
        create_directory_junction(&redirected_root.join("131.0.2903.86"), &external_ver);
        assert!(!check_webview2_installed_in(&[redirected_root]));

        // 真实版本子目录下存在 msedgewebview2.exe 时命中
        let valid_root = temp.path().join("evergreen-app");
        let ver_dir = valid_root.join("159.0.4402.78");
        fs::create_dir_all(&ver_dir).unwrap();
        fs::write(ver_dir.join(WEBVIEW2_EXE_NAME), b"MZ").unwrap();

        assert!(check_webview2_installed_in(&[
            empty_root,
            metrics_only_root,
            valid_root,
        ]));
    }

    #[test]
    fn reg_pv_parser_validates_non_zero_versions() {
        let ok_out = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\ClientState\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}\r\n    pv    REG_SZ    159.0.4402.78\r\n\r\n";
        assert_eq!(parse_reg_pv_version(ok_out), Some("159.0.4402.78"));

        let zero_out = "    pv    REG_SZ    0.0.0.0\r\n";
        assert_eq!(parse_reg_pv_version(zero_out), None);
        assert_eq!(parse_reg_pv_version("ERROR: unable to find key"), None);
        assert_eq!(parse_reg_pv_version(""), None);
    }

    #[test]
    fn missing_webview2_guide_text_and_fallback_writing_are_utf8_and_safe() {
        let text = webview2_missing_guide_text();
        assert!(text.contains("Microsoft Edge WebView2"));
        assert!(text.contains("Evergreen Runtime"));
        assert!(text.contains("Windows 10"));
        assert!(text.contains("Windows 11"));
        assert!(text.contains("无需"));

        let temp = tempdir().unwrap();

        // 1) exe 同级可写时，优先写入 exe 同级目录，不提前创建 data_root
        let exe_dir = temp.path().join("exe-writable");
        let data_root = temp.path().join("lazy-data-root");
        fs::create_dir_all(&exe_dir).unwrap();
        let written =
            write_missing_webview2_guide(Some(&exe_dir.join("GOdyssey.exe")), Some(&data_root))
                .expect("should write next to exe");
        assert_eq!(written, exe_dir.join(WEBVIEW2_GUIDE_FILENAME));
        assert_eq!(fs::read_to_string(&written).unwrap(), text);
        assert!(!data_root.exists());

        // 2) exe 同级不存在/不可写时，自动回退写入 data_root
        let unwritable_exe = temp.path().join("nonexistent-dir").join("GOdyssey.exe");
        let fallback_written =
            write_missing_webview2_guide(Some(&unwritable_exe), Some(&data_root))
                .expect("should fall back to data_root");
        assert_eq!(fallback_written, data_root.join(WEBVIEW2_GUIDE_FILENAME));
        assert_eq!(fs::read_to_string(&fallback_written).unwrap(), text);
    }
}
