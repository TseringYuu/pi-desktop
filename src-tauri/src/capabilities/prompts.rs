use super::{
    ensure_path_inside_allowed_roots, format_yaml_scalar, is_path_excluded, parse_frontmatter,
    read_json_object, read_string_array_field, update_resource_exclusion,
};
use crate::pi_locator::get_agent_dir;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

// ============================================================================
// Prompt Templates (~/.pi/agent/prompts/*.md & <cwd>/.pi/prompts/*.md)
// ============================================================================

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiPromptTemplateInfo {
    pub name: String,
    pub description: String,
    pub argument_hint: Option<String>,
    /// "user" | "project"
    pub scope: String,
    pub file_path: String,
    pub settings_ref: String,
    pub enabled: bool,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptsSnapshot {
    pub user_dir: String,
    pub project_dir: Option<String>,
    pub prompts: Vec<PiPromptTemplateInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavePromptPayload {
    pub name: String,
    pub description: Option<String>,
    pub argument_hint: Option<String>,
    pub body: String,
    pub existing_file_path: Option<String>,
}

fn is_valid_prompt_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('.')
        && Path::new(name)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn scan_prompt_dir(
    dir: &Path,
    scope: &str,
    exclusions: &[String],
    out: &mut Vec<PiPromptTemplateInfo>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("md"))
                    .unwrap_or(false)
        })
        .collect();
    files.sort();

    for file_path in files {
        let Some(stem) = file_path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Some(file_name) = file_path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(raw) = fs::read_to_string(&file_path) else {
            continue;
        };
        let (meta, body) = parse_frontmatter(&raw);
        let fallback_desc = body
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .unwrap_or("")
            .to_string();
        let description = meta
            .get("description")
            .cloned()
            .filter(|s| !s.is_empty())
            .unwrap_or(fallback_desc);
        let argument_hint = meta.get("argument-hint").cloned().filter(|s| !s.is_empty());

        let settings_ref = format!("prompts/{}", file_name);
        let enabled = !is_path_excluded(exclusions, &settings_ref, &file_path);

        out.push(PiPromptTemplateInfo {
            name: stem.to_string(),
            description,
            argument_hint,
            scope: scope.to_string(),
            file_path: file_path.to_string_lossy().to_string(),
            settings_ref,
            enabled,
            body,
        });
    }
}

pub fn list_pi_prompts_in(agent_dir: &Path, cwd: Option<&str>) -> PromptsSnapshot {
    let user_dir = agent_dir.join("prompts");
    let project_dir = cwd
        .filter(|c| !c.trim().is_empty())
        .map(|c| PathBuf::from(c).join(".pi").join("prompts"));

    let user_exclusions = read_string_array_field(
        &read_json_object(&agent_dir.join("settings.json")),
        "prompts",
    );
    let project_exclusions = cwd
        .filter(|c| !c.trim().is_empty())
        .map(|c| {
            read_string_array_field(
                &read_json_object(&PathBuf::from(c).join(".pi").join("settings.json")),
                "prompts",
            )
        })
        .unwrap_or_default();

    let mut prompts = Vec::new();
    scan_prompt_dir(&user_dir, "user", &user_exclusions, &mut prompts);
    if let Some(pdir) = project_dir.as_deref() {
        scan_prompt_dir(pdir, "project", &project_exclusions, &mut prompts);
    }

    PromptsSnapshot {
        user_dir: user_dir.to_string_lossy().to_string(),
        project_dir: project_dir.map(|p| p.to_string_lossy().to_string()),
        prompts,
    }
}

pub fn list_pi_prompts(cwd: Option<&str>) -> PromptsSnapshot {
    list_pi_prompts_in(&get_agent_dir(), cwd)
}

