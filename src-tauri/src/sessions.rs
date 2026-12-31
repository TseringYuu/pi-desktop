use crate::pi_locator::{expand_tilde, get_agent_dir};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub path: String,
    pub cwd: String,
    pub name: Option<String>,
    pub first_message: String,
    pub last_message: Option<String>,
    pub message_count: usize,
    pub tool_call_count: usize,
    pub created_at: String,
    pub updated_at: i64,
    pub parent_session: Option<String>,
    pub last_model: Option<String>,
}

pub fn get_sessions_root() -> PathBuf {
    if let Ok(env_dir) = std::env::var("PI_CODING_AGENT_SESSION_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            return expand_tilde(trimmed);
        }
    }
    // Check user settings.json for custom sessionDir
    let settings_path = get_agent_dir().join("settings.json");
    if let Ok(raw) = fs::read_to_string(&settings_path) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(dir) = val.get("sessionDir").and_then(|v| v.as_str()) {
                let trimmed = dir.trim();
                if !trimmed.is_empty() {
                    let expanded = expand_tilde(trimmed);
                    if expanded.is_absolute() {
                        return expanded;
                    }
                }
            }
        }
    }
    get_agent_dir().join("sessions")
}

/// Normalize a workspace path for cross-platform `cwd_filter` comparison
/// (handles `/` vs `\`, trailing separators, and Windows drive-letter casing).
fn normalize_cwd_for_compare(cwd: &str) -> String {
    let mut s = cwd.trim().replace('\\', "/");
    while s.len() > 1 && s.ends_with('/') {
        let bytes = s.as_bytes();
        if bytes.len() == 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            break;
        }
        s.pop();
    }
    let bytes = s.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        let lower_drive = (bytes[0] as char).to_ascii_lowercase();
        format!("{}{}", lower_drive, &s[1..])
    } else {
        s
    }
}

/// Encode working directory path identically to Pi CLI:
/// Strip leading path separator, replace `/`, `\`, and `:` with `-`, wrapped in `--<encoded>--`.
pub fn encode_cwd_dirname(cwd: &str) -> String {
    let stripped = cwd.trim_start_matches(['/', '\\']);
    let replaced: String = stripped
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' => '-',
            _ => c,
        })
        .collect();
    format!("--{}--", replaced)
}

