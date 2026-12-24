//! 本机手填档案维护工具。必须由操作者指定数据根目录和别名，不查找玩家目录。
#![forbid(unsafe_code)]

use std::{ffi::OsString, path::Path, process::ExitCode};

use godyssey_core::store::manual::{ArchiveSlot, ManualArchive, ManualError};
use serde_json::{Value, json};

const USAGE: &str = "GOdyssey 本机手填备份
请先退出应用，使用本机非同步目录。独立文件含备注，未加密。
manual_backup <根目录> <档案别名> status
manual_backup <根目录> <档案别名> save <状态版本>
manual_backup <根目录> <档案别名> restore <槽位> <状态版本> --confirm
manual_backup <根目录> <档案别名> export <新文件.godyssey-backup> <状态版本>
manual_backup <根目录> <档案别名> preview <文件.godyssey-backup>
manual_backup <根目录> <档案别名> recover <文件.godyssey-backup> <预览版本> --confirm
恢复会替换目标档案的手填库。请先核对版本、条数与槽位。";

fn text(value: &OsString) -> Result<&str, ManualError> {
    value.to_str().ok_or(ManualError::invalid("arguments"))
}

fn version(value: &OsString) -> Result<&str, ManualError> {
    let s = text(value)?;
    if s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(ManualError::invalid("version"));
    }
    Ok(s)
}

