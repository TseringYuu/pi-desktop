use super::{read_json_object, run_pi_cli, write_json_atomic, CliCommandResult};
use crate::pi_locator::get_agent_dir;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

// ============================================================================
// MCP Servers (~/.pi/agent/mcp.json & <cwd>/.pi/mcp.json)
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct McpOAuthConfig {
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub client_name: Option<String>,
    pub scope: Option<String>,
    pub callback_port: Option<u16>,
    pub callback_url: Option<String>,
    pub client_registration: Option<String>,
    pub auth_server_metadata_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerView {
    pub name: String,
    /// "user" | "project"
    pub scope: String,
    /// True when defined in user mcp.json and overridden in project mcp.json
    pub has_project_override: bool,
    /// "stdio" | "http"
    pub transport: String,
    pub enabled: bool,
    pub exposure: String,
    /// "auto" | "2026-07-28"
    pub protocol: String,
    pub description: Option<String>,
    pub timeout: Option<u64>,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub env: BTreeMap<String, String>,
    pub url: Option<String>,
    pub headers: BTreeMap<String, String>,
    pub oauth: Option<McpOAuthConfig>,
    /// Pi 1.9.0 provider credential forwarding (`auth: { provider }`)
    pub auth_provider: Option<String>,
    pub has_oauth_credentials: bool,
    pub has_auth_header: bool,
    pub tool_exposure: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigSnapshot {
    pub user_path: String,
    pub project_path: Option<String>,
    pub auto_enable_codemode: bool,
    pub servers: Vec<McpServerView>,
    pub log_tail: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMcpServerPayload {
    pub name: String,
    pub original_name: Option<String>,
    /// "stdio" | "http"
    pub transport: String,
    pub enabled: Option<bool>,
    pub exposure: Option<String>,
    /// "auto" | "2026-07-28"
    pub protocol: Option<String>,
    pub description: Option<String>,
    pub timeout: Option<u64>,
    pub command: Option<String>,
    pub args: Option<Vec<String>>,
    pub cwd: Option<String>,
    pub env: Option<BTreeMap<String, String>>,
    pub url: Option<String>,
    pub headers: Option<BTreeMap<String, String>>,
    pub oauth: Option<McpOAuthConfig>,
    /// Pi 1.9.0 provider token auth (`auth: { provider }`) — user-level HTTPS/loopback HTTP only
    pub auth_provider: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpDiagnosticsResult {
    pub success: bool,
    pub output: String,
    pub log_tail: String,
}

fn is_valid_mcp_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn is_project_override_only(entry: &Map<String, Value>) -> bool {
    !entry.contains_key("command") && !entry.contains_key("url") && !entry.contains_key("type")
}

fn normalize_exposure(raw: Option<&str>) -> String {
    match raw.unwrap_or("codemode").trim().to_lowercase().as_str() {
        "direct" => "direct".to_string(),
        "deferred" => "deferred".to_string(),
        "hidden" => "hidden".to_string(),
        "codemode" | "codemode-deferred" => "codemode".to_string(),
        _ => "codemode".to_string(),
    }
}

fn normalize_mcp_protocol(raw: Option<&str>) -> String {
    match raw.unwrap_or("auto").trim() {
        "2026-07-28" => "2026-07-28".to_string(),
        _ => "auto".to_string(),
    }
}

fn is_loopback_http_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("http://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return false;
    }
    if let Some(bracket_rest) = authority.strip_prefix('[') {
        let Some((host, after)) = bracket_rest.split_once(']') else {
            return false;
        };
        if !(after.is_empty() || after.starts_with(':')) {
            return false;
        }
        return host == "::1";
    }
    let host = authority.split(':').next().unwrap_or("");
    host == "localhost" || host == "127.0.0.1"
}

fn parse_string_map(val: Option<&Value>) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    if let Some(obj) = val.and_then(|v| v.as_object()) {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                out.insert(k.clone(), s.to_string());
            }
        }
    }
    out
}

