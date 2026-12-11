use super::{
    ensure_path_inside_allowed_roots, format_yaml_scalar, is_path_excluded, parse_frontmatter,
    read_json_object, read_string_array_field, update_resource_exclusion,
};
use crate::pi_locator::get_agent_dir;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

// ============================================================================
// Skills (~/.pi/agent/skills, ~/.agents/skills, .pi/skills, .agents/skills)
// ============================================================================

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiSkillInfo {
    pub name: String,
    pub description: String,
    /// "user" | "project"
    pub scope: String,
    /// "pi-user" | "agents-user" | "pi-project" | "agents-project"
    pub source: String,
    pub dir_path: String,
    pub file_path: String,
    /// Relative or canonical ref used in settings.json `skills` exclusion array
    pub settings_ref: String,
    pub enabled: bool,
    pub disable_model_invocation: bool,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsSnapshot {
    pub user_dir: String,
    pub project_dir: Option<String>,
    pub enable_skill_commands: bool,
    pub skills: Vec<PiSkillInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveSkillPayload {
    pub name: String,
    pub description: String,
    pub body: String,
    pub disable_model_invocation: Option<bool>,
    pub existing_file_path: Option<String>,
}

fn is_valid_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn collect_skill_files_rec(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 5 {
        return;
    }
    let skill_md = dir.join("SKILL.md");
    if skill_md.is_file() {
        out.push(skill_md);
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut subdirs: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_dir()
                && !p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.starts_with('.') || n == "node_modules")
                    .unwrap_or(false)
        })
        .collect();
    subdirs.sort();
    for sub in subdirs {
        collect_skill_files_rec(&sub, depth + 1, out);
    }
}

fn skill_roots(
    agent_dir: &Path,
    cwd: Option<&str>,
) -> Vec<(PathBuf, &'static str, &'static str, Option<PathBuf>)> {
    let mut roots = Vec::new();
    roots.push((
        agent_dir.join("skills"),
        "user",
        "pi-user",
        Some(agent_dir.to_path_buf()),
    ));
    if let Some(home) = dirs::home_dir() {
        roots.push((
            home.join(".agents").join("skills"),
            "user",
            "agents-user",
            None,
        ));
    }
    if let Some(dir) = cwd.filter(|c| !c.trim().is_empty()) {
        let project_pi = PathBuf::from(dir).join(".pi");
        roots.push((
            project_pi.join("skills"),
            "project",
            "pi-project",
            Some(project_pi),
        ));
        roots.push((
            PathBuf::from(dir).join(".agents").join("skills"),
            "project",
            "agents-project",
            None,
        ));
    }
    roots
}

