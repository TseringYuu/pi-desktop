use crate::pi_locator::{
    build_enriched_path, configure_std_command, detect_pi_installation, expand_tilde, get_agent_dir,
};
use base64::Engine;
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsBundle {
    pub user: Value,
    pub project: Value,
    pub user_path: String,
    pub project_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustStatus {
    pub cwd: String,
    pub decision: Option<bool>, // Some(true) trusted, Some(false) untrusted, None not decided
    pub default_policy: String, // "ask" | "always" | "never"
    pub has_project_config: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileEntry {
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedLocalPath {
    pub path: String,
    pub exists: bool,
    pub is_dir: bool,
    pub is_file: bool,
    pub existing_parent: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachmentPayload {
    pub data: String,
    pub mime_type: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareResult {
    pub destination: String,
    pub url: Option<String>,
    pub local_path: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomModelSpec {
    pub id: String,
    pub name: Option<String>,
    pub api: Option<String>,
    pub reasoning: bool,
    pub supports_image: bool,
    pub context_window: Option<u64>,
    pub max_tokens: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderConfig {
    pub id: String,
    pub name: Option<String>,
    pub base_url: Option<String>,
    pub api: Option<String>,
    pub has_api_key: bool,
    /// Only populated when the key is an env ref ($VAR) or !command (literal secrets stay masked)
    pub api_key_hint: Option<String>,
    pub auth_header: bool,
    pub models: Vec<CustomModelSpec>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveCustomProviderPayload {
    pub id: String,
    pub original_id: Option<String>,
    pub name: Option<String>,
    pub base_url: Option<String>,
    pub api: Option<String>,
    /// None or empty string while editing preserves existing key; pass value to set/replace
    pub api_key: Option<String>,
    pub clear_api_key: Option<bool>,
    pub auth_header: Option<bool>,
    pub models: Vec<CustomModelSpec>,
}

fn read_json_object(path: &Path) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| Value::Object(Map::new()))
}

fn write_json_atomic(path: &Path, value: &Value, private_mode: bool) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating dir: {}", e))?;
    }
    let serialized =
        serde_json::to_string_pretty(value).map_err(|e| format!("JSON serialize error: {}", e))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, format!("{}\n", serialized))
        .map_err(|e| format!("Failed writing temp file: {}", e))?;

    #[cfg(unix)]
    if private_mode {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    let _ = private_mode;

    fs::rename(&tmp, path).map_err(|e| format!("Failed saving file: {}", e))?;
    Ok(())
}

pub fn load_settings(cwd: Option<&str>) -> SettingsBundle {
    let user_path = get_agent_dir().join("settings.json");
    let user = read_json_object(&user_path);

    let (project, project_path) = if let Some(dir) = cwd.filter(|s| !s.is_empty()) {
        let p = Path::new(dir).join(".pi").join("settings.json");
        (read_json_object(&p), Some(p.to_string_lossy().to_string()))
    } else {
        (Value::Object(Map::new()), None)
    };

    SettingsBundle {
        user,
        project,
        user_path: user_path.to_string_lossy().to_string(),
        project_path,
    }
}

pub fn save_settings(
    scope: &str,
    cwd: Option<&str>,
    patch: Value,
) -> Result<SettingsBundle, String> {
    if !patch.is_object() {
        return Err("Settings payload must be a JSON object".to_string());
    }
    let path = if scope == "project" {
        let dir = cwd
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Workspace directory is required for project settings".to_string())?;
        Path::new(dir).join(".pi").join("settings.json")
    } else {
        get_agent_dir().join("settings.json")
    };

    let mut existing = read_json_object(&path);
    merge_json_patch(&mut existing, patch);
    write_json_atomic(&path, &existing, false)?;
    Ok(load_settings(cwd))
}

fn merge_json_patch(target: &mut Value, patch: Value) {
    match (target, patch) {
        (Value::Object(t_map), Value::Object(p_map)) => {
            for (k, v) in p_map {
                if v.is_null() {
                    t_map.remove(&k);
                } else if v.is_object() {
                    let entry = t_map.entry(k).or_insert_with(|| Value::Object(Map::new()));
                    if entry.is_object() {
                        merge_json_patch(entry, v);
                    } else {
                        *entry = v;
                    }
                } else {
                    t_map.insert(k, v);
                }
            }
        }
        (t, p) => *t = p,
    }
}

pub fn get_trust_status(cwd: &str) -> TrustStatus {
    let trust_path = get_agent_dir().join("trust.json");
    let trust_obj = read_json_object(&trust_path);
    let decision = trust_obj.get(cwd).and_then(|v| v.as_bool());

    let settings = load_settings(Some(cwd));
    let default_policy = settings
        .user
        .get("defaultProjectTrust")
        .and_then(|v| v.as_str())
        .unwrap_or("ask")
        .to_string();

    let project_pi = Path::new(cwd).join(".pi");
    let has_project_config = project_pi.is_dir();

    TrustStatus {
        cwd: cwd.to_string(),
        decision,
        default_policy,
        has_project_config,
    }
}

pub fn set_project_trust(cwd: &str, decision: Option<bool>) -> Result<TrustStatus, String> {
    let trust_path = get_agent_dir().join("trust.json");
    let mut trust_obj = read_json_object(&trust_path);
    if let Some(map) = trust_obj.as_object_mut() {
        match decision {
            Some(val) => {
                map.insert(cwd.to_string(), Value::Bool(val));
            }
            None => {
                map.remove(cwd);
            }
        }
    }
    write_json_atomic(&trust_path, &trust_obj, false)?;
    Ok(get_trust_status(cwd))
}

pub fn save_provider_api_key(
    provider: &str,
    api_key: &str,
    extra_env: Option<BTreeMap<String, String>>,
) -> Result<(), String> {
    let prov = provider.trim();
    let key = api_key.trim();
    if prov.is_empty() || key.is_empty() {
        return Err("Provider ID and API key are required".to_string());
    }

    let auth_path = get_agent_dir().join("auth.json");
    let mut auth_obj = read_json_object(&auth_path);
    let mut entry = Map::new();
    entry.insert("type".to_string(), Value::String("api_key".to_string()));
    entry.insert("key".to_string(), Value::String(key.to_string()));

    if let Some(env_map) = extra_env {
        let filtered: Map<String, Value> = env_map
            .into_iter()
            .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
            .map(|(k, v)| (k.trim().to_string(), Value::String(v.trim().to_string())))
            .collect();
        if !filtered.is_empty() {
            entry.insert("env".to_string(), Value::Object(filtered));
        }
    }

    if let Some(map) = auth_obj.as_object_mut() {
        map.insert(prov.to_string(), Value::Object(entry));
    }

    write_json_atomic(&auth_path, &auth_obj, true)?;
    Ok(())
}

pub fn remove_provider_auth(provider: &str) -> Result<bool, String> {
    let prov = provider.trim();
    let auth_path = get_agent_dir().join("auth.json");
    if !auth_path.is_file() {
        return Ok(false);
    }
    let mut auth_obj = read_json_object(&auth_path);
    let removed = auth_obj
        .as_object_mut()
        .map(|m| m.remove(prov).is_some())
        .unwrap_or(false);
    if removed {
        write_json_atomic(&auth_path, &auth_obj, true)?;
    }
    Ok(removed)
}

fn mask_api_key_hint(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with('!')
        || trimmed.starts_with('$')
        || trimmed
            .chars()
            .all(|c| c.is_ascii_uppercase() || c == '_' || c.is_ascii_digit())
    {
        return trimmed.to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        "••••••••".to_string()
    } else {
        let head: String = chars[..4].iter().collect();
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("{}••••{}", head, tail)
    }
}

pub fn load_custom_providers() -> Vec<CustomProviderConfig> {
    let models_path = get_agent_dir().join("models.json");
    let root = read_json_object(&models_path);
    let Some(providers) = root.get("providers").and_then(|v| v.as_object()) else {
        return Vec::new();
    };

    let mut result = Vec::new();
    for (pid, pval) in providers {
        let Some(pobj) = pval.as_object() else {
            continue;
        };
        let raw_key = pobj
            .get("apiKey")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty());

        let models = pobj
            .get("models")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|m| {
                        let mobj = m.as_object()?;
                        let id = mobj.get("id")?.as_str()?.to_string();
                        let supports_image = mobj
                            .get("input")
                            .and_then(|v| v.as_array())
                            .map(|inputs| inputs.iter().any(|x| x.as_str() == Some("image")))
                            .unwrap_or(false);
                        Some(CustomModelSpec {
                            id,
                            name: mobj
                                .get("name")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            api: mobj
                                .get("api")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            reasoning: mobj
                                .get("reasoning")
                                .and_then(|v| v.as_bool())
                                .unwrap_or(false),
                            supports_image,
                            context_window: mobj.get("contextWindow").and_then(|v| v.as_u64()),
                            max_tokens: mobj.get("maxTokens").and_then(|v| v.as_u64()),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();

        result.push(CustomProviderConfig {
            id: pid.clone(),
            name: pobj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            base_url: pobj
                .get("baseUrl")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            api: pobj
                .get("api")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            has_api_key: raw_key.is_some(),
            api_key_hint: raw_key.map(mask_api_key_hint),
            auth_header: pobj
                .get("authHeader")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            models,
        });
    }

    result.sort_by(|a, b| a.id.cmp(&b.id));
    result
}

pub fn save_custom_provider(
    payload: SaveCustomProviderPayload,
) -> Result<Vec<CustomProviderConfig>, String> {
    let new_id = payload.id.trim().to_string();
    if new_id.is_empty() {
        return Err("Provider ID 不能为空".to_string());
    }

    let models_path = get_agent_dir().join("models.json");
    let mut root = read_json_object(&models_path);
    let root_map = root.as_object_mut().ok_or("Invalid models.json root")?;
    let providers_val = root_map
        .entry("providers".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    if !providers_val.is_object() {
        *providers_val = Value::Object(Map::new());
    }
    let providers_map = providers_val.as_object_mut().unwrap();

    // Preserve unknown/advanced fields (compat, headers, cost, modelOverrides, etc.)
    let lookup_key = payload
        .original_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&new_id);
    let mut existing_obj = providers_map
        .get(lookup_key)
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    // Index existing models by ID so we preserve their `cost`, `compat`, `headers`, etc.
    let existing_models_by_id: std::collections::HashMap<String, Map<String, Value>> = existing_obj
        .get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let obj = m.as_object()?;
                    let mid = obj.get("id")?.as_str()?.to_string();
                    Some((mid, obj.clone()))
                })
                .collect()
        })
        .unwrap_or_default();

    if let Some(name) = payload
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        existing_obj.insert("name".to_string(), Value::String(name.to_string()));
    } else {
        existing_obj.remove("name");
    }

    if let Some(url) = payload
        .base_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        existing_obj.insert("baseUrl".to_string(), Value::String(url.to_string()));
    } else {
        existing_obj.remove("baseUrl");
    }

    if let Some(api) = payload
        .api
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        existing_obj.insert("api".to_string(), Value::String(api.to_string()));
    } else {
        existing_obj.remove("api");
    }

    if payload.clear_api_key == Some(true) {
        existing_obj.remove("apiKey");
    } else if let Some(key) = payload
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        existing_obj.insert("apiKey".to_string(), Value::String(key.to_string()));
    }

    if let Some(auth_header) = payload.auth_header {
        if auth_header {
            existing_obj.insert("authHeader".to_string(), Value::Bool(true));
        } else {
            existing_obj.remove("authHeader");
        }
    }

    let mut next_models: Vec<Value> = Vec::new();
    for m in payload.models {
        let mid = m.id.trim().to_string();
        if mid.is_empty() {
            continue;
        }
        let mut mobj = existing_models_by_id.get(&mid).cloned().unwrap_or_default();
        mobj.insert("id".to_string(), Value::String(mid));
        if let Some(n) = m.name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            mobj.insert("name".to_string(), Value::String(n.to_string()));
        } else {
            mobj.remove("name");
        }
        if let Some(a) = m.api.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            mobj.insert("api".to_string(), Value::String(a.to_string()));
        } else {
            mobj.remove("api");
        }
        mobj.insert("reasoning".to_string(), Value::Bool(m.reasoning));
        let input_arr = if m.supports_image {
            vec![
                Value::String("text".to_string()),
                Value::String("image".to_string()),
            ]
        } else {
            vec![Value::String("text".to_string())]
        };
        mobj.insert("input".to_string(), Value::Array(input_arr));
        if let Some(cw) = m.context_window {
            mobj.insert("contextWindow".to_string(), Value::from(cw));
        }
        if let Some(mt) = m.max_tokens {
            mobj.insert("maxTokens".to_string(), Value::from(mt));
        }
        next_models.push(Value::Object(mobj));
    }

    if !next_models.is_empty() {
        existing_obj.insert("models".to_string(), Value::Array(next_models));
    } else {
        existing_obj.remove("models");
    }

    // Handle provider rename cleanly
    if let Some(orig) = payload
        .original_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        if orig != new_id {
            providers_map.remove(orig);
        }
    }
    providers_map.insert(new_id, Value::Object(existing_obj));

    write_json_atomic(&models_path, &root, true)?;
    Ok(load_custom_providers())
}