fn extract_text_from_content(content: &Value) -> String {
    match content {
        Value::String(s) => s.trim().to_string(),
        Value::Array(blocks) => blocks
            .iter()
            .filter_map(|b| {
                if b.get("type").and_then(|t| t.as_str()) == Some("text") {
                    b.get("text").and_then(|t| t.as_str())
                } else {
                    None
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
            .trim()
            .to_string(),
        _ => String::new(),
    }
}

fn parse_rfc3339_ms(ts: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(ts)
        .ok()
        .map(|dt| dt.timestamp_millis())
}

/// Match Pi CLI `getMessageActivityTime`: only user/assistant messages with content
/// advance a session's last-activity timestamp (ignoring `model_change`,
/// `thinking_level_change`, `session_info` renames, labels, and filesystem `mtime`).
fn extract_message_activity_ms(entry: &Value, msg: &Value) -> Option<i64> {
    let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("");
    if role != "user" && role != "assistant" {
        return None;
    }
    msg.get("content")?;
    if let Some(ts_val) = msg.get("timestamp") {
        if let Some(ts) = ts_val
            .as_i64()
            .or_else(|| ts_val.as_f64().map(|f| f as i64))
        {
            if ts > 0 {
                return Some(ts);
            }
        }
    }
    entry
        .get("timestamp")
        .and_then(|v| v.as_str())
        .and_then(parse_rfc3339_ms)
}

pub fn parse_session_file(path: &Path) -> Option<SessionSummary> {
    parse_for_index(path, &mut true)
}

pub(crate) fn parse_for_index(path: &Path, complete: &mut bool) -> Option<SessionSummary> {
    let file = fs::File::open(path).ok()?;
    let meta = file.metadata().ok()?;
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let reader = BufReader::new(file);
    let mut id = String::new();
    let mut cwd = String::new();
    let mut created_at = String::new();
    let mut header_ts_ms: Option<i64> = None;
    let mut parent_session: Option<String> = None;
    let mut name: Option<String> = None;
    let mut first_message = String::new();
    let mut last_message: Option<String> = None;
    let mut message_count = 0usize;
    let mut tool_call_count = 0usize;
    let mut last_model: Option<String> = None;
    let mut last_activity_ms: i64 = 0;

    for line_res in reader.lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => {
                *complete = false;
                continue;
            }
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
            *complete = false;
            continue;
        };

        let entry_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");

        match entry_type {
            "session" => {
                id = obj
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                cwd = obj
                    .get("cwd")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                created_at = obj
                    .get("timestamp")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                header_ts_ms = parse_rfc3339_ms(&created_at);
                parent_session = obj
                    .get("parentSession")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
            }
            "session_info" => {
                if let Some(n) = obj.get("name").and_then(|v| v.as_str()) {
                    let clean = n.trim();
                    name = if clean.is_empty() {
                        None
                    } else {
                        Some(clean.to_string())
                    };
                }
            }
            "model_change" => {
                if let (Some(prov), Some(mid)) = (
                    obj.get("provider").and_then(|v| v.as_str()),
                    obj.get("modelId").and_then(|v| v.as_str()),
                ) {
                    last_model = Some(format!("{}/{}", prov, mid));
                }
            }
            "message" => {
                if let Some(msg) = obj.get("message") {
                    if let Some(activity_ms) = extract_message_activity_ms(&obj, msg) {
                        if activity_ms > last_activity_ms {
                            last_activity_ms = activity_ms;
                        }
                    }
                    let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("");
                    if role == "user" || role == "assistant" {
                        message_count += 1;
                    }
                    if role == "user" && first_message.is_empty() {
                        if let Some(content) = msg.get("content") {
                            let text = extract_text_from_content(content);
                            if !text.is_empty() {
                                let single_line =
                                    text.lines().next().unwrap_or("").trim().to_string();
                                first_message = single_line.chars().take(120).collect();
                            }
                        }
                    }
                    if role == "assistant" {
                        if let (Some(prov), Some(mid)) = (
                            msg.get("provider").and_then(|v| v.as_str()),
                            msg.get("model").and_then(|v| v.as_str()),
                        ) {
                            last_model = Some(format!("{}/{}", prov, mid));
                        }
                        if let Some(content) = msg.get("content") {
                            if let Some(blocks) = content.as_array() {
                                for b in blocks {
                                    if b.get("type").and_then(|t| t.as_str()) == Some("toolCall") {
                                        tool_call_count += 1;
                                    }
                                }
                            }
                            let text = extract_text_from_content(content);
                            if !text.is_empty() {
                                let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
                                if !compact.is_empty() {
                                    last_message = Some(compact.chars().take(200).collect());
                                }
                            }
                        }
                    }
                }
            }
            "compaction" => {
                if let Some(summary) = obj.get("summary").and_then(|v| v.as_str()) {
                    let compact = summary.split_whitespace().collect::<Vec<_>>().join(" ");
                    if !compact.is_empty() && last_message.is_none() {
                        last_message = Some(compact.chars().take(200).collect());
                    }
                }
            }
            _ => {}
        }
    }

    if id.is_empty() {
        return None;
    }

    let updated_at = if last_activity_ms > 0 {
        last_activity_ms
    } else if let Some(hts) = header_ts_ms {
        hts
    } else {
        modified_ms
    };

    Some(SessionSummary {
        id,
        path: path.to_string_lossy().to_string(),
        cwd,
        name,
        first_message,
        last_message,
        message_count,
        tool_call_count,
        created_at,
        updated_at,
        parent_session,
        last_model,
    })
}

// Only a provisional identity for restoring an explicit target; never use header
// timestamps for recency. The background snapshot supplies the full summary.
pub fn startup_session_header(root: &Path, requested: &str) -> Option<SessionSummary> {
    let actual = resolve_session_path(root, requested)?;
    let canonical_str = actual.to_string_lossy().into_owned();
    read_startup_header(fs::File::open(&actual).ok()?, &canonical_str)
}

fn strip_prefix_normalized(path: &Path, root: &Path) -> Option<PathBuf> {
    if let Ok(rel) = path.strip_prefix(root) {
        return Some(rel.to_path_buf());
    }
    #[cfg(windows)]
    {
        let mut p_comps = path.components();
        let mut r_comps = root.components();
        loop {
            match r_comps.next() {
                None => return Some(p_comps.as_path().to_path_buf()),
                Some(rc) => {
                    let pc = p_comps.next()?;
                    let eq = pc
                        .as_os_str()
                        .to_str()
                        .zip(rc.as_os_str().to_str())
                        .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b));
                    if !eq && pc != rc {
                        return None;
                    }
                }
            }
        }
    }
    #[cfg(not(windows))]
    {
        None
    }
}