pub fn list_pi_skills_in(agent_dir: &Path, cwd: Option<&str>) -> SkillsSnapshot {
    let user_settings = read_json_object(&agent_dir.join("settings.json"));
    let project_settings = cwd
        .filter(|c| !c.trim().is_empty())
        .map(|c| read_json_object(&PathBuf::from(c).join(".pi").join("settings.json")))
        .unwrap_or_default();

    let user_exclusions = read_string_array_field(&user_settings, "skills");
    let project_exclusions = read_string_array_field(&project_settings, "skills");

    let enable_skill_commands = project_settings
        .get("enableSkillCommands")
        .or_else(|| user_settings.get("enableSkillCommands"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    let mut skills = Vec::new();
    let mut seen_dirs = BTreeSet::new();

    for (root, scope, source, base_for_rel) in skill_roots(agent_dir, cwd) {
        if !root.is_dir() {
            continue;
        }
        let mut files = Vec::new();
        collect_skill_files_rec(&root, 0, &mut files);

        for file_path in files {
            let Some(dir_path) = file_path.parent() else {
                continue;
            };
            let canon_key = fs::canonicalize(dir_path)
                .unwrap_or_else(|_| dir_path.to_path_buf())
                .to_string_lossy()
                .to_string();
            if !seen_dirs.insert(canon_key) {
                continue;
            }

            let Ok(raw) = fs::read_to_string(&file_path) else {
                continue;
            };
            let (meta, body) = parse_frontmatter(&raw);
            let fallback_name = dir_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("skill")
                .to_string();
            let name = meta
                .get("name")
                .cloned()
                .filter(|s| !s.is_empty())
                .unwrap_or(fallback_name);
            let description = meta.get("description").cloned().unwrap_or_default();
            let disable_model_invocation = meta
                .get("disable-model-invocation")
                .map(|v| v.eq_ignore_ascii_case("true"))
                .unwrap_or(false);

            let settings_ref = base_for_rel
                .as_ref()
                .and_then(|base| dir_path.strip_prefix(base).ok())
                .map(|rel| rel.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|| dir_path.to_string_lossy().to_string());

            let excluded = if scope == "project" {
                is_path_excluded(&project_exclusions, &settings_ref, dir_path)
            } else {
                let full_minus = format!("-{}", dir_path.to_string_lossy());
                is_path_excluded(&user_exclusions, &settings_ref, dir_path)
                    || project_exclusions.iter().any(|e| e == &full_minus)
            };

            skills.push(PiSkillInfo {
                name,
                description,
                scope: scope.to_string(),
                source: source.to_string(),
                dir_path: dir_path.to_string_lossy().to_string(),
                file_path: file_path.to_string_lossy().to_string(),
                settings_ref,
                enabled: !excluded,
                disable_model_invocation,
                body,
            });
        }
    }

    skills.sort_by(|a, b| a.scope.cmp(&b.scope).then_with(|| a.name.cmp(&b.name)));

    SkillsSnapshot {
        user_dir: agent_dir.join("skills").to_string_lossy().to_string(),
        project_dir: cwd.filter(|c| !c.trim().is_empty()).map(|c| {
            PathBuf::from(c)
                .join(".pi")
                .join("skills")
                .to_string_lossy()
                .to_string()
        }),
        enable_skill_commands,
        skills,
    }
}

pub fn list_pi_skills(cwd: Option<&str>) -> SkillsSnapshot {
    list_pi_skills_in(&get_agent_dir(), cwd)
}

pub fn save_pi_skill_in(
    agent_dir: &Path,
    scope: &str,
    cwd: Option<&str>,
    payload: SaveSkillPayload,
) -> Result<SkillsSnapshot, String> {
    let name = payload.name.trim().to_string();
    if !is_valid_skill_name(&name) {
        return Err(
            "Skill name must be lowercase letters, digits, and single hyphens (e.g. pdf-tools)"
                .to_string(),
        );
    }
    let desc = payload.description.trim().to_string();
    if desc.is_empty() || desc.len() > 1024 {
        return Err("Skill description is required (1–1024 characters)".to_string());
    }

    let mut content = String::new();
    content.push_str("---\n");
    content.push_str(&format!("name: {}\n", format_yaml_scalar(&name)));
    content.push_str(&format!("description: {}\n", format_yaml_scalar(&desc)));
    if payload.disable_model_invocation.unwrap_or(false) {
        content.push_str("disable-model-invocation: true\n");
    }
    content.push_str("---\n\n");
    let body = payload.body.trim_start_matches('\n');
    content.push_str(body);
    if !content.ends_with('\n') {
        content.push('\n');
    }

    if let Some(existing) = payload.existing_file_path.filter(|p| !p.trim().is_empty()) {
        let roots: Vec<PathBuf> = skill_roots(agent_dir, cwd)
            .into_iter()
            .map(|(r, _, _, _)| r)
            .collect();
        let safe_file = ensure_path_inside_allowed_roots(Path::new(&existing), &roots)?;
        fs::write(&safe_file, content).map_err(|e| format!("Failed saving SKILL.md: {}", e))?;
    } else {
        let base_skills = if scope == "project" {
            let dir = cwd
                .filter(|c| !c.trim().is_empty())
                .ok_or_else(|| "No active project workspace selected".to_string())?;
            PathBuf::from(dir).join(".pi").join("skills")
        } else {
            agent_dir.join("skills")
        };
        let target_dir = base_skills.join(&name);
        fs::create_dir_all(&target_dir)
            .map_err(|e| format!("Failed creating skill directory: {}", e))?;
        fs::write(target_dir.join("SKILL.md"), content)
            .map_err(|e| format!("Failed writing SKILL.md: {}", e))?;
    }

    Ok(list_pi_skills_in(agent_dir, cwd))
}

pub fn save_pi_skill(
    scope: &str,
    cwd: Option<&str>,
    payload: SaveSkillPayload,
) -> Result<SkillsSnapshot, String> {
    save_pi_skill_in(&get_agent_dir(), scope, cwd, payload)
}

pub fn delete_pi_skill_in(
    agent_dir: &Path,
    skill_dir_path: &str,
    cwd: Option<&str>,
) -> Result<SkillsSnapshot, String> {
    let roots: Vec<PathBuf> = skill_roots(agent_dir, cwd)
        .into_iter()
        .map(|(r, _, _, _)| r)
        .collect();
    let safe_dir = ensure_path_inside_allowed_roots(Path::new(skill_dir_path), &roots)?;
    if !safe_dir.is_dir() {
        return Err("Target skill path is not a directory".to_string());
    }
    fs::remove_dir_all(&safe_dir).map_err(|e| format!("Failed removing skill directory: {}", e))?;
    Ok(list_pi_skills_in(agent_dir, cwd))
}

pub fn delete_pi_skill(skill_dir_path: &str, cwd: Option<&str>) -> Result<SkillsSnapshot, String> {
    delete_pi_skill_in(&get_agent_dir(), skill_dir_path, cwd)
}

pub fn toggle_pi_skill(
    scope: &str,
    cwd: Option<&str>,
    settings_ref: &str,
    enabled: bool,
) -> Result<SkillsSnapshot, String> {
    update_resource_exclusion(scope, cwd, "skills", settings_ref, enabled)?;
    Ok(list_pi_skills(cwd))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manages_skills_round_trip() {
        let tmp = std::env::temp_dir().join(format!("pi_cap_skill_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let agent = tmp.join("agent");
        let project = tmp.join("project");
        fs::create_dir_all(&agent).unwrap();
        fs::create_dir_all(&project).unwrap();
        let cwd = project.to_string_lossy().to_string();

        let sk = save_pi_skill_in(
            &agent,
            "project",
            Some(&cwd),
            SaveSkillPayload {
                name: "pdf-helper".to_string(),
                description: "Extract PDF tables and summaries".to_string(),
                body: "# PDF Helper\nUse pdftotext.".to_string(),
                disable_model_invocation: Some(false),
                existing_file_path: None,
            },
        )
        .unwrap();
        let created = sk.skills.iter().find(|s| s.name == "pdf-helper").unwrap();
        assert_eq!(created.scope, "project");
        assert!(created.enabled);

        let after_del = delete_pi_skill_in(&agent, &created.dir_path, Some(&cwd)).unwrap();
        assert!(!after_del.skills.iter().any(|s| s.name == "pdf-helper"));

        let _ = fs::remove_dir_all(&tmp);
    }
}