pub fn delete_custom_provider(provider_id: &str) -> Result<Vec<CustomProviderConfig>, String> {
    let pid = provider_id.trim();
    let models_path = get_agent_dir().join("models.json");
    if !models_path.is_file() {
        return Ok(Vec::new());
    }
    let mut root = read_json_object(&models_path);
    if let Some(providers_map) = root.get_mut("providers").and_then(|v| v.as_object_mut()) {
        providers_map.remove(pid);
    }
    write_json_atomic(&models_path, &root, true)?;
    Ok(load_custom_providers())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeybindingsLoadResult {
    pub bindings: Value,
    pub error: Option<String>,
}

pub fn load_keybindings_in(path: &Path) -> KeybindingsLoadResult {
    if !path.is_file() {
        return KeybindingsLoadResult {
            bindings: Value::Object(Map::new()),
            error: None,
        };
    }
    match fs::read_to_string(path) {
        Ok(raw) => match serde_json::from_str::<Value>(&raw) {
            Ok(val) if val.is_object() => KeybindingsLoadResult {
                bindings: val,
                error: None,
            },
            Ok(_) => KeybindingsLoadResult {
                bindings: Value::Object(Map::new()),
                error: Some("keybindings.json must contain a JSON object".to_string()),
            },
            Err(err) => KeybindingsLoadResult {
                bindings: Value::Object(Map::new()),
                error: Some(format!("Invalid keybindings.json: {}", err)),
            },
        },
        Err(err) => KeybindingsLoadResult {
            bindings: Value::Object(Map::new()),
            error: Some(format!("Failed reading keybindings.json: {}", err)),
        },
    }
}

pub fn load_keybindings() -> KeybindingsLoadResult {
    let path = get_agent_dir().join("keybindings.json");
    load_keybindings_in(&path)
}

pub fn load_changelog() -> Result<String, String> {
    let install = detect_pi_installation()?;
    if let Some(pkg_dir) = install.package_dir {
        let path = PathBuf::from(pkg_dir).join("CHANGELOG.md");
        if path.is_file() {
            let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
            // Return first ~120KB so UI stays snappy
            let truncated: String = content.chars().take(120_000).collect();
            return Ok(truncated);
        }
    }
    Err("Pi CLI CHANGELOG.md could not be found in installed package".to_string())
}

/// Fast `.gitignore`-aware file search for `@file` mentions in the active workspace.
pub fn search_workspace_files(cwd: &str, query: &str, limit: usize) -> Vec<WorkspaceFileEntry> {
    let root = Path::new(cwd);
    if !root.is_dir() {
        return Vec::new();
    }

    let q = query.trim().to_lowercase();
    let max_results = limit.clamp(1, 100);
    let mut scored: Vec<(i32, WorkspaceFileEntry)> = Vec::new();

    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_depth(Some(8))
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !matches!(
                name.as_ref(),
                ".git" | "node_modules" | "target" | ".next" | "dist" | "__pycache__" | ".venv"
            )
        })
        .build();

    let mut visited = 0usize;
    for result in walker {
        if visited >= 6000 {
            break;
        }
        let Ok(entry) = result else { continue };
        let path = entry.path();
        if path == root {
            continue;
        }
        visited += 1;
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);

        if q.is_empty() {
            // Prefer shallower entries when query is empty
            let depth = rel_str.matches('/').count() as i32;
            scored.push((
                depth * 10 + if is_dir { 1 } else { 0 },
                WorkspaceFileEntry {
                    path: rel_str,
                    is_dir,
                },
            ));
        } else if let Some(score) = fuzzy_score(&rel_str.to_lowercase(), &q) {
            scored.push((
                score,
                WorkspaceFileEntry {
                    path: rel_str,
                    is_dir,
                },
            ));
        }
    }

    scored.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.path.cmp(&b.1.path)));
    scored
        .into_iter()
        .take(max_results)
        .map(|(_, e)| e)
        .collect()
}

