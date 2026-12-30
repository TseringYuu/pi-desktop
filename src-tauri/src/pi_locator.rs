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

pub const PI_COMPAT_VERSION: &str = "1.12.0";
const PI_PACKAGE_NAME: &str = "@earendil-works/pi-coding-agent";
const PI_LATEST_VERSION_URL: &str = "https://pi.dev/api/latest-version";
const PI_NPM_FALLBACK_URLS: &[&str] = &[
    "https://registry.npmjs.org/@earendil-works/pi-coding-agent/latest",
    "https://registry.npmmirror.com/@earendil-works/pi-coding-agent/latest",
];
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiInstallResult {
    pub success: bool,
    pub exit_code: Option<i32>,
    pub version: Option<String>,
    pub binary_path: Option<String>,
    pub output: String,
    pub installation: Option<PiInstallation>,
    pub error: Option<String>,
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
    if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(raw)
}

/// Prevent background child processes from flashing console windows on Windows GUI builds.
pub fn configure_std_command(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Prevent background tokio child processes from flashing console windows on Windows GUI builds.
pub fn configure_tokio_command(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// Build an enriched PATH so GUI launches on macOS, Windows, and Linux still find node, nvm,
/// homebrew, npm/pnpm/volta/scoop shims, and Pi's official managed/standalone runtime dirs.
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

    let agent_bin = get_agent_dir().join("bin");
    if agent_bin.is_dir() {
        push_unique(&mut parts, agent_bin);
    }

    #[cfg(unix)]
    if let Ok(xdg_data) = env::var("XDG_DATA_HOME") {
        let trimmed = xdg_data.trim();
        if !trimmed.is_empty() {
            let standalone = expand_tilde(trimmed).join("pi-node/current/bin");
            if standalone.is_dir() {
                push_unique(&mut parts, standalone);
            }
        }
    }

    #[cfg(windows)]
    {
        if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
            let base = PathBuf::from(local_app_data.trim());
            for rel in ["pi-node\\current", "pnpm", "Volta\\bin", "Programs\\nodejs"] {
                let candidate = base.join(rel);
                if candidate.is_dir() {
                    push_unique(&mut parts, candidate);
                }
            }
        }
        if let Ok(app_data) = env::var("APPDATA") {
            let base = PathBuf::from(app_data.trim());
            for rel in ["npm", "fnm\\current"] {
                let candidate = base.join(rel);
                if candidate.is_dir() {
                    push_unique(&mut parts, candidate);
                }
            }
        }
        if let Ok(nvm_symlink) = env::var("NVM_SYMLINK") {
            let p = PathBuf::from(nvm_symlink.trim());
            if p.is_dir() {
                push_unique(&mut parts, p);
            }
        }
        if let Ok(program_files) = env::var("ProgramFiles") {
            let p = PathBuf::from(program_files.trim()).join("nodejs");
            if p.is_dir() {
                push_unique(&mut parts, p);
            }
        }
    }

    if let Some(home) = dirs::home_dir() {
        // Discover nvm node bin directories (newest first)
        #[cfg(unix)]
        {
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
        }

        #[cfg(unix)]
        let extra_home = [
            ".pi/agent/bin",
            ".local/share/pi-node/current/bin",
            ".volta/bin",
            ".asdf/shims",
            ".fnm/current/bin",
            ".bun/bin",
            ".local/bin",
            "Library/pnpm",
            ".npm-global/bin",
        ];
        #[cfg(windows)]
        let extra_home = [
            ".pi\\agent\\bin",
            ".volta\\bin",
            ".fnm\\current",
            ".bun\\bin",
            ".local\\bin",
            "scoop\\shims",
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
        format!("{}.exe", bin_name),
        format!("{}.cmd", bin_name),
        format!("{}.bat", bin_name),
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
    #[cfg(windows)]
    {
        let mut cmd = Command::new("where.exe");
        cmd.arg(bin_name);
        configure_std_command(&mut cmd);
        let output = cmd.output().ok()?;
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines().map(str::trim).filter(|l| !l.is_empty()) {
                let lower = line.to_ascii_lowercase();
                if lower.ends_with(".exe") || lower.ends_with(".cmd") || lower.ends_with(".bat") {
                    let p = PathBuf::from(line);
                    if p.is_file() {
                        return Some(p);
                    }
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
    // Prefer sibling node binary next to pi (exact same nvm / standalone version)
    if let Some(parent) = pi_bin.parent() {
        #[cfg(windows)]
        let sibling_names = ["node.exe", "node"];
        #[cfg(not(windows))]
        let sibling_names = ["node"];
        for name in sibling_names {
            let sibling = parent.join(name);
            if sibling.is_file() {
                return Some(sibling);
            }
        }
    }
    let enriched = build_enriched_path();
    find_in_path("node", &enriched).or_else(|| find_via_login_shell("node"))
}

fn is_pi_package_dir(dir: &Path) -> bool {
    let pkg_json = dir.join("package.json");
    if !pkg_json.is_file() {
        return false;
    }
    std::fs::read_to_string(&pkg_json)
        .map(|content| content.contains("pi-coding-agent"))
        .unwrap_or(false)
}

fn resolve_managed_package_dir(agent_root: &Path) -> Option<PathBuf> {
    let install_root = agent_root.join("install");
    let current_ver = std::fs::read_to_string(install_root.join("current-version")).ok()?;
    let ver = current_ver.trim();
    if ver.is_empty() || ver == "." || ver == ".." || ver.contains(['/', '\\']) {
        return None;
    }
    let candidate = install_root
        .join("releases")
        .join(ver)
        .join("node_modules")
        .join("@earendil-works")
        .join("pi-coding-agent");
    if is_pi_package_dir(&candidate) {
        Some(candidate)
    } else {
        None
    }
}

/// Remove Windows extended-length verbatim path prefixes (`\\?\C:\...` -> `C:\...`)
/// produced by `std::fs::canonicalize` so paths work cleanly with Node.js ESM `pathToFileURL`,
/// Explorer reveal, and clipboard APIs.
pub fn strip_windows_verbatim_prefix(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{}", rest));
        }
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path
}

pub fn resolve_pi_package_dir(pi_bin: &Path) -> Option<PathBuf> {
    // 1. Symlink / direct script inside package tree (Unix global npm / nvm / pnpm)
    if let Ok(real) = std::fs::canonicalize(pi_bin) {
        let mut cur = real.parent();
        while let Some(dir) = cur {
            if is_pi_package_dir(dir) {
                return Some(strip_windows_verbatim_prefix(dir.to_path_buf()));
            }
            cur = dir.parent();
        }
    }

    // 2. Pi official managed install layout (`<agent-dir>/bin/pi*` -> `<agent-dir>/install/releases/<ver>/...`)
    if let Some(agent_root) = pi_bin.parent().and_then(Path::parent) {
        if let Some(pkg) = resolve_managed_package_dir(agent_root) {
            return Some(strip_windows_verbatim_prefix(pkg));
        }
    }

    // 3. Windows / npm global shim layout (`%APPDATA%\npm\pi.cmd` -> `%APPDATA%\npm\node_modules\@earendil-works\pi-coding-agent`)
    if let Some(bin_dir) = pi_bin.parent() {
        let candidates = [
            bin_dir
                .join("node_modules")
                .join("@earendil-works")
                .join("pi-coding-agent"),
            bin_dir
                .join("..")
                .join("node_modules")
                .join("@earendil-works")
                .join("pi-coding-agent"),
            bin_dir
                .join("..")
                .join("lib")
                .join("node_modules")
                .join("@earendil-works")
                .join("pi-coding-agent"),
        ];
        for candidate in candidates {
            if is_pi_package_dir(&candidate) {
                let resolved = std::fs::canonicalize(&candidate).unwrap_or(candidate);
                return Some(strip_windows_verbatim_prefix(resolved));
            }
        }
    }

    // 4. Fallback to configured agent dir managed install
    resolve_managed_package_dir(&get_agent_dir()).map(strip_windows_verbatim_prefix)
}

/// Resolve the underlying JS entrypoint (`package.json` `bin.pi`, falling back to `pi-launcher.js`)
/// behind a Pi shim so Windows invokes `node.exe <cli.js>` directly without `cmd.exe` or
/// `pi-launcher.js`'s nested `spawnSync` child process (preventing extra memory overhead and
/// ensuring clean stdin EOF / process termination on Windows).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn resolve_pi_js_entrypoint(pi_bin: &Path) -> Option<PathBuf> {
    if let Some(pkg_dir) = resolve_pi_package_dir(pi_bin) {
        if let Ok(raw) = std::fs::read_to_string(pkg_dir.join("package.json")) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                let rel_bin = match json.get("bin") {
                    Some(serde_json::Value::String(s)) => Some(s.as_str()),
                    Some(serde_json::Value::Object(map)) => map.get("pi").and_then(|v| v.as_str()),
                    _ => None,
                };
                if let Some(rel) = rel_bin {
                    let candidate = pkg_dir.join(rel);
                    if candidate.is_file() {
                        return Some(strip_windows_verbatim_prefix(candidate));
                    }
                }
            }
        }
    }
    if let Some(parent) = pi_bin.parent() {
        let launcher = parent.join("pi-launcher.js");
        if launcher.is_file() {
            return Some(launcher);
        }
    }
    None
}

/// If `pi_bin` lives inside a Pi official managed install (`<agent-dir>/bin/pi*` with sibling
/// `<agent-dir>/install/current-version`), return `<agent-dir>/install` so direct `node.exe <cli.js>`
/// invocations preserve `PI_MANAGED_INSTALL_ROOT` identically to `pi-launcher.js`.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn resolve_managed_install_root(pi_bin: &Path) -> Option<PathBuf> {
    let agent_root = pi_bin.parent().and_then(Path::parent)?;
    let install_root = agent_root.join("install");
    if install_root.join("current-version").is_file() {
        Some(strip_windows_verbatim_prefix(install_root))
    } else {
        None
    }
}