pub(crate) fn resolve_session_path(root: &Path, requested: &str) -> Option<PathBuf> {
    let trimmed = requested.trim();
    if trimmed.is_empty()
        || trimmed.ends_with('/')
        || trimmed.ends_with('\\')
        || trimmed.ends_with('.')
    {
        return None;
    }
    #[cfg(windows)]
    let normalized_req = {
        let replaced = trimmed.replace('/', "\\");
        crate::pi_locator::strip_windows_verbatim_prefix(PathBuf::from(replaced))
    };
    #[cfg(not(windows))]
    let normalized_req = PathBuf::from(trimmed);

    let clean_root = crate::pi_locator::strip_windows_verbatim_prefix(root.to_path_buf());
    let relative = strip_prefix_normalized(&normalized_req, &clean_root)?;
    if normalized_req.extension()?.to_str()? != "jsonl"
        || !(1..=2).contains(&relative.components().count())
    {
        return None;
    }

    // Resolve by exact directory entry, not by opening a path supplied by the webview.
    let mut actual = clean_root.clone();
    for part in relative.components() {
        let std::path::Component::Normal(name) = part else {
            return None;
        };
        let name_str = name.to_str()?;
        // Reject NTFS Alternate Data Streams (`file.jsonl:stream`) and trailing dots/spaces
        if name_str.is_empty()
            || name_str.contains(':')
            || name_str.ends_with('.')
            || name_str.ends_with(' ')
        {
            return None;
        }
        let entry = fs::read_dir(&actual).ok()?.flatten().find(|e| {
            let entry_name = e.file_name();
            if entry_name == name {
                return true;
            }
            #[cfg(windows)]
            {
                entry_name
                    .to_str()
                    .is_some_and(|s| s.eq_ignore_ascii_case(name_str))
            }
            #[cfg(not(windows))]
            {
                false
            }
        })?;
        if entry.file_type().ok()?.is_symlink() {
            return None;
        }
        actual = entry.path();
    }
    if !actual.is_file()
        || !actual
            .canonicalize()
            .ok()?
            .starts_with(clean_root.canonicalize().ok()?)
    {
        return None;
    }
    Some(actual)
}

fn read_startup_header(input: impl std::io::Read, path: &str) -> Option<SessionSummary> {
    const LIMIT: u64 = 64 * 1024;
    let mut line = String::new();
    let bytes = BufReader::new(input.take(LIMIT + 1))
        .read_line(&mut line)
        .ok()?;
    if bytes as u64 > LIMIT {
        return None;
    }
    let header: Value = serde_json::from_str(&line).ok()?;
    let id = header.get("id")?.as_str()?;
    let cwd = header.get("cwd")?.as_str()?;
    if header.get("type")? != "session" || id.is_empty() || cwd.is_empty() {
        return None;
    }
    let created_at = header
        .get("timestamp")
        .and_then(Value::as_str)
        .unwrap_or_default();
    Some(SessionSummary {
        id: id.into(),
        path: path.into(),
        cwd: cwd.into(),
        name: None,
        first_message: String::new(),
        last_message: None,
        message_count: 0,
        tool_call_count: 0,
        created_at: created_at.into(),
        updated_at: parse_rfc3339_ms(created_at).unwrap_or_default(),
        parent_session: header
            .get("parentSession")
            .and_then(Value::as_str)
            .map(str::to_owned),
        last_model: None,
    })
}

pub fn list_sessions(cwd_filter: Option<&str>) -> Vec<SessionSummary> {
    scan(get_sessions_root(), cwd_filter, parse_session_file)
}