fn fuzzy_score(haystack_raw: &str, needle_raw: &str) -> Option<i32> {
    let haystack = haystack_raw.to_lowercase();
    let needle = needle_raw.to_lowercase();
    // Exact filename prefix gets highest priority (lowest score)
    let file_name = haystack.rsplit('/').next().unwrap_or(haystack.as_str());
    if file_name == needle {
        return Some(0);
    }
    if file_name.starts_with(&needle) {
        return Some(10 + haystack.len() as i32);
    }
    if haystack.starts_with(&needle) {
        return Some(25 + haystack.len() as i32);
    }
    if let Some(pos) = file_name.find(&needle) {
        return Some(40 + pos as i32 + haystack.len() as i32);
    }
    if let Some(pos) = haystack.find(&needle) {
        return Some(80 + pos as i32 + haystack.len() as i32);
    }

    // Subsequence match
    let mut n_chars = needle.chars();
    let mut current = n_chars.next()?;
    let mut gaps = 0i32;
    for ch in haystack.chars() {
        if ch == current {
            match n_chars.next() {
                Some(next) => current = next,
                None => return Some(200 + gaps + haystack.len() as i32),
            }
        } else {
            gaps += 1;
        }
    }
    None
}

pub fn read_image_as_base64(file_path: &str) -> Result<ImageAttachmentPayload, String> {
    let path = expand_tilde(file_path.trim());
    let bytes = fs::read(&path).map_err(|e| format!("Failed reading image: {}", e))?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("Image exceeds 20 MB limit".to_string());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return Err(format!("Unsupported image format: .{}", ext)),
    }
    .to_string();

    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("image")
        .to_string();

    Ok(ImageAttachmentPayload {
        data: base64::engine::general_purpose::STANDARD.encode(&bytes),
        mime_type,
        name,
    })
}