/// Construct a `std::process::Command` for `pi` that avoids `cmd.exe` wrapper shells and
/// flashing console windows on Windows.
pub fn build_pi_std_command(binary_path: &Path) -> Command {
    #[cfg(windows)]
    {
        let is_script_shim = binary_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| matches!(e.to_ascii_lowercase().as_str(), "cmd" | "bat" | "ps1"))
            .unwrap_or(false);
        if is_script_shim {
            if let (Some(node_bin), Some(js_entry)) = (
                locate_node_binary(binary_path),
                resolve_pi_js_entrypoint(binary_path),
            ) {
                let mut cmd = Command::new(node_bin);
                cmd.arg(js_entry);
                if let Some(install_root) = resolve_managed_install_root(binary_path) {
                    cmd.env("PI_MANAGED_INSTALL_ROOT", install_root);
                }
                configure_std_command(&mut cmd);
                return cmd;
            }
        }
    }
    let mut cmd = Command::new(binary_path);
    configure_std_command(&mut cmd);
    cmd
}

/// Construct a `tokio::process::Command` for `pi` that avoids `cmd.exe` wrapper shells and
/// flashing console windows on Windows.
pub fn build_pi_tokio_command(binary_path: &Path) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let is_script_shim = binary_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| matches!(e.to_ascii_lowercase().as_str(), "cmd" | "bat" | "ps1"))
            .unwrap_or(false);
        if is_script_shim {
            if let (Some(node_bin), Some(js_entry)) = (
                locate_node_binary(binary_path),
                resolve_pi_js_entrypoint(binary_path),
            ) {
                let mut cmd = tokio::process::Command::new(node_bin);
                cmd.arg(js_entry);
                if let Some(install_root) = resolve_managed_install_root(binary_path) {
                    cmd.env("PI_MANAGED_INSTALL_ROOT", install_root);
                }
                configure_tokio_command(&mut cmd);
                return cmd;
            }
        }
    }
    let mut cmd = tokio::process::Command::new(binary_path);
    configure_tokio_command(&mut cmd);
    cmd
}

