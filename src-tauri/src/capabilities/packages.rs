use super::{
    is_path_excluded, read_json_object, read_string_array_field, run_pi_cli,
    update_resource_exclusion,
};
use crate::pi_locator::get_agent_dir;
use serde::Serialize;
use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

// ============================================================================
// Pi Packages & Built-in/Local Extensions (settings.json + pi install/remove)
// ============================================================================

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiPackageItem {
    pub source: String,
    /// "npm" | "git" | "url" | "local"
    pub kind: String,
    /// "user" | "project"
    pub scope: String,
    pub has_filters: bool,
    pub filter_summary: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiExtensionResourceItem {
    pub id: String,
    pub name: String,
    pub description: String,
    /// "builtin" | "local"
    pub kind: String,
    /// "user" | "project"
    pub scope: String,
    pub settings_ref: String,
    pub path: Option<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackagesSnapshot {
    pub packages: Vec<PiPackageItem>,
    pub extensions: Vec<PiExtensionResourceItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageActionResult {
    pub success: bool,
    pub output: String,
    pub snapshot: PackagesSnapshot,
}

fn classify_package_source(source: &str) -> &'static str {
    let s = source.trim();
    if s.starts_with("npm:") {
        "npm"
    } else if s.starts_with("git:") {
        "git"
    } else if s.starts_with("http://") || s.starts_with("https://") || s.starts_with("ssh://") {
        "url"
    } else {
        "local"
    }
}

fn parse_packages_from(settings: &Map<String, Value>, scope: &str) -> Vec<PiPackageItem> {
    let mut out = Vec::new();
    let Some(arr) = settings.get("packages").and_then(|v| v.as_array()) else {
        return out;
    };
    for entry in arr {
        if let Some(src) = entry.as_str() {
            out.push(PiPackageItem {
                source: src.to_string(),
                kind: classify_package_source(src).to_string(),
                scope: scope.to_string(),
                has_filters: false,
                filter_summary: None,
            });
        } else if let Some(obj) = entry.as_object() {
            let Some(src) = obj.get("source").and_then(|v| v.as_str()) else {
                continue;
            };
            let mut filter_parts = Vec::new();
            for key in ["extensions", "skills", "prompts", "themes"] {
                if let Some(v) = obj.get(key) {
                    if let Some(list) = v.as_array() {
                        filter_parts.push(format!("{}: {}", key, list.len()));
                    }
                }
            }
            let has_filters = !filter_parts.is_empty();
            out.push(PiPackageItem {
                source: src.to_string(),
                kind: classify_package_source(src).to_string(),
                scope: scope.to_string(),
                has_filters,
                filter_summary: if has_filters {
                    Some(filter_parts.join(" · "))
                } else {
                    None
                },
            });
        }
    }
    out
}

fn discover_local_extensions(
    dir: &Path,
    scope: &str,
    exclusions: &[String],
    out: &mut Vec<PiExtensionResourceItem>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut sorted: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    sorted.sort();
    for path in sorted {
        let Some(file_name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if file_name.starts_with('.') {
            continue;
        }
        let is_valid = if path.is_file() {
            matches!(
                path.extension().and_then(|e| e.to_str()),
                Some("ts") | Some("js") | Some("mjs")
            )
        } else if path.is_dir() {
            path.join("index.ts").is_file()
                || path.join("index.js").is_file()
                || path.join("package.json").is_file()
        } else {
            false
        };
        if !is_valid {
            continue;
        }
        let settings_ref = format!("extensions/{}", file_name);
        let enabled = !is_path_excluded(exclusions, &settings_ref, &path);
        out.push(PiExtensionResourceItem {
            id: format!("{}:{}", scope, settings_ref),
            name: file_name.to_string(),
            description: path.to_string_lossy().to_string(),
            kind: "local".to_string(),
            scope: scope.to_string(),
            settings_ref,
            path: Some(path.to_string_lossy().to_string()),
            enabled,
        });
    }
}

pub fn list_pi_packages_in(agent_dir: &Path, cwd: Option<&str>) -> PackagesSnapshot {
    let user_settings = read_json_object(&agent_dir.join("settings.json"));
    let project_settings = cwd
        .filter(|c| !c.trim().is_empty())
        .map(|c| read_json_object(&PathBuf::from(c).join(".pi").join("settings.json")))
        .unwrap_or_default();

    let mut packages = parse_packages_from(&user_settings, "user");
    packages.extend(parse_packages_from(&project_settings, "project"));

    let user_ext_cfg = read_string_array_field(&user_settings, "extensions");
    let project_ext_cfg = read_string_array_field(&project_settings, "extensions");

    // 4 official Pi CLI v1.10.0 built-in extensions (settings.md#resources)
    let builtins = [
        (
            "builtin:mcp",
            "Built-in MCP",
            "Model Context Protocol server integration (/mcp)",
        ),
        (
            "builtin:codemode",
            "Built-in Codemode",
            "Sandboxed JS tool orchestration for MCP",
        ),
        (
            "builtin:tool-search",
            "Built-in Tool Search",
            "On-demand deferred MCP tool discovery",
        ),
        (
            "builtin:llama.cpp",
            "Built-in llama.cpp",
            "Local llama.cpp model server integration",
        ),
    ];

    let mut extensions = Vec::new();
    for (ref_id, label, desc) in builtins {
        let minus = format!("-{}", ref_id);
        let plus = format!("+{}", ref_id);
        let mut enabled = !user_ext_cfg.iter().any(|x| x == &minus);
        if project_ext_cfg.iter().any(|x| x == &minus) {
            enabled = false;
        } else if project_ext_cfg.iter().any(|x| x == &plus) {
            enabled = true;
        }
        extensions.push(PiExtensionResourceItem {
            id: ref_id.to_string(),
            name: label.to_string(),
            description: desc.to_string(),
            kind: "builtin".to_string(),
            scope: "user".to_string(),
            settings_ref: ref_id.to_string(),
            path: None,
            enabled,
        });
    }

    discover_local_extensions(
        &agent_dir.join("extensions"),
        "user",
        &user_ext_cfg,
        &mut extensions,
    );
    if let Some(dir) = cwd.filter(|c| !c.trim().is_empty()) {
        discover_local_extensions(
            &PathBuf::from(dir).join(".pi").join("extensions"),
            "project",
            &project_ext_cfg,
            &mut extensions,
        );
    }

    PackagesSnapshot {
        packages,
        extensions,
    }
}

pub fn list_pi_packages(cwd: Option<&str>) -> PackagesSnapshot {
    list_pi_packages_in(&get_agent_dir(), cwd)
}

pub fn install_pi_package(
    source: &str,
    scope: &str,
    cwd: Option<&str>,
) -> Result<PackageActionResult, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("Package source cannot be empty".to_string());
    }
    let mut args = vec!["install".to_string()];
    if scope == "project" {
        args.push("-l".to_string());
    }
    args.push(trimmed.to_string());

    let res = run_pi_cli(&args, cwd)?;
    let combined = format!("{}\n{}", res.stdout.trim(), res.stderr.trim())
        .trim()
        .to_string();
    Ok(PackageActionResult {
        success: res.success,
        output: combined,
        snapshot: list_pi_packages(cwd),
    })
}

pub fn remove_pi_package(
    source: &str,
    scope: &str,
    cwd: Option<&str>,
) -> Result<PackageActionResult, String> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Err("Package source cannot be empty".to_string());
    }
    let mut args = vec!["remove".to_string()];
    if scope == "project" {
        args.push("-l".to_string());
    }
    args.push(trimmed.to_string());

    let res = run_pi_cli(&args, cwd)?;
    let combined = format!("{}\n{}", res.stdout.trim(), res.stderr.trim())
        .trim()
        .to_string();
    Ok(PackageActionResult {
        success: res.success,
        output: combined,
        snapshot: list_pi_packages(cwd),
    })
}