/// Share exported HTML via GitHub Gist (`gh` CLI), matching Pi CLI `/share`.
pub fn share_html_via_gist(
    html_path: &str,
    session_name: Option<&str>,
) -> Result<ShareResult, String> {
    let path = PathBuf::from(html_path);
    if !path.is_file() {
        return Err("Exported HTML file not found".to_string());
    }

    let desc = match session_name {
        Some(n) if !n.trim().is_empty() => format!("Pi session: {}", n.trim()),
        _ => "Pi session export".to_string(),
    };

    let mut gh_cmd = Command::new("gh");
    gh_cmd
        .args(["gist", "create", "--desc", &desc, html_path])
        .env("PATH", build_enriched_path());
    configure_std_command(&mut gh_cmd);
    let output = gh_cmd.output().map_err(|e| {
        format!(
            "GitHub CLI (`gh`) not available ({}). HTML saved locally at {}",
            e, html_path
        )
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "Failed to create GitHub gist: {}. HTML saved at {}",
            stderr, html_path
        ));
    }

    let gist_url = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let gist_id = gist_url.rsplit('/').next().unwrap_or("");
    let viewer_url = if !gist_id.is_empty() {
        format!("https://pi.dev/session/#{}", gist_id)
    } else {
        gist_url.clone()
    };

    Ok(ShareResult {
        destination: "gist".to_string(),
        url: Some(viewer_url),
        local_path: Some(html_path.to_string()),
        message: format!("Shared private gist: {}", gist_url),
    })
}