pub(crate) fn scan(
    root: PathBuf,
    cwd_filter: Option<&str>,
    mut read: impl FnMut(&Path) -> Option<SessionSummary>,
) -> Vec<SessionSummary> {
    if !root.is_dir() {
        return Vec::new();
    }

    let mut results = Vec::new();
    let mut dirs_to_scan = Vec::new();

    if let Some(cwd) = cwd_filter {
        let specific = root.join(encode_cwd_dirname(cwd));
        if specific.is_dir() {
            dirs_to_scan.push(specific);
        }
        // Also scan directly in root in case custom sessionDir is flat
        dirs_to_scan.push(root.clone());
    } else {
        dirs_to_scan.push(root.clone());
        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    dirs_to_scan.push(entry.path());
                }
            }
        }
    }

    let mut seen_paths = std::collections::HashSet::new();
    for dir in dirs_to_scan {
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) == Some("jsonl") && p.is_file() {
                    let key = p.to_string_lossy().to_string();
                    if !seen_paths.insert(key) {
                        continue;
                    }
                    if let Some(summary) = read(&p) {
                        if let Some(filter) = cwd_filter {
                            if normalize_cwd_for_compare(&summary.cwd)
                                != normalize_cwd_for_compare(filter)
                            {
                                continue;
                            }
                        }
                        results.push(summary);
                    }
                }
            }
        }
    }

    results.sort_by_key(|a| std::cmp::Reverse(a.updated_at));
    results
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSnapshot {
    pub sessions: Vec<SessionSummary>,
    pub workspaces: Vec<String>,
}

fn workspaces_from_sessions(sessions: &[SessionSummary]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut workspaces = Vec::new();
    for s in sessions {
        if !s.cwd.is_empty() && seen.insert(&s.cwd) && Path::new(&s.cwd).is_dir() {
            workspaces.push(s.cwd.clone());
        }
    }
    workspaces
}

pub fn snapshot(sessions: Vec<SessionSummary>) -> SessionSnapshot {
    let workspaces = workspaces_from_sessions(&sessions);
    SessionSnapshot {
        sessions,
        workspaces,
    }
}

pub fn list_known_workspaces() -> Vec<String> {
    workspaces_from_sessions(&list_sessions(None))
}

/// Delete a session JSONL file safely using OS trash (matching Pi CLI `/resume` behavior).
pub fn delete_session_file(session_path: &str) -> Result<(), String> {
    let path = PathBuf::from(session_path);
    if !path.is_file() {
        return Err("Session file does not exist".to_string());
    }
    if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
        return Err("Refusing to delete non-JSONL file".to_string());
    }
    trash::delete(&path)
        .or_else(|_| fs::remove_file(&path))
        .map_err(|e| format!("Failed to delete session: {}", e))
}

/// Rename an inactive session by appending a canonical Pi v3 `session_info` entry.
pub fn rename_session_file(session_path: &str, new_name: &str) -> Result<(), String> {
    let trimmed = new_name.trim();
    if trimmed.is_empty() {
        return Err("Session name cannot be empty".to_string());
    }
    let path = PathBuf::from(session_path);
    if !path.is_file() {
        return Err("Session file not found".to_string());
    }

    // Find latest entry id for parentId chaining
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let mut last_id: Option<String> = None;
    for line in content.lines() {
        if let Ok(v) = serde_json::from_str::<Value>(line) {
            if v.get("type").and_then(|t| t.as_str()) != Some("session") {
                if let Some(id) = v.get("id").and_then(|x| x.as_str()) {
                    last_id = Some(id.to_string());
                }
            }
        }
    }

    let short_id = &uuid::Uuid::new_v4().simple().to_string()[..8];
    let entry = serde_json::json!({
        "type": "session_info",
        "id": short_id,
        "parentId": last_id,
        "timestamp": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        "name": trimmed,
    });

    let mut file = OpenOptions::new()
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    if !content.ends_with('\n') {
        writeln!(file).map_err(|e| e.to_string())?;
    }
    writeln!(file, "{}", entry).map_err(|e| e.to_string())?;
    Ok(())
}