pub fn update_pi_packages(cwd: Option<&str>) -> Result<PackageActionResult, String> {
    let args = vec!["update".to_string(), "--extensions".to_string()];
    let res = run_pi_cli(&args, cwd)?;
    let combined = format!("{}\n{}", res.stdout.trim(), res.stderr.trim())
        .trim()
        .to_string();
    Ok(PackageActionResult {
        success: res.success,
        output: combined,
        snapshot: list_pi_packages(cwd),
    })
}

pub fn toggle_pi_extension_resource(
    scope: &str,
    cwd: Option<&str>,
    settings_ref: &str,
    enabled: bool,
) -> Result<PackagesSnapshot, String> {
    update_resource_exclusion(scope, cwd, "extensions", settings_ref, enabled)?;
    Ok(list_pi_packages(cwd))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_package_sources_and_resolves_builtin_overrides() {
        assert_eq!(classify_package_source("npm:pi-ext"), "npm");
        assert_eq!(classify_package_source("git:github.com/org/repo"), "git");
        assert_eq!(classify_package_source("https://example.com/pkg"), "url");
        assert_eq!(classify_package_source("./local-pkg"), "local");

        let tmp = std::env::temp_dir().join(format!("pi_cap_pkg_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let agent = tmp.join("agent");
        let project = tmp.join("project");
        fs::create_dir_all(&agent).unwrap();
        fs::create_dir_all(project.join(".pi")).unwrap();
        fs::write(
            agent.join("settings.json"),
            r#"{"extensions":["-builtin:codemode"],"packages":["npm:@example/tool"]}"#,
        )
        .unwrap();
        fs::write(
            project.join(".pi").join("settings.json"),
            r#"{"extensions":["+builtin:codemode","-builtin:llama.cpp"]}"#,
        )
        .unwrap();

        let snap = list_pi_packages_in(&agent, Some(&project.to_string_lossy()));
        assert_eq!(snap.packages.len(), 1);
        assert_eq!(snap.packages[0].kind, "npm");
        let codemode = snap
            .extensions
            .iter()
            .find(|e| e.id == "builtin:codemode")
            .unwrap();
        assert!(codemode.enabled);
        let llama = snap
            .extensions
            .iter()
            .find(|e| e.id == "builtin:llama.cpp")
            .unwrap();
        assert!(!llama.enabled);

        let _ = fs::remove_dir_all(&tmp);
    }
}