/// Create a sanitized Pi diagnostics / bug report zip (never includes API keys or OAuth tokens).
pub fn export_bug_report_zip(
    description: &str,
    include_session_path: Option<&str>,
    stderr_logs: &[String],
    output_path: Option<&str>,
) -> Result<String, String> {
    let dest = match output_path {
        Some(p) if !p.trim().is_empty() => expand_tilde(p.trim()),
        _ => {
            let ts = chrono::Utc::now().format("%Y%m%d-%H%M%S");
            dirs::download_dir()
                .or_else(dirs::home_dir)
                .unwrap_or_else(|| PathBuf::from("."))
                .join(format!("pi-bug-report-{}.zip", ts))
        }
    };

    let file = fs::File::create(&dest).map_err(|e| format!("Failed creating zip: {}", e))?;
    let mut zip = zip::ZipWriter::new(file);
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    let install = detect_pi_installation().ok();
    let settings = load_settings(None);
    let summary = serde_json::json!({
        "generatedAt": chrono::Utc::now().to_rfc3339(),
        "desktopVersion": env!("CARGO_PKG_VERSION"),
        "piCompatVersion": crate::pi_locator::PI_COMPAT_VERSION,
        "piCliVersion": install.as_ref().and_then(|i| i.version.clone()),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "description": description,
        "userSettings": settings.user,
    });

    zip.start_file("report.json", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(
        serde_json::to_string_pretty(&summary)
            .unwrap_or_default()
            .as_bytes(),
    )
    .map_err(|e| e.to_string())?;

    zip.start_file("stderr.log", opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(stderr_logs.join("\n").as_bytes())
        .map_err(|e| e.to_string())?;

    if let Some(sp) = include_session_path {
        let sp_path = PathBuf::from(sp);
        if sp_path.is_file() {
            if let Ok(session_bytes) = fs::read(&sp_path) {
                zip.start_file("session.jsonl", opts)
                    .map_err(|e| e.to_string())?;
                zip.write_all(&session_bytes).map_err(|e| e.to_string())?;
            }
        }
    }

    zip.finish().map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

/// Write Pi CLI compatible diagnostic log to `<agent-dir>/pi-debug.log` (for `/debug`).
pub fn write_debug_log(content: &str) -> Result<String, String> {
    let agent_dir = get_agent_dir();
    fs::create_dir_all(&agent_dir).map_err(|e| e.to_string())?;
    let path = agent_dir.join("pi-debug.log");
    fs::write(&path, content).map_err(|e| format!("Failed writing pi-debug.log: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

pub fn get_default_workspace() -> String {
    if let Ok(cwd) = std::env::current_dir() {
        // Avoid defaulting to `/` on macOS Finder or system/install dirs on Windows shortcuts
        #[cfg(windows)]
        let is_system_or_app_dir = {
            let lower = cwd.to_string_lossy().to_ascii_lowercase();
            let same_as_exe_dir = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d == cwd))
                .unwrap_or(false);
            same_as_exe_dir
                || lower.contains("\\windows\\system32")
                || lower.contains("\\program files")
                || lower.contains("\\appdata\\local\\pi desktop")
        };
        #[cfg(not(windows))]
        let is_system_or_app_dir = cwd == Path::new("/");

        if !is_system_or_app_dir && cwd.is_dir() {
            return cwd.to_string_lossy().to_string();
        }
    }
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .to_string_lossy()
        .to_string()
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn strip_line_suffix(raw: &str) -> &str {
    // Strip `#L10` / `#L10-L20` markdown anchors first
    let without_hash = match raw.rfind("#L") {
        Some(idx)
            if raw[idx + 2..]
                .chars()
                .all(|c| c.is_ascii_digit() || c == '-' || c == 'L') =>
        {
            &raw[..idx]
        }
        _ => raw,
    };

    // Strip trailing `:123`, `:123-456`, `:123:45` after the last path separator
    let sep_pos = without_hash.rfind(['/', '\\']).map(|i| i + 1).unwrap_or(0);
    let tail = &without_hash[sep_pos..];
    if let Some(colon_rel) = tail.find(':') {
        let suffix = &tail[colon_rel + 1..];
        if !suffix.is_empty()
            && suffix
                .chars()
                .all(|c| c.is_ascii_digit() || c == '-' || c == ':')
            && suffix.chars().any(|c| c.is_ascii_digit())
        {
            return &without_hash[..sep_pos + colon_rel];
        }
    }
    without_hash
}

fn normalize_lexical_path(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push(comp.as_os_str());
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub fn resolve_local_path(raw: &str, cwd: Option<&str>) -> ResolvedLocalPath {
    let trimmed = raw
        .trim()
        .trim_matches(|c| c == '`' || c == '"' || c == '\'')
        .trim();

    let decoded = if let Some(rest) = trimmed
        .strip_prefix("file://")
        .or_else(|| trimmed.strip_prefix("FILE://"))
    {
        let no_host = rest.strip_prefix("localhost").unwrap_or(rest);
        let no_query = no_host.split('?').next().unwrap_or(no_host);
        let raw_decoded = percent_decode_utf8(no_query);
        // Normalize Windows file URLs (`file:///C:/Users/...` -> `C:/Users/...`)
        let bytes = raw_decoded.as_bytes();
        if bytes.len() >= 3
            && bytes[0] == b'/'
            && bytes[1].is_ascii_alphabetic()
            && bytes[2] == b':'
        {
            raw_decoded[1..].to_string()
        } else {
            raw_decoded
        }
    } else {
        trimmed.to_string()
    };

    let without_at = decoded.strip_prefix('@').unwrap_or(&decoded);
    let clean = strip_line_suffix(without_at).trim();

    let expanded = expand_tilde(clean);
    let joined = if expanded.is_absolute() {
        expanded
    } else if let Some(dir) = cwd.map(str::trim).filter(|d| !d.is_empty()) {
        Path::new(dir).join(expanded)
    } else {
        expanded
    };

    let normalized = normalize_lexical_path(&joined);
    let exists = normalized.exists();
    let is_dir = normalized.is_dir();
    let is_file = normalized.is_file();

    let existing_parent = if exists {
        normalized.parent().map(|p| p.to_string_lossy().to_string())
    } else {
        let mut cur = normalized.parent();
        let mut found = None;
        while let Some(p) = cur {
            if p.exists() {
                found = Some(p.to_string_lossy().to_string());
                break;
            }
            cur = p.parent();
        }
        found
    };

    ResolvedLocalPath {
        path: normalized.to_string_lossy().to_string(),
        exists,
        is_dir,
        is_file,
        existing_parent,
    }
}

/// Put a local file or folder onto the OS clipboard as a native file reference
/// (so `Cmd+V` / `Ctrl+V` pastes the actual file into Finder, File Explorer, Slack, Feishu, WeChat, etc.).
pub fn copy_file_to_clipboard(path: &str) -> Result<(), String> {
    let target = Path::new(path.trim());
    if !target.exists() {
        return Err(format!("File does not exist: {}", target.display()));
    }
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                "set the clipboard to (POSIX file (item 1 of argv))",
                "-e",
                "end run",
                "--",
            ])
            .arg(target.as_os_str())
            .output()
            .map_err(|e| format!("Failed invoking osascript: {}", e))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "Failed copying file to macOS clipboard".to_string()
            } else {
                stderr
            });
        }
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let canonical = std::fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
        let mut clean_path = canonical.to_string_lossy().to_string();
        if let Some(stripped) = clean_path.strip_prefix(r"\\?\") {
            clean_path = stripped.to_string();
        }
        let mut cmd = Command::new("powershell");
        cmd.args([
            "-NoProfile",
            "-STA",
            "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; $c = New-Object System.Collections.Specialized.StringCollection; [void]$c.Add($env:PI_CLIP_PATH); [System.Windows.Forms.Clipboard]::SetFileDropList($c)",
        ])
        .env("PI_CLIP_PATH", &clean_path);
        configure_std_command(&mut cmd);
        let output = cmd
            .output()
            .map_err(|e| format!("Failed invoking PowerShell clipboard helper: {}", e))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "Failed copying file to Windows clipboard".to_string()
            } else {
                stderr
            });
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Err("Native file clipboard copy is supported on macOS and Windows".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuzzy_score_ranks_filename_prefix_first() {
        let s1 = fuzzy_score("src/components/Composer.tsx", "comp").unwrap();
        let s2 = fuzzy_score("src/components/Sidebar.tsx", "comp").unwrap();
        assert!(s1 < s2);
    }

    #[test]
    fn merge_json_patch_preserves_unrelated_keys() {
        let mut base = serde_json::json!({ "theme": "dark", "compaction": { "enabled": true, "reserveTokens": 16384 } });
        let patch = serde_json::json!({ "compaction": { "enabled": false } });
        merge_json_patch(&mut base, patch);
        assert_eq!(base["theme"], "dark");
        assert_eq!(base["compaction"]["enabled"], false);
        assert_eq!(base["compaction"]["reserveTokens"], 16384);
    }

    #[test]
    fn masks_literal_keys_while_keeping_env_and_cmd_hints() {
        assert_eq!(mask_api_key_hint("sk-1234567890abcdef"), "sk-1••••cdef");
        assert_eq!(mask_api_key_hint("$OPENAI_API_KEY"), "$OPENAI_API_KEY");
        assert_eq!(mask_api_key_hint("!op read op://key"), "!op read op://key");
    }

    #[test]
    fn load_keybindings_reports_invalid_json_and_falls_back() {
        let tmp = std::env::temp_dir().join(format!("pi_cfg_kb_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let missing = load_keybindings_in(&tmp.join("missing.json"));
        assert!(missing.error.is_none());
        assert_eq!(missing.bindings, serde_json::json!({}));

        let valid_path = tmp.join("valid.json");
        fs::write(&valid_path, r#"{"app.interrupt": "ctrl+c"}"#).unwrap();
        let valid = load_keybindings_in(&valid_path);
        assert!(valid.error.is_none());
        assert_eq!(valid.bindings["app.interrupt"], "ctrl+c");

        let invalid_path = tmp.join("invalid.json");
        fs::write(&invalid_path, r#"{"app.interrupt": "ctrl+c",}"#).unwrap();
        let invalid = load_keybindings_in(&invalid_path);
        assert!(invalid.error.is_some());
        assert_eq!(invalid.bindings, serde_json::json!({}));

        let non_obj_path = tmp.join("array.json");
        fs::write(&non_obj_path, r#"["ctrl+c"]"#).unwrap();
        let non_obj = load_keybindings_in(&non_obj_path);
        assert!(non_obj.error.is_some());
        assert_eq!(non_obj.bindings, serde_json::json!({}));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn resolve_local_path_handles_file_urls_line_suffixes_and_relative_paths() {
        let tmp = std::env::temp_dir().join(format!("pi_cfg_res_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let sub = tmp.join("src");
        fs::create_dir_all(&sub).unwrap();
        let sample = sub.join("my file.ts");
        fs::write(&sample, "export const x = 1;\n").unwrap();

        let cwd = tmp.to_string_lossy().to_string();
        let r1 = resolve_local_path("@src/my file.ts:10-20", Some(&cwd));
        assert!(r1.exists && r1.is_file);
        assert!(r1.path.replace('\\', "/").ends_with("src/my file.ts"));

        let cwd_url_part = cwd.replace('\\', "/");
        let file_url = if cwd_url_part.starts_with('/') {
            format!("file://{}/src/my%20file.ts#L1-L5", cwd_url_part)
        } else {
            format!("file:///{}/src/my%20file.ts#L1-L5", cwd_url_part)
        };
        let r2 = resolve_local_path(&file_url, None);
        assert!(r2.exists && r2.is_file);
        assert!(r2.path.replace('\\', "/").ends_with("src/my file.ts"));

        // Windows file URL normalization (`file:///C:/Users/...` -> `C:/Users/...`)
        let win_url = resolve_local_path("file:///C:/Users/demo/app.ts#L42", None);
        assert_eq!(win_url.path.replace('\\', "/"), "C:/Users/demo/app.ts");

        let missing = resolve_local_path("src/missing.ts", Some(&cwd));
        assert!(!missing.exists);
        assert_eq!(
            missing.existing_parent.as_deref(),
            Some(sub.to_string_lossy().as_ref())
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
