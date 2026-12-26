use super::*;
use serde_json::{Value, json};
use std::sync::Mutex;

const SUBJECT: &str = "76561199000000001";
const ID: u64 = 76_561_199_000_000_001;
const FULL: SteamScope = SteamScope::FullLibrary { include_achievements: true };

fn test_key() -> String {
    "AB".repeat(16)
}

struct Offline {
    owned: String,
    stats: BTreeMap<u32, Result<Option<String>, Failure>>,
    calls: Mutex<Vec<Option<u32>>>,
}

impl Offline {
    fn new(games: Vec<Value>) -> Self {
        Self {
            owned: json!({"response":{"game_count":games.len(), "games":games}}).to_string(),
            stats: BTreeMap::new(),
            calls: Mutex::default(),
        }
    }

    fn run(&self, scope: SteamScope, progress: impl Fn(usize, usize) -> bool)
        -> Result<SteamOfficialInput, PlatformError> {
        fetch_live_steam_batch_controlled(self, None, SUBJECT, &test_key(), scope, progress)
    }
}

impl SteamTransport for Offline {
    fn has_saved_key(&self) -> Result<bool, PlatformError> { panic!("unexpected vault status") }
    fn read_saved_key(&self) -> Result<Option<String>, PlatformError> { panic!("unexpected vault read") }
    fn save_key(&self, _: &str) -> Result<(), PlatformError> { panic!("unexpected vault write") }
    fn clear_key(&self) -> Result<(), PlatformError> { panic!("unexpected vault clear") }
    fn fetch_owned_games(&self, _: &str, subject: u64, filter: Option<u32>) -> Result<String, Failure> {
        assert_eq!(subject, ID);
        self.calls.lock().unwrap().push(filter);
        Ok(self.owned.clone())
    }

    fn fetch_player_achievements(&self, _: &str, subject: u64, id: u32)
        -> Result<Option<String>, Failure> {
        assert_eq!(subject, ID);
        self.calls.lock().unwrap().push(Some(id));
        self.stats.get(&id).cloned().unwrap_or(Ok(None))
    }
}

#[test]
fn canonical_individual_ids_only_and_invalid_fields_never_fetch() {
    const BASE: u64 = 76_561_197_960_265_728;
    for id in [BASE + 1, BASE + u64::from(u32::MAX), ID] {
        assert_eq!(validate_live_steam_id(&id.to_string()), Ok(id));
    }
    let t = Offline::new(vec![]);
    for raw in [BASE.to_string(), (BASE + 1 + u64::from(u32::MAX)).to_string(),
        u64::MAX.to_string(), format!("+{ID}"), format!("0{ID}"), "0".into()] {
        assert!(fetch_live_steam_batch(&t, None, &raw, &test_key(), FULL).is_err());
    }
    for slot in [0, 65] {
        assert!(fetch_live_steam_batch(&t, Some(slot), SUBJECT, &test_key(), FULL).is_err());
    }
    assert!(fetch_live_steam_batch(&t, None, SUBJECT, "bad", FULL).is_err());
    assert!(t.run(SteamScope::SingleOwned { app_id: 0 }, |_,_| true).is_err());
    assert!(t.calls.lock().unwrap().is_empty());
}

#[test]
fn service_uses_one_encoded_json_with_numeric_steam_id_and_bounded_filter() {
    let key = test_key();
    for single_app_id in [None, Some(42)] {
        let config = OfficialRequest::Owned { steam_id:ID,single_app_id }.config(&key).unwrap();
        let url = config.lines().next().unwrap().split('"').nth(1).unwrap();
        assert!(url.starts_with("https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?"));
        assert!(!url.contains(['[',']','{','}']) && !url.contains(&key));
        assert_eq!(config.matches(&key).count(),1);
        assert!(config.contains(&format!("header = \"x-webapi-key: {key}\"")));
        let url = tauri::Url::parse(url).unwrap();
        let query: BTreeMap<_,_> = url.query_pairs().collect();
        assert_eq!(query.len(),2);
        let obj: Value = serde_json::from_str(&query["input_json"]).unwrap();
        assert_eq!(obj["steamid"],ID);
        assert_eq!(obj["include_appinfo"],true);
        assert_eq!(obj["include_played_free_games"],true);
        assert_eq!(obj.get("appids_filter").cloned(),single_app_id.map(|id| json!([id])));
    }
    let request = OfficialRequest::Achievements{steam_id:ID,app_id:42};
    assert!(request.config(&format!("{key}\nheader = trailing")).is_err());
    let config = request.config(&key).unwrap();
    assert!(config.starts_with(&format!("url = \"https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v1/?steamid={ID}&appid=42&l=schinese&format=json\"")));
}

