pub mod mcp;
pub mod packages;
pub mod prompts;
pub mod skills;

pub use mcp::{
    check_mcp_status, delete_mcp_server, load_mcp_config, run_mcp_auth_action, save_mcp_server,
    set_mcp_server_state, McpConfigSnapshot, McpDiagnosticsResult, SaveMcpServerPayload,
};
pub use packages::{
    install_pi_package, list_pi_packages, remove_pi_package, toggle_pi_extension_resource,
    update_pi_packages, PackageActionResult, PackagesSnapshot,
};
pub use prompts::{
    delete_pi_prompt, list_pi_prompts, save_pi_prompt, toggle_pi_prompt, PromptsSnapshot,
    SavePromptPayload,
};
pub use skills::{
    delete_pi_skill, list_pi_skills, save_pi_skill, toggle_pi_skill, SaveSkillPayload,
    SkillsSnapshot,
};

use crate::pi_locator::{
    build_path_for_binary, build_pi_std_command, detect_pi_installation, get_agent_dir,
};
use serde::Serialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

// ============================================================================
// Shared JSON & YAML Frontmatter Helpers (strictly Pi CLI v1.10.0 schema-pure)
// ============================================================================

pub(super) fn read_json_object(path: &Path) -> Map<String, Value> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

pub(super) fn write_json_atomic(path: &Path, value: &Value) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating directory {}: {}", parent.display(), e))?;
    }
    let serialized = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed serializing JSON: {}", e))?;
    let tmp = path.with_extension("json.tmp");
    {
        let mut f = fs::File::create(&tmp)
            .map_err(|e| format!("Failed creating {}: {}", tmp.display(), e))?;
        f.write_all(serialized.as_bytes())
            .and_then(|_| f.write_all(b"\n"))
            .map_err(|e| format!("Failed writing {}: {}", tmp.display(), e))?;
    }
    fs::rename(&tmp, path).map_err(|e| format!("Failed saving {}: {}", path.display(), e))?;
    Ok(())
}

pub(super) fn settings_path_for(scope: &str, cwd: Option<&str>) -> Result<PathBuf, String> {
    if scope == "project" {
        let dir = cwd
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| "No active project workspace selected".to_string())?;
        Ok(PathBuf::from(dir).join(".pi").join("settings.json"))
    } else {
        Ok(get_agent_dir().join("settings.json"))
    }
}

pub(super) fn parse_frontmatter(raw: &str) -> (BTreeMap<String, String>, String) {
    let normalized = raw.replace("\r\n", "\n");
    let mut meta = BTreeMap::new();
    let trimmed = normalized.trim_start_matches('\u{feff}');
    if let Some(rest) = trimmed.strip_prefix("---\n") {
        if let Some(end_idx) = rest.find("\n---") {
            let yaml_part = &rest[..end_idx];
            let after = &rest[end_idx + 4..];
            let body = after
                .strip_prefix('\n')
                .unwrap_or(after)
                .trim_start_matches('\n')
                .to_string();

            for line in yaml_part.lines() {
                let line = line.trim();
                if line.is_empty() || line.starts_with('#') {
                    continue;
                }
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim().to_string();
                    let mut val = v.trim().to_string();
                    if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
                        || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
                    {
                        val = val[1..val.len() - 1].to_string();
                        val = val.replace("\\\"", "\"").replace("\\\\", "\\");
                    }
                    if !key.is_empty() {
                        meta.insert(key, val);
                    }
                }
            }
            return (meta, body);
        }
    }
    (meta, normalized)
}

pub(super) fn format_yaml_scalar(value: &str) -> String {
    let trimmed = value.trim();
    let needs_quotes = trimmed.is_empty()
        || trimmed.contains(':')
        || trimmed.contains('#')
        || trimmed.contains('"')
        || trimmed.contains('\'')
        || trimmed.contains('[')
        || trimmed.contains(']')
        || trimmed.contains('{')
        || trimmed.contains('}')
        || trimmed.contains('\n')
        || trimmed.starts_with('*')
        || trimmed.starts_with('&')
        || trimmed.starts_with('!')
        || trimmed.starts_with('-')
        || trimmed.starts_with('<')
        || trimmed.starts_with('>');
    if needs_quotes {
        let escaped = trimmed
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', " ");
        format!("\"{}\"", escaped)
    } else {
        trimmed.to_string()
    }
}