// Cache the version string only. Always resolve the executable afresh in Rust;
// a cached result can never select a binary or grant workspace trust.
#[derive(PartialEq, Eq, Clone)]
struct VersionKey(Vec<(PathBuf, u64, std::time::SystemTime)>);

fn version_key(binary: &Path) -> Option<VersionKey> {
    let mut paths = vec![binary.to_path_buf()];
    if let Some(package) = resolve_pi_package_dir(binary) {
        paths.push(package.join("package.json"));
    }
    paths.extend(resolve_pi_js_entrypoint(binary));
    paths.extend(locate_node_binary(binary));
    let mut stamps = Vec::new();
    for path in paths {
        let path = path.canonicalize().ok()?;
        let meta = path.metadata().ok()?;
        stamps.push((path, meta.len(), meta.modified().ok()?));
    }
    Some(VersionKey(stamps))
}

type VersionCache = Mutex<Option<(VersionKey, std::time::Instant, String)>>;
static VERSION_CACHE: VersionCache = Mutex::new(None);

fn cached_version(
    cache: &VersionCache,
    key: Option<VersionKey>,
    probe: impl FnOnce() -> Option<String>,
) -> Option<String> {
    let Some(key) = key else {
        return probe();
    };
    let mut slot = cache.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((prev, at, version)) = slot.as_ref() {
        if *prev == key && at.elapsed() < Duration::from_secs(60) {
            return Some(version.clone());
        }
    }
    let version = probe();
    *slot = version.clone().map(|v| (key, std::time::Instant::now(), v));
    version
}

pub fn detect_pi_installation() -> Result<PiInstallation, String> {
    let binary = locate_pi_binary()?;
    let version = cached_version(&VERSION_CACHE, version_key(&binary), || {
        let enriched_path = build_path_for_binary(&binary);
        let mut cmd = build_pi_std_command(&binary);
        cmd.arg("--version")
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
            })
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

fn format_reqwest_error(err: &reqwest::Error) -> String {
    use std::error::Error as StdError;
    let mut parts = vec![err.to_string()];
    let mut current = err.source();
    while let Some(src) = current {
        let msg = src.to_string();
        if !msg.is_empty() && parts.last().map(String::as_str) != Some(msg.as_str()) {
            parts.push(msg);
        }
        current = src.source();
    }
    parts.join(": ")
}

async fn send_get_with_retry(
    client: &reqwest::Client,
    url: &str,
    headers: &[(&str, &str)],
) -> Result<reqwest::Response, reqwest::Error> {
    let mut attempt = 0u8;
    loop {
        let mut req = client.get(url);
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        match req.send().await {
            Ok(resp) => return Ok(resp),
            Err(err) if attempt == 0 => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(350)).await;
                let _ = err;
            }
            Err(err) => return Err(err),
        }
    }
}