#[test]
fn curl_ignores_defaults_never_redirects_and_rejects_truncated_success() {
    let cmd = curl_command().unwrap();
    assert!(std::path::Path::new(cmd.get_program()).is_absolute());
    let args:Vec<_> = cmd.get_args().map(|x| x.to_str().unwrap()).collect();
    assert_eq!(args[0],"--disable");
    assert!(args.contains(&"--globoff") && args.contains(&"--no-location"));
    assert!(!args.contains(&"--location") && !args.contains(&"--insecure"));
    for pair in [
        ["--max-redirs","0"], ["--proto","=https"], ["--noproxy","127.0.0.1,localhost,::1"],
        ["--config","-"], ["--max-time","15"],
    ] {
        assert!(args.windows(2).any(|w| w==pair));
    }
    assert!(!args.iter().any(|a| a.contains(SUBJECT) || a.contains(&test_key())));
    let response = |code| format!("{{}}{HTTP_MARKER}{code}").into_bytes();
    assert_eq!(decode_curl(Some(0),response("200")),Ok((200,"{}".into())));
    assert_eq!(decode_curl(Some(0),response("000")),Err(Failure::Unavailable));
    let mut denied = response("403");
    denied[0] = 0xff;
    assert_eq!(decode_curl(Some(0), denied), Ok((403, String::new())));
    let mut invalid = response("200");
    invalid[0] = 0xff;
    assert_eq!(decode_curl(Some(0), invalid), Err(Failure::InvalidData));
    for (exit,failure) in [(28,Failure::Timeout),(18,Failure::Incomplete),
        (63,Failure::InvalidData),(60,Failure::Unavailable)] {
        assert_eq!(decode_curl(Some(exit),response("200")),Err(failure));
    }
    for (code, failure) in [(302,Failure::Unavailable),(403,Failure::Denied),(429,Failure::RateLimited),
        (504,Failure::Timeout)] {
        assert_eq!(http_failure(code),failure);
    }
}

#[test]
fn empty_private_or_mismatched_library_never_triggers_achievements() {
    let scope = SteamScope::SingleWithAchievements { app_id: 42 };
    for items in [vec![], vec![json!({"appid":123,"playtime_forever":42})],
        vec![json!({"appid":42}),json!({"appid":43})]] {
        let t = Offline::new(items);
        let _ = t.run(scope, |_,_| true);
        assert_eq!(*t.calls.lock().unwrap(),[Some(42)]);
    }
    let mut t = Offline::new(vec![]);
    t.owned = r#"{"response":{}}"#.into();
    assert_eq!(t.run(scope, |_,_| true).unwrap_err(), PlatformError::RemoteFailed{reason:Failure::Incomplete});
    assert_eq!(*t.calls.lock().unwrap(),[Some(42)]);
    let t = Offline::new(vec![json!({"appid":42,"playtime_forever":0})]);
    t.run(scope, |_,_| true).unwrap();
    assert_eq!(*t.calls.lock().unwrap(),[Some(42), Some(42)]);
}

#[test]
fn pre_cancelled_work_never_launches_a_process() {
    let command = Command::new("invalid-not-a-program");
    assert_eq!(run_while_active(command, b"", 16, Duration::from_secs(1), &|| false), Err(Failure::Cancelled));
}

#[cfg(windows)]
#[test]
fn cancelling_a_silent_synthetic_process_stops_it_before_timeout() {
    use crate::system_tools::{self, Tool};
    let mut cmd = system_tools::command(Tool::Credential).unwrap();
    cmd.args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
        "[System.Threading.Thread]::Sleep(15000)"]);
    let checks = std::cell::Cell::new(0);
    let start = Instant::now();
    let result = run_while_active(cmd, b"", 16, Duration::from_secs(12), &|| {
        checks.set(checks.get() + 1);
        checks.get() < 5
    });
    assert_eq!(result, Err(Failure::Cancelled));
    assert!(start.elapsed() < Duration::from_secs(9));
}