fn run(args: &[OsString]) -> Result<Value, ManualError> {
    let [root, alias, cmd, tail @ ..] = args else {
        return Err(ManualError::invalid("arguments"));
    };
    let target = || ManualArchive::new(Path::new(root), text(alias)?);
    let exclusive = || ManualArchive::standalone(Path::new(root), text(alias)?);
    let reply = match (text(cmd)?, tail) {
        ("status", []) => json!(target()?.status()?),
        ("save", [key]) => {
            let token = version(key)?;
            json!(target()?.save(token)?)
        }
        ("restore", [slot, key, confirm]) if confirm == "--confirm" => {
            let slot: ArchiveSlot = serde_json::from_value(json!(text(slot)?))
                .map_err(|_| ManualError::invalid("slot"))?;
            let token = version(key)?;
            json!(exclusive()?.restore(slot, token)?)
        }
        ("export", [file, key]) => {
            let token = version(key)?;
            target()?.export_to(Path::new(file), token)?;
            json!({"exported":true})
        }
        ("preview", [file]) => json!(target()?.preview_file(Path::new(file))?),
        ("recover", [file, key, confirm]) if confirm == "--confirm" => {
            let token = version(key)?;
            json!(exclusive()?.restore_file(Path::new(file), token)?)
        }
        _ => return Err(ManualError::invalid("arguments")),
    };
    Ok(reply)
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.is_empty() || matches!(args.as_slice(), [arg] if arg == "--help") {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    match run(&args) {
        Ok(reply) => {
            println!("{reply}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("{}", json!(error));
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use godyssey_core::store::manual::ManualStore;

    #[test]
    #[ignore = "需先 cargo build --example manual_backup，离线验证脚本会自动编译并执行"]
    fn compiled_program_round_trip_uses_only_explicit_local_targets() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("虚构 原档案");
        let target = temp.path().join("虚构 新档案");
        let output = temp.path().join("备份 副本.godyssey-backup");
        let name = format!("manual_backup{}", std::env::consts::EXE_SUFFIX);
        // 测试程序可能在 build/<包>/<哈希>/out 下，普通示例位于同一配置的 examples。
        let runner = std::env::current_exe().unwrap();
        let profile = runner.ancestors().find(|p| matches!(
            p.file_name().and_then(|s| s.to_str()), Some("debug" | "release")
        )).unwrap();
        let tool = profile.join("examples").join(&name);
        // 只复制可执行程序，在隔离目录运行。程序无需工程文件、外部服务或默认档案。
        let exe = temp.path().join(name);
        std::fs::copy(tool, &exe).unwrap();
        let invoke = |root: &Path, command: &str, args: &[&str], success: bool| {
            let mut process = std::process::Command::new(&exe);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                process.creation_flags(0x08000000);
                let windows = std::env::var_os("SystemRoot").unwrap();
                process.env_clear().env("SystemRoot", &windows).env("WINDIR", &windows)
                    .env("PATH", Path::new(&windows).join("System32"));
            }
            for key in ["TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"] {
                process.env(key, temp.path());
            }
            let reply = process.current_dir(temp.path()).arg(root).args(["isolated", command])
                .args(args).output().unwrap();
            assert_eq!(reply.status.success(), success, "{command} {reply:?}");
            let bytes = if success { &reply.stdout } else { &reply.stderr };
            let text = String::from_utf8_lossy(bytes);
            for marker in ["fixture-only", "虚构 原档案", "只供测试", "isolated"] {
                assert!(!text.contains(marker));
            }
            serde_json::from_slice::<Value>(bytes).unwrap()
        };
        let mut store = ManualStore::open(&source, "isolated").unwrap();
        let request = serde_json::from_value(json!({
            "requestId":"isolated","expectedVersion":store.list(None).unwrap().version,
            "action":"create","entry":{"title":"只供测试","device":"PC","source":"测试来源",
                "minutes":180,"precision":"lifetime","note":"fixture-only"}
        })).unwrap();
        let before = store.apply(request, None).unwrap();
        drop(store);
        let status = invoke(&source, "status", &[], true);
        let pinned = invoke(&source, "save", &[status["version"].as_str().unwrap()], true);
        let key = pinned["version"].as_str().unwrap();
        let file = output.to_str().unwrap();
        assert_eq!(invoke(&source, "export", &[file, key], true)["exported"], true);
        assert_eq!(invoke(&source, "export", &[file, key], false)["code"], "invalidInput");
        let plan = invoke(&target, "preview", &[file], true);
        let token = plan["version"].as_str().unwrap();
        assert_eq!(invoke(&target, "recover", &[file, token], false)["code"], "invalidInput");
        assert_eq!(invoke(&target, "recover", &[file, token, "--confirm"], true)["entries"], 1);
        let busy = ManualStore::open(&source, "isolated").unwrap();
        assert_eq!(invoke(&source, "restore", &["saved", key, "--confirm"], false)["code"], "unavailable");
        drop(busy);
        let legacy_host = godyssey_core::store::ProfileStore::open(&source, "isolated").unwrap();
        assert_eq!(invoke(&source, "restore", &["saved", key, "--confirm"], false)["code"], "unavailable");
        drop(legacy_host);
        assert_eq!(invoke(&source, "restore", &["saved", key, "--confirm"], true)["automatic"], "current");
        let restored = ManualStore::open(&target, "isolated").unwrap().list(None).unwrap();
        assert_eq!(restored.entries[0].id, before.entries[0].id);
        assert_eq!(restored.entries[0].input.note.as_deref(), Some("fixture-only"));

        // 同一份已恢复的 v1 档案接收 v2 文件，独立工具不得吞掉显式空值。
        let mut store = ManualStore::open(&source, "isolated").unwrap();
        let request = serde_json::from_value(json!({
            "requestId":"isolated-footprint","expectedVersion":store.list(None).unwrap().version,
            "action":"create","entry":{"title":"合成月记录","device":"PC","source":"测试来源",
                "minutes":null,"precision":"month","date":"2026-09","days":12}
        })).unwrap();
        let updated = store.apply(request, None).unwrap();
        drop(store);
        let output_v2 = temp.path().join("含未知时长.godyssey-backup");
        let file_v2 = output_v2.to_str().unwrap();
        let status = invoke(&source, "status", &[], true);
        let key = status["version"].as_str().unwrap();
        assert_eq!(invoke(&source, "export", &[file_v2, key], true)["exported"], true);
        let plan = invoke(&target, "preview", &[file_v2], true);
        let key = plan["version"].as_str().unwrap();
        assert_eq!(invoke(&target, "recover", &[file_v2, key, "--confirm"], true)["entries"], 2);
        let restored = ManualStore::open(&target, "isolated").unwrap().list(None).unwrap();
        assert_eq!(restored.entries[1].id, updated.entries[1].id);
        assert_eq!(restored.entries[1].input.minutes, None);
        assert_eq!(restored.entries[1].input.days, Some(12));
        assert!(!temp.path().join("GOdyssey").exists());
    }

    #[test]
    fn local_tool_never_discovers_a_default_profile_or_accepts_unconfirmed_replacement() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("临时 合成档案");
        let destination = parent.path().join("第二个 临时档案");
        let copy = parent.path().join("test only.godyssey-backup");
        assert!(run(&[]).is_err());
        let call = |root: &Path, cmd: &str, parameters: &[&str]| {
            let mut args = vec![root.as_os_str().to_owned(), "cli-test".into(), cmd.into()];
            args.extend(parameters.iter().map(OsString::from));
            run(&args)
        };
        assert!(call(&root, "recover", &["file", "v0"]).is_err());
        assert!(!root.exists());
        let mut store = ManualStore::open(&root, "cli-test").unwrap();
        let request = serde_json::from_value(json!({
            "requestId":"one","action":"create","expectedVersion":store.list(None).unwrap().version,
            "entry":{"title":"虚构示例","source":"合成来源","device":"PC","minutes":135,
                     "precision":"month","date":"2026-08","note":"synthetic-cli-note"}
        })).unwrap();
        store.apply(request, None).unwrap();
        drop(store);
        let status = call(&root, "status", &[]).unwrap();
        assert_eq!(status["automatic"], "current");
        let token = status["version"].as_str().unwrap();
        let saved = call(&root, "save", &[token]).unwrap();
        let token = saved["version"].as_str().unwrap();
        assert!(call(&root, "restore", &["saved", token]).is_err());
        let file = copy.to_str().unwrap();
        assert_eq!(call(&root, "export", &[file, token]).unwrap(), json!({"exported":true}));
        let preview = call(&destination, "preview", &[file]).unwrap();
        let confirm = preview["version"].as_str().unwrap();
        assert!(call(&destination, "recover", &[file, confirm, "--force"]).is_err());
        let done = call(&destination, "recover", &[file, confirm, "--confirm"]).unwrap();
        assert_eq!(done["entries"], 1);
        let restored = call(&root, "restore", &["saved", token, "--confirm"]).unwrap();
        assert_eq!(restored["entries"], 1);
        for data in [status, saved, preview, done, restored] {
            assert!(!data.to_string().contains("synthetic-cli-note"));
            assert!(!data.to_string().contains("cli-test"));
        }
    }
}