fn parse_npm_registry_latest_version(body: &serde_json::Value) -> Option<String> {
    if let Some(name) = body.get("name").and_then(|v| v.as_str()) {
        if name.trim() != PI_PACKAGE_NAME {
            return None;
        }
    }
    let version = body
        .get("version")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?;
    parse_semver(version)?;
    Some(version.to_string())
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
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {}", e))?;

    let ua = format!(
        "pi-desktop/{} (pi/{})",
        env!("CARGO_PKG_VERSION"),
        current.as_deref().unwrap_or("unknown")
    );

    let (mut latest_version, release_note, mut check_error) = match send_get_with_retry(
        &client,
        PI_LATEST_VERSION_URL,
        &[
            ("Accept", "application/json"),
            ("Cache-Control", "no-cache"),
            ("Pragma", "no-cache"),
            ("User-Agent", ua.as_str()),
        ],
    )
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
        Err(e) => (
            None,
            None,
            Some(format!(
                "Version check failed: {}",
                format_reqwest_error(&e)
            )),
        ),
    };

    // Fallback to official npm registry & public npmmirror when pi.dev (Cloudflare) is unreachable
    if latest_version.is_none() {
        for fallback_url in PI_NPM_FALLBACK_URLS {
            if let Ok(resp) = client
                .get(*fallback_url)
                .header("Accept", "application/json")
                .header("Cache-Control", "no-cache")
                .header("User-Agent", ua.as_str())
                .send()
                .await
            {
                if resp.status().is_success() {
                    if let Ok(data) = resp.json::<serde_json::Value>().await {
                        if let Some(ver) = parse_npm_registry_latest_version(&data) {
                            latest_version = Some(ver);
                            check_error = None;
                            break;
                        }
                    }
                }
            }
        }
    }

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
    match send_get_with_retry(
        &client,
        DESKTOP_LATEST_RELEASE_URL,
        &[
            ("Accept", "application/vnd.github+json"),
            ("User-Agent", ua.as_str()),
        ],
    )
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
            check_error: Some(format!("Update check failed: {}", format_reqwest_error(&e))),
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

    let mut cmd = build_pi_tokio_command(Path::new(&binary_path));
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

/// Checks whether a `node --version` string (e.g. `v22.19.0`, `24.13.0`) meets Pi CLI's
/// minimum Node.js requirement (`>= 22.19.0`).
pub fn node_version_meets_minimum(raw: &str) -> bool {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let core = cleaned.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.');
    let major: u64 = match parts.next().and_then(|s| s.parse().ok()) {
        Some(v) => v,
        None => return false,
    };
    let minor: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    major > 22 || (major == 22 && minor >= 19)
}

fn standalone_pi_node_bin_dir() -> Option<PathBuf> {
    #[cfg(unix)]
    {
        if let Ok(xdg_data) = env::var("XDG_DATA_HOME") {
            let trimmed = xdg_data.trim();
            if !trimmed.is_empty() {
                return Some(expand_tilde(trimmed).join("pi-node/current/bin"));
            }
        }
        dirs::home_dir().map(|h| h.join(".local/share/pi-node/current/bin"))
    }
    #[cfg(windows)]
    {
        if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
            let trimmed = local_app_data.trim();
            if !trimmed.is_empty() {
                return Some(PathBuf::from(trimmed).join("pi-node").join("current"));
            }
        }
        dirs::data_local_dir().map(|d| d.join("pi-node").join("current"))
    }
}

fn prepend_to_path(dir: &Path, path_env: &str) -> String {
    let mut parts: Vec<PathBuf> = vec![dir.to_path_buf()];
    for seg in env::split_paths(path_env) {
        if !seg.as_os_str().is_empty() && seg != dir {
            parts.push(seg);
        }
    }
    env::join_paths(&parts)
        .map(|os| os.to_string_lossy().to_string())
        .unwrap_or_else(|_| path_env.to_string())
}

fn has_compatible_node_and_npm(path_env: &str) -> bool {
    let Some(node_bin) = find_in_path("node", path_env) else {
        return false;
    };
    if find_in_path("npm", path_env).is_none() {
        return false;
    }
    let mut cmd = Command::new(&node_bin);
    cmd.arg("--version").env("PATH", path_env);
    configure_std_command(&mut cmd);
    let out = match cmd.output() {
        Ok(o) if o.status.success() => o,
        _ => return false,
    };
    let ver = String::from_utf8_lossy(&out.stdout);
    node_version_meets_minimum(&ver)
}

#[cfg(unix)]
extern "C" {
    fn setsid() -> i32;
}

/// Stream a child command's stdout/stderr into `pi://install-log` with ANSI stripping and timeout.
async fn run_streaming_install_cmd(
    mut cmd: tokio::process::Command,
    app: &AppHandle,
    collected: &Arc<Mutex<Vec<String>>>,
    timeout_secs: u64,
) -> Result<std::process::ExitStatus, String> {
    configure_tokio_command(&mut cmd);

    #[cfg(unix)]
    {
        // Detach child into its own session so `/dev/tty` is unavailable and Pi's official
        // installer runs in its built-in non-interactive mode without blocking on prompts.
        unsafe {
            cmd.pre_exec(|| {
                setsid();
                Ok(())
            });
        }
    }

    let mut child = cmd
        .env("NO_COLOR", "1")
        .env("FORCE_COLOR", "0")
        .env("CI", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("Failed spawning installer command: {}", e))?;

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
                    "pi://install-log",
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
                    "pi://install-log",
                    PiUpgradeLogEvent {
                        stream: "stderr".to_string(),
                        line: clean,
                    },
                );
            }
        }
    });

    let status = match tokio::time::timeout(Duration::from_secs(timeout_secs), child.wait()).await {
        Ok(res) => res.map_err(|e| format!("Failed waiting for installer: {}", e))?,
        Err(_) => {
            let _ = child.kill().await;
            let _ = out_task.await;
            let _ = err_task.await;
            return Err("Pi CLI installation timed out after 5 minutes".to_string());
        }
    };

    let _ = out_task.await;
    let _ = err_task.await;
    Ok(status)
}