#[test]
fn progress_stops_before_any_new_request_and_at_final_checkpoint() {
    for cancel_at in [0,1,2,3,4] {
        let t = Offline::new((1..=3).map(|id| json!({"appid":id,"playtime_forever":id})).collect());
        let progress = Mutex::new(Vec::new());
        let res = t.run(FULL, |done,total| {
            let mut steps = progress.lock().unwrap();
            steps.push((done,total));
            steps.len() <= cancel_at
        });
        assert_eq!(res.unwrap_err(),PlatformError::RemoteFailed{reason:Failure::Cancelled});
        assert_eq!(*t.calls.lock().unwrap(),[None,Some(3),Some(2),Some(1)][..cancel_at]);
        assert_eq!(*progress.lock().unwrap(),[(0,0),(0,3),(1,3),(2,3),(3,3)][..=cancel_at]);
    }
}

#[test]
fn bounded_full_library_handles_individual_unavailability_and_stops_on_permission_or_timeout() {
    let mut t = Offline::new((1..=46).map(|id| json!({"appid":id,"playtime_forever":id})).collect());
    t.stats.insert(46,Err(Failure::Unavailable));
    t.stats.insert(45,Ok(Some(json!({"playerstats":{"steamID":SUBJECT,"appid":45,
        "success":true,"achievements":[]}}).to_string())));
    let batch = t.run(FULL,|_,total| total==0 || total==40).unwrap();
    assert_eq!(batch.achievements_json.keys().collect::<Vec<_>>(), ["45"]);
    assert_eq!(t.calls.lock().unwrap().len(),41);
    for reason in [Failure::Denied,Failure::RateLimited,Failure::Timeout,Failure::Cancelled,Failure::Expired] {
        t.calls.lock().unwrap().clear();
        t.stats.insert(45,Err(reason));
        assert_eq!(t.run(FULL,|_,_| true).unwrap_err(), PlatformError::RemoteFailed{reason});
        assert_eq!(*t.calls.lock().unwrap(),[None,Some(46),Some(45)]);
    }
}

#[test]
fn only_explicit_no_stats_is_skipped() {
    let response = |message| SteamOfficialInput::achievement_available(
        &json!({"playerstats":{"success": false, "error":message}}).to_string(), ID, 42);
    assert_eq!(response("Requested app has no stats"),Ok(false));
    assert_eq!(response("Profile is not public"),Err(Failure::Denied));
    assert_eq!(response("Unknown failure"),Err(Failure::Unavailable));
    assert_eq!(SteamOfficialInput::achievement_available(
        r#"{"playerstats":{"success":true,"steamID":"76561199000000002","achievements":[]}}"#,
        ID,42),Err(Failure::Denied));
}

#[test]
fn explicit_second_page_calls_only_the_requested_slice_and_rejects_excess() {
    let t = Offline::new((1..=43).map(|id| json!({"appid":id,"playtime_forever":100})).collect());
    t.run(SteamScope::AchievementPage {page:2}, |_,total| total==0 || total==3).unwrap();
    assert_eq!(*t.calls.lock().unwrap(),[None,Some(41),Some(42),Some(43)]);
    t.calls.lock().unwrap().clear();
    for page in [0,3] {
        assert_eq!(t.run(SteamScope::AchievementPage {page},|_,_| true).unwrap_err(),
            PlatformError::invalid("achievementPage"));
    }
    assert_eq!(*t.calls.lock().unwrap(),[None]);
}

#[cfg(windows)]
#[test]
fn windows_bridge_compiles_without_calling_credential_manager() {
    let cmd = powershell_command(CREDENTIAL_SOURCE, "[Console]::Out.Write('compiled')").unwrap();
    assert!(std::path::Path::new(cmd.get_program()).is_absolute());
    let output = run_piped(cmd,b"",128,Duration::from_secs(15)).unwrap();
    assert_eq!(output,(Some(0),b"compiled".to_vec()));
}

