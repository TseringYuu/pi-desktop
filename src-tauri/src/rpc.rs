use crate::pi_locator::{
    build_enriched_path, build_path_for_binary, build_pi_tokio_command, configure_tokio_command,
    detect_pi_installation, locate_node_binary, locate_pi_binary, resolve_pi_package_dir,
};
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;

const MAX_STDERR_LINES: usize = 300;
const MAX_RAW_LOG_ENTRIES: usize = 300;
const MAX_RAW_LOG_PAYLOAD_BYTES: usize = 2048;

/// Bound raw inspector log entries so multi-megabyte `get_entries` payloads and rapid
/// streaming `message_update` snapshots can never balloon Rust or WebView memory.
fn truncate_raw_log_payload(raw: &str) -> String {
    if raw.len() <= MAX_RAW_LOG_PAYLOAD_BYTES {
        return raw.to_string();
    }
    let mut end = MAX_RAW_LOG_PAYLOAD_BYTES;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }
    let omitted = raw.len().saturating_sub(end);
    format!("{}… [truncated {} bytes]", &raw[..end], omitted)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcRawLogEntry {
    pub seq: u64,
    pub runtime_id: u64,
    pub timestamp_ms: i64,
    pub direction: String, // "in" | "out" | "stderr" | "system"
    pub payload: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcProcessInfo {
    pub runtime_id: u64,
    pub running: bool,
    pub cwd: String,
    pub session_path: Option<String>,
    pub bridge_loaded: bool,
    pub pi_version: Option<String>,
    pub compat_version: String,
    pub binary_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcMessageEvent {
    pub runtime_id: u64,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RpcExitEvent {
    pub runtime_id: u64,
    pub code: Option<i32>,
}

struct ActiveProcess {
    runtime_id: u64,
    child: Child,
    stdin: Option<ChildStdin>,
    cwd: String,
    session_path: Option<String>,
    bridge_loaded: bool,
    pi_version: Option<String>,
    compat_version: String,
    binary_path: String,
}

impl ActiveProcess {
    fn to_info(&self) -> RpcProcessInfo {
        RpcProcessInfo {
            runtime_id: self.runtime_id,
            running: true,
            cwd: self.cwd.clone(),
            session_path: self.session_path.clone(),
            bridge_loaded: self.bridge_loaded,
            pi_version: self.pi_version.clone(),
            compat_version: self.compat_version.clone(),
            binary_path: self.binary_path.clone(),
        }
    }
}

struct ActiveOAuthProcess {
    child: Child,
    stdin: Option<ChildStdin>,
    provider: String,
}

pub struct RpcManager {
    runtimes: Arc<Mutex<HashMap<u64, ActiveProcess>>>,
    active_id: Arc<Mutex<Option<u64>>>,
    oauth: Arc<Mutex<Option<ActiveOAuthProcess>>>,
    stderr_buf: Arc<Mutex<VecDeque<String>>>,
    raw_logs: Arc<Mutex<VecDeque<RpcRawLogEntry>>>,
    seq: Arc<Mutex<u64>>,
    next_runtime_id: Arc<Mutex<u64>>,
}

impl RpcManager {
    pub fn new() -> Self {
        Self {
            runtimes: Arc::new(Mutex::new(HashMap::new())),
            active_id: Arc::new(Mutex::new(None)),
            oauth: Arc::new(Mutex::new(None)),
            stderr_buf: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_STDERR_LINES))),
            raw_logs: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_RAW_LOG_ENTRIES))),
            seq: Arc::new(Mutex::new(0)),
            next_runtime_id: Arc::new(Mutex::new(0)),
        }
    }

    async fn push_raw_log(
        app: &AppHandle,
        raw_logs: &Arc<Mutex<VecDeque<RpcRawLogEntry>>>,
        seq_lock: &Arc<Mutex<u64>>,
        runtime_id: u64,
        direction: &str,
        payload: &str,
    ) {
        let bounded_payload = truncate_raw_log_payload(payload);
        let mut seq = seq_lock.lock().await;
        *seq += 1;
        let entry = RpcRawLogEntry {
            seq: *seq,
            runtime_id,
            timestamp_ms: chrono::Utc::now().timestamp_millis(),
            direction: direction.to_string(),
            payload: bounded_payload,
        };
        drop(seq);

        {
            let mut logs = raw_logs.lock().await;
            if logs.len() >= MAX_RAW_LOG_ENTRIES {
                logs.pop_front();
            }
            logs.push_back(entry.clone());
        }
        let _ = app.emit("pi://rpc-raw", entry);
    }

    fn resolve_resource_file(app: &AppHandle, filename: &str) -> Option<PathBuf> {
        // 1. Tauri bundled resource dir
        if let Ok(res_dir) = app.path().resource_dir() {
            let candidate = res_dir.join("resources").join(filename);
            if candidate.is_file() {
                return Some(candidate);
            }
            let flat = res_dir.join(filename);
            if flat.is_file() {
                return Some(flat);
            }
        }
        // 2. Development path relative to CARGO_MANIFEST_DIR / executable
        let dev_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(filename);
        if dev_path.is_file() {
            return Some(dev_path);
        }
        None
    }

    async fn shutdown_process(
        app: &AppHandle,
        raw_logs: &Arc<Mutex<VecDeque<RpcRawLogEntry>>>,
        seq: &Arc<Mutex<u64>>,
        mut proc: ActiveProcess,
    ) {
        let rid = proc.runtime_id;
        // Closing stdin triggers Pi's orderly shutdown (disposes runtime & MCP servers)
        drop(proc.stdin.take());
        let waited =
            tokio::time::timeout(std::time::Duration::from_millis(2500), proc.child.wait()).await;
        if waited.is_err() {
            let _ = proc.child.kill().await;
        }
        Self::push_raw_log(
            app,
            raw_logs,
            seq,
            rid,
            "system",
            &format!("Stopped pi --mode rpc (runtime={})", rid),
        )
        .await;
    }

    pub async fn start(
        &self,
        app: AppHandle,
        cwd: String,
        session_path: Option<String>,
        continue_recent: bool,
        no_session: bool,
        keep_previous: bool,
    ) -> Result<RpcProcessInfo, String> {
        // Stop ONLY the currently focused runtime when keep_previous is false;
        // background runtimes stay untouched!
        if !keep_previous {
            let prev_id = *self.active_id.lock().await;
            if let Some(pid) = prev_id {
                self.stop_runtime(&app, pid).await;
            }
        }

        let install = tauri::async_runtime::spawn_blocking(detect_pi_installation)
            .await
            .map_err(|_| "Pi detection worker failed".to_owned())??;
        let cwd_path = PathBuf::from(&cwd);
        if !cwd_path.is_dir() {
            return Err(format!("Working directory does not exist: {}", cwd));
        }

        let mut cmd = build_pi_tokio_command(Path::new(&install.binary_path));
        cmd.current_dir(&cwd_path)
            .env(
                "PATH",
                build_path_for_binary(Path::new(&install.binary_path)),
            )
            .env("NO_COLOR", "1")
            .arg("--mode")
            .arg("rpc");

        if no_session {
            cmd.arg("--no-session");
        } else if let Some(ref sp) = session_path {
            cmd.arg("--session").arg(sp);
        } else if continue_recent {
            cmd.arg("--continue");
        }

        // Load tiny optional Pi Desktop bridge extension for in-place /tree & label commands
        let bridge_path = Self::resolve_resource_file(&app, "pi-desktop-bridge.mjs");
        let bridge_loaded = if let Some(ref bp) = bridge_path {
            cmd.env("PI_DESKTOP_HISTORY_V1", "1").arg("-e").arg(bp);
            true
        } else {
            false
        };

        // Inject pi-desktop-sdk skill exclusively into desktop RPC sessions via `--skill`
        // so terminal `pi` CLI sessions and global `~/.pi/agent/skills/` stay 100% untouched.
        crate::desktop_extensions::ensure_desktop_sdk_docs();
        let sdk_skill_dir = crate::desktop_extensions::get_sdk_skill_dir();
        if sdk_skill_dir.join("SKILL.md").is_file() {
            cmd.arg("--skill").arg(&sdk_skill_dir);
        }

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn Pi RPC process: {}", e))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to attach stdin to Pi RPC process".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to attach stdout to Pi RPC process".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to attach stderr to Pi RPC process".to_string())?;

        let runtime_id = {
            let mut g = self.next_runtime_id.lock().await;
            *g += 1;
            *g
        };

        Self::push_raw_log(
            &app,
            &self.raw_logs,
            &self.seq,
            runtime_id,
            "system",
            &format!(
                "Started pi --mode rpc (runtime={}, cwd={}, version={})",
                runtime_id,
                cwd,
                install.version.as_deref().unwrap_or("unknown")
            ),
        )
        .await;

        let proc_entry = ActiveProcess {
            runtime_id,
            child,
            stdin: Some(stdin),
            cwd: cwd.clone(),
            session_path: session_path.clone(),
            bridge_loaded,
            pi_version: install.version.clone(),
            compat_version: install.compat_version.clone(),
            binary_path: install.binary_path.clone(),
        };
        let info = proc_entry.to_info();

        {
            let mut map = self.runtimes.lock().await;
            map.insert(runtime_id, proc_entry);
        }
        {
            let mut active = self.active_id.lock().await;
            *active = Some(runtime_id);
        }

        // Strict byte-level LF reader for stdout (never splits on U+2028/U+2029)
        let app_stdout = app.clone();
        let raw_logs_stdout = self.raw_logs.clone();
        let seq_stdout = self.seq.clone();
        let runtimes_exit = self.runtimes.clone();
        let active_exit = self.active_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            let mut buf: Vec<u8> = Vec::with_capacity(4096);
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) => break,
                    Ok(_) => {
                        let line = decode_jsonl_record(&buf);
                        if line.is_empty() {
                            continue;
                        }
                        Self::push_raw_log(
                            &app_stdout,
                            &raw_logs_stdout,
                            &seq_stdout,
                            runtime_id,
                            "out",
                            &line,
                        )
                        .await;
                        let _ = app_stdout
                            .emit("pi://rpc-message", RpcMessageEvent { runtime_id, line });
                    }
                    Err(err) => {
                        Self::push_raw_log(
                            &app_stdout,
                            &raw_logs_stdout,
                            &seq_stdout,
                            runtime_id,
                            "system",
                            &format!("stdout read error: {}", err),
                        )
                        .await;
                        break;
                    }
                }
            }

            // Remove & reap only if not already removed by an explicit stop_runtime()
            let proc_opt = {
                let mut map = runtimes_exit.lock().await;
                map.remove(&runtime_id)
            };
            let exit_code = if let Some(mut proc) = proc_opt {
                let mut active = active_exit.lock().await;
                if *active == Some(runtime_id) {
                    *active = None;
                }
                drop(active);
                proc.child
                    .wait()
                    .await
                    .ok()
                    .and_then(|status| status.code())
            } else {
                None
            };

            let _ = app_stdout.emit(
                "pi://rpc-exit",
                RpcExitEvent {
                    runtime_id,
                    code: exit_code,
                },
            );
        });

        // Continuous stderr reader (diagnostics only, never parsed as protocol)
        let app_stderr = app.clone();
        let stderr_buf = self.stderr_buf.clone();
        let raw_logs_stderr = self.raw_logs.clone();
        let seq_stderr = self.seq.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stderr);
            let mut buf: Vec<u8> = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) => break,
                    Ok(_) => {
                        let line = decode_jsonl_record(&buf);
                        if line.is_empty() {
                            continue;
                        }
                        {
                            let mut ring = stderr_buf.lock().await;
                            if ring.len() >= MAX_STDERR_LINES {
                                ring.pop_front();
                            }
                            ring.push_back(line.clone());
                        }
                        Self::push_raw_log(
                            &app_stderr,
                            &raw_logs_stderr,
                            &seq_stderr,
                            runtime_id,
                            "stderr",
                            &line,
                        )
                        .await;
                        let _ = app_stderr.emit("pi://rpc-stderr", line);
                    }
                    Err(_) => break,
                }
            }
        });

        Ok(info)
    }

    pub async fn focus_runtime(&self, runtime_id: u64) -> Result<RpcProcessInfo, String> {
        let map = self.runtimes.lock().await;
        let proc = map
            .get(&runtime_id)
            .ok_or_else(|| format!("Pi RPC runtime {} is no longer running", runtime_id))?;
        let info = proc.to_info();
        drop(map);
        let mut active = self.active_id.lock().await;
        *active = Some(runtime_id);
        Ok(info)
    }

    pub async fn send_json_line(
        &self,
        app: &AppHandle,
        json_line: String,
        runtime_id: Option<u64>,
    ) -> Result<(), String> {
        let target_id = match runtime_id {
            Some(id) => id,
            None => (*self.active_id.lock().await)
                .ok_or_else(|| "Pi RPC process is not running".to_string())?,
        };

        // Normalize to single-line JSON terminated by LF
        let clean = json_line.replace(['\r', '\n'], "");
        Self::push_raw_log(app, &self.raw_logs, &self.seq, target_id, "in", &clean).await;

        let mut map = self.runtimes.lock().await;
        let proc = map
            .get_mut(&target_id)
            .ok_or_else(|| format!("Pi RPC runtime {} is not running", target_id))?;
        let stdin = proc
            .stdin
            .as_mut()
            .ok_or_else(|| "Pi RPC stdin is closed".to_string())?;

        stdin
            .write_all(clean.as_bytes())
            .await
            .map_err(|e| format!("Failed to write command to Pi RPC stdin: {}", e))?;
        stdin
            .write_all(b"\n")
            .await
            .map_err(|e| format!("Failed to write newline to Pi RPC stdin: {}", e))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Failed to flush Pi RPC stdin: {}", e))?;
        Ok(())
    }

    /// Gracefully stop one specific runtime by ID.
    pub async fn stop_runtime(&self, app: &AppHandle, runtime_id: u64) {
        let proc_opt = {
            let mut map = self.runtimes.lock().await;
            map.remove(&runtime_id)
        };
        {
            let mut active = self.active_id.lock().await;
            if *active == Some(runtime_id) {
                *active = None;
            }
        }
        if let Some(proc) = proc_opt {
            Self::shutdown_process(app, &self.raw_logs, &self.seq, proc).await;
        }
    }

    /// Gracefully stop ALL running Pi RPC processes (e.g. on app exit).
    pub async fn stop_all(&self, app: &AppHandle) {
        let all_procs: Vec<ActiveProcess> = {
            let mut map = self.runtimes.lock().await;
            map.drain().map(|(_, p)| p).collect()
        };
        {
            let mut active = self.active_id.lock().await;
            *active = None;
        }
        for proc in all_procs {
            Self::shutdown_process(app, &self.raw_logs, &self.seq, proc).await;
        }
    }

    pub async fn status(&self) -> RpcProcessInfo {
        let active_id = *self.active_id.lock().await;
        if let Some(id) = active_id {
            let map = self.runtimes.lock().await;
            if let Some(proc) = map.get(&id) {
                return proc.to_info();
            }
        }
        let install = detect_pi_installation().ok();
        RpcProcessInfo {
            runtime_id: 0,
            running: false,
            cwd: String::new(),
            session_path: None,
            bridge_loaded: false,
            pi_version: install.as_ref().and_then(|i| i.version.clone()),
            compat_version: crate::pi_locator::PI_COMPAT_VERSION.to_string(),
            binary_path: install.map(|i| i.binary_path).unwrap_or_default(),
        }
    }

    pub async fn get_stderr_logs(&self) -> Vec<String> {
        self.stderr_buf.lock().await.iter().cloned().collect()
    }

    pub async fn get_raw_logs(&self) -> Vec<RpcRawLogEntry> {
        self.raw_logs.lock().await.iter().cloned().collect()
    }

    pub async fn clear_raw_logs(&self) {
        self.raw_logs.lock().await.clear();
    }

    // =========================================================================
    // Native Pi OAuth Login Helper
    // =========================================================================
    pub async fn start_oauth_login(&self, app: AppHandle, provider: String) -> Result<(), String> {
        self.cancel_oauth_login().await;

        let pi_bin = locate_pi_binary()?;
        let node_bin = locate_node_binary(&pi_bin)
            .ok_or_else(|| "Could not find Node.js binary to run Pi OAuth helper".to_string())?;
        let pkg_dir = resolve_pi_package_dir(&pi_bin)
            .ok_or_else(|| "Could not resolve Pi package directory".to_string())?;
        let helper = Self::resolve_resource_file(&app, "pi-oauth-helper.mjs")
            .ok_or_else(|| "OAuth helper resource not found".to_string())?;

        let mut cmd = Command::new(node_bin);
        configure_tokio_command(&mut cmd);
        cmd.arg(helper)
            .arg(pkg_dir)
            .arg(&provider)
            .env("PATH", build_enriched_path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start OAuth login helper: {}", e))?;

        let stdin = child.stdin.take();
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to attach stdout to OAuth helper".to_string())?;

        {
            let mut guard = self.oauth.lock().await;
            *guard = Some(ActiveOAuthProcess {
                child,
                stdin,
                provider: provider.clone(),
            });
        }

        let app_ev = app.clone();
        let oauth_ref = self.oauth.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout);
            let mut buf: Vec<u8> = Vec::new();
            loop {
                buf.clear();
                match reader.read_until(b'\n', &mut buf).await {
                    Ok(0) => break,
                    Ok(_) => {
                        let line = decode_jsonl_record(&buf);
                        if !line.is_empty() {
                            let _ = app_ev.emit("pi://oauth-event", line);
                        }
                    }
                    Err(_) => break,
                }
            }
            let mut guard = oauth_ref.lock().await;
            if let Some(ref mut active) = *guard {
                if active.provider == provider {
                    let _ = active.child.wait().await;
                    *guard = None;
                }
            }
        });

        Ok(())
    }

    pub async fn send_oauth_response(&self, json_line: String) -> Result<(), String> {
        let mut guard = self.oauth.lock().await;
        let proc = guard
            .as_mut()
            .ok_or_else(|| "No active OAuth login session".to_string())?;
        let stdin = proc
            .stdin
            .as_mut()
            .ok_or_else(|| "OAuth stdin closed".to_string())?;
        let clean = json_line.replace(['\r', '\n'], "");
        stdin
            .write_all(clean.as_bytes())
            .await
            .map_err(|e| format!("Failed writing OAuth response: {}", e))?;
        stdin
            .write_all(b"\n")
            .await
            .map_err(|e| format!("Failed writing OAuth newline: {}", e))?;
        stdin.flush().await.ok();
        Ok(())
    }

    pub async fn cancel_oauth_login(&self) {
        let proc_opt = {
            let mut guard = self.oauth.lock().await;
            guard.take()
        };
        if let Some(mut proc) = proc_opt {
            if let Some(mut stdin) = proc.stdin.take() {
                let _ = stdin.write_all(b"{\"type\":\"cancel\"}\n").await;
                let _ = stdin.flush().await;
            }
            let _ = tokio::time::timeout(std::time::Duration::from_millis(800), proc.child.wait())
                .await;
            let _ = proc.child.kill().await;
        }
    }
}