pub(super) fn read_string_array_field(settings: &Map<String, Value>, field: &str) -> Vec<String> {
    settings
        .get(field)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

pub(super) fn is_path_excluded(exclusions: &[String], settings_ref: &str, full_dir: &Path) -> bool {
    let minus_ref = format!("-{}", settings_ref);
    let full_str = full_dir.to_string_lossy();
    let minus_full = format!("-{}", full_str);
    exclusions
        .iter()
        .any(|e| e == &minus_ref || e == &minus_full)
}

pub(super) fn ensure_path_inside_allowed_roots(
    target: &Path,
    roots: &[PathBuf],
) -> Result<PathBuf, String> {
    let canon_target =
        fs::canonicalize(target).map_err(|e| format!("Target path does not exist: {}", e))?;
    for root in roots {
        if let Ok(canon_root) = fs::canonicalize(root) {
            if canon_target.starts_with(&canon_root) && canon_target != canon_root {
                return Ok(canon_target);
            }
        }
    }
    Err("Refusing operation outside managed Pi directories".to_string())
}

pub(super) fn update_resource_exclusion(
    scope: &str,
    cwd: Option<&str>,
    field: &str,
    resource_ref: &str,
    enabled: bool,
) -> Result<(), String> {
    let path = settings_path_for(scope, cwd)?;
    let mut obj = read_json_object(&path);
    let mut list = read_string_array_field(&obj, field);

    let minus_entry = format!("-{}", resource_ref);
    let plus_entry = format!("+{}", resource_ref);

    list.retain(|item| item != &minus_entry && item != &plus_entry);

    if !enabled {
        list.push(minus_entry);
    } else if scope == "project" && resource_ref.starts_with("builtin:") {
        // Project override of a possibly user-disabled built-in extension uses `+builtin:<name>`
        let user_list = read_string_array_field(
            &read_json_object(&get_agent_dir().join("settings.json")),
            field,
        );
        if user_list.iter().any(|x| x == &format!("-{}", resource_ref)) {
            list.push(plus_entry);
        }
    }

    if list.is_empty() {
        obj.remove(field);
    } else {
        obj.insert(
            field.to_string(),
            Value::Array(list.into_iter().map(Value::String).collect()),
        );
    }
    write_json_atomic(&path, &Value::Object(obj))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliCommandResult {
    pub success: bool,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

pub(super) fn run_pi_cli(args: &[String], cwd: Option<&str>) -> Result<CliCommandResult, String> {
    let install = detect_pi_installation()?;
    let bin_path = Path::new(&install.binary_path);
    let mut cmd = build_pi_std_command(bin_path);
    cmd.args(args);
    cmd.env("PATH", build_path_for_binary(bin_path));
    cmd.env("NO_COLOR", "1");
    if let Some(dir) = cwd.filter(|c| !c.trim().is_empty()) {
        if Path::new(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed running pi {}: {}", args.join(" "), e))?;

    Ok(CliCommandResult {
        success: output.status.success(),
        exit_code: output.status.code(),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_frontmatter_and_handles_quotes_cleanly() {
        let raw = "---\ndescription: \"Review staged: git changes\"\nargument-hint: \"[focus]\"\n---\nReview ${1:-all}.\n";
        let (meta, body) = parse_frontmatter(raw);
        assert_eq!(
            meta.get("description").map(String::as_str),
            Some("Review staged: git changes")
        );
        assert_eq!(
            meta.get("argument-hint").map(String::as_str),
            Some("[focus]")
        );
        assert_eq!(body, "Review ${1:-all}.\n");
    }

    #[test]
    fn formats_yaml_scalars_with_escaping_when_needed() {
        assert_eq!(format_yaml_scalar("simple"), "simple");
        assert_eq!(
            format_yaml_scalar("Review: git \"diff\""),
            "\"Review: git \\\"diff\\\"\""
        );
    }
}