#[cfg(windows)]
fn synthetic_credential_bridge() -> String {
    // 静态替换全部 P/Invoke 声明后才允许调用桥的读写方法。测试永远不读取系统凭据。
    let (prefix,rest) = CREDENTIAL_SOURCE.split_once("[DllImport").unwrap();
    let (_, suffix) = rest.split_once("private static string Checked").unwrap();
    let fake = r#"
    private static string saved;
    public static void LoadSynthetic() {
        saved = Console.In.ReadToEnd();
        if (saved.Length != KeyLength) throw new InvalidOperationException();
    }
    private static bool CredWriteW(ref Credential c, uint flags) {
        if (c.Type != 1 || c.Persist != 2 || c.CredentialBlobSize != 64 ||
            c.TargetName != "GOdyssey.SteamWebApiKey.Local.v1" || flags != 0) return false;
        saved = Marshal.PtrToStringUni(c.CredentialBlob, 32);
        return true;
    }
    private static bool CredReadW(string target, uint type, uint flags, out IntPtr entry) {
        var c = new Credential();
        c.Type = type;
        c.Persist = 2;
        c.TargetName = target;
        c.CredentialBlobSize = 64;
        c.CredentialBlob = Marshal.StringToCoTaskMemUni(saved);
        entry = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Credential)));
        Marshal.StructureToPtr(c, entry, false);
        return true;
    }
    private static void CredFree(IntPtr entry) {
        var c = (Credential)Marshal.PtrToStructure(entry, typeof(Credential));
        Marshal.ZeroFreeCoTaskMemUnicode(c.CredentialBlob);
        Marshal.DestroyStructure(entry,typeof(Credential));
        Marshal.FreeHGlobal(entry);
    }
    private static bool CredDeleteW(string target, uint type, uint flags) {
        saved = null;
        return true;
    }
    "#;
    let source = format!("{prefix}{fake}private static string Checked{suffix}");
    assert!(!source.contains("DllImport") && !source.contains("advapi32"));
    assert!(!source.contains("extern ") && !source.contains("LibraryImport"));
    source
}

#[cfg(windows)]
#[test]
fn windows_bridge_uses_only_piped_synthetic_data_with_native_calls_replaced() {
    let source = synthetic_credential_bridge();
    let cmd = powershell_command(&source, "[GOdysseyLocalKey]::Save(); [GOdysseyLocalKey]::Read($true); [GOdysseyLocalKey]::Read($false); [GOdysseyLocalKey]::Clear()").unwrap();
    let secret = test_key();
    assert!(!cmd.get_args().any(|a| a.to_string_lossy().contains(&secret)));
    let (exit,output) = run_piped(cmd,secret.as_bytes(),128,Duration::from_secs(15)).unwrap();
    assert_eq!(exit,Some(0));
    assert!(output == format!("OKPRESENT{secret}OK").as_bytes());
}

#[cfg(windows)]
#[test]
fn windows_bridge_rejects_malformed_full_length_blobs_before_emitting_any_output() {
    let source = synthetic_credential_bridge();
    const STATUS: &str = "[GOdysseyLocalKey]::LoadSynthetic(); [GOdysseyLocalKey]::Read($true)";
    const READ: &str = "[GOdysseyLocalKey]::LoadSynthetic(); [GOdysseyLocalKey]::Read($false)";
    let run = |statement: &'static str, input: &[u8; 32]| {
        let cmd = powershell_command(&source, statement).unwrap();
        assert!(!cmd.get_args().any(|a| a.to_string_lossy().contains(&*String::from_utf8_lossy(input))));
        run_piped(cmd, input, 128, Duration::from_secs(15)).unwrap()
    };
    // 与错误样本使用相同的模拟读取入口，确认成功路径只返回状态。
    let valid = *b"0123456789abcdefABCDEF0123456789";
    let (exit, output) = run(STATUS, &valid);
    assert_eq!(exit, Some(0));
    assert!(output == b"PRESENT");
    for (index, invalid) in [(31, b'G'), (13, 0)] {
        let mut malformed = valid;
        malformed[index] = invalid;
        for action in [STATUS, READ] {
            let (exit, output) = run(action, &malformed);
            assert_eq!(exit, Some(1));
            assert!(output.is_empty());
        }
    }
}
