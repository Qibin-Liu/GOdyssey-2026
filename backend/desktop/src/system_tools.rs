//! 只从 Windows 对象管理器的系统根目录定位固定的系统工具。

use std::{
    fs,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
};

const ROOT: &str = r"\\?\GLOBALROOT\SystemRoot";
const POWERSHELL: &str = r"System32\WindowsPowerShell\v1.0\powershell.exe";
const MODULES: &str = r"System32\WindowsPowerShell\v1.0\Modules";
const CURL: &str = r"System32\curl.exe";

#[derive(Clone, Copy)]
pub(crate) enum Tool {
    Curl,
    Browser,
    Credential,
}

struct Installation {
    root: PathBuf,
    system32: PathBuf,
    program: PathBuf,
    modules: Option<PathBuf>,
}

// canonicalize 在 Windows 返回扩展路径。仅将本机盘符形式转换为 Windows PowerShell
// 5.1 和 .NET Framework 可用的普通路径，拒绝 UNC、设备名、路径穿越和搜索路径分隔符。
fn disk_path(path: &Path) -> Option<PathBuf> {
    let raw = path.to_str()?;
    let text = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    let (drive, tail) = text.split_once(r":\")?;
    if drive.len() != 1
        || !drive.as_bytes()[0].is_ascii_alphabetic()
        || tail.split('\\').any(|part| {
            part.is_empty()
                || part.ends_with(['.', ' '])
                || part.contains(['/', ':', '"', '<', '>', '|', '?', '*', ';'])
                || part.chars().any(char::is_control)
        })
    {
        return None;
    }
    Some(PathBuf::from(text))
}

fn installation(tool: Tool, canonical: impl Fn(&Path) -> Option<PathBuf>) -> Option<Installation> {
    let anchor = Path::new(ROOT);
    let root = disk_path(&canonical(anchor)?)?;
    let child = |relative: &str| {
        // 从内核入口解析，并与普通盘符路径的最终位置交叉核对。
        let expected = root.join(relative);
        for path in [anchor.join(relative), expected.clone()] {
            let resolved = disk_path(&canonical(&path)?)?;
            if !resolved.as_os_str().eq_ignore_ascii_case(expected.as_os_str()) {
                return None;
            }
        }
        Some(expected)
    };
    let system32 = child("System32")?;
    let (program, modules) = match tool {
        Tool::Curl => (child(CURL)?, None),
        Tool::Browser | Tool::Credential => (child(POWERSHELL)?, Some(child(MODULES)?)),
    };
    Some(Installation { root, system32, program, modules })
}

pub(crate) fn command(tool: Tool) -> Option<Command> {
    let paths = installation(tool, |path| fs::canonicalize(path).ok())?;
    if !paths.system32.is_dir()
        || !paths.program.is_file()
        || paths.modules.as_ref().is_some_and(|dir| !dir.is_dir())
    {
        return None;
    }
    let mut cmd = Command::new(paths.program);
    // 启动默认浏览器需保留 Windows 用户会话环境。工具和工作目录均已从内核入口确定。
    if !matches!(tool, Tool::Browser) {
        cmd.env_clear();
    }
    cmd.creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .current_dir(paths.system32)
        .env("SystemRoot", &paths.root)
        .env("WINDIR", &paths.root);
    if let Some(modules) = paths.modules {
        cmd.env("PSModulePath", modules);
    }
    Some(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic(path: &Path) -> Option<PathBuf> {
        let dir = Path::new(r"R:\系统 分区\WinNT");
        let relative = path
            .strip_prefix(ROOT)
            .or_else(|_| path.strip_prefix(dir))
            .ok()?;
        let mut resolved = PathBuf::from(r"\\?\R:\系统 分区\WinNT");
        if !relative.as_os_str().is_empty() {
            resolved.push(relative);
        }
        Some(resolved)
    }

    #[test]
    fn non_default_disk_and_install_folder_use_the_same_closed_tool_list() {
        let root = Path::new(r"R:\系统 分区\WinNT");
        for tool in [Tool::Browser, Tool::Credential, Tool::Curl] {
            let paths = installation(tool, synthetic).unwrap();
            assert_eq!(paths.root, root);
            assert_eq!(paths.system32, root.join("System32"));
            if matches!(tool, Tool::Curl) {
                assert_eq!(paths.program, root.join(CURL));
                assert!(paths.modules.is_none());
            } else {
                assert_eq!(paths.program, root.join(POWERSHELL));
                assert_eq!(paths.modules.unwrap(), root.join(MODULES));
            }
        }
    }

    #[test]
    fn built_commands_share_the_resolved_system_root_and_use_fixed_programs() {
        for tool in [Tool::Curl, Tool::Browser, Tool::Credential] {
            let cmd = command(tool).unwrap();
            let current = cmd.get_current_dir().unwrap();
            let root = current.parent().unwrap();
            let environment = |variable: &str| {
                cmd.get_envs()
                    .find(|(name, _)| *name == variable)
                    .and_then(|(_, value)| value.map(Path::new))
            };
            assert_eq!(environment("SystemRoot"), Some(root));
            assert_eq!(environment("WINDIR"), Some(root));
            assert_eq!(current, root.join("System32"));
            let executable = if matches!(tool, Tool::Curl) {
                assert!(environment("PSModulePath").is_none());
                CURL
            } else {
                assert_eq!(environment("PSModulePath").unwrap(), root.join(MODULES));
                POWERSHELL
            };
            assert_eq!(cmd.get_program(), root.join(executable));
            assert_eq!(cmd.get_args().len(), 0);
        }
    }

    #[test]
    fn missing_ambiguous_and_remote_paths_never_fall_back_to_a_search() {
        for bad in [
            r"\\server\share\Windows", r"\\?\UNC\server\share\Windows",
            r"\\?\GLOBALROOT\Device\volume\Windows", r"\\.\R:\WinNT",
            r"\\?\Volume{synthetic}\Windows", r"R:", r"R:\", r"R:WinNT",
            r"\Windows", r"Windows", r"R:\..\WinNT", r"R:\WinNT.",
            r"R:\WinNT;D:\other", r"R:\WinNT:alternate", r"R:/WinNT",
        ] {
            assert!(disk_path(Path::new(bad)).is_none());
        }
        assert!(installation(Tool::Curl, |_| None).is_none());
        for (tool, relative) in [
            (Tool::Curl, "System32"), (Tool::Curl, CURL), (Tool::Browser, POWERSHELL),
            (Tool::Credential, MODULES),
        ] {
            for base in [ROOT, r"R:\系统 分区\WinNT"] {
                let moved = Path::new(base).join(relative);
                for replacement in [None, Some(PathBuf::from(r"\\?\R:\other").join(relative))] {
                    let paths = installation(tool, |path| {
                        if path == moved { replacement.clone() } else { synthetic(path) }
                    });
                    assert!(paths.is_none());
                }
            }
        }
    }
}