/// Import a Pi JSONL session file, preserving its ID and working directory (matching `/import`).
pub fn import_session_file(source_path: &str) -> Result<SessionSummary, String> {
    let src = expand_tilde(source_path.trim());
    if !src.is_file() {
        return Err(format!("File not found: {}", src.display()));
    }
    let summary = parse_session_file(&src)
        .ok_or_else(|| "Invalid Pi session JSONL file (missing session header)".to_string())?;

    let target_dir = if summary.cwd.is_empty() {
        get_sessions_root()
    } else {
        get_sessions_root().join(encode_cwd_dirname(&summary.cwd))
    };
    fs::create_dir_all(&target_dir).map_err(|e| format!("Failed creating sessions dir: {}", e))?;

    let ts = chrono::Utc::now().format("%Y-%m-%dT%H-%M-%S-%3fZ");
    let dest = target_dir.join(format!("{}_{}.jsonl", ts, summary.id));
    fs::copy(&src, &dest).map_err(|e| format!("Failed to import session: {}", e))?;

    parse_session_file(&dest).ok_or_else(|| "Imported session could not be parsed".to_string())
}

/// Export session JSONL to a destination path (for `/export <path>.jsonl`).
pub fn export_session_jsonl(session_path: &str, output_path: &str) -> Result<String, String> {
    let src = PathBuf::from(session_path);
    if !src.is_file() {
        return Err("Current session has not been persisted to disk yet".to_string());
    }
    let dest = expand_tilde(output_path.trim());
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&src, &dest).map_err(|e| format!("Failed to export JSONL: {}", e))?;
    Ok(dest.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_lookup_checks_root_depth_extension_and_exact_path() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        for invalid in [
            "../other.jsonl",
            "a/b/s.jsonl",
            "Cargo.toml",
            "absent.jsonl",
            "s.jsonl:stream",
        ] {
            assert!(startup_session_header(root, &root.join(invalid).to_string_lossy()).is_none());
        }
        assert!(startup_session_header(root, "outside.jsonl").is_none());

        let fixtures = root.join("tests").join("fixtures").join("history");
        let a_path = fixtures.join("a.jsonl");
        let b_path = fixtures.join("work").join("b.jsonl");
        let header_a = startup_session_header(&fixtures, &a_path.to_string_lossy()).unwrap();
        let header_b = startup_session_header(&fixtures, &b_path.to_string_lossy()).unwrap();
        assert_eq!(header_a.id, "a");
        assert_eq!(header_a.path, a_path.to_string_lossy());
        assert_eq!(header_b.id, "b");
        assert_eq!(header_b.path, b_path.to_string_lossy());
        assert!(
            startup_session_header(&fixtures, &format!("{}.", a_path.to_string_lossy())).is_none()
        );
    }

    // Explicit opt-in: use the real configured directory read-only, never log its contents.
    #[test]
    #[ignore = "reads local session metadata and a bounded sample of session files"]
    fn profile_startup_sample() {
        let root = get_sessions_root();
        let mut dirs = vec![root.clone()];
        dirs.extend(
            fs::read_dir(&root)
                .unwrap()
                .flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .map(|e| e.path()),
        );
        let mut paths: Vec<_> = dirs
            .into_iter()
            .flat_map(|dir| fs::read_dir(dir).unwrap().flatten())
            .filter(|e| {
                e.file_type().is_ok_and(|t| t.is_file())
                    && e.path().extension().is_some_and(|x| x == "jsonl")
            })
            .map(|e| (e.path(), e.metadata().unwrap().len()))
            .collect();
        paths.sort();
        let total: u64 = paths.iter().map(|p| p.1).sum();
        let mut sample = Vec::new();
        let mut bytes = 0;
        for (path, len) in &paths {
            if *len > 0 && bytes + len <= 64 * 1024 * 1024 && sample.len() < 64 {
                sample.push(path);
                bytes += len;
            }
        }
        assert!(!sample.is_empty());
        let start = std::time::Instant::now();
        let headers: Vec<_> = sample
            .iter()
            .map(|p| startup_session_header(&root, &p.to_string_lossy()))
            .collect();
        let header_ms = start.elapsed().as_secs_f64() * 1000.0;
        let start = std::time::Instant::now();
        let mut hits = 0;
        for (path, header) in sample.iter().zip(headers) {
            let full = parse_session_file(path);
            if let Some(h) = header {
                let actual = full.unwrap();
                assert!(h.id == actual.id && h.cwd == actual.cwd && h.path == actual.path);
                hits += 1;
            }
        }
        assert!(hits > 0);
        eprintln!("default_root={} files={} bytes={total} sample={} sample_bytes={bytes} hits={hits} headers_ms={header_ms:.3} full_parse_ms={:.3}", root == get_agent_dir().join("sessions"), paths.len(), sample.len(), start.elapsed().as_secs_f64() * 1000.0);
    }

    #[test]
    fn startup_header_requires_a_bounded_session_record() {
        for bad in [
            "",
            "not-json",
            r#"{"type":"message","id":"a","cwd":"/a"}"#,
            r#"{"type":"session","id":"","cwd":"/a"}"#,
        ] {
            assert!(read_startup_header(bad.as_bytes(), "a.jsonl").is_none());
        }
        let header = r#"{"type":"session","id":"a","cwd":"/a"}"#;
        let long = format!("{}{}", " ".repeat(65536), header);
        assert!(read_startup_header(long.as_bytes(), "a.jsonl").is_none());
        for size in [0, 1024, 1024 * 1024, 16 * 1024 * 1024] {
            let input = format!("{}\n{}", header, "x".repeat(size));
            let mut cursor = std::io::Cursor::new(input.as_bytes());
            assert_eq!(read_startup_header(&mut cursor, "a.jsonl").unwrap().id, "a");
            assert!(cursor.position() <= 65537);
        }
    }

    #[test]
    fn workspace_projection_preserves_order_and_filters_duplicates_and_missing_dirs() {
        let existing = std::env::temp_dir().to_string_lossy().into_owned();
        let absent = std::env::temp_dir()
            .join(format!(
                "pi-desktop-absent-workspace-{}",
                std::process::id()
            ))
            .to_string_lossy()
            .into_owned();
        assert!(!Path::new(&absent).exists());
        let session = |cwd: String| SessionSummary {
            id: String::new(),
            path: String::new(),
            cwd,
            name: None,
            first_message: String::new(),
            last_message: None,
            message_count: 0,
            tool_call_count: 0,
            created_at: String::new(),
            updated_at: 0,
            parent_session: None,
            last_model: None,
        };
        let sessions = vec![
            session(existing.clone()),
            session(absent),
            session(existing.clone()),
            session(String::new()),
        ];
        assert_eq!(workspaces_from_sessions(&sessions), vec![existing]);
    }

    #[test]
    fn encodes_cwd_matching_pi_cli() {
        assert_eq!(encode_cwd_dirname("/Users/alice"), "--Users-alice--");
        assert_eq!(
            encode_cwd_dirname("/Users/alice/projects/pi-desktop"),
            "--Users-alice-projects-pi-desktop--"
        );
        assert_eq!(
            encode_cwd_dirname(r"C:\Users\alice\repo"),
            "--C--Users-alice-repo--"
        );
        assert_eq!(
            normalize_cwd_for_compare(r"C:\Users\alice\repo\"),
            normalize_cwd_for_compare("c:/Users/alice/repo")
        );
    }

    #[test]
    fn parses_session_jsonl_with_renames_tools_and_corrupt_lines() {
        let tmp = std::env::temp_dir().join(format!("pi_sess_test_{}.jsonl", std::process::id()));
        let sample = [
            r#"{"type":"session","id":"sess-42","cwd":"/tmp/demo","timestamp":"2026-01-01T00:00:00.000Z"}"#,
            "NOT VALID JSON LINE",
            r#"{"type":"message","id":"m1","timestamp":"2026-01-01T00:01:00.000Z","message":{"role":"user","content":"Hello Pi\nSecond line"}}"#,
            r#"{"type":"message","id":"m2","timestamp":"2026-01-01T00:02:00.000Z","message":{"role":"assistant","provider":"openai","model":"gpt-5.4","content":[{"type":"toolCall","id":"t1","name":"read"},{"type":"text","text":"Done checking files."}]}}"#,
            r#"{"type":"session_info","id":"n1","parentId":"m2","timestamp":"2026-01-01T00:03:00.000Z","name":"Audit Repo"}"#,
        ]
        .join("\n");
        fs::write(&tmp, sample).unwrap();

        let summary = parse_session_file(&tmp).unwrap();
        assert_eq!(summary.id, "sess-42");
        assert_eq!(summary.cwd, "/tmp/demo");
        assert_eq!(summary.name.as_deref(), Some("Audit Repo"));
        assert_eq!(summary.first_message, "Hello Pi");
        assert_eq!(
            summary.last_message.as_deref(),
            Some("Done checking files.")
        );
        assert_eq!(summary.message_count, 2);
        assert_eq!(summary.tool_call_count, 1);
        assert_eq!(summary.last_model.as_deref(), Some("openai/gpt-5.4"));

        // Appending a rename overrides the previous session_info entry cleanly
        rename_session_file(&tmp.to_string_lossy(), "Renamed Audit").unwrap();
        let renamed = parse_session_file(&tmp).unwrap();
        assert_eq!(renamed.name.as_deref(), Some("Renamed Audit"));

        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn rejects_jsonl_without_session_header() {
        let tmp =
            std::env::temp_dir().join(format!("pi_sess_invalid_{}.jsonl", std::process::id()));
        fs::write(&tmp, "{\"type\":\"message\",\"id\":\"m1\"}\n").unwrap();
        assert!(parse_session_file(&tmp).is_none());
        let _ = fs::remove_file(&tmp);
    }

    #[test]
    fn updated_at_tracks_last_message_activity_and_ignores_metadata_entries_and_mtime() {
        let tmp =
            std::env::temp_dir().join(format!("pi_sess_activity_{}.jsonl", std::process::id()));
        let msg_ts_ms: i64 = 1_767_225_720_000; // 2026-01-01T00:02:00.000Z
        let sample = [
            r#"{"type":"session","id":"sess-ts","cwd":"/tmp/demo","timestamp":"2026-01-01T00:00:00.000Z"}"#,
            r#"{"type":"message","id":"m1","timestamp":"2026-01-01T00:01:00.000Z","message":{"role":"user","content":"Hi","timestamp":1767225660000}}"#,
            r#"{"type":"message","id":"m2","timestamp":"2026-01-01T00:02:05.000Z","message":{"role":"assistant","content":[{"type":"text","text":"Hello"}],"timestamp":1767225720000}}"#,
            r#"{"type":"model_change","id":"mc1","parentId":"m2","timestamp":"2026-12-17T02:18:04.797Z","provider":"deepseek","modelId":"deepseek-flash"}"#,
            r#"{"type":"thinking_level_change","id":"tc1","parentId":"mc1","timestamp":"2026-12-17T02:18:04.798Z","thinkingLevel":"max"}"#,
            r#"{"type":"session_info","id":"si1","parentId":"tc1","timestamp":"2026-12-17T02:19:00.000Z","name":"Util + cdn"}"#,
        ]
        .join("\n");
        fs::write(&tmp, sample).unwrap();

        let summary = parse_session_file(&tmp).unwrap();
        // Must reflect m2's message.timestamp, NOT the newer model_change / thinking_level_change / session_info / file mtime
        assert_eq!(summary.updated_at, msg_ts_ms);

        // Renaming on disk must not bump updated_at either
        rename_session_file(&tmp.to_string_lossy(), "Renamed Later").unwrap();
        let renamed = parse_session_file(&tmp).unwrap();
        assert_eq!(renamed.updated_at, msg_ts_ms);

        // Session with no messages falls back to header timestamp, not current file mtime
        let empty_tmp =
            std::env::temp_dir().join(format!("pi_sess_empty_{}.jsonl", std::process::id()));
        fs::write(
            &empty_tmp,
            r#"{"type":"session","id":"sess-empty","cwd":"/tmp/demo","timestamp":"2026-01-01T00:00:00.000Z"}"#,
        )
        .unwrap();
        let empty_summary = parse_session_file(&empty_tmp).unwrap();
        assert_eq!(empty_summary.updated_at, 1_767_225_600_000);

        let _ = fs::remove_file(&tmp);
        let _ = fs::remove_file(&empty_tmp);
    }
}
