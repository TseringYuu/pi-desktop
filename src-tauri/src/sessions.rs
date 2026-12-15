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

pub fn parse_session_file(path: &Path) -> Option<SessionSummary> {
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
    let mut parent_session: Option<String> = None;
    let mut name: Option<String> = None;
    let mut first_message = String::new();
    let mut last_message: Option<String> = None;
    let mut message_count = 0usize;
    let mut tool_call_count = 0usize;
    let mut last_model: Option<String> = None;
    let mut latest_ts_ms: i64 = modified_ms;

    for line_res in reader.lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => continue,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(obj) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        let entry_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if let Some(ts) = obj.get("timestamp").and_then(|v| v.as_str()) {
            if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ts) {
                let ms = dt.timestamp_millis();
                if ms > latest_ts_ms {
                    latest_ts_ms = ms;
                }
            }
        }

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
        updated_at: latest_ts_ms,
        parent_session,
        last_model,
    })
}

pub fn list_sessions(cwd_filter: Option<&str>) -> Vec<SessionSummary> {
    let root = get_sessions_root();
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
                    if let Some(summary) = parse_session_file(&p) {
                        if let Some(filter) = cwd_filter {
                            if summary.cwd != filter {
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

pub fn list_known_workspaces() -> Vec<String> {
    let sessions = list_sessions(None);
    let mut seen = std::collections::HashSet::new();
    let mut workspaces = Vec::new();
    for s in sessions {
        if !s.cwd.is_empty() && Path::new(&s.cwd).is_dir() && seen.insert(s.cwd.clone()) {
            workspaces.push(s.cwd);
        }
    }
    workspaces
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
}