/// Strict LF framing decoder per Pi RPC spec:
/// Strips trailing LF and optional preceding CR without touching U+2028/U+2029 inside JSON strings.
pub fn decode_jsonl_record(bytes: &[u8]) -> String {
    let mut slice = bytes;
    if slice.ends_with(b"\n") {
        slice = &slice[..slice.len() - 1];
    }
    if slice.ends_with(b"\r") {
        slice = &slice[..slice.len() - 1];
    }
    String::from_utf8_lossy(slice).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jsonl_decoder_preserves_unicode_line_separators() {
        let input = "{\"text\":\"a\u{2028}b\u{2029}c\"}\r\n".as_bytes();
        let decoded = decode_jsonl_record(input);
        assert_eq!(decoded, "{\"text\":\"a\u{2028}b\u{2029}c\"}");
    }

    #[test]
    fn jsonl_decoder_strips_lf_only() {
        let input = b"{\"ok\":true}\n";
        assert_eq!(decode_jsonl_record(input), "{\"ok\":true}");
    }

    #[test]
    fn truncates_oversized_raw_log_payloads_on_utf8_boundaries() {
        let small = "{\"type\":\"ping\"}";
        assert_eq!(truncate_raw_log_payload(small), small);

        // Repeat 3-byte CJK chars well past MAX_RAW_LOG_PAYLOAD_BYTES so byte boundary must back off cleanly
        let huge = "思考过程测试".repeat(500);
        let bounded = truncate_raw_log_payload(&huge);
        assert!(bounded.len() < MAX_RAW_LOG_PAYLOAD_BYTES + 64);
        assert!(bounded.contains("… [truncated "));
    }
}