pub fn save_pi_prompt_in(
    agent_dir: &Path,
    scope: &str,
    cwd: Option<&str>,
    payload: SavePromptPayload,
) -> Result<PromptsSnapshot, String> {
    let name = payload.name.trim().trim_end_matches(".md").to_string();
    if !is_valid_prompt_name(&name) {
        return Err(
            "Invalid prompt template name (use ASCII letters, digits, '-', '_', '.')".to_string(),
        );
    }
    let body = payload.body.trim_start_matches('\n');
    if body.trim().is_empty() {
        return Err("Prompt template content cannot be empty".to_string());
    }

    let desc = payload.description.unwrap_or_default().trim().to_string();
    let arg_hint = payload.argument_hint.unwrap_or_default().trim().to_string();

    let mut content = String::new();
    if !desc.is_empty() || !arg_hint.is_empty() {
        content.push_str("---\n");
        if !desc.is_empty() {
            content.push_str(&format!("description: {}\n", format_yaml_scalar(&desc)));
        }
        if !arg_hint.is_empty() {
            content.push_str(&format!(
                "argument-hint: {}\n",
                format_yaml_scalar(&arg_hint)
            ));
        }
        content.push_str("---\n");
    }
    content.push_str(body);
    if !content.ends_with('\n') {
        content.push('\n');
    }

    let target_dir = if scope == "project" {
        let dir = cwd
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| "No active project workspace selected".to_string())?;
        PathBuf::from(dir).join(".pi").join("prompts")
    } else {
        agent_dir.join("prompts")
    };
    fs::create_dir_all(&target_dir)
        .map_err(|e| format!("Failed creating prompts directory: {}", e))?;

    let target_file = target_dir.join(format!("{}.md", name));

    if let Some(existing) = payload.existing_file_path.filter(|p| !p.trim().is_empty()) {
        let mut allowed_roots = vec![agent_dir.join("prompts")];
        if let Some(dir) = cwd.filter(|c| !c.trim().is_empty()) {
            allowed_roots.push(PathBuf::from(dir).join(".pi").join("prompts"));
        }
        if let Ok(safe_old) = ensure_path_inside_allowed_roots(Path::new(&existing), &allowed_roots)
        {
            let target_canon_dir = fs::canonicalize(&target_dir).unwrap_or(target_dir.clone());
            let new_target = target_canon_dir.join(format!("{}.md", name));
            if safe_old != new_target {
                let _ = fs::remove_file(&safe_old);
            }
        }
    }

    fs::write(&target_file, content)
        .map_err(|e| format!("Failed writing prompt template: {}", e))?;

    Ok(list_pi_prompts_in(agent_dir, cwd))
}

pub fn save_pi_prompt(
    scope: &str,
    cwd: Option<&str>,
    payload: SavePromptPayload,
) -> Result<PromptsSnapshot, String> {
    save_pi_prompt_in(&get_agent_dir(), scope, cwd, payload)
}

pub fn delete_pi_prompt_in(
    agent_dir: &Path,
    file_path: &str,
    cwd: Option<&str>,
) -> Result<PromptsSnapshot, String> {
    let mut allowed_roots = vec![agent_dir.join("prompts")];
    if let Some(dir) = cwd.filter(|c| !c.trim().is_empty()) {
        allowed_roots.push(PathBuf::from(dir).join(".pi").join("prompts"));
    }
    let safe_file = ensure_path_inside_allowed_roots(Path::new(file_path), &allowed_roots)?;
    if !safe_file.is_file() {
        return Err("Target prompt path is not a file".to_string());
    }
    fs::remove_file(&safe_file).map_err(|e| format!("Failed removing prompt template: {}", e))?;
    Ok(list_pi_prompts_in(agent_dir, cwd))
}

pub fn delete_pi_prompt(file_path: &str, cwd: Option<&str>) -> Result<PromptsSnapshot, String> {
    delete_pi_prompt_in(&get_agent_dir(), file_path, cwd)
}

pub fn toggle_pi_prompt(
    scope: &str,
    cwd: Option<&str>,
    settings_ref: &str,
    enabled: bool,
) -> Result<PromptsSnapshot, String> {
    update_resource_exclusion(scope, cwd, "prompts", settings_ref, enabled)?;
    Ok(list_pi_prompts(cwd))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manages_prompts_round_trip_and_rejects_path_traversal() {
        let tmp = std::env::temp_dir().join(format!("pi_cap_prompt_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let agent = tmp.join("agent");
        let project = tmp.join("project");
        fs::create_dir_all(&agent).unwrap();
        fs::create_dir_all(&project).unwrap();
        let cwd = project.to_string_lossy().to_string();

        let pr = save_pi_prompt_in(
            &agent,
            "user",
            Some(&cwd),
            SavePromptPayload {
                name: "review".to_string(),
                description: Some("Review git diff".to_string()),
                argument_hint: Some("[focus]".to_string()),
                body: "Review changes focusing on ${1:-correctness}.".to_string(),
                existing_file_path: None,
            },
        )
        .unwrap();
        assert_eq!(pr.prompts.len(), 1);
        assert_eq!(pr.prompts[0].name, "review");
        assert_eq!(pr.prompts[0].argument_hint.as_deref(), Some("[focus]"));

        // Reject traversal name
        assert!(save_pi_prompt_in(
            &agent,
            "user",
            Some(&cwd),
            SavePromptPayload {
                name: "../escape".to_string(),
                description: None,
                argument_hint: None,
                body: "test".to_string(),
                existing_file_path: None,
            },
        )
        .is_err());

        let pr_after = delete_pi_prompt_in(&agent, &pr.prompts[0].file_path, Some(&cwd)).unwrap();
        assert!(pr_after.prompts.is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }
}
