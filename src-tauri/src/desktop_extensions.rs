use crate::pi_locator::get_agent_dir;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter};

pub const DESKTOP_SDK_VERSION: &str = "1.1.0";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ExtensionManifest {
    name: Option<String>,
    version: Option<String>,
    description: Option<String>,
    author: Option<String>,
    entry: Option<String>,
    style: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ExtensionRegistry {
    #[serde(default)]
    safe_mode: bool,
    #[serde(default)]
    disabled: BTreeSet<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopExtensionBundle {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: Option<String>,
    pub enabled: bool,
    pub entry_path: String,
    pub dir_path: String,
    pub code: String,
    pub css: Option<String>,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopExtensionsSnapshot {
    pub sdk_version: String,
    pub dir_path: String,
    pub sdk_doc_path: String,
    pub skill_path: String,
    pub safe_mode: bool,
    pub extensions: Vec<DesktopExtensionBundle>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SdkFsDirEntry {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified_at: i64,
    pub hidden: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SdkFsReadFileResult {
    pub rel_path: String,
    pub text: Option<String>,
    pub truncated: bool,
    pub is_binary: bool,
    pub size: u64,
    pub ext: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SdkFsDataUrlResult {
    pub rel_path: String,
    pub data_url: String,
    pub mime_type: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SdkFsStatResult {
    pub rel_path: String,
    pub exists: bool,
    pub is_dir: bool,
    pub is_file: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified_at: i64,
    pub ext: String,
    pub mime_type: String,
}

pub fn get_extensions_dir() -> PathBuf {
    get_agent_dir().join("desktop-extensions")
}

pub fn get_sdk_skill_dir() -> PathBuf {
    get_extensions_dir().join(".skill").join("pi-desktop-sdk")
}

pub fn get_sdk_skill_path() -> PathBuf {
    get_sdk_skill_dir().join("SKILL.md")
}

/// Safely removes the legacy auto-synced `~/.pi/agent/skills/pi-desktop-sdk` directory
/// (only if it contains solely our auto-generated SKILL.md) so terminal `pi` CLI stays 100% pure.
fn cleanup_legacy_global_sdk_skill_in(agent_dir: &Path) {
    let legacy_dir = agent_dir.join("skills").join("pi-desktop-sdk");
    let legacy_file = legacy_dir.join("SKILL.md");
    if !legacy_file.is_file() {
        return;
    }
    let Ok(content) = fs::read_to_string(&legacy_file) else {
        return;
    };
    if !content.starts_with("---\nname: pi-desktop-sdk\n")
        || !content.contains("# Pi Desktop Extension SDK")
    {
        return;
    }
    let Ok(entries) = fs::read_dir(&legacy_dir) else {
        return;
    };
    let names: Vec<String> = entries
        .flatten()
        .filter_map(|e| e.file_name().to_str().map(String::from))
        .collect();
    if names.len() == 1 && names[0] == "SKILL.md" {
        let _ = fs::remove_dir_all(&legacy_dir);
    }
}

fn is_valid_extension_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        && !id.starts_with('.')
}

fn read_registry(ext_dir: &Path) -> ExtensionRegistry {
    let path = ext_dir.join("registry.json");
    fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<ExtensionRegistry>(&s).ok())
        .unwrap_or_default()
}

fn write_registry(ext_dir: &Path, reg: &ExtensionRegistry) -> Result<(), String> {
    fs::create_dir_all(ext_dir)
        .map_err(|e| format!("Failed creating desktop-extensions dir: {}", e))?;
    let path = ext_dir.join("registry.json");
    let serialized = serde_json::to_string_pretty(reg)
        .map_err(|e| format!("Failed serializing extension registry: {}", e))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, format!("{}\n", serialized))
        .map_err(|e| format!("Failed writing extension registry: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed saving extension registry: {}", e))?;
    Ok(())
}

fn file_mtime_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn write_if_changed(path: &Path, content: &str) {
    if let Ok(existing) = fs::read_to_string(path) {
        if existing == content {
            return;
        }
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let _ = fs::write(path, content);
}

/// Auto-sync SDK reference docs (`~/.pi/agent/desktop-extensions/SDK.md`, `sdk.d.ts`)
/// and the desktop-scoped Pi Skill (`~/.pi/agent/desktop-extensions/.skill/pi-desktop-sdk/SKILL.md`),
/// which is injected ONLY into `pi desktop` RPC sessions via `--skill` (never polluting global
/// `~/.pi/agent/skills/` for terminal `pi` CLI users).
pub fn ensure_desktop_sdk_docs() {
    let agent_dir = get_agent_dir();
    let ext_dir = get_extensions_dir();
    let _ = fs::create_dir_all(&ext_dir);
    write_if_changed(&ext_dir.join("SDK.md"), SDK_DOC_MD);
    write_if_changed(&ext_dir.join("sdk.d.ts"), SDK_DTS);
    write_if_changed(&get_sdk_skill_path(), SKILL_MD);
    cleanup_legacy_global_sdk_skill_in(&agent_dir);
}

pub fn list_desktop_extensions_in(ext_dir: &Path) -> DesktopExtensionsSnapshot {
    let registry = read_registry(ext_dir);
    let mut extensions = Vec::new();

    if let Ok(entries) = fs::read_dir(ext_dir) {
        let mut sorted: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
        sorted.sort();

        for path in sorted {
            let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if file_name.starts_with('.')
                || file_name == "registry.json"
                || file_name == "SDK.md"
                || file_name == "sdk.d.ts"
            {
                continue;
            }

            if path.is_dir() {
                let id = file_name.to_string();
                if !is_valid_extension_id(&id) {
                    continue;
                }
                let manifest: ExtensionManifest = fs::read_to_string(path.join("manifest.json"))
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default();

                let entry_rel = manifest.entry.as_deref().unwrap_or("index.js");
                let candidate_entry = path.join(entry_rel);
                let entry_path = if candidate_entry.is_file() {
                    candidate_entry
                } else if path.join("index.mjs").is_file() {
                    path.join("index.mjs")
                } else {
                    continue;
                };

                let Ok(code) = fs::read_to_string(&entry_path) else {
                    continue;
                };

                let style_rel = manifest.style.as_deref().unwrap_or("style.css");
                let style_path = path.join(style_rel);
                let css = fs::read_to_string(&style_path).ok();

                let mut updated_at = file_mtime_ms(&entry_path);
                if style_path.is_file() {
                    updated_at = updated_at.max(file_mtime_ms(&style_path));
                }
                if path.join("manifest.json").is_file() {
                    updated_at = updated_at.max(file_mtime_ms(&path.join("manifest.json")));
                }

                extensions.push(DesktopExtensionBundle {
                    id: id.clone(),
                    name: manifest.name.unwrap_or_else(|| id.clone()),
                    version: manifest.version.unwrap_or_else(|| "1.0.0".to_string()),
                    description: manifest.description.unwrap_or_default(),
                    author: manifest.author,
                    enabled: !registry.disabled.contains(&id),
                    entry_path: entry_path.to_string_lossy().to_string(),
                    dir_path: path.to_string_lossy().to_string(),
                    code,
                    css,
                    updated_at,
                });
            } else if path.is_file() {
                let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
                if ext != "js" && ext != "mjs" {
                    continue;
                }
                let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                let id = stem.to_string();
                if !is_valid_extension_id(&id) {
                    continue;
                }
                let Ok(code) = fs::read_to_string(&path) else {
                    continue;
                };
                extensions.push(DesktopExtensionBundle {
                    id: id.clone(),
                    name: id.clone(),
                    version: "1.0.0".to_string(),
                    description: String::new(),
                    author: None,
                    enabled: !registry.disabled.contains(&id),
                    entry_path: path.to_string_lossy().to_string(),
                    dir_path: ext_dir.to_string_lossy().to_string(),
                    code,
                    css: None,
                    updated_at: file_mtime_ms(&path),
                });
            }
        }
    }

    DesktopExtensionsSnapshot {
        sdk_version: DESKTOP_SDK_VERSION.to_string(),
        dir_path: ext_dir.to_string_lossy().to_string(),
        sdk_doc_path: ext_dir.join("SDK.md").to_string_lossy().to_string(),
        skill_path: get_sdk_skill_path().to_string_lossy().to_string(),
        safe_mode: registry.safe_mode,
        extensions,
    }
}

pub fn list_desktop_extensions() -> DesktopExtensionsSnapshot {
    ensure_desktop_sdk_docs();
    list_desktop_extensions_in(&get_extensions_dir())
}

pub fn set_desktop_extension_enabled(
    id: &str,
    enabled: bool,
) -> Result<DesktopExtensionsSnapshot, String> {
    if !is_valid_extension_id(id) {
        return Err(format!("Invalid extension id: {}", id));
    }
    let ext_dir = get_extensions_dir();
    let mut reg = read_registry(&ext_dir);
    if enabled {
        reg.disabled.remove(id);
    } else {
        reg.disabled.insert(id.to_string());
    }
    write_registry(&ext_dir, &reg)?;
    Ok(list_desktop_extensions_in(&ext_dir))
}

pub fn set_desktop_extensions_safe_mode(
    safe_mode: bool,
) -> Result<DesktopExtensionsSnapshot, String> {
    let ext_dir = get_extensions_dir();
    let mut reg = read_registry(&ext_dir);
    reg.safe_mode = safe_mode;
    write_registry(&ext_dir, &reg)?;
    Ok(list_desktop_extensions_in(&ext_dir))
}

pub fn delete_desktop_extension(id: &str) -> Result<DesktopExtensionsSnapshot, String> {
    if !is_valid_extension_id(id) {
        return Err(format!("Invalid extension id: {}", id));
    }
    let ext_dir = get_extensions_dir();
    let dir_target = ext_dir.join(id);
    let js_target = ext_dir.join(format!("{}.js", id));
    let mjs_target = ext_dir.join(format!("{}.mjs", id));

    if dir_target.is_dir() {
        fs::remove_dir_all(&dir_target)
            .map_err(|e| format!("Failed deleting extension directory: {}", e))?;
    } else if js_target.is_file() {
        fs::remove_file(&js_target)
            .map_err(|e| format!("Failed deleting extension file: {}", e))?;
    } else if mjs_target.is_file() {
        fs::remove_file(&mjs_target)
            .map_err(|e| format!("Failed deleting extension file: {}", e))?;
    }

    let mut reg = read_registry(&ext_dir);
    reg.disabled.remove(id);
    write_registry(&ext_dir, &reg)?;
    Ok(list_desktop_extensions_in(&ext_dir))
}

/// Installs the optional example extension ("Centered Scroll-to-Bottom + Loading Border Ring")
/// demonstrating how Pi can safely reassemble and restyle Pi Desktop via the SDK.
pub fn install_sample_desktop_extension_in(
    ext_dir: &Path,
) -> Result<DesktopExtensionsSnapshot, String> {
    let sample_dir = ext_dir.join("centered-scroll-loader");
    fs::create_dir_all(&sample_dir)
        .map_err(|e| format!("Failed creating sample extension dir: {}", e))?;
    fs::write(sample_dir.join("manifest.json"), SAMPLE_MANIFEST)
        .map_err(|e| format!("Failed writing sample manifest: {}", e))?;
    fs::write(sample_dir.join("index.js"), SAMPLE_INDEX_JS)
        .map_err(|e| format!("Failed writing sample index.js: {}", e))?;

    let mut reg = read_registry(ext_dir);
    reg.disabled.remove("centered-scroll-loader");
    write_registry(ext_dir, &reg)?;
    Ok(list_desktop_extensions_in(ext_dir))
}

pub fn install_sample_desktop_extension() -> Result<DesktopExtensionsSnapshot, String> {
    ensure_desktop_sdk_docs();
    install_sample_desktop_extension_in(&get_extensions_dir())
}

fn normalize_rel_path(rel_path: Option<&str>) -> String {
    let mut cleaned = rel_path.unwrap_or("").trim().replace('\\', "/");
    while let Some(stripped) = cleaned.strip_prefix("./") {
        cleaned = stripped.to_string();
    }
    cleaned.trim_end_matches('/').to_string()
}

fn resolve_workspace_path(
    cwd: &str,
    rel_path: Option<&str>,
) -> Result<(PathBuf, PathBuf, String), String> {
    if cwd.trim().is_empty() {
        return Err("No active workspace selected".to_string());
    }
    let base = fs::canonicalize(cwd).map_err(|e| format!("Invalid workspace directory: {}", e))?;
    if !base.is_dir() {
        return Err("Workspace path is not a directory".to_string());
    }

    let normalized = normalize_rel_path(rel_path);
    if !normalized.is_empty() {
        for comp in Path::new(&normalized).components() {
            if !matches!(comp, Component::Normal(_)) {
                return Err("Path escapes workspace root".to_string());
            }
        }
    }

    let joined = if normalized.is_empty() {
        base.clone()
    } else {
        base.join(&normalized)
    };
    let canonical = fs::canonicalize(&joined).map_err(|e| format!("Path not accessible: {}", e))?;
    if !canonical.starts_with(&base) {
        return Err("Target path resolves outside the active workspace".to_string());
    }
    Ok((base, canonical, normalized))
}

fn guess_mime_from_ext(ext: &str) -> &'static str {
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "css" => "text/css",
        "js" | "mjs" | "cjs" => "text/javascript",
        "ts" | "tsx" => "text/typescript",
        "rs" | "py" | "go" | "java" | "c" | "cpp" | "h" | "hpp" | "sh" | "zsh" | "yaml" | "yml"
        | "toml" | "xml" | "txt" | "log" | "csv" => "text/plain",
        _ => "application/octet-stream",
    }
}

pub fn sdk_fs_read_dir(
    cwd: &str,
    rel_path: Option<&str>,
    include_hidden: bool,
) -> Result<Vec<SdkFsDirEntry>, String> {
    let (base, dir_path, norm_rel) = resolve_workspace_path(cwd, rel_path)?;
    if !dir_path.is_dir() {
        return Err("Target path is not a directory".to_string());
    }

    const MAX_ENTRIES: usize = 5000;
    let mut entries = Vec::new();
    let read_dir =
        fs::read_dir(&dir_path).map_err(|e| format!("Failed reading directory: {}", e))?;

    for item in read_dir.flatten() {
        if entries.len() >= MAX_ENTRIES {
            break;
        }
        let name = item.file_name().to_string_lossy().into_owned();
        let hidden = name.starts_with('.');
        if !include_hidden && hidden {
            continue;
        }
        let entry_path = item.path();
        let sym_meta = fs::symlink_metadata(&entry_path).ok();
        let is_symlink = sym_meta
            .as_ref()
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(false);

        let (is_dir, size, modified_at) = if is_symlink {
            match fs::canonicalize(&entry_path) {
                Ok(target) if target.starts_with(&base) => {
                    let meta = fs::metadata(&target).ok();
                    (
                        meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
                        meta.as_ref().map(|m| m.len()).unwrap_or(0),
                        file_mtime_ms(&target),
                    )
                }
                _ => (false, 0, file_mtime_ms(&entry_path)),
            }
        } else {
            let meta = sym_meta.or_else(|| fs::metadata(&entry_path).ok());
            (
                meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
                meta.as_ref().map(|m| m.len()).unwrap_or(0),
                file_mtime_ms(&entry_path),
            )
        };

        let entry_rel = if norm_rel.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", norm_rel, name)
        };

        entries.push(SdkFsDirEntry {
            name,
            rel_path: entry_rel,
            is_dir,
            is_symlink,
            size,
            modified_at,
            hidden,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(entries)
}

pub fn sdk_fs_read_file(
    cwd: &str,
    rel_path: &str,
    max_bytes: Option<usize>,
) -> Result<SdkFsReadFileResult, String> {
    let (_base, file_path, norm_rel) = resolve_workspace_path(cwd, Some(rel_path))?;
    if !file_path.is_file() {
        return Err("Target path is not a regular file".to_string());
    }
    let meta = fs::metadata(&file_path).map_err(|e| format!("Failed reading metadata: {}", e))?;
    let size = meta.len();
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = guess_mime_from_ext(&ext).to_string();

    let limit = max_bytes.unwrap_or(64 * 1024).clamp(1024, 512 * 1024);
    let mut bytes = Vec::new();
    fs::File::open(&file_path)
        .map_err(|e| format!("Failed opening file: {}", e))?
        .take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Failed reading file: {}", e))?;

    let truncated = bytes.len() > limit;
    bytes.truncate(limit);

    if bytes.contains(&0) {
        return Ok(SdkFsReadFileResult {
            rel_path: norm_rel,
            text: None,
            truncated,
            is_binary: true,
            size,
            ext,
            mime_type,
        });
    }

    let utf8_text = match std::str::from_utf8(&bytes) {
        Ok(s) => Some(s.to_string()),
        Err(e) if truncated && e.error_len().is_none() => {
            std::str::from_utf8(&bytes[..e.valid_up_to()])
                .ok()
                .map(|s| s.to_string())
        }
        _ => None,
    };

    match utf8_text {
        Some(text) => Ok(SdkFsReadFileResult {
            rel_path: norm_rel,
            text: Some(text),
            truncated,
            is_binary: false,
            size,
            ext,
            mime_type,
        }),
        None => Ok(SdkFsReadFileResult {
            rel_path: norm_rel,
            text: None,
            truncated,
            is_binary: true,
            size,
            ext,
            mime_type,
        }),
    }
}

pub fn sdk_fs_read_data_url(
    cwd: &str,
    rel_path: &str,
    max_bytes: Option<usize>,
) -> Result<SdkFsDataUrlResult, String> {
    let (_base, file_path, norm_rel) = resolve_workspace_path(cwd, Some(rel_path))?;
    if !file_path.is_file() {
        return Err("Target path is not a regular file".to_string());
    }
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = match ext.as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "ico" | "bmp" | "avif" | "pdf" => {
            guess_mime_from_ext(&ext)
        }
        _ => return Err(format!("Unsupported inline preview format: .{}", ext)),
    };

    let limit = max_bytes
        .unwrap_or(4 * 1024 * 1024)
        .clamp(1024, 8 * 1024 * 1024);
    let meta = fs::metadata(&file_path).map_err(|e| format!("Failed reading metadata: {}", e))?;
    let size = meta.len();
    if size > limit as u64 {
        return Err(format!(
            "File exceeds preview size limit ({} bytes > {} bytes)",
            size, limit
        ));
    }

    let bytes = fs::read(&file_path).map_err(|e| format!("Failed reading file: {}", e))?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(SdkFsDataUrlResult {
        rel_path: norm_rel,
        data_url: format!("data:{};base64,{}", mime_type, encoded),
        mime_type: mime_type.to_string(),
        size,
    })
}

pub fn sdk_fs_stat(cwd: &str, rel_path: &str) -> Result<SdkFsStatResult, String> {
    let norm_rel = normalize_rel_path(Some(rel_path));
    match resolve_workspace_path(cwd, Some(&norm_rel)) {
        Ok((_base, canonical, cleaned)) => {
            let sym_meta = fs::symlink_metadata(&canonical).ok();
            let meta = fs::metadata(&canonical).ok();
            let ext = canonical
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            Ok(SdkFsStatResult {
                rel_path: cleaned,
                exists: true,
                is_dir: meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
                is_file: meta.as_ref().map(|m| m.is_file()).unwrap_or(false),
                is_symlink: sym_meta
                    .as_ref()
                    .map(|m| m.file_type().is_symlink())
                    .unwrap_or(false),
                size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                modified_at: file_mtime_ms(&canonical),
                mime_type: guess_mime_from_ext(&ext).to_string(),
                ext,
            })
        }
        Err(_) => Ok(SdkFsStatResult {
            rel_path: norm_rel,
            exists: false,
            is_dir: false,
            is_file: false,
            is_symlink: false,
            size: 0,
            modified_at: 0,
            ext: String::new(),
            mime_type: String::new(),
        }),
    }
}

pub fn sdk_fs_resolve_reveal_path(cwd: &str, rel_path: Option<&str>) -> Result<String, String> {
    let (_base, canonical, _norm) = resolve_workspace_path(cwd, rel_path)?;
    let clean = crate::pi_locator::strip_windows_verbatim_prefix(canonical);
    Ok(clean.to_string_lossy().to_string())
}

pub fn sdk_fs_quick_look(cwd: &str, rel_path: &str) -> Result<(), String> {
    let (_base, canonical, _norm) = resolve_workspace_path(cwd, Some(rel_path))?;
    if !canonical.is_file() {
        return Err("Quick Look only supports files".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let mut child = std::process::Command::new("/usr/bin/qlmanage")
            .arg("-p")
            .arg(&canonical)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed launching Quick Look: {}", e))?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Quick Look is only supported on macOS".to_string())
    }
}

fn compute_dir_fingerprint(ext_dir: &Path) -> BTreeMap<String, (u64, i64)> {
    let mut fp = BTreeMap::new();
    let Ok(entries) = fs::read_dir(ext_dir) else {
        return fp;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name == "SDK.md" || name == "sdk.d.ts" || name.starts_with('.') {
            continue;
        }
        if path.is_file() {
            let len = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            fp.insert(name.to_string(), (len, file_mtime_ms(&path)));
        } else if path.is_dir() {
            if let Ok(sub) = fs::read_dir(&path) {
                for se in sub.flatten() {
                    let sp = se.path();
                    if sp.is_file() {
                        if let Some(sn) = sp.file_name().and_then(|n| n.to_str()) {
                            let len = fs::metadata(&sp).map(|m| m.len()).unwrap_or(0);
                            fp.insert(format!("{}/{}", name, sn), (len, file_mtime_ms(&sp)));
                        }
                    }
                }
            }
        }
    }
    fp
}

/// Lightweight background watcher so extensions written or edited by Pi CLI / Pi Desktop
/// hot-reload automatically without restarting the app.
pub fn spawn_extensions_watcher(app: AppHandle) {
    ensure_desktop_sdk_docs();
    tauri::async_runtime::spawn(async move {
        let ext_dir = get_extensions_dir();
        let mut last_fp = compute_dir_fingerprint(&ext_dir);
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(900));
        loop {
            interval.tick().await;
            let next_fp = compute_dir_fingerprint(&ext_dir);
            if next_fp != last_fp {
                last_fp = next_fp;
                let _ = app.emit("pi://desktop-extensions-changed", ());
            }
        }
    });
}

const SAMPLE_MANIFEST: &str = r#"{
  "name": "居中回到底部 + 边框 Loading",
  "version": "1.0.0",
  "description": "将回到底部按钮移至底部居中显示，并在助手回复期间以流光边框呈现 loading 状态",
  "author": "pi-desktop-sdk"
}
"#;

const SAMPLE_INDEX_JS: &str = r#"export const meta = {
  name: "居中回到底部 + 边框 Loading",
  version: "1.0.0",
  description: "将回到底部按钮移至底部居中显示，并在助手回复期间以流光边框呈现 loading 状态",
};

export default function activate(api) {
  const { h, icons } = api;

  api.styles.inject(`
    @keyframes pi-ext-scroll-ring-spin {
      to { transform: rotate(360deg); }
    }
    .pi-ext-center-scroll-shell {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 25;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border-radius: 9999px;
      padding: 1.75px;
      overflow: hidden;
      box-shadow: var(--shadow-popover);
      background: var(--border-medium);
    }
    .pi-ext-center-scroll-ring {
      position: absolute;
      inset: -65%;
      background: conic-gradient(
        from 0deg,
        transparent 0deg,
        transparent 200deg,
        var(--session-running-dot) 310deg,
        var(--text-primary) 360deg
      );
      animation: pi-ext-scroll-ring-spin 1.15s linear infinite;
    }
  `);

  // Replace the scroll-to-bottom button: center it and render the loading border ring while busy
  api.ui.replaceSlot("chat.scrollToBottom", ({ visible, isAgentBusy, onScrollToBottom }) => {
    if (!visible && !isAgentBusy) return null;
    return h(
      "div",
      { className: "pi-ext-center-scroll-shell" },
      isAgentBusy &&
        h("div", {
          className: "pi-ext-center-scroll-ring",
          "aria-hidden": "true",
        }),
      h(
        "button",
        {
          type: "button",
          onClick: onScrollToBottom,
          className: "pi-circle-btn relative",
          style: {
            border: "none",
            background: "var(--bg-elevated)",
            color: isAgentBusy ? "var(--text-primary)" : "var(--text-secondary)",
          },
          title: isAgentBusy ? "回复中 · 回到底部" : "回到底部",
          "aria-label": "Scroll to bottom",
        },
        h(icons.ArrowDown, { size: 14 })
      )
    );
  });

  // Hide the inline "Responding..." text because loading is now displayed on the centered button border
  api.ui.replaceSlot("chat.turnLoading", () => null);
}
"#;

const SKILL_MD: &str = r#"---
name: pi-desktop-sdk
description: Customize, extend, restyle, or reassemble pi desktop's UI and behavior (UI slots, side panels, file browsers, buttons, loading animations, header/sidebar/composer widgets, custom slash commands, CSS themes) using the Pi Desktop Extension SDK. Use whenever the user asks to modify pi desktop's interface, add panels/widgets, move UI elements, customize animations, or build a desktop plugin.
---

# Pi Desktop Extension SDK

`pi desktop` exposes an open, fault-isolated runtime SDK so Pi can safely assemble, extend, or customize the desktop UI without touching the app's source code or rebuilding the app.

## STRICT BOUNDARY RULES (MUST FOLLOW)

1. **ONLY write extension files inside `~/.pi/agent/desktop-extensions/` — and ONLY when the user explicitly asks to add, customize, or update a desktop UI feature or extension**.
2. **NEVER create temporary, diagnostic, or debug extensions** (such as `zz-diag`, `debug-*`, full-screen `<pre>` dumps, or `overlay.floating` state-inspector banners) to inspect runtime state, and **NEVER run `osascript` / `screencapture` to activate or scrape the `pi desktop` window**.
3. **NEVER inspect, modify, or patch `pi desktop`'s own source code** (`src/`, `src-tauri/`, `Cargo.toml`, `package.json`, `pi_desktop/`), **NEVER run `tauri build` / `build-app.sh`**, and **NEVER replace `/Applications/pi desktop.app`** when fulfilling a desktop customization or plugin request — even if the `pi_desktop` source repo happens to exist inside the user's workspace!
4. **NEVER call internal/private Tauri APIs** like `window.__TAURI_INTERNALS__.invoke(...)` directly. Always use the official `api.*` SDK (`api.ui`, `api.fs`, `api.markdown`, `api.state`, `api.actions`, `api.styles`, `api.commands`, `api.storage`, `api.icons`).
5. If a requested native capability is genuinely unavailable in the official `api.*` SDK, **do NOT hack app source code** — stop and explain clearly which SDK capability is missing so the user can decide.

## Where to write extensions

Create extensions inside `~/.pi/agent/desktop-extensions/`:

- Folder form (recommended):
  - `~/.pi/agent/desktop-extensions/<id>/manifest.json`
  - `~/.pi/agent/desktop-extensions/<id>/index.js`
  - `~/.pi/agent/desktop-extensions/<id>/style.css` (optional)
- Or single-file form:
  - `~/.pi/agent/desktop-extensions/<id>.js`

`<id>` must use only ASCII letters, digits, `-`, and `_`.
Newly created extensions stay **pending approval** until the user clicks **Enable** in the `pi desktop` notification toast or Extensions Manager (`Cmd+Shift+E`); once approved, `pi desktop` watches `~/.pi/agent/desktop-extensions/` and **hot-reloads subsequent edits automatically within ~1 second** (zero app restart required).

Read `~/.pi/agent/desktop-extensions/SDK.md` and `~/.pi/agent/desktop-extensions/sdk.d.ts` for the complete API, slot names, props, `api.fs` methods, `api.markdown`, and CSS tokens before writing an extension.

## Key rules (safety & zero-build ESM)

1. Write **plain browser-native ES Modules** (no JSX, no TypeScript syntax, no external npm imports).
2. Build React UI cleanly using `api.h(tag, props, ...children)` (or `api.React.createElement`), `api.hooks`, and `api.icons`.
3. Never mutate DOM nodes owned by core components directly; use **UI Slots** (`api.ui.registerSlot`, `api.ui.replaceSlot`, `api.ui.wrapSlot` — including `layout.centerPanel`, `layout.rightPanel`, and `layout.bottomPanel` for center/side/bottom workbenches!) and scoped CSS (`api.styles.inject(...)`) targeting documented `[data-pi-region="..."]` / `[data-pi-part="..."]` selectors.
4. Every slot is wrapped in an ErrorBoundary — if an extension throws, `pi desktop` automatically falls back to the built-in component and reports the error in the Extensions Manager (`Cmd+Shift+E` / `/extensions`).
5. Never write desktop-only data to `~/.pi/agent/settings.json`; use `api.storage.get/set/remove` instead.
6. **Check `registry.json` when editing existing extensions**: `~/.pi/agent/desktop-extensions/registry.json` stores `{ "safeMode": false, "disabled": [] }`. If the user asks you to update or activate an existing extension whose ID is listed in `disabled` (or if `safeMode` is `true`), inform the user (and remove that specific ID from `disabled` if the user explicitly asked to apply changes to it; never disable `safeMode` without asking).
"#;

const SDK_DOC_MD: &str = r#"# Pi Desktop Extension SDK (v1.1.0)

Extensions live in `~/.pi/agent/desktop-extensions/`. Newly created extensions require explicit user approval in `pi desktop` before running; approved extensions hot-reload automatically whenever saved.
**Never write temporary/diagnostic UI overlays to inspect runtime state, never modify `pi desktop` app source code, and never invoke `window.__TAURI_INTERNALS__` directly.**

## Extension Entry Format

```js
export const meta = {
  name: "My Extension",
  version: "1.0.0",
  description: "Short description of what this extension customizes",
};

export default function activate(api) {
  const { h, icons, hooks } = api;
  // Register slots, inject CSS, read workspace files via api.fs, register slash commands...
  return () => {
    // Optional custom cleanup
  };
}
```

## Available UI Slots (`api.ui`)

- `api.ui.registerSlot(slotName, renderer, { priority? })` — append an extra widget/panel to a slot
- `api.ui.replaceSlot(slotName, renderer, { priority? })` — replace the slot's default component (`props.DefaultComponent` is passed so you can wrap or selectively fall back)
- `api.ui.wrapSlot(slotName, wrapper, { priority? })` — wrap the current slot component (`(props, Inner) => ...`)

| Slot Name | Location | Props |
|---|---|---|
| `layout.centerPanel` | Center workbench panel between left sidebar and right chat column (ideal for 3D viewports, canvases, or editors; pair with CSS narrowing `[data-pi-region="main"]`) | `{ cwd, theme, locale, isAgentBusy }` |
| `layout.rightPanel` | Docked right-hand side panel (flex sibling to main chat area) | `{ cwd, theme, locale, isAgentBusy }` |
| `layout.bottomPanel` | Docked bottom panel inside main column (below composer) | `{ cwd, theme, locale, isAgentBusy }` |
| `header.left` | Top titlebar left (after session title) | `{ cwd, sessionName, isStreaming }` |
| `header.center` | Top titlebar center | `{ cwd, sessionName, isStreaming }` |
| `header.right` | Top titlebar right (next to status badges) | `{ cwd, sessionName, isStreaming }` |
| `sidebar.header` | Sidebar top bar next to `+` button | `{ cwd, sessionCount }` |
| `sidebar.top` | Above sidebar session list | `{ cwd, sessionCount }` |
| `sidebar.bottom` | Above sidebar providers footer | `{ cwd, sessionCount }` |
| `chat.top` | Top of chat canvas | `{ isEmpty, isAgentBusy, messageCount }` |
| `chat.empty` | Empty conversation welcome screen | `{ cwd, connecting, DefaultComponent }` |
| `chat.minimap` | Left-gutter conversation minimap | `{ items, layout, scrollRef, onJumpToIndex, onScrubRatio, DefaultComponent }` |
| `chat.scrollToBottom` | Floating scroll-to-bottom button | `{ visible, isAgentBusy, isStreaming, liveStatus, onScrollToBottom, DefaultComponent }` |
| `chat.turnLoading` | Assistant turn loading indicator (`回复中...`) | `{ isAgentBusy, isStreaming, liveStatus, isShowingToolStatus, DefaultComponent }` |
| `chat.turnFooter` | Assistant turn settled footer | `{ turn, DefaultComponent }` |
| `chat.toolGroup` | Tool call group tree | `{ calls, activeStatus, isActiveInTurn, DefaultComponent }` |
| `chat.userMessageFooter` | Action row below user bubble | `{ text, DefaultComponent }` |
| `composer.above` | Directly above composer input box | `{ isStreaming, isBusy, composerText }` |
| `composer.toolbarLeft` | Composer bottom bar left (next to `+`) | `{ isStreaming, isBusy, composerText }` |
| `composer.toolbarRight` | Composer bottom bar right (before model picker) | `{ isStreaming, isBusy, composerText }` |
| `composer.below` | Directly below composer input box | `{ isStreaming, isBusy, composerText }` |
| `overlay.floating` | Global floating overlay layer over main window | `{ theme, locale, isAgentBusy }` |

## Workspace Filesystem API (`api.fs` — Read-Only, Workspace-Sandboxed)

All `api.fs` calls are strictly sandboxed to the active workspace (`cwd`); path traversal (`..`) and symlinks outside `cwd` are rejected automatically.

- `api.fs.readDir(relPath?, opts?: { includeHidden?: boolean })` -> `Promise<SdkFsDirEntry[]>`
  Lists ALL entries in a workspace directory (`includeHidden` defaults to `true`, includes dotfiles & `.gitignore`d files, sorted dirs-first). Each entry: `{ name, relPath, isDir, isSymlink, size, modifiedAt, hidden }`.
- `api.fs.readFile(relPath, opts?: { maxBytes?: number })` -> `Promise<SdkFsReadFileResult>`
  Reads UTF-8 text/code safely (default `64 KiB`, max `512 KiB`). Returns `{ relPath, text, truncated, isBinary, size, ext, mimeType }`.
- `api.fs.readDataUrl(relPath, opts?: { maxBytes?: number })` -> `Promise<SdkFsDataUrlResult>`
  Reads previewable images/PDF (`png`, `jpg`, `jpeg`, `gif`, `webp`, `svg`, `ico`, `bmp`, `avif`, `pdf`; default max `4 MiB`) as `{ relPath, dataUrl, mimeType, size }`.
- `api.fs.stat(relPath)` -> `Promise<SdkFsStatResult>`
- `api.fs.reveal(relPath?)` -> `Promise<void>` (reveals file/folder in Finder)
- `api.fs.quickLook(relPath)` -> `Promise<void>` (opens macOS native Quick Look preview for a file)

## Markdown Renderer (`api.markdown`)

- `api.markdown.render(source, opts?: { breaks?: boolean })` -> `string` (safe HTML rendered via built-in GFM + `highlight.js` + LRU cache; style with `className: "pi-markdown"`).

## State, Actions, Styles, Commands & Storage

- `api.state.get()` — snapshot of `{ cwd, theme, locale, uiZoom, sidebarOpen, sessionState, sessionStats, messages, activeTools, liveBash, isStreaming, isAgentBusy, sessions, backgroundSessions, availableModels, providers, composerText }`
- `api.state.useSelector(fn)` — React hook to subscribe reactively inside slot renderers
- `api.state.subscribe(fn)` — imperative listener (auto-disposed on unload)
- `api.actions` — `sendPrompt(text, mode?)`, `abort()`, `runBash(cmd, exclude?)`, `startNewSession()`, `openSession(idOrPath)`, `switchWorkspace(cwd)`, `selectModel(provider, modelId)`, `selectThinkingLevel(level)`, `setComposerText(text)`, `toggleSidebar()`, `openModal(modal)`, `scrollToBottom()`, `toast(msg, level?)`, `copyText(text)`, `reloadRuntime()`, `reloadExtensions()`, `openExternalUrl(url)`
- `api.styles.inject(css, key?)` — injects tracked `<style>` tag (automatically removed when disabled/unloaded)
- `api.commands.register({ name, description, argumentHint?, run(arg) })` — registers custom `/command` in Composer
- `api.storage.get(key, fallback?)` / `set(key, value)` / `remove(key)` — scoped localStorage persistence
- `api.icons` — Lucide icon components (`ArrowDown`, `ArrowUp`, `ArrowLeft`, `ChevronDown`, `ChevronRight`, `ChevronUp`, `Check`, `Copy`, `Loader2`, `Sparkles`, `Terminal`, `Plus`, `X`, `Search`, `Settings`, `RefreshCw`, `Square`, `SlidersHorizontal`, `Folder`, `FolderOpen`, `File`, `FileText`, `FileCode`, `FileImage`, `Eye`, `ExternalLink`, `PanelRight`, `Pin`, `Trash2`, `Puzzle`, `Wand2`)

## Semantic CSS Region & Part Selectors

Use these stable attributes in `api.styles.inject(...)` to restyle layout regions cleanly (no hidden marker / `:has()` workarounds needed):

| Selector | Region / Element |
|---|---|
| `[data-pi-region="app"]` | Root desktop window container |
| `[data-pi-region="sidebar"]` | Left sidebar panel |
| `[data-pi-region="main"]` | Right main column (header + chat + composer) |
| `[data-pi-region="header"]` | Top window titlebar strip |
| `[data-pi-region="chat"]` | Entire chat canvas container (non-scrolling backdrop + scroll area + minimap) |
| `[data-pi-region="chat-scroll"]` | Scrollable transcript area inside chat |
| `[data-pi-region="composer"]` | Bottom composer outer wrapper |
| `[data-pi-part="composer-card"]` | Rounded composer input card |
| `[data-pi-part="user-bubble"]` | User message bubble |
| `[data-pi-part="assistant-turn"]` | Assistant turn container |

> Tip: For full-chat glassmorphism / gradient backgrounds that stay anchored while scrolling, style `[data-pi-region="chat"]` (or `[data-pi-region="main"]` if header & composer backdrop should match).

## Extension Registry (`registry.json`)

`~/.pi/agent/desktop-extensions/registry.json` tracks `{ "safeMode": boolean, "disabled": string[] }`.
Extensions listed in `disabled` are skipped during hot-reload until re-enabled in Extensions Manager (`Cmd+Shift+E`) or removed from `disabled`.

## CSS Theme Variables

Use built-in CSS tokens so extensions look native in both dark and light themes:
`--bg-canvas`, `--bg-sidebar`, `--bg-surface`, `--bg-surface-hover`, `--bg-surface-active`, `--bg-elevated`, `--bg-composer`, `--bg-code`, `--border-subtle`, `--border-medium`, `--border-strong`, `--text-primary`, `--text-secondary`, `--text-tertiary`, `--text-faint`, `--accent-solid`, `--accent-solid-fg`, `--accent-soft`, `--session-running-dot`, `--status-ok`, `--status-warn`, `--status-err`, `--shadow-popover`.
"#;

const SDK_DTS: &str = r#"// Pi Desktop Extension SDK v1.1.0 TypeScript Definitions

export type DesktopSlotName =
  | "layout.centerPanel"
  | "layout.rightPanel"
  | "layout.bottomPanel"
  | "header.left"
  | "header.center"
  | "header.right"
  | "sidebar.header"
  | "sidebar.top"
  | "sidebar.bottom"
  | "chat.top"
  | "chat.empty"
  | "chat.minimap"
  | "chat.scrollToBottom"
  | "chat.turnLoading"
  | "chat.turnFooter"
  | "chat.toolGroup"
  | "chat.userMessageFooter"
  | "composer.above"
  | "composer.toolbarLeft"
  | "composer.toolbarRight"
  | "composer.below"
  | "overlay.floating";

export interface SdkFsDirEntry {
  name: string;
  relPath: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modifiedAt: number;
  hidden: boolean;
}

export interface SdkFsReadFileResult {
  relPath: string;
  text: string | null;
  truncated: boolean;
  isBinary: boolean;
  size: number;
  ext: string;
  mimeType: string;
}

export interface SdkFsDataUrlResult {
  relPath: string;
  dataUrl: string;
  mimeType: string;
  size: number;
}

export interface SdkFsStatResult {
  relPath: string;
  exists: boolean;
  isDir: boolean;
  isFile: boolean;
  isSymlink: boolean;
  size: number;
  modifiedAt: number;
  ext: string;
  mimeType: string;
}

export interface DesktopExtensionMeta {
  name?: string;
  version?: string;
  description?: string;
  author?: string;
}

export interface DesktopSlashCommandSpec {
  name: string;
  description: string;
  argumentHint?: string;
  run: (arg: string) => void | Promise<void>;
}

export interface PiDesktopStateSnapshot {
  cwd: string;
  theme: "dark" | "light";
  locale: "zh-CN" | "en";
  uiZoom: number;
  sidebarOpen: boolean;
  isStreaming: boolean;
  isAgentBusy: boolean;
  composerText: string;
  sessionState: Record<string, unknown> | null;
  sessionStats: Record<string, unknown> | null;
  messages: unknown[];
  sessions: unknown[];
  availableModels: unknown[];
  providers: unknown[];
}

export interface PiDesktopExtensionAPI {
  readonly version: "1.1.0";
  readonly extensionId: string;
  readonly React: unknown;
  readonly Fragment: unknown;
  readonly h: (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => unknown;
  readonly hooks: {
    useState: unknown;
    useEffect: unknown;
    useMemo: unknown;
    useRef: unknown;
    useCallback: unknown;
    useSelector: <T>(selector: (state: PiDesktopStateSnapshot) => T) => T;
  };
  readonly icons: Record<string, unknown>;
  readonly ui: {
    registerSlot: (slot: DesktopSlotName, render: (props: any) => any, opts?: { priority?: number }) => () => void;
    replaceSlot: (slot: DesktopSlotName, render: (props: any) => any, opts?: { priority?: number }) => () => void;
    wrapSlot: (slot: DesktopSlotName, wrap: (props: any, Inner: any) => any, opts?: { priority?: number }) => () => void;
  };
  readonly fs: {
    readDir: (relPath?: string, opts?: { includeHidden?: boolean }) => Promise<SdkFsDirEntry[]>;
    readFile: (relPath: string, opts?: { maxBytes?: number }) => Promise<SdkFsReadFileResult>;
    readDataUrl: (relPath: string, opts?: { maxBytes?: number }) => Promise<SdkFsDataUrlResult>;
    stat: (relPath: string) => Promise<SdkFsStatResult>;
    reveal: (relPath?: string) => Promise<void>;
    quickLook: (relPath: string) => Promise<void>;
  };
  readonly markdown: {
    render: (source: string, opts?: { breaks?: boolean }) => string;
  };
  readonly styles: {
    inject: (css: string, key?: string) => () => void;
  };
  readonly commands: {
    register: (spec: DesktopSlashCommandSpec) => () => void;
  };
  readonly state: {
    get: () => PiDesktopStateSnapshot;
    subscribe: (listener: (state: PiDesktopStateSnapshot) => void) => () => void;
    useSelector: <T>(selector: (state: PiDesktopStateSnapshot) => T) => T;
  };
  readonly actions: {
    sendPrompt: (text: string, mode?: "default" | "followUp") => Promise<void>;
    abort: () => Promise<void>;
    runBash: (command: string, excludeFromContext?: boolean) => Promise<void>;
    startNewSession: () => Promise<void>;
    openSession: (idOrPath: string) => Promise<void>;
    switchWorkspace: (cwd: string, openRecent?: boolean) => Promise<void>;
    selectModel: (provider: string, modelId: string) => Promise<void>;
    selectThinkingLevel: (level: string) => Promise<void>;
    setComposerText: (text: string) => void;
    toggleSidebar: () => void;
    openModal: (modal: Record<string, unknown> | null) => void;
    scrollToBottom: () => void;
    toast: (message: string, level?: "info" | "warning" | "error" | "success") => void;
    copyText: (text: string) => Promise<void>;
    reloadRuntime: () => Promise<void>;
    reloadExtensions: () => Promise<void>;
    openExternalUrl: (url: string) => Promise<void>;
  };
  readonly storage: {
    get: <T = unknown>(key: string, fallback?: T) => T;
    set: (key: string, value: unknown) => void;
    remove: (key: string) => void;
  };
  readonly onCleanup: (fn: () => void) => void;
}

export type ActivateFn = (api: PiDesktopExtensionAPI) => void | (() => void) | Promise<void | (() => void)>;
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_extension_ids_strictly() {
        assert!(is_valid_extension_id("centered-scroll-loader"));
        assert!(is_valid_extension_id("my_ext_1"));
        assert!(!is_valid_extension_id(""));
        assert!(!is_valid_extension_id("../escape"));
        assert!(!is_valid_extension_id("foo/bar"));
        assert!(!is_valid_extension_id(".hidden"));
    }

    #[test]
    fn installs_and_lists_sample_extension_cleanly() {
        let tmp = std::env::temp_dir().join(format!("pi_desktop_ext_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let snap = install_sample_desktop_extension_in(&tmp).unwrap();
        assert_eq!(snap.sdk_version, DESKTOP_SDK_VERSION);
        assert!(!snap.safe_mode);
        assert_eq!(snap.extensions.len(), 1);
        assert_eq!(snap.extensions[0].id, "centered-scroll-loader");
        assert!(snap.extensions[0].enabled);
        assert!(snap.extensions[0].code.contains("chat.scrollToBottom"));

        // Disable via registry
        let mut reg = read_registry(&tmp);
        reg.disabled.insert("centered-scroll-loader".to_string());
        reg.safe_mode = true;
        write_registry(&tmp, &reg).unwrap();

        let snap2 = list_desktop_extensions_in(&tmp);
        assert!(snap2.safe_mode);
        assert!(!snap2.extensions[0].enabled);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn sdk_fs_reads_workspace_cleanly_and_blocks_escapes() {
        let tmp =
            std::env::temp_dir().join(format!("pi_desktop_sdk_fs_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(tmp.join("sub")).unwrap();
        fs::write(tmp.join(".hidden"), "secret").unwrap();
        fs::write(tmp.join("hello.txt"), "hello world").unwrap();
        fs::write(tmp.join("bin.dat"), [0u8, 1u8, 2u8]).unwrap();

        let cwd = tmp.to_string_lossy().to_string();
        let all = sdk_fs_read_dir(&cwd, None, true).unwrap();
        assert_eq!(all[0].name, "sub");
        assert!(all[0].is_dir);
        assert!(all.iter().any(|e| e.name == ".hidden" && e.hidden));

        let no_hidden = sdk_fs_read_dir(&cwd, None, false).unwrap();
        assert!(!no_hidden.iter().any(|e| e.name == ".hidden"));

        let text = sdk_fs_read_file(&cwd, "hello.txt", None).unwrap();
        assert_eq!(text.text.as_deref(), Some("hello world"));
        assert!(!text.is_binary);

        let bin = sdk_fs_read_file(&cwd, "bin.dat", None).unwrap();
        assert!(bin.is_binary);
        assert!(bin.text.is_none());

        // Path traversal must always be rejected
        assert!(sdk_fs_read_file(&cwd, "../etc/passwd", None).is_err());
        assert!(sdk_fs_read_dir(&cwd, Some("/etc"), true).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn cleans_up_legacy_auto_skill_without_touching_custom_skills() {
        let tmp = std::env::temp_dir().join(format!(
            "pi_desktop_legacy_skill_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        let legacy_dir = tmp.join("skills").join("pi-desktop-sdk");
        fs::create_dir_all(&legacy_dir).unwrap();
        fs::write(legacy_dir.join("SKILL.md"), SKILL_MD).unwrap();

        cleanup_legacy_global_sdk_skill_in(&tmp);
        assert!(!legacy_dir.exists());

        // Must NOT remove if user added custom files or custom content
        fs::create_dir_all(&legacy_dir).unwrap();
        fs::write(
            legacy_dir.join("SKILL.md"),
            "---\nname: pi-desktop-sdk\n---\nCustom user notes\n",
        )
        .unwrap();
        cleanup_legacy_global_sdk_skill_in(&tmp);
        assert!(legacy_dir.exists());

        let _ = fs::remove_dir_all(&tmp);
    }
}