fn parse_oauth_config(val: Option<&Value>) -> Option<McpOAuthConfig> {
    let obj = val.and_then(|v| v.as_object())?;
    if obj.is_empty() {
        return None;
    }
    Some(McpOAuthConfig {
        client_id: obj
            .get("clientId")
            .and_then(|v| v.as_str())
            .map(String::from),
        client_secret: obj
            .get("clientSecret")
            .and_then(|v| v.as_str())
            .map(String::from),
        client_name: obj
            .get("clientName")
            .and_then(|v| v.as_str())
            .map(String::from),
        scope: obj.get("scope").and_then(|v| v.as_str()).map(String::from),
        callback_port: obj
            .get("callbackPort")
            .and_then(|v| v.as_u64())
            .and_then(|n| u16::try_from(n).ok()),
        callback_url: obj
            .get("callbackUrl")
            .and_then(|v| v.as_str())
            .map(String::from),
        client_registration: obj
            .get("clientRegistration")
            .and_then(|v| v.as_str())
            .map(String::from),
        auth_server_metadata_url: obj
            .get("authServerMetadataUrl")
            .and_then(|v| v.as_str())
            .map(String::from),
    })
}

fn load_oauth_credential_keys(agent_dir: &Path) -> BTreeSet<String> {
    let mut keys = BTreeSet::new();
    let auth_path = agent_dir.join("mcp-auth.json");
    let obj = read_json_object(&auth_path);
    for (k, v) in obj {
        if v.is_object() {
            keys.insert(k.to_lowercase());
            if let Some(o) = v.as_object() {
                if let Some(server_name) = o.get("serverName").and_then(|s| s.as_str()) {
                    keys.insert(server_name.to_lowercase());
                }
            }
        }
    }
    keys
}

fn read_mcp_log_tail(agent_dir: &Path, max_lines: usize) -> String {
    let path = agent_dir.join("mcp.log");
    let Ok(content) = fs::read_to_string(&path) else {
        return String::new();
    };
    let lines: Vec<&str> = content.lines().collect();
    let start = lines.len().saturating_sub(max_lines);
    lines[start..].join("\n")
}

