use serde::Serialize;
use std::cmp::Ordering;
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};

pub const PI_COMPAT_VERSION: &str = "1.10.0";
const PI_LATEST_VERSION_URL: &str = "https://pi.dev/api/latest-version";
const DESKTOP_LATEST_RELEASE_URL: &str =
    "https://api.github.com/repos/TseringYuu/pi-desktop/releases/latest";
const DESKTOP_RELEASES_PAGE_URL: &str = "https://github.com/TseringYuu/pi-desktop/releases";

static UPGRADE_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct UpgradeLockGuard;

impl UpgradeLockGuard {
    fn try_acquire() -> Result<Self, String> {
        if UPGRADE_IN_PROGRESS
            .compare_exchange(false, true, AtomicOrdering::SeqCst, AtomicOrdering::SeqCst)
            .is_err()
        {
            return Err("A Pi CLI upgrade is already in progress".to_string());
        }
        Ok(Self)
    }
}

impl Drop for UpgradeLockGuard {
    fn drop(&mut self) {
        UPGRADE_IN_PROGRESS.store(false, AtomicOrdering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiInstallation {
    pub binary_path: String,
    pub version: Option<String>,
    pub compat_version: String,
    pub is_exact_compat: bool,
    pub package_dir: Option<String>,
    pub node_path: Option<String>,
    pub agent_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiUpdateStatus {
    pub current_version: Option<String>,
    pub compat_version: String,
    pub latest_version: Option<String>,
    pub release_note: Option<String>,
    pub has_update: bool,
    pub is_older_than_compat: bool,
    pub is_exact_compat: bool,
    pub binary_path: String,
    pub check_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopUpdateStatus {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub has_update: bool,
    pub release_url: String,
    pub release_notes: Option<String>,
    pub check_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiUpgradeLogEvent {
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiUpgradeResult {
    pub success: bool,
    pub target: String,
    pub exit_code: Option<i32>,
    pub before_version: Option<String>,
    pub after_version: Option<String>,
    pub changed: bool,
    pub output: String,
    pub installation: Option<PiInstallation>,
}

pub fn get_agent_dir() -> PathBuf {
    if let Ok(dir) = env::var("PI_CODING_AGENT_DIR") {
        let trimmed = dir.trim();
        if !trimmed.is_empty() {
            return expand_tilde(trimmed);
        }
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".pi")
        .join("agent")
}

pub fn expand_tilde(raw: &str) -> PathBuf {
    if raw == "~" {
        return dirs::home_dir().unwrap_or_else(|| PathBuf::from(raw));
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(raw)
}

/// Build an enriched PATH so macOS Finder/Dock launches still find node, nvm, homebrew, bun, etc.
pub fn build_enriched_path() -> String {
    let mut parts: Vec<PathBuf> = Vec::new();
    let push_unique = |list: &mut Vec<PathBuf>, p: PathBuf| {
        if !p.as_os_str().is_empty() && !list.iter().any(|existing| existing == &p) {
            list.push(p);
        }
    };

    if let Some(current) = env::var_os("PATH") {
        for seg in env::split_paths(&current) {
            push_unique(&mut parts, seg);
        }
    }

    if let Some(home) = dirs::home_dir() {
        // Discover nvm node bin directories (newest first)
        let nvm_versions = home.join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(&nvm_versions) {
            let mut dirs_vec: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path().join("bin"))
                .filter(|p| p.is_dir())
                .collect();
            dirs_vec.sort();
            dirs_vec.reverse();
            for d in dirs_vec {
                push_unique(&mut parts, d);
            }
        }

        let extra_home = [
            ".volta/bin",
            ".asdf/shims",
            ".fnm/current/bin",
            ".bun/bin",
            ".local/bin",
            "Library/pnpm",
            ".npm-global/bin",
        ];
        for rel in extra_home {
            let candidate = home.join(rel);
            if candidate.is_dir() {
                push_unique(&mut parts, candidate);
            }
        }
    }

    #[cfg(unix)]
    for sys in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
        let p = PathBuf::from(sys);
        if p.is_dir() {
            push_unique(&mut parts, p);
        }
    }

    env::join_paths(&parts)
        .map(|os| os.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn find_in_path(bin_name: &str, path_env: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    let candidates = [
        format!("{}.cmd", bin_name),
        format!("{}.exe", bin_name),
        bin_name.to_string(),
    ];
    #[cfg(not(windows))]
    let candidates = [bin_name.to_string()];

    for dir in env::split_paths(path_env) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        for name in &candidates {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn find_via_login_shell(bin_name: &str) -> Option<PathBuf> {
    #[cfg(unix)]
    {
        let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let output = Command::new(&shell)
            .args(["-lc", &format!("command -v {}", bin_name)])
            .output()
            .ok()?;
        if output.status.success() {
            let s = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !s.is_empty() {
                let p = PathBuf::from(&s);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

pub fn locate_pi_binary() -> Result<PathBuf, String> {
    if let Ok(explicit) = env::var("PI_BIN") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            let p = expand_tilde(trimmed);
            if p.is_file() {
                return Ok(p);
            }
            return Err(format!("PI_BIN points to a missing file: {}", p.display()));
        }
    }

    let enriched = build_enriched_path();
    if let Some(found) = find_in_path("pi", &enriched) {
        return Ok(found);
    }

    if let Some(found) = find_via_login_shell("pi") {
        return Ok(found);
    }

    Err(
        "Could not locate `pi` CLI binary. Install Pi CLI (`npm i -g @earendil-works/pi-coding-agent`) or set PI_BIN."
            .to_string(),
    )
}

pub fn locate_node_binary(pi_bin: &Path) -> Option<PathBuf> {
    // Prefer sibling node binary next to pi (exact same nvm version)
    if let Some(parent) = pi_bin.parent() {
        let sibling = parent.join("node");
        if sibling.is_file() {
            return Some(sibling);
        }
    }
    let enriched = build_enriched_path();
    find_in_path("node", &enriched).or_else(|| find_via_login_shell("node"))
}

pub fn resolve_pi_package_dir(pi_bin: &Path) -> Option<PathBuf> {
    let real = std::fs::canonicalize(pi_bin).ok()?;
    let mut cur = real.parent();
    while let Some(dir) = cur {
        let pkg_json = dir.join("package.json");
        if pkg_json.is_file() {
            if let Ok(content) = std::fs::read_to_string(&pkg_json) {
                if content.contains("pi-coding-agent") {
                    return Some(dir.to_path_buf());
                }
            }
        }
        cur = dir.parent();
    }
    None
}

pub fn detect_pi_installation() -> Result<PiInstallation, String> {
    let binary = locate_pi_binary()?;
    let enriched_path = build_enriched_path();
    let version = Command::new(&binary)
        .arg("--version")
        .env("PATH", &enriched_path)
        .output()
        .ok()
        .and_then(|out| {
            if out.status.success() {
                let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let first = raw.lines().next().unwrap_or("").trim().to_string();
                if first.is_empty() {
                    None
                } else {
                    Some(first)
                }
            } else {
                None
            }
        });

    let is_exact_compat = version.as_deref() == Some(PI_COMPAT_VERSION);
    let package_dir = resolve_pi_package_dir(&binary).map(|p| p.to_string_lossy().to_string());
    let node_path = locate_node_binary(&binary).map(|p| p.to_string_lossy().to_string());
    let agent_dir = get_agent_dir().to_string_lossy().to_string();

    Ok(PiInstallation {
        binary_path: binary.to_string_lossy().to_string(),
        version,
        compat_version: PI_COMPAT_VERSION.to_string(),
        is_exact_compat,
        package_dir,
        node_path,
        agent_dir,
    })
}

/// Prepend the directory containing `binary` ahead of `build_enriched_path()` so
/// `pi update` invokes `node`/`npm`/`pnpm` from the exact same runtime environment as `pi`.
pub fn build_path_for_binary(binary: &Path) -> String {
    let base = build_enriched_path();
    let Some(parent) = binary.parent() else {
        return base;
    };
    if parent.as_os_str().is_empty() {
        return base;
    }
    let mut parts = vec![parent.to_path_buf()];
    for seg in env::split_paths(&base) {
        if !seg.as_os_str().is_empty() && seg != parent && !parts.iter().any(|p| p == &seg) {
            parts.push(seg);
        }
    }
    env::join_paths(&parts)
        .map(|os| os.to_string_lossy().to_string())
        .unwrap_or(base)
}

fn is_offline_mode() -> bool {
    env::var("PI_OFFLINE")
        .ok()
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
        .unwrap_or(false)
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedSemver {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Option<Vec<String>>,
}

fn parse_semver(raw: &str) -> Option<ParsedSemver> {
    let trimmed = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let without_build = trimmed.split('+').next()?;
    let (core, pre) = match without_build.split_once('-') {
        Some((c, p)) => (
            c,
            Some(
                p.split('.')
                    .filter(|s| !s.is_empty())
                    .map(String::from)
                    .collect::<Vec<_>>(),
            ),
        ),
        None => (without_build, None),
    };
    let mut nums = core.split('.');
    let major = nums.next()?.parse::<u64>().ok()?;
    let minor = nums.next()?.parse::<u64>().ok()?;
    let patch = nums.next()?.parse::<u64>().ok()?;
    if nums.next().is_some() {
        return None;
    }
    Some(ParsedSemver {
        major,
        minor,
        patch,
        pre,
    })
}

pub fn compare_semver(left: &str, right: &str) -> Option<Ordering> {
    let a = parse_semver(left)?;
    let b = parse_semver(right)?;
    let core_ord = (a.major, a.minor, a.patch).cmp(&(b.major, b.minor, b.patch));
    if core_ord != Ordering::Equal {
        return Some(core_ord);
    }
    match (&a.pre, &b.pre) {
        (None, None) => Some(Ordering::Equal),
        (None, Some(_)) => Some(Ordering::Greater),
        (Some(_), None) => Some(Ordering::Less),
        (Some(ap), Some(bp)) => {
            for (ai, bi) in ap.iter().zip(bp.iter()) {
                let ord = match (ai.parse::<u64>(), bi.parse::<u64>()) {
                    (Ok(an), Ok(bn)) => an.cmp(&bn),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => ai.cmp(bi),
                };
                if ord != Ordering::Equal {
                    return Some(ord);
                }
            }
            Some(ap.len().cmp(&bp.len()))
        }
    }
}

pub fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\x1b' {
            match chars.peek().copied() {
                Some('[') => {
                    chars.next();
                    for c in chars.by_ref() {
                        if ('@'..='~').contains(&c) {
                            break;
                        }
                    }
                }
                Some(']') => {
                    chars.next();
                    while let Some(c) = chars.next() {
                        if c == '\x07' {
                            break;
                        }
                        if c == '\x1b' && chars.peek() == Some(&'\\') {
                            chars.next();
                            break;
                        }
                    }
                }
                _ => {}
            }
        } else {
            out.push(ch);
        }
    }
    out
}

pub async fn check_pi_update() -> Result<PiUpdateStatus, String> {
    let install = tokio::task::spawn_blocking(detect_pi_installation)
        .await
        .map_err(|e| format!("Failed detecting Pi CLI: {}", e))??;

    let current = install.version.clone();
    let is_older_than_compat = current
        .as_deref()
        .and_then(|c| compare_semver(c, PI_COMPAT_VERSION))
        == Some(Ordering::Less);

    if is_offline_mode() {
        return Ok(PiUpdateStatus {
            current_version: current,
            compat_version: PI_COMPAT_VERSION.to_string(),
            latest_version: None,
            release_note: None,
            has_update: false,
            is_older_than_compat,
            is_exact_compat: install.is_exact_compat,
            binary_path: install.binary_path,
            check_error: Some("Offline mode (PI_OFFLINE)".to_string()),
        });
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {}", e))?;

    let ua = format!(
        "pi-desktop/{} (pi/{})",
        env!("CARGO_PKG_VERSION"),
        current.as_deref().unwrap_or("unknown")
    );

    let (latest_version, release_note, check_error) = match client
        .get(PI_LATEST_VERSION_URL)
        .header("Accept", "application/json")
        .header("Cache-Control", "no-cache")
        .header("Pragma", "no-cache")
        .header("User-Agent", ua)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => match resp.json::<serde_json::Value>().await {
            Ok(data) => {
                let ver = data
                    .get("version")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from);
                let note = data
                    .get("note")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(String::from);
                (ver, note, None)
            }
            Err(e) => (None, None, Some(format!("Invalid release metadata: {}", e))),
        },
        Ok(resp) => (
            None,
            None,
            Some(format!("Version check HTTP {}", resp.status().as_u16())),
        ),
        Err(e) => (None, None, Some(format!("Version check failed: {}", e))),
    };

    let has_update = match (current.as_deref(), latest_version.as_deref()) {
        (Some(cur), Some(latest)) => compare_semver(latest, cur) == Some(Ordering::Greater),
        _ => false,
    };

    Ok(PiUpdateStatus {
        current_version: current,
        compat_version: PI_COMPAT_VERSION.to_string(),
        latest_version,
        release_note,
        has_update,
        is_older_than_compat,
        is_exact_compat: install.is_exact_compat,
        binary_path: install.binary_path,
        check_error,
    })
}

pub fn parse_github_release_status(
    current_version: &str,
    body: &serde_json::Value,
) -> DesktopUpdateStatus {
    let latest_version = body
        .get("tag_name")
        .or_else(|| body.get("name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_start_matches('v').to_string())
        .filter(|s| !s.is_empty());
    let release_url = body
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| s.starts_with("https://"))
        .unwrap_or(DESKTOP_RELEASES_PAGE_URL)
        .to_string();
    let release_notes = body
        .get("body")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(600).collect());
    let has_update = latest_version
        .as_deref()
        .and_then(|latest| compare_semver(latest, current_version))
        == Some(Ordering::Greater);

    DesktopUpdateStatus {
        current_version: current_version.to_string(),
        latest_version,
        has_update,
        release_url,
        release_notes,
        check_error: None,
    }
}

pub async fn check_desktop_update() -> DesktopUpdateStatus {
    let current = env!("CARGO_PKG_VERSION").to_string();
    if is_offline_mode() {
        return DesktopUpdateStatus {
            current_version: current,
            latest_version: None,
            has_update: false,
            release_url: DESKTOP_RELEASES_PAGE_URL.to_string(),
            release_notes: None,
            check_error: Some("Offline mode (PI_OFFLINE)".to_string()),
        };
    }

    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
    else {
        return DesktopUpdateStatus {
            current_version: current,
            latest_version: None,
            has_update: false,
            release_url: DESKTOP_RELEASES_PAGE_URL.to_string(),
            release_notes: None,
            check_error: Some("Failed creating HTTP client".to_string()),
        };
    };

    let ua = format!("pi-desktop/{}", current);
    match client
        .get(DESKTOP_LATEST_RELEASE_URL)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", ua)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => match resp.json::<serde_json::Value>().await {
            Ok(body) => parse_github_release_status(&current, &body),
            Err(e) => DesktopUpdateStatus {
                current_version: current,
                latest_version: None,
                has_update: false,
                release_url: DESKTOP_RELEASES_PAGE_URL.to_string(),
                release_notes: None,
                check_error: Some(format!("Invalid release payload: {}", e)),
            },
        },
        Ok(resp) if resp.status().as_u16() == 404 => DesktopUpdateStatus {
            current_version: current.clone(),
            latest_version: Some(current),
            has_update: false,
            release_url: DESKTOP_RELEASES_PAGE_URL.to_string(),
            release_notes: None,
            check_error: None,
        },
        Ok(resp) => DesktopUpdateStatus {
            current_version: current,
            latest_version: None,
            has_update: false,
            release_url: DESKTOP_RELEASES_PAGE_URL.to_string(),
            release_notes: None,
            check_error: Some(format!("GitHub API HTTP {}", resp.status().as_u16())),
        },
        Err(e) => DesktopUpdateStatus {
            current_version: current,
            latest_version: None,
            has_update: false,
            release_url: DESKTOP_RELEASES_PAGE_URL.to_string(),
            release_notes: None,
            check_error: Some(format!("Update check failed: {}", e)),
        },
    }
}

pub async fn upgrade_pi_cli(
    app: AppHandle,
    target: Option<String>,
    cwd: Option<String>,
) -> Result<PiUpgradeResult, String> {
    let _guard = UpgradeLockGuard::try_acquire()?;

    let normalized_target = match target
        .as_deref()
        .map(str::trim)
        .unwrap_or("self")
        .to_ascii_lowercase()
        .as_str()
    {
        "all" => "all",
        "models" => "models",
        _ => "self",
    };

    let install_before = tokio::task::spawn_blocking(detect_pi_installation)
        .await
        .map_err(|e| format!("Failed detecting Pi CLI: {}", e))??;

    let args: Vec<&str> = match normalized_target {
        "all" => vec!["update", "--all"],
        "models" => vec!["update", "--models"],
        _ => vec!["update", "--self"],
    };

    let binary_path = install_before.binary_path.clone();
    let before_version = install_before.version.clone();

    let collected: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let push_line =
        |stream: &str, raw_line: String, app: &AppHandle, buf: &Arc<Mutex<Vec<String>>>| {
            let clean = strip_ansi(&raw_line).trim_end_matches('\r').to_string();
            if let Ok(mut guard) = buf.lock() {
                if guard.len() < 2000 {
                    guard.push(clean.clone());
                }
            }
            let _ = app.emit(
                "pi://upgrade-log",
                PiUpgradeLogEvent {
                    stream: stream.to_string(),
                    line: clean,
                },
            );
        };

    push_line(
        "system",
        format!("$ {} {}", binary_path, args.join(" ")),
        &app,
        &collected,
    );

    let mut cmd = tokio::process::Command::new(&binary_path);
    cmd.args(&args)
        .env("PATH", build_path_for_binary(Path::new(&binary_path)))
        .env("NO_COLOR", "1")
        .env("FORCE_COLOR", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    if let Some(dir) = cwd.as_deref().filter(|d| !d.trim().is_empty()) {
        if Path::new(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning `pi {}`: {}", args.join(" "), e))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let app_out = app.clone();
    let buf_out = collected.clone();
    let out_task = tokio::spawn(async move {
        if let Some(s) = stdout {
            let mut lines = BufReader::new(s).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let clean = strip_ansi(&line).trim_end_matches('\r').to_string();
                if let Ok(mut guard) = buf_out.lock() {
                    if guard.len() < 2000 {
                        guard.push(clean.clone());
                    }
                }
                let _ = app_out.emit(
                    "pi://upgrade-log",
                    PiUpgradeLogEvent {
                        stream: "stdout".to_string(),
                        line: clean,
                    },
                );
            }
        }
    });

    let app_err = app.clone();
    let buf_err = collected.clone();
    let err_task = tokio::spawn(async move {
        if let Some(s) = stderr {
            let mut lines = BufReader::new(s).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let clean = strip_ansi(&line).trim_end_matches('\r').to_string();
                if let Ok(mut guard) = buf_err.lock() {
                    if guard.len() < 2000 {
                        guard.push(clean.clone());
                    }
                }
                let _ = app_err.emit(
                    "pi://upgrade-log",
                    PiUpgradeLogEvent {
                        stream: "stderr".to_string(),
                        line: clean,
                    },
                );
            }
        }
    });

    let status = match tokio::time::timeout(Duration::from_secs(300), child.wait()).await {
        Ok(res) => res.map_err(|e| format!("Failed waiting for `pi update`: {}", e))?,
        Err(_) => {
            let _ = child.kill().await;
            let _ = out_task.await;
            let _ = err_task.await;
            return Err("`pi update` timed out after 5 minutes".to_string());
        }
    };

    let _ = out_task.await;
    let _ = err_task.await;

    let installation_after = tokio::task::spawn_blocking(detect_pi_installation)
        .await
        .ok()
        .and_then(|r| r.ok());
    let after_version = installation_after
        .as_ref()
        .and_then(|inst| inst.version.clone());
    let changed = before_version != after_version;

    let output = collected
        .lock()
        .map(|lines| lines.join("\n"))
        .unwrap_or_default();

    Ok(PiUpgradeResult {
        success: status.success(),
        target: normalized_target.to_string(),
        exit_code: status.code(),
        before_version,
        after_version,
        changed,
        output,
        installation: installation_after,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expand_tilde_works() {
        let p = expand_tilde("~/test-dir");
        assert!(!p.to_string_lossy().starts_with("~/"));
        assert!(p.to_string_lossy().ends_with("test-dir"));
    }

    #[test]
    fn enriched_path_is_non_empty() {
        let path = build_enriched_path();
        assert!(!path.is_empty());
    }

    #[test]
    fn compare_semver_orders_versions_and_prereleases_cleanly() {
        assert_eq!(compare_semver("1.7.0", "1.9.0"), Some(Ordering::Less));
        assert_eq!(compare_semver("1.10.0", "1.9.0"), Some(Ordering::Greater));
        assert_eq!(compare_semver("v1.9.0", "1.9.0"), Some(Ordering::Equal));
        assert_eq!(
            compare_semver("1.9.0-beta.1", "1.9.0"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_semver("1.9.0-beta.2", "1.9.0-beta.10"),
            Some(Ordering::Less)
        );
        assert_eq!(compare_semver("not-a-ver", "1.9.0"), None);
    }

    #[test]
    fn strip_ansi_removes_escape_codes() {
        assert_eq!(
            strip_ansi("\x1b[32mUpdated pi from 1.7.0 to 1.9.0\x1b[39m"),
            "Updated pi from 1.7.0 to 1.9.0"
        );
    }

    #[test]
    fn path_with_binary_parent_first_prepends_sibling_dir() {
        let path = build_path_for_binary(Path::new("/custom/node/bin/pi"));
        assert_eq!(
            env::split_paths(&path).next(),
            Some(PathBuf::from("/custom/node/bin"))
        );
    }

    #[test]
    fn parse_github_release_status_detects_newer_desktop_versions() {
        let payload = serde_json::json!({
            "tag_name": "v1.10.0",
            "html_url": "https://github.com/TseringYuu/pi-desktop/releases/tag/v1.10.0",
            "body": "Release highlights"
        });
        let status = parse_github_release_status("1.9.1", &payload);
        assert!(status.has_update);
        assert_eq!(status.latest_version.as_deref(), Some("1.10.0"));
        assert_eq!(
            status.release_url,
            "https://github.com/TseringYuu/pi-desktop/releases/tag/v1.10.0"
        );

        let same = parse_github_release_status("1.10.0", &payload);
        assert!(!same.has_update);
    }
}