#[cfg(unix)]
const STANDALONE_NODE_BOOTSTRAP_SH: &str = r#"
set -eu
case "$(uname -s)" in
  Darwin) node_platform="darwin" ;;
  Linux)  node_platform="linux" ;;
  *) echo "Unsupported OS for automatic Node.js install: $(uname -s)" >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64|aarch64) node_arch="arm64" ;;
  x86_64|amd64)  node_arch="x64" ;;
  *) echo "Unsupported CPU architecture for automatic Node.js install: $(uname -m)" >&2; exit 1 ;;
esac
node_dist_base="https://nodejs.org/dist/latest-v22.x"
if [ -n "${XDG_DATA_HOME:-}" ]; then
  node_base_dir="$XDG_DATA_HOME/pi-node"
else
  node_base_dir="$HOME/.local/share/pi-node"
fi
node_tmp_dir="${TMPDIR:-/tmp}/pi-desktop-node.$$"
rm -rf "$node_tmp_dir"
mkdir -p "$node_tmp_dir" "$node_base_dir"
trap 'rm -rf "$node_tmp_dir"' EXIT

echo "Resolving official Node.js v22 LTS for ${node_platform}-${node_arch}..."
curl -fsSL "$node_dist_base/SHASUMS256.txt" -o "$node_tmp_dir/SHASUMS256.txt"
node_file=$(awk -v suffix="-${node_platform}-${node_arch}.tar.gz" '
  index($2, "node-v") == 1 && length($2) >= length(suffix) && substr($2, length($2) - length(suffix) + 1) == suffix { print $2; exit }
' "$node_tmp_dir/SHASUMS256.txt")
if [ -z "$node_file" ]; then
  echo "Could not find Node.js binary for ${node_platform}-${node_arch}." >&2
  exit 1
fi

echo "Downloading ${node_file}..."
curl -fsSL "$node_dist_base/$node_file" -o "$node_tmp_dir/$node_file"

awk -v file="$node_file" '$2 == file { print }' "$node_tmp_dir/SHASUMS256.txt" > "$node_tmp_dir/SHASUMS256.selected"
if command -v shasum >/dev/null 2>&1; then
  echo "Verifying SHA-256 checksum..."
  (cd "$node_tmp_dir" && shasum -a 256 -c SHASUMS256.selected)
elif command -v sha256sum >/dev/null 2>&1; then
  echo "Verifying SHA-256 checksum..."
  (cd "$node_tmp_dir" && sha256sum -c SHASUMS256.selected)
fi

node_dir="$node_base_dir/${node_file%.tar.gz}"
rm -rf "$node_dir"
echo "Extracting Node.js into ${node_dir}..."
tar -xzf "$node_tmp_dir/$node_file" -C "$node_base_dir"
rm -f "$node_base_dir/current"
ln -s "$node_dir" "$node_base_dir/current"
echo "Standalone Node.js ready at ${node_base_dir}/current/bin"
"#;

#[cfg(windows)]
const STANDALONE_NODE_BOOTSTRAP_PS1: &str = r#"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.ServicePointManager]::SecurityProtocol
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
$distBase = 'https://nodejs.org/dist/latest-v22.x'
$baseDir = Join-Path $env:LOCALAPPDATA 'pi-node'
$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("pi-desktop-node-" + $PID)
Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path $tmpDir, $baseDir | Out-Null
try {
  Write-Output "Resolving official Node.js v22 LTS for win-$arch..."
  $shasumsPath = Join-Path $tmpDir 'SHASUMS256.txt'
  Invoke-WebRequest -UseBasicParsing -Uri "$distBase/SHASUMS256.txt" -OutFile $shasumsPath
  $line = Get-Content $shasumsPath | Where-Object { $_ -match "\s+(node-v.+-win-$arch\.zip)$" } | Select-Object -First 1
  if (-not $line) { throw "Could not find Node.js binary for win-$arch." }
  $parts = ($line.Trim() -split '\s+')
  $expectedHash = $parts[0].ToLowerInvariant()
  $nodeFile = $parts[1]
  $zipPath = Join-Path $tmpDir $nodeFile
  Write-Output "Downloading $nodeFile..."
  Invoke-WebRequest -UseBasicParsing -Uri "$distBase/$nodeFile" -OutFile $zipPath
  Write-Output "Verifying SHA-256 checksum..."
  $actualHash = (Get-FileHash -Algorithm SHA256 -Path $zipPath).Hash.ToLowerInvariant()
  if ($actualHash -ne $expectedHash) { throw "SHA-256 mismatch for $nodeFile" }
  Write-Output "Extracting Node.js into $baseDir..."
  Expand-Archive -Path $zipPath -DestinationPath $tmpDir -Force
  $extractedDir = Join-Path $tmpDir ($nodeFile -replace '\.zip$', '')
  $currentDir = Join-Path $baseDir 'current'
  if (Test-Path $currentDir) { Remove-Item $currentDir -Recurse -Force }
  Move-Item -Path $extractedDir -Destination $currentDir -Force
  Write-Output "Standalone Node.js ready at $currentDir"
} finally {
  Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
}
"#;

#[cfg(windows)]
const RUN_PI_INSTALL_PS1: &str = r#"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.ServicePointManager]::SecurityProtocol
$tmpScript = Join-Path ([System.IO.Path]::GetTempPath()) ("pi-install-" + $PID + ".ps1")
try {
  Invoke-WebRequest -UseBasicParsing -Uri 'https://pi.dev/install.ps1' -OutFile $tmpScript
  & $tmpScript
} finally {
  Remove-Item $tmpScript -Force -ErrorAction SilentlyContinue
}
"#;

/// Automatically installs the official Pi CLI (`https://pi.dev/install.sh` / `install.ps1`)
/// when missing on the user's machine. If Node.js >= 22.19.0 is not yet present, first downloads
/// the official SHA-256-verified Node.js v22 LTS binary into Pi's standard standalone location
/// (`~/.local/share/pi-node/current` on Unix, `%LOCALAPPDATA%\pi-node\current` on Windows; zero admin).
pub async fn install_pi_cli(app: AppHandle) -> Result<PiInstallResult, String> {
    let _guard = UpgradeLockGuard::try_acquire()?;

    // Respect explicit PI_BIN overrides rather than silently installing alongside a broken override
    if let Ok(explicit) = env::var("PI_BIN") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() && !expand_tilde(trimmed).is_file() {
            return Err(format!("PI_BIN points to a missing file: {}", trimmed));
        }
    }

    if let Ok(existing) = tokio::task::spawn_blocking(detect_pi_installation)
        .await
        .map_err(|e| format!("Failed checking existing Pi CLI: {}", e))?
    {
        return Ok(PiInstallResult {
            success: true,
            exit_code: Some(0),
            version: existing.version.clone(),
            binary_path: Some(existing.binary_path.clone()),
            output: format!("Pi CLI already installed at {}", existing.binary_path),
            installation: Some(existing),
            error: None,
        });
    }

    let collected: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let push_system = |msg: String| {
        if let Ok(mut guard) = collected.lock() {
            if guard.len() < 2000 {
                guard.push(msg.clone());
            }
        }
        let _ = app.emit(
            "pi://install-log",
            PiUpgradeLogEvent {
                stream: "system".to_string(),
                line: msg,
            },
        );
    };

    #[cfg(unix)]
    {
        let mut path_env = build_enriched_path();

        // If a standalone Pi Node.js runtime already exists (e.g. from a prior run on a machine
        // whose system PATH has an older Node < 22.19), prefer it when checking compatibility.
        if let Some(standalone_bin) = standalone_pi_node_bin_dir().filter(|p| p.is_dir()) {
            let candidate_path = prepend_to_path(&standalone_bin, &path_env);
            let check_path = candidate_path.clone();
            let standalone_ok =
                tokio::task::spawn_blocking(move || has_compatible_node_and_npm(&check_path))
                    .await
                    .unwrap_or(false);
            if standalone_ok {
                path_env = candidate_path;
            }
        }

        let check_path = path_env.clone();
        let has_node =
            tokio::task::spawn_blocking(move || has_compatible_node_and_npm(&check_path))
                .await
                .unwrap_or(false);

        if !has_node {
            push_system(
                "Node.js >= 22.19.0 not found — installing official standalone Node.js v22 LTS..."
                    .to_string(),
            );
            let mut node_cmd = tokio::process::Command::new("/bin/sh");
            node_cmd
                .args(["-c", STANDALONE_NODE_BOOTSTRAP_SH])
                .env("PATH", &path_env);

            let node_status = run_streaming_install_cmd(node_cmd, &app, &collected, 300).await?;
            if !node_status.success() {
                let output = collected.lock().map(|l| l.join("\n")).unwrap_or_default();
                return Ok(PiInstallResult {
                    success: false,
                    exit_code: node_status.code(),
                    version: None,
                    binary_path: None,
                    output,
                    installation: None,
                    error: Some(format!(
                        "Failed installing Node.js runtime (exit code {:?})",
                        node_status.code()
                    )),
                });
            }
            path_env = build_enriched_path();
            if let Some(standalone_bin) = standalone_pi_node_bin_dir().filter(|p| p.is_dir()) {
                path_env = prepend_to_path(&standalone_bin, &path_env);
            }
        }

        push_system("$ curl -fsSL https://pi.dev/install.sh | sh".to_string());
        // Download the official installer script to a temporary file under `set -eu` before
        // executing so network/HTTP failures never get masked by POSIX `curl | sh` exit codes.
        const RUN_PI_INSTALL_SH: &str = r#"
set -eu
tmp_script="${TMPDIR:-/tmp}/pi-install.$$.sh"
trap 'rm -f "$tmp_script"' EXIT
curl -fsSL https://pi.dev/install.sh -o "$tmp_script"
sh "$tmp_script"
"#;
        let mut pi_cmd = tokio::process::Command::new("/bin/sh");
        pi_cmd
            .args(["-c", RUN_PI_INSTALL_SH])
            .env("PATH", &path_env);

        let status = run_streaming_install_cmd(pi_cmd, &app, &collected, 300).await?;
        let installation = tokio::task::spawn_blocking(detect_pi_installation)
            .await
            .ok()
            .and_then(|r| r.ok());
        let output = collected.lock().map(|l| l.join("\n")).unwrap_or_default();

        if status.success() {
            if let Some(inst) = installation {
                return Ok(PiInstallResult {
                    success: true,
                    exit_code: status.code(),
                    version: inst.version.clone(),
                    binary_path: Some(inst.binary_path.clone()),
                    output,
                    installation: Some(inst),
                    error: None,
                });
            }
            return Ok(PiInstallResult {
                success: false,
                exit_code: status.code(),
                version: None,
                binary_path: None,
                output,
                installation: None,
                error: Some(
                    "Installer finished, but the `pi` binary could not be located on PATH."
                        .to_string(),
                ),
            });
        }

        Ok(PiInstallResult {
            success: false,
            exit_code: status.code(),
            version: installation.as_ref().and_then(|i| i.version.clone()),
            binary_path: installation.as_ref().map(|i| i.binary_path.clone()),
            output,
            installation,
            error: Some(format!(
                "Official Pi installer exited with status {:?}",
                status.code()
            )),
        })
    }

    #[cfg(windows)]
    {
        let mut path_env = build_enriched_path();

        if let Some(standalone_bin) = standalone_pi_node_bin_dir().filter(|p| p.is_dir()) {
            let candidate_path = prepend_to_path(&standalone_bin, &path_env);
            let check_path = candidate_path.clone();
            let standalone_ok =
                tokio::task::spawn_blocking(move || has_compatible_node_and_npm(&check_path))
                    .await
                    .unwrap_or(false);
            if standalone_ok {
                path_env = candidate_path;
            }
        }

        let check_path = path_env.clone();
        let has_node =
            tokio::task::spawn_blocking(move || has_compatible_node_and_npm(&check_path))
                .await
                .unwrap_or(false);

        if !has_node {
            push_system(
                "Node.js >= 22.19.0 not found — installing official standalone Node.js v22 LTS..."
                    .to_string(),
            );
            let mut node_cmd = tokio::process::Command::new("powershell");
            node_cmd
                .args([
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-Command",
                    STANDALONE_NODE_BOOTSTRAP_PS1,
                ])
                .env("PATH", &path_env);

            let node_status = run_streaming_install_cmd(node_cmd, &app, &collected, 300).await?;
            if !node_status.success() {
                let output = collected.lock().map(|l| l.join("\n")).unwrap_or_default();
                return Ok(PiInstallResult {
                    success: false,
                    exit_code: node_status.code(),
                    version: None,
                    binary_path: None,
                    output,
                    installation: None,
                    error: Some(format!(
                        "Failed installing Node.js runtime (exit code {:?})",
                        node_status.code()
                    )),
                });
            }
            path_env = build_enriched_path();
            if let Some(standalone_bin) = standalone_pi_node_bin_dir().filter(|p| p.is_dir()) {
                path_env = prepend_to_path(&standalone_bin, &path_env);
            }
        }

        push_system(r#"powershell -c "irm https://pi.dev/install.ps1 | iex""#.to_string());
        let mut pi_cmd = tokio::process::Command::new("powershell");
        pi_cmd
            .args([
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                RUN_PI_INSTALL_PS1,
            ])
            .env("PATH", &path_env);

        let status = run_streaming_install_cmd(pi_cmd, &app, &collected, 300).await?;
        let installation = tokio::task::spawn_blocking(detect_pi_installation)
            .await
            .ok()
            .and_then(|r| r.ok());
        let output = collected.lock().map(|l| l.join("\n")).unwrap_or_default();

        if status.success() {
            if let Some(inst) = installation {
                return Ok(PiInstallResult {
                    success: true,
                    exit_code: status.code(),
                    version: inst.version.clone(),
                    binary_path: Some(inst.binary_path.clone()),
                    output,
                    installation: Some(inst),
                    error: None,
                });
            }
            return Ok(PiInstallResult {
                success: false,
                exit_code: status.code(),
                version: None,
                binary_path: None,
                output,
                installation: None,
                error: Some(
                    "Installer finished, but the `pi` binary could not be located on PATH."
                        .to_string(),
                ),
            });
        }

        Ok(PiInstallResult {
            success: false,
            exit_code: status.code(),
            version: installation.as_ref().and_then(|i| i.version.clone()),
            binary_path: installation.as_ref().map(|i| i.binary_path.clone()),
            output,
            installation,
            error: Some(format!(
                "Official Pi installer exited with status {:?}",
                status.code()
            )),
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn reuses_only_successful_probes_of_unchanged_installations() {
        let cache = Mutex::new(None);
        let key = |n| {
            Some(VersionKey(vec![(
                PathBuf::from("pi"),
                n,
                std::time::UNIX_EPOCH,
            )]))
        };
        assert_eq!(cached_version(&cache, key(1), || None), None);
        assert_eq!(
            cached_version(&cache, key(1), || Some("a".into())).as_deref(),
            Some("a")
        );
        assert_eq!(
            cached_version(&cache, key(1), || panic!("duplicate probe")).as_deref(),
            Some("a")
        );
        assert_eq!(
            cached_version(&cache, key(2), || Some("b".into())).as_deref(),
            Some("b")
        );
        assert_eq!(cached_version(&cache, None, || None), None);
    }

    use super::*;

    #[test]
    fn expand_tilde_works() {
        let p = expand_tilde("~/test-dir");
        assert!(!p.to_string_lossy().starts_with("~/"));
        assert!(p.to_string_lossy().ends_with("test-dir"));

        let win_p = expand_tilde(r"~\test-dir");
        assert!(!win_p.to_string_lossy().starts_with("~\\"));
        assert!(win_p.to_string_lossy().ends_with("test-dir"));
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

    #[test]
    fn node_version_meets_minimum_enforces_22_19() {
        assert!(node_version_meets_minimum("v22.19.0"));
        assert!(node_version_meets_minimum("v22.20.1"));
        assert!(node_version_meets_minimum("v24.13.0"));
        assert!(node_version_meets_minimum("23.0.0-nightly.1"));
        assert!(!node_version_meets_minimum("v22.18.9"));
        assert!(!node_version_meets_minimum("v20.18.0"));
        assert!(!node_version_meets_minimum("not-a-version"));
    }

    #[test]
    fn resolves_managed_and_windows_shim_package_layouts() {
        let base = std::env::temp_dir().join(format!("pi-locator-test-{}", uuid::Uuid::new_v4()));
        let managed_bin = base.join("managed").join("bin");
        let managed_pkg = base
            .join("managed")
            .join("install")
            .join("releases")
            .join("1.10.0")
            .join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent");
        std::fs::create_dir_all(&managed_bin).unwrap();
        std::fs::create_dir_all(managed_pkg.join("dist")).unwrap();
        std::fs::write(
            base.join("managed").join("install").join("current-version"),
            "1.10.0\n",
        )
        .unwrap();
        std::fs::write(
            managed_pkg.join("package.json"),
            r#"{"name":"@earendil-works/pi-coding-agent","bin":{"pi":"dist/cli.js"}}"#,
        )
        .unwrap();
        std::fs::write(managed_pkg.join("dist").join("cli.js"), "// cli").unwrap();
        let managed_cmd = managed_bin.join("pi.cmd");
        let managed_launcher = managed_bin.join("pi-launcher.js");
        std::fs::write(&managed_cmd, "@echo off").unwrap();
        std::fs::write(&managed_launcher, "// launcher").unwrap();

        assert_eq!(
            resolve_pi_package_dir(&managed_cmd),
            Some(managed_pkg.clone())
        );
        // Direct package CLI entrypoint is preferred over pi-launcher.js to avoid nested spawnSync node processes
        assert_eq!(
            resolve_pi_js_entrypoint(&managed_cmd),
            Some(managed_pkg.join("dist").join("cli.js"))
        );
        assert_eq!(
            resolve_managed_install_root(&managed_cmd),
            Some(base.join("managed").join("install"))
        );

        // Falls back to pi-launcher.js when direct cli.js is missing
        std::fs::remove_file(managed_pkg.join("dist").join("cli.js")).unwrap();
        assert_eq!(
            resolve_pi_js_entrypoint(&managed_cmd),
            Some(managed_launcher)
        );

        // Windows npm global shim layout (%APPDATA%\npm\pi.cmd + sibling node_modules)
        let npm_dir = base.join("npm-global");
        let npm_pkg = npm_dir
            .join("node_modules")
            .join("@earendil-works")
            .join("pi-coding-agent");
        std::fs::create_dir_all(npm_pkg.join("dist")).unwrap();
        std::fs::write(
            npm_pkg.join("package.json"),
            r#"{"name":"@earendil-works/pi-coding-agent","bin":{"pi":"dist/cli.js"}}"#,
        )
        .unwrap();
        let npm_cli = npm_pkg.join("dist").join("cli.js");
        std::fs::write(&npm_cli, "// cli").unwrap();
        let npm_cmd = npm_dir.join("pi.cmd");
        std::fs::write(&npm_cmd, "@echo off").unwrap();

        let resolved_pkg = resolve_pi_package_dir(&npm_cmd).unwrap();
        assert_eq!(
            std::fs::canonicalize(&resolved_pkg).unwrap(),
            std::fs::canonicalize(&npm_pkg).unwrap()
        );
        let resolved_entry = resolve_pi_js_entrypoint(&npm_cmd).unwrap();
        assert_eq!(
            std::fs::canonicalize(&resolved_entry).unwrap(),
            std::fs::canonicalize(&npm_cli).unwrap()
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn parses_npm_registry_fallback_metadata_strictly() {
        let ok_body = serde_json::json!({
            "name": "@earendil-works/pi-coding-agent",
            "version": "1.10.0"
        });
        assert_eq!(
            parse_npm_registry_latest_version(&ok_body).as_deref(),
            Some("1.10.0")
        );

        let wrong_pkg = serde_json::json!({
            "name": "unrelated-pkg",
            "version": "9.9.9"
        });
        assert_eq!(parse_npm_registry_latest_version(&wrong_pkg), None);

        let bad_ver = serde_json::json!({
            "name": "@earendil-works/pi-coding-agent",
            "version": "not-a-semver"
        });
        assert_eq!(parse_npm_registry_latest_version(&bad_ver), None);
    }
}