fn parse_mcp_entry(
    name: &str,
    scope: &str,
    entry: &Map<String, Value>,
    project_override: Option<&Map<String, Value>>,
    oauth_keys: &BTreeSet<String>,
) -> McpServerView {
    let transport = if entry.contains_key("url")
        || matches!(
            entry.get("type").and_then(|v| v.as_str()),
            Some("http") | Some("streamable-http")
        ) {
        "http".to_string()
    } else {
        "stdio".to_string()
    };

    let base_enabled = entry
        .get("enabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let enabled = project_override
        .and_then(|o| o.get("enabled").and_then(|v| v.as_bool()))
        .unwrap_or(base_enabled);

    let base_exposure = entry.get("exposure").and_then(|v| v.as_str());
    let effective_exposure = project_override
        .and_then(|o| o.get("exposure").and_then(|v| v.as_str()))
        .or(base_exposure);

    let mut tool_exposure = parse_string_map(entry.get("toolExposure"));
    if let Some(ov) = project_override {
        for (k, v) in parse_string_map(ov.get("toolExposure")) {
            tool_exposure.insert(k, v);
        }
    }

    let headers = parse_string_map(entry.get("headers"));
    let has_auth_header = headers
        .keys()
        .any(|k| k.eq_ignore_ascii_case("authorization"));

    let url = entry.get("url").and_then(|v| v.as_str()).map(String::from);
    let lower_name = name.to_lowercase();
    let has_oauth_credentials = oauth_keys.iter().any(|k| {
        k == &lower_name
            || k.starts_with(&format!("{}|", lower_name))
            || k.starts_with(&format!("{}:", lower_name))
            || url
                .as_deref()
                .map(|u| k.contains(&u.to_lowercase()))
                .unwrap_or(false)
    });

    let auth_provider = entry
        .get("auth")
        .and_then(|v| v.as_object())
        .and_then(|o| o.get("provider"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    McpServerView {
        name: name.to_string(),
        scope: scope.to_string(),
        has_project_override: project_override.is_some(),
        transport,
        enabled,
        exposure: normalize_exposure(effective_exposure),
        protocol: normalize_mcp_protocol(entry.get("protocol").and_then(|v| v.as_str())),
        description: entry
            .get("description")
            .and_then(|v| v.as_str())
            .map(String::from),
        timeout: entry.get("timeout").and_then(|v| v.as_u64()),
        command: entry
            .get("command")
            .and_then(|v| v.as_str())
            .map(String::from),
        args: entry
            .get("args")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        cwd: entry.get("cwd").and_then(|v| v.as_str()).map(String::from),
        env: parse_string_map(entry.get("env")),
        url,
        headers,
        oauth: parse_oauth_config(entry.get("oauth")),
        auth_provider,
        has_oauth_credentials,
        has_auth_header,
        tool_exposure,
    }
}

pub fn load_mcp_config_in(agent_dir: &Path, cwd: Option<&str>) -> McpConfigSnapshot {
    let user_path = agent_dir.join("mcp.json");
    let project_path = cwd
        .filter(|c| !c.trim().is_empty())
        .map(|c| PathBuf::from(c).join(".pi").join("mcp.json"));

    let user_root = read_json_object(&user_path);
    let project_root = project_path
        .as_deref()
        .map(read_json_object)
        .unwrap_or_default();

    let user_servers = user_root
        .get("mcpServers")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    let project_servers = project_root
        .get("mcpServers")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    let oauth_keys = load_oauth_credential_keys(agent_dir);
    let mut merged: BTreeMap<String, McpServerView> = BTreeMap::new();

    for (name, val) in &user_servers {
        let Some(entry) = val.as_object() else {
            continue;
        };
        let proj_override = project_servers
            .get(name)
            .and_then(|v| v.as_object())
            .filter(|o| is_project_override_only(o));
        merged.insert(
            name.clone(),
            parse_mcp_entry(name, "user", entry, proj_override, &oauth_keys),
        );
    }

    for (name, val) in &project_servers {
        let Some(entry) = val.as_object() else {
            continue;
        };
        if is_project_override_only(entry) && user_servers.contains_key(name) {
            continue;
        }
        merged.insert(
            name.clone(),
            parse_mcp_entry(name, "project", entry, None, &oauth_keys),
        );
    }

    let auto_enable_codemode = project_root
        .get("autoEnableCodemode")
        .or_else(|| user_root.get("autoEnableCodemode"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    McpConfigSnapshot {
        user_path: user_path.to_string_lossy().to_string(),
        project_path: project_path.map(|p| p.to_string_lossy().to_string()),
        auto_enable_codemode,
        servers: merged.into_values().collect(),
        log_tail: read_mcp_log_tail(agent_dir, 40),
    }
}

pub fn load_mcp_config(cwd: Option<&str>) -> McpConfigSnapshot {
    load_mcp_config_in(&get_agent_dir(), cwd)
}

pub fn save_mcp_server_in(
    agent_dir: &Path,
    scope: &str,
    cwd: Option<&str>,
    payload: SaveMcpServerPayload,
) -> Result<McpConfigSnapshot, String> {
    let name = payload.name.trim().to_string();
    if !is_valid_mcp_name(&name) {
        return Err(
            "Invalid MCP server name (use only ASCII letters, digits, '-' and '_')".to_string(),
        );
    }

    let target_path = if scope == "project" {
        let dir = cwd
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| "No active project workspace selected".to_string())?;
        PathBuf::from(dir).join(".pi").join("mcp.json")
    } else {
        agent_dir.join("mcp.json")
    };

    let mut root = read_json_object(&target_path);
    let mut servers = root
        .get("mcpServers")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    let existing = payload
        .original_name
        .as_deref()
        .and_then(|orig| servers.get(orig))
        .or_else(|| servers.get(&name))
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    let mut entry = existing;
    entry.remove("type");

    let transport = payload.transport.trim().to_lowercase();
    if transport == "http" || transport == "streamable-http" {
        let url = payload
            .url
            .as_deref()
            .map(str::trim)
            .filter(|u| !u.is_empty())
            .ok_or_else(|| "HTTP MCP server requires a URL".to_string())?;
        if !url.starts_with("http://") && !url.starts_with("https://") {
            return Err("MCP server URL must start with http:// or https://".to_string());
        }
        entry.remove("command");
        entry.remove("args");
        entry.remove("env");
        entry.remove("cwd");
        entry.insert("url".to_string(), Value::String(url.to_string()));

        if let Some(headers) = payload.headers {
            let cleaned: Map<String, Value> = headers
                .into_iter()
                .filter(|(k, v)| !k.trim().is_empty() && !v.trim().is_empty())
                .map(|(k, v)| (k.trim().to_string(), Value::String(v.trim().to_string())))
                .collect();
            if cleaned.is_empty() {
                entry.remove("headers");
            } else {
                entry.insert("headers".to_string(), Value::Object(cleaned));
            }
        }

        let mut using_provider_auth = false;
        if let Some(auth_prov_raw) = payload.auth_provider {
            let prov = auth_prov_raw.trim();
            if !prov.is_empty() {
                if scope == "project" {
                    return Err(
                        "MCP auth.provider is only allowed in user-level mcp.json".to_string()
                    );
                }
                if !url.to_ascii_lowercase().starts_with("https://") && !is_loopback_http_url(url) {
                    return Err(
                        "MCP auth.provider requires an https:// URL (or http:// on localhost/127.0.0.1/[::1])"
                            .to_string(),
                    );
                }
                let mut auth_obj = Map::new();
                auth_obj.insert("provider".to_string(), Value::String(prov.to_string()));
                entry.insert("auth".to_string(), Value::Object(auth_obj));
                entry.remove("oauth");
                using_provider_auth = true;
            } else {
                entry.remove("auth");
            }
        }

        if !using_provider_auth {
            if let Some(oauth) = payload.oauth {
                let mut o = Map::new();
                if let Some(v) = oauth.client_id.filter(|s| !s.trim().is_empty()) {
                    o.insert("clientId".to_string(), Value::String(v.trim().to_string()));
                }
                if let Some(v) = oauth.client_secret.filter(|s| !s.trim().is_empty()) {
                    o.insert(
                        "clientSecret".to_string(),
                        Value::String(v.trim().to_string()),
                    );
                }
                if let Some(v) = oauth.client_name.filter(|s| !s.trim().is_empty()) {
                    o.insert(
                        "clientName".to_string(),
                        Value::String(v.trim().to_string()),
                    );
                }
                if let Some(v) = oauth.scope.filter(|s| !s.trim().is_empty()) {
                    o.insert("scope".to_string(), Value::String(v.trim().to_string()));
                }
                if let Some(port) = oauth.callback_port {
                    o.insert("callbackPort".to_string(), Value::from(port));
                }
                if let Some(v) = oauth.callback_url.filter(|s| !s.trim().is_empty()) {
                    o.insert(
                        "callbackUrl".to_string(),
                        Value::String(v.trim().to_string()),
                    );
                }
                if let Some(v) = oauth
                    .client_registration
                    .filter(|s| !s.trim().is_empty() && s != "auto")
                {
                    o.insert(
                        "clientRegistration".to_string(),
                        Value::String(v.trim().to_string()),
                    );
                }
                if let Some(v) = oauth
                    .auth_server_metadata_url
                    .filter(|s| !s.trim().is_empty())
                {
                    o.insert(
                        "authServerMetadataUrl".to_string(),
                        Value::String(v.trim().to_string()),
                    );
                }
                if o.is_empty() {
                    entry.remove("oauth");
                } else {
                    entry.insert("oauth".to_string(), Value::Object(o));
                }
            }
        }
    } else {
        let command = payload
            .command
            .as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .ok_or_else(|| "stdio MCP server requires a command executable".to_string())?;
        entry.remove("url");
        entry.remove("headers");
        entry.remove("oauth");
        entry.remove("auth");
        entry.insert("command".to_string(), Value::String(command.to_string()));

        let args: Vec<Value> = payload
            .args
            .unwrap_or_default()
            .into_iter()
            .filter(|a| !a.is_empty())
            .map(Value::String)
            .collect();
        if args.is_empty() {
            entry.remove("args");
        } else {
            entry.insert("args".to_string(), Value::Array(args));
        }

        if let Some(dir) = payload.cwd.filter(|s| !s.trim().is_empty()) {
            entry.insert("cwd".to_string(), Value::String(dir.trim().to_string()));
        } else {
            entry.remove("cwd");
        }

        if let Some(env) = payload.env {
            let cleaned: Map<String, Value> = env
                .into_iter()
                .filter(|(k, _)| !k.trim().is_empty())
                .map(|(k, v)| (k.trim().to_string(), Value::String(v)))
                .collect();
            if cleaned.is_empty() {
                entry.remove("env");
            } else {
                entry.insert("env".to_string(), Value::Object(cleaned));
            }
        }
    }

    if let Some(desc) = payload.description {
        if desc.trim().is_empty() {
            entry.remove("description");
        } else {
            entry.insert(
                "description".to_string(),
                Value::String(desc.trim().to_string()),
            );
        }
    }

    if let Some(timeout) = payload.timeout {
        if timeout > 0 && timeout != 60 {
            entry.insert("timeout".to_string(), Value::from(timeout));
        } else {
            entry.remove("timeout");
        }
    }

    if let Some(enabled) = payload.enabled {
        if enabled {
            entry.remove("enabled");
        } else {
            entry.insert("enabled".to_string(), Value::Bool(false));
        }
    }

    if let Some(exp) = payload.exposure {
        let norm = normalize_exposure(Some(&exp));
        if norm == "codemode" {
            entry.remove("exposure");
        } else {
            entry.insert("exposure".to_string(), Value::String(norm));
        }
    }

    if let Some(proto) = payload.protocol {
        let norm = normalize_mcp_protocol(Some(&proto));
        if norm == "2026-07-28" {
            entry.insert("protocol".to_string(), Value::String(norm));
        } else {
            entry.remove("protocol");
        }
    }

    if let Some(orig) = payload.original_name.as_deref() {
        if orig != name {
            servers.remove(orig);
        }
    }
    servers.insert(name, Value::Object(entry));
    if !root.contains_key("$schema") {
        root.insert(
            "$schema".to_string(),
            Value::String("https://pi.dev/schemas/mcp.schema.json".to_string()),
        );
    }
    root.insert("mcpServers".to_string(), Value::Object(servers));

    write_json_atomic(&target_path, &Value::Object(root))?;
    Ok(load_mcp_config_in(agent_dir, cwd))
}

pub fn save_mcp_server(
    scope: &str,
    cwd: Option<&str>,
    payload: SaveMcpServerPayload,
) -> Result<McpConfigSnapshot, String> {
    save_mcp_server_in(&get_agent_dir(), scope, cwd, payload)
}

pub fn delete_mcp_server_in(
    agent_dir: &Path,
    scope: &str,
    cwd: Option<&str>,
    name: &str,
) -> Result<McpConfigSnapshot, String> {
    let target_path = if scope == "project" {
        let dir = cwd
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| "No active project workspace selected".to_string())?;
        PathBuf::from(dir).join(".pi").join("mcp.json")
    } else {
        agent_dir.join("mcp.json")
    };

    let mut root = read_json_object(&target_path);
    if let Some(servers) = root.get_mut("mcpServers").and_then(|v| v.as_object_mut()) {
        servers.remove(name);
    }
    write_json_atomic(&target_path, &Value::Object(root))?;
    Ok(load_mcp_config_in(agent_dir, cwd))
}

pub fn delete_mcp_server(
    scope: &str,
    cwd: Option<&str>,
    name: &str,
) -> Result<McpConfigSnapshot, String> {
    delete_mcp_server_in(&get_agent_dir(), scope, cwd, name)
}

pub fn set_mcp_server_state_in(
    agent_dir: &Path,
    scope: &str,
    cwd: Option<&str>,
    name: &str,
    enabled: Option<bool>,
    exposure: Option<String>,
) -> Result<McpConfigSnapshot, String> {
    if !is_valid_mcp_name(name) {
        return Err(format!("Invalid MCP server name: {}", name));
    }

    let target_path = if scope == "project" {
        let dir = cwd
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| "No active project workspace selected".to_string())?;
        PathBuf::from(dir).join(".pi").join("mcp.json")
    } else {
        agent_dir.join("mcp.json")
    };

    let mut root = read_json_object(&target_path);
    let mut servers = root
        .get("mcpServers")
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    let mut entry = servers
        .get(name)
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();

    let is_override = scope == "project" && is_project_override_only(&entry);

    if let Some(en) = enabled {
        if en && !is_override {
            entry.remove("enabled");
        } else {
            entry.insert("enabled".to_string(), Value::Bool(en));
        }
    }
    if let Some(exp) = exposure {
        let norm = normalize_exposure(Some(&exp));
        if norm == "codemode" && !is_override {
            entry.remove("exposure");
        } else {
            entry.insert("exposure".to_string(), Value::String(norm));
        }
    }

    servers.insert(name.to_string(), Value::Object(entry));
    root.insert("mcpServers".to_string(), Value::Object(servers));
    write_json_atomic(&target_path, &Value::Object(root))?;
    Ok(load_mcp_config_in(agent_dir, cwd))
}

pub fn set_mcp_server_state(
    scope: &str,
    cwd: Option<&str>,
    name: &str,
    enabled: Option<bool>,
    exposure: Option<String>,
) -> Result<McpConfigSnapshot, String> {
    set_mcp_server_state_in(&get_agent_dir(), scope, cwd, name, enabled, exposure)
}

pub fn check_mcp_status(cwd: Option<&str>) -> Result<McpDiagnosticsResult, String> {
    let args = vec!["mcp".to_string(), "list".to_string()];
    let res = run_pi_cli(&args, cwd)?;
    let combined = match (res.stdout.trim(), res.stderr.trim()) {
        ("", err) => err.to_string(),
        (out, "") => out.to_string(),
        (out, err) => format!("{}\n{}", out, err),
    };
    Ok(McpDiagnosticsResult {
        success: res.success,
        output: combined,
        log_tail: read_mcp_log_tail(&get_agent_dir(), 50),
    })
}

pub fn run_mcp_auth_action(
    action: &str,
    name: &str,
    cwd: Option<&str>,
) -> Result<CliCommandResult, String> {
    if !is_valid_mcp_name(name) {
        return Err(format!("Invalid MCP server name: {}", name));
    }
    let sub = match action {
        "login" => "login",
        "logout" => "logout",
        _ => return Err(format!("Unsupported MCP auth action: {}", action)),
    };
    let args = vec!["mcp".to_string(), sub.to_string(), name.to_string()];
    run_pi_cli(&args, cwd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manages_mcp_servers_and_project_overrides_cleanly() {
        let tmp = std::env::temp_dir().join(format!("pi_cap_mcp_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let agent = tmp.join("agent");
        let project = tmp.join("project");
        fs::create_dir_all(&agent).unwrap();
        fs::create_dir_all(&project).unwrap();
        let cwd = project.to_string_lossy().to_string();

        // Add user stdio server
        let snap = save_mcp_server_in(
            &agent,
            "user",
            Some(&cwd),
            SaveMcpServerPayload {
                name: "filesystem".to_string(),
                original_name: None,
                transport: "stdio".to_string(),
                enabled: Some(true),
                exposure: Some("direct".to_string()),
                protocol: Some("2026-07-28".to_string()),
                description: Some("Local files".to_string()),
                timeout: None,
                command: Some("npx".to_string()),
                args: Some(vec!["-y".to_string(), "mcp-fs".to_string()]),
                cwd: None,
                env: None,
                url: None,
                headers: None,
                oauth: None,
                auth_provider: None,
            },
        )
        .unwrap();

        assert_eq!(snap.servers.len(), 1);
        assert_eq!(snap.servers[0].name, "filesystem");
        assert_eq!(snap.servers[0].exposure, "direct");
        assert_eq!(snap.servers[0].protocol, "2026-07-28");
        assert!(snap.servers[0].enabled);

        // Verify $schema was written to user mcp.json
        let raw_mcp = read_json_object(&agent.join("mcp.json"));
        assert_eq!(
            raw_mcp.get("$schema").and_then(|v| v.as_str()),
            Some("https://pi.dev/schemas/mcp.schema.json")
        );

        // Project-level override disables user server without overwriting command/args
        let snap2 = set_mcp_server_state_in(
            &agent,
            "project",
            Some(&cwd),
            "filesystem",
            Some(false),
            None,
        )
        .unwrap();
        assert_eq!(snap2.servers.len(), 1);
        assert_eq!(snap2.servers[0].scope, "user");
        assert!(snap2.servers[0].has_project_override);
        assert!(!snap2.servers[0].enabled);
        assert_eq!(snap2.servers[0].command.as_deref(), Some("npx"));

        // User-level HTTPS HTTP server with Pi 1.9.0 provider token auth (`auth.provider`)
        let snap3 = save_mcp_server_in(
            &agent,
            "user",
            Some(&cwd),
            SaveMcpServerPayload {
                name: "private-api".to_string(),
                original_name: None,
                transport: "http".to_string(),
                enabled: Some(true),
                exposure: None,
                protocol: Some("auto".to_string()),
                description: None,
                timeout: None,
                command: None,
                args: None,
                cwd: None,
                env: None,
                url: Some("https://mcp.example.com/v1".to_string()),
                headers: None,
                oauth: None,
                auth_provider: Some("anthropic".to_string()),
            },
        )
        .unwrap();
        let api_srv = snap3
            .servers
            .iter()
            .find(|s| s.name == "private-api")
            .unwrap();
        assert_eq!(api_srv.protocol, "auto");
        assert_eq!(api_srv.auth_provider.as_deref(), Some("anthropic"));

        // Project-level auth.provider MUST be rejected
        assert!(save_mcp_server_in(
            &agent,
            "project",
            Some(&cwd),
            SaveMcpServerPayload {
                name: "proj-auth".to_string(),
                original_name: None,
                transport: "http".to_string(),
                enabled: None,
                exposure: None,
                protocol: None,
                description: None,
                timeout: None,
                command: None,
                args: None,
                cwd: None,
                env: None,
                url: Some("https://mcp.example.com/v1".to_string()),
                headers: None,
                oauth: None,
                auth_provider: Some("anthropic".to_string()),
            },
        )
        .is_err());

        // Non-HTTPS non-loopback auth.provider MUST be rejected (including userinfo spoofing)
        for bad_url in [
            "http://mcp.example.com/v1",
            "http://localhost@evil.com/v1",
            "http://localhost.evil.com/v1",
        ] {
            assert!(save_mcp_server_in(
                &agent,
                "user",
                Some(&cwd),
                SaveMcpServerPayload {
                    name: "insecure-auth".to_string(),
                    original_name: None,
                    transport: "http".to_string(),
                    enabled: None,
                    exposure: None,
                    protocol: None,
                    description: None,
                    timeout: None,
                    command: None,
                    args: None,
                    cwd: None,
                    env: None,
                    url: Some(bad_url.to_string()),
                    headers: None,
                    oauth: None,
                    auth_provider: Some("openai".to_string()),
                },
            )
            .is_err());
        }

        // Loopback HTTP with auth.provider is allowed
        assert!(save_mcp_server_in(
            &agent,
            "user",
            Some(&cwd),
            SaveMcpServerPayload {
                name: "local-auth".to_string(),
                original_name: None,
                transport: "http".to_string(),
                enabled: None,
                exposure: None,
                protocol: None,
                description: None,
                timeout: None,
                command: None,
                args: None,
                cwd: None,
                env: None,
                url: Some("http://127.0.0.1:8787/mcp".to_string()),
                headers: None,
                oauth: None,
                auth_provider: Some("openai".to_string()),
            },
        )
        .is_ok());

        // Invalid name rejected
        assert!(save_mcp_server_in(
            &agent,
            "user",
            Some(&cwd),
            SaveMcpServerPayload {
                name: "../bad".to_string(),
                original_name: None,
                transport: "http".to_string(),
                enabled: None,
                exposure: None,
                protocol: None,
                description: None,
                timeout: None,
                command: None,
                args: None,
                cwd: None,
                env: None,
                url: Some("https://example.com/mcp".to_string()),
                headers: None,
                oauth: None,
                auth_provider: None,
            },
        )
        .is_err());

        let _ = fs::remove_dir_all(&tmp);
    }
}
