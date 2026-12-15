use crate::pi_locator::{build_enriched_path, configure_std_command, get_agent_dir};
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::process::Command;
use std::time::Duration;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderQuotaInfo {
    /// Concise display text shown in sidebar (e.g. "¥534.39", "$8.40", "100%", "5h 82% · 7d 94%")
    pub summary: String,
    /// Optional remaining percentage 0..=100 for subtle indicator bar
    pub remaining_percent: Option<f64>,
    /// Optional hover detail breakdown
    pub detail: Option<String>,
    /// Optional ISO/unix reset timestamp in seconds
    pub reset_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfiguredProviderInfo {
    pub id: String,
    pub display_name: String,
    pub auth_type: String, // "oauth" | "api_key" | "env" | "custom"
    pub source: String,    // "auth.json" | "models.json" | "env"
    pub quota: Option<ProviderQuotaInfo>,
}

#[derive(Debug, Clone)]
struct ProviderCredential {
    id: String,
    auth_type: String,
    source: String,
    token: Option<String>,
    account_id: Option<String>,
    base_url: Option<String>,
}

const ENV_PROVIDERS: &[(&str, &str)] = &[
    ("anthropic", "ANTHROPIC_API_KEY"),
    ("openai", "OPENAI_API_KEY"),
    ("deepseek", "DEEPSEEK_API_KEY"),
    ("google", "GEMINI_API_KEY"),
    ("openrouter", "OPENROUTER_API_KEY"),
    ("github-copilot", "COPILOT_GITHUB_TOKEN"),
    ("mistral", "MISTRAL_API_KEY"),
    ("groq", "GROQ_API_KEY"),
    ("cerebras", "CEREBRAS_API_KEY"),
    ("xai", "XAI_API_KEY"),
    ("moonshot", "MOONSHOT_API_KEY"),
    ("kimi-for-coding", "KIMI_API_KEY"),
    ("minimax", "MINIMAX_API_KEY"),
    ("minimax-cn", "MINIMAX_CN_API_KEY"),
    ("zai", "ZAI_API_KEY"),
    ("zai-cn", "ZAI_CODING_CN_API_KEY"),
    ("opencode", "OPENCODE_API_KEY"),
    ("radius", "RADIUS_API_KEY"),
    ("huggingface", "HF_TOKEN"),
    ("fireworks", "FIREWORKS_API_KEY"),
    ("together", "TOGETHER_API_KEY"),
    ("baseten", "BASETEN_API_KEY"),
    ("nvidia", "NVIDIA_API_KEY"),
    ("vercel-ai-gateway", "AI_GATEWAY_API_KEY"),
    ("azure", "AZURE_OPENAI_API_KEY"),
    ("xiaomi", "XIAOMI_API_KEY"),
    ("xiaomi-token-plan-cn", "XIAOMI_TOKEN_PLAN_CN_API_KEY"),
    ("xiaomi-token-plan-ams", "XIAOMI_TOKEN_PLAN_AMS_API_KEY"),
    ("xiaomi-token-plan-sgp", "XIAOMI_TOKEN_PLAN_SGP_API_KEY"),
    ("qwen-token-plan", "QWEN_TOKEN_PLAN_TEAM_API_KEY"),
    ("qwen-token-plan-cn", "QWEN_TOKEN_PLAN_TEAM_CN_API_KEY"),
    (
        "qwen-token-plan-individual",
        "QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY",
    ),
    (
        "qwen-token-plan-individual-cn",
        "QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY",
    ),
    ("opencode-go", "OPENCODE_API_KEY"),
    ("siliconflow", "SILICONFLOW_API_KEY"),
];

fn pretty_provider_name(id: &str) -> String {
    match id {
        "openai-codex" => "OpenAI Codex".to_string(),
        "openai" => "OpenAI".to_string(),
        "anthropic" => "Anthropic".to_string(),
        "deepseek" => "DeepSeek".to_string(),
        "openrouter" => "OpenRouter".to_string(),
        "google" | "google-gemini-cli" => "Google Gemini".to_string(),
        "google-ai-ultra" => "Google AI Ultra".to_string(),
        "google-antigravity" => "Google Antigravity".to_string(),
        "github-copilot" => "GitHub Copilot".to_string(),
        "moonshot" | "moonshotai" | "moonshotai-cn" => "Moonshot".to_string(),
        "siliconflow" => "SiliconFlow".to_string(),
        "xai" => "xAI".to_string(),
        "groq" => "Groq".to_string(),
        "mistral" => "Mistral".to_string(),
        "cerebras" => "Cerebras".to_string(),
        "baseten" => "Baseten".to_string(),
        "opencode" => "OpenCode Zen".to_string(),
        "opencode-go" => "OpenCode Go".to_string(),
        "radius" => "Radius".to_string(),
        "azure" => "Azure OpenAI".to_string(),
        "amazon-bedrock" => "Amazon Bedrock".to_string(),
        "google-vertex" => "Google Vertex AI".to_string(),
        "ant-ling" => "Ant Ling".to_string(),
        "qwen-token-plan" => "Qwen Token Plan (Team)".to_string(),
        "qwen-token-plan-cn" => "Qwen Token Plan (Team · China)".to_string(),
        "qwen-token-plan-individual" => "Qwen Token Plan (Personal)".to_string(),
        "qwen-token-plan-individual-cn" => "Qwen Token Plan (Personal · China)".to_string(),
        "xiaomi-token-plan-cn" => "Xiaomi MiMo Plan (China)".to_string(),
        "xiaomi-token-plan-ams" => "Xiaomi MiMo Plan (Europe)".to_string(),
        "xiaomi-token-plan-sgp" => "Xiaomi MiMo Plan (Singapore)".to_string(),
        other => other.to_string(),
    }
}

fn resolve_command_key(raw: &str) -> Option<String> {
    if let Some(cmd_str) = raw.strip_prefix('!') {
        let trimmed = cmd_str.trim();
        if trimmed.is_empty() {
            return None;
        }
        #[cfg(unix)]
        let mut cmd = {
            let mut c = Command::new("/bin/sh");
            c.args(["-c", trimmed]);
            c
        };
        #[cfg(windows)]
        let mut cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", trimmed]);
            c
        };
        configure_std_command(&mut cmd);
        let out = cmd.env("PATH", build_enriched_path()).output().ok()?;
        if !out.status.success() {
            return None;
        }
        let val = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if val.is_empty() {
            None
        } else {
            Some(val)
        }
    } else if raw.trim().is_empty() {
        None
    } else {
        Some(raw.trim().to_string())
    }
}

fn discover_credentials() -> Vec<ProviderCredential> {
    let agent_dir = get_agent_dir();
    let mut map: BTreeMap<String, ProviderCredential> = BTreeMap::new();

    // 1. Environment variable providers (lowest precedence so auth.json overrides)
    for (provider_id, env_var) in ENV_PROVIDERS {
        if let Ok(val) = env::var(env_var) {
            if !val.trim().is_empty() {
                map.insert(
                    (*provider_id).to_string(),
                    ProviderCredential {
                        id: (*provider_id).to_string(),
                        auth_type: "env".to_string(),
                        source: "env".to_string(),
                        token: Some(val.trim().to_string()),
                        account_id: None,
                        base_url: None,
                    },
                );
            }
        }
    }

    // 2. models.json custom providers (keeps credentials strictly inside Rust)
    let models_path = agent_dir.join("models.json");
    if let Ok(raw) = fs::read_to_string(&models_path) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(providers) = val.get("providers").and_then(|v| v.as_object()) {
                for (pid, pcfg) in providers {
                    let base_url = pcfg
                        .get("baseUrl")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());
                    let api_key = pcfg
                        .get("apiKey")
                        .and_then(|v| v.as_str())
                        .and_then(|raw_key| {
                            // Pi models.json apiKey can be an env var name, `!command`, or literal
                            if let Ok(from_env) = env::var(raw_key) {
                                if !from_env.trim().is_empty() {
                                    return Some(from_env.trim().to_string());
                                }
                            }
                            resolve_command_key(raw_key)
                        });
                    map.insert(
                        pid.clone(),
                        ProviderCredential {
                            id: pid.clone(),
                            auth_type: "custom".to_string(),
                            source: "models.json".to_string(),
                            token: api_key,
                            account_id: None,
                            base_url,
                        },
                    );
                }
            }
        }
    }

    // 3. auth.json stored credentials (highest precedence)
    let auth_path = agent_dir.join("auth.json");
    if let Ok(raw) = fs::read_to_string(&auth_path) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(obj) = val.as_object() {
                for (pid, cred) in obj {
                    let ctype = cred
                        .get("type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("api_key");
                    let existing_base = map.get(pid).and_then(|c| c.base_url.clone());

                    if ctype == "oauth" {
                        let access = cred
                            .get("access")
                            .or_else(|| cred.get("accessToken"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        let account_id = cred
                            .get("accountId")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        map.insert(
                            pid.clone(),
                            ProviderCredential {
                                id: pid.clone(),
                                auth_type: "oauth".to_string(),
                                source: "auth.json".to_string(),
                                token: access,
                                account_id,
                                base_url: existing_base,
                            },
                        );
                    } else {
                        let key = cred
                            .get("key")
                            .and_then(|v| v.as_str())
                            .and_then(resolve_command_key);
                        map.insert(
                            pid.clone(),
                            ProviderCredential {
                                id: pid.clone(),
                                auth_type: "api_key".to_string(),
                                source: "auth.json".to_string(),
                                token: key,
                                account_id: None,
                                base_url: existing_base,
                            },
                        );
                    }
                }
            }
        }
    }

    // Sort auth.json providers first, then env, then models.json
    let mut list: Vec<ProviderCredential> = map.into_values().collect();
    list.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "auth.json" => 0,
            "env" => 1,
            _ => 2,
        };
        rank(&a.source)
            .cmp(&rank(&b.source))
            .then_with(|| a.id.cmp(&b.id))
    });
    list
}

fn format_window_label(seconds: i64) -> String {
    if seconds >= 86400 * 6 {
        format!("{}d", (seconds + 43200) / 86400)
    } else if seconds >= 3600 {
        format!("{}h", (seconds + 1800) / 3600)
    } else {
        format!("{}m", (seconds + 30) / 60)
    }
}

fn format_currency(currency: &str, amount: &str) -> String {
    let sym = match currency.to_uppercase().as_str() {
        "CNY" | "RMB" => "¥",
        "USD" => "$",
        "EUR" => "€",
        _ => "",
    };
    if let Ok(num) = amount.parse::<f64>() {
        if sym.is_empty() {
            format!("{:.2} {}", num, currency)
        } else {
            format!("{}{:.2}", sym, num)
        }
    } else if sym.is_empty() {
        format!("{} {}", amount, currency)
    } else {
        format!("{}{}", sym, amount)
    }
}

fn parse_deepseek_quota(body: &Value) -> Option<ProviderQuotaInfo> {
    let infos = body.get("balance_infos")?.as_array()?;
    if infos.is_empty() {
        return None;
    }
    // Prefer non-zero balance info or first entry
    let primary = infos
        .iter()
        .find(|b| {
            b.get("total_balance")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(0.0)
                > 0.0
        })
        .unwrap_or(&infos[0]);

    let currency = primary
        .get("currency")
        .and_then(|v| v.as_str())
        .unwrap_or("USD");
    let total = primary
        .get("total_balance")
        .and_then(|v| v.as_str())
        .unwrap_or("0");
    let granted = primary
        .get("granted_balance")
        .and_then(|v| v.as_str())
        .unwrap_or("0");
    let topped = primary
        .get("topped_up_balance")
        .and_then(|v| v.as_str())
        .unwrap_or("0");

    let summary = format_currency(currency, total);
    let detail = format!(
        "Topped up: {} · Granted: {}",
        format_currency(currency, topped),
        format_currency(currency, granted)
    );

    Some(ProviderQuotaInfo {
        summary,
        remaining_percent: None,
        detail: Some(detail),
        reset_at: None,
    })
}

async fn fetch_deepseek_quota(client: &reqwest::Client, token: &str) -> Option<ProviderQuotaInfo> {
    let resp = client
        .get("https://api.deepseek.com/user/balance")
        .bearer_auth(token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    parse_deepseek_quota(&body)
}

fn parse_openai_codex_quota(body: &Value) -> Option<ProviderQuotaInfo> {
    let rate_limit = body.get("rate_limit")?;

    let mut segments: Vec<String> = Vec::new();
    let mut min_remaining: Option<f64> = None;
    let mut first_reset: Option<i64> = None;
    let mut details: Vec<String> = Vec::new();

    if let Some(plan) = body.get("plan_type").and_then(|v| v.as_str()) {
        details.push(format!("Plan: {}", plan));
    }

    for key in ["primary_window", "secondary_window"] {
        if let Some(win) = rate_limit.get(key).filter(|v| v.is_object()) {
            let used = win
                .get("used_percent")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let remaining = (100.0 - used).clamp(0.0, 100.0);
            let win_sec = win
                .get("limit_window_seconds")
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let reset_at = win.get("reset_at").and_then(|v| v.as_i64());

            if first_reset.is_none() {
                first_reset = reset_at;
            }
            min_remaining = Some(match min_remaining {
                Some(prev) => prev.min(remaining),
                None => remaining,
            });

            if win_sec > 0 {
                let lbl = format_window_label(win_sec);
                segments.push(format!("{} {:.0}%", lbl, remaining));
                details.push(format!("{} remaining: {:.0}%", lbl, remaining));
            } else {
                segments.push(format!("{:.0}%", remaining));
            }
        }
    }

    if let Some(credits) = body.get("credits").filter(|v| v.is_object()) {
        if credits.get("unlimited").and_then(|v| v.as_bool()) == Some(true) {
            details.push("Credits: unlimited".to_string());
        } else if credits.get("has_credits").and_then(|v| v.as_bool()) == Some(true) {
            if let Some(bal) = credits.get("balance").and_then(|v| v.as_str()) {
                details.push(format!("Credits: {}", bal));
            }
        }
    }

    if segments.is_empty() {
        return None;
    }

    Some(ProviderQuotaInfo {
        summary: segments.join(" · "),
        remaining_percent: min_remaining,
        detail: Some(details.join(" · ")),
        reset_at: first_reset,
    })
}

async fn fetch_openai_codex_quota(
    client: &reqwest::Client,
    token: &str,
    account_id: Option<&str>,
) -> Option<ProviderQuotaInfo> {
    let mut req = client
        .get("https://chatgpt.com/backend-api/wham/usage")
        .bearer_auth(token)
        .header("User-Agent", "pi-desktop");
    if let Some(aid) = account_id {
        if !aid.is_empty() {
            req = req.header("chatgpt-account-id", aid);
        }
    }
    let resp = req.send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    parse_openai_codex_quota(&body)
}

fn parse_openrouter_quota(body: &Value) -> Option<ProviderQuotaInfo> {
    let data = body.get("data")?;
    let total_credits = data.get("total_credits").and_then(|v| v.as_f64())?;
    let total_usage = data
        .get("total_usage")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let remaining = (total_credits - total_usage).max(0.0);
    let pct = if total_credits > 0.0 {
        Some((remaining / total_credits * 100.0).clamp(0.0, 100.0))
    } else {
        None
    };

    Some(ProviderQuotaInfo {
        summary: format!("${:.2}", remaining),
        remaining_percent: pct,
        detail: Some(format!(
            "Remaining: ${:.2} / ${:.2} (Used: ${:.2})",
            remaining, total_credits, total_usage
        )),
        reset_at: None,
    })
}

async fn fetch_openrouter_quota(
    client: &reqwest::Client,
    token: &str,
) -> Option<ProviderQuotaInfo> {
    let resp = client
        .get("https://openrouter.ai/api/v1/credits")
        .bearer_auth(token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    parse_openrouter_quota(&body)
}

fn parse_anthropic_oauth_quota(body: &Value) -> Option<ProviderQuotaInfo> {
    let mut parts = Vec::new();
    let mut min_rem: Option<f64> = None;

    for (key, lbl) in [("five_hour", "5h"), ("seven_day", "7d")] {
        if let Some(u) = body
            .get(key)
            .and_then(|w| w.get("utilization"))
            .and_then(|v| v.as_f64())
        {
            let rem = (100.0 - u).clamp(0.0, 100.0);
            parts.push(format!("{} {:.0}%", lbl, rem));
            min_rem = Some(match min_rem {
                Some(p) => p.min(rem),
                None => rem,
            });
        }
    }

    if parts.is_empty() {
        return None;
    }

    Some(ProviderQuotaInfo {
        summary: parts.join(" · "),
        remaining_percent: min_rem,
        detail: Some(format!("Anthropic subscription: {}", parts.join(", "))),
        reset_at: None,
    })
}

async fn fetch_anthropic_oauth_quota(
    client: &reqwest::Client,
    token: &str,
) -> Option<ProviderQuotaInfo> {
    let resp = client
        .get("https://api.anthropic.com/api/oauth/usage")
        .bearer_auth(token)
        .header("anthropic-beta", "oauth-2025-04-20")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    parse_anthropic_oauth_quota(&body)
}

async fn fetch_moonshot_quota(client: &reqwest::Client, token: &str) -> Option<ProviderQuotaInfo> {
    let resp = client
        .get("https://api.moonshot.cn/v1/users/me/balance")
        .bearer_auth(token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let avail = body
        .get("data")
        .and_then(|d| d.get("available_balance"))
        .and_then(|v| v.as_f64())?;
    Some(ProviderQuotaInfo {
        summary: format!("¥{:.2}", avail),
        remaining_percent: None,
        detail: Some(format!("Available balance: ¥{:.2}", avail)),
        reset_at: None,
    })
}

async fn fetch_siliconflow_quota(
    client: &reqwest::Client,
    token: &str,
) -> Option<ProviderQuotaInfo> {
    let resp = client
        .get("https://api.siliconflow.cn/v1/user/info")
        .bearer_auth(token)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    let bal_str = body
        .get("data")
        .and_then(|d| d.get("totalBalance"))
        .and_then(|v| v.as_str())?;
    let val = bal_str.parse::<f64>().ok()?;
    Some(ProviderQuotaInfo {
        summary: format!("¥{:.2}", val),
        remaining_percent: None,
        detail: Some(format!("Total balance: ¥{:.2}", val)),
        reset_at: None,
    })
}

fn parse_copilot_quota(body: &Value) -> Option<ProviderQuotaInfo> {
    let premium = body
        .get("quota_snapshots")
        .and_then(|q| q.get("premium_interactions"))?;
    let pct = premium.get("percent_remaining").and_then(|v| v.as_f64())?;
    Some(ProviderQuotaInfo {
        summary: format!("{:.0}%", pct.clamp(0.0, 100.0)),
        remaining_percent: Some(pct.clamp(0.0, 100.0)),
        detail: Some(format!("Copilot premium remaining: {:.0}%", pct)),
        reset_at: None,
    })
}

async fn fetch_copilot_quota(client: &reqwest::Client, token: &str) -> Option<ProviderQuotaInfo> {
    let resp = client
        .get("https://api.github.com/copilot_internal/user")
        .bearer_auth(token)
        .header("User-Agent", "pi-desktop")
        .header("Accept", "application/json")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = resp.json().await.ok()?;
    parse_copilot_quota(&body)
}

async fn query_provider_quota(
    client: &reqwest::Client,
    cred: &ProviderCredential,
) -> Option<ProviderQuotaInfo> {
    let token = cred.token.as_deref()?;
    if token.is_empty() {
        return None;
    }

    match cred.id.as_str() {
        "deepseek" => fetch_deepseek_quota(client, token).await,
        "openai-codex" if cred.auth_type == "oauth" => {
            fetch_openai_codex_quota(client, token, cred.account_id.as_deref()).await
        }
        "openrouter" => fetch_openrouter_quota(client, token).await,
        "anthropic" if cred.auth_type == "oauth" => {
            fetch_anthropic_oauth_quota(client, token).await
        }
        "moonshot" => fetch_moonshot_quota(client, token).await,
        "siliconflow" => fetch_siliconflow_quota(client, token).await,
        "github-copilot" => fetch_copilot_quota(client, token).await,
        _ => {
            // Also detect custom models.json entries pointing directly to known balance-supporting APIs
            if let Some(ref url) = cred.base_url {
                let lower = url.to_lowercase();
                if lower.contains("api.deepseek.com") {
                    return fetch_deepseek_quota(client, token).await;
                }
                if lower.contains("openrouter.ai") {
                    return fetch_openrouter_quota(client, token).await;
                }
                if lower.contains("api.moonshot.cn") {
                    return fetch_moonshot_quota(client, token).await;
                }
                if lower.contains("api.siliconflow.cn") {
                    return fetch_siliconflow_quota(client, token).await;
                }
            }
            None
        }
    }
}

pub async fn list_configured_providers_with_quota(
    fetch_quota: bool,
) -> Vec<ConfiguredProviderInfo> {
    let creds = discover_credentials();
    if !fetch_quota {
        return creds
            .into_iter()
            .map(|c| ConfiguredProviderInfo {
                display_name: pretty_provider_name(&c.id),
                id: c.id,
                auth_type: c.auth_type,
                source: c.source,
                quota: None,
            })
            .collect();
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut handles = Vec::with_capacity(creds.len());
    for cred in creds {
        let c = client.clone();
        handles.push(tokio::spawn(async move {
            let quota = query_provider_quota(&c, &cred).await;
            ConfiguredProviderInfo {
                display_name: pretty_provider_name(&cred.id),
                id: cred.id,
                auth_type: cred.auth_type,
                source: cred.source,
                quota,
            }
        }));
    }

    let mut out = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(item) = h.await {
            out.push(item);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn formats_currencies_cleanly() {
        assert_eq!(format_currency("CNY", "534.39"), "¥534.39");
        assert_eq!(format_currency("USD", "12.5"), "$12.50");
        assert_eq!(format_currency("JPY", "100"), "100.00 JPY");
    }

    #[test]
    fn formats_window_labels() {
        assert_eq!(format_window_label(18000), "5h");
        assert_eq!(format_window_label(604800), "7d");
        assert_eq!(format_window_label(900), "15m");
    }

    #[test]
    fn parses_deepseek_and_openrouter_quotas() {
        let ds = parse_deepseek_quota(&json!({
            "balance_infos": [
                { "currency": "USD", "total_balance": "0.00", "granted_balance": "0.00", "topped_up_balance": "0.00" },
                { "currency": "CNY", "total_balance": "42.50", "granted_balance": "2.50", "topped_up_balance": "40.00" }
            ]
        }))
        .unwrap();
        assert_eq!(ds.summary, "¥42.50");
        assert!(ds.detail.unwrap().contains("¥40.00"));
        assert!(parse_deepseek_quota(&json!({ "balance_infos": [] })).is_none());

        let or = parse_openrouter_quota(&json!({
            "data": { "total_credits": 20.0, "total_usage": 5.0 }
        }))
        .unwrap();
        assert_eq!(or.summary, "$15.00");
        assert_eq!(or.remaining_percent, Some(75.0));
    }

    #[test]
    fn parses_codex_anthropic_and_copilot_quotas() {
        let codex = parse_openai_codex_quota(&json!({
            "plan_type": "pro",
            "rate_limit": {
                "primary_window": { "used_percent": 20.0, "limit_window_seconds": 18000, "reset_at": 1700000000 },
                "secondary_window": { "used_percent": 35.0, "limit_window_seconds": 604800 }
            },
            "credits": { "unlimited": true }
        }))
        .unwrap();
        assert_eq!(codex.summary, "5h 80% · 7d 65%");
        assert_eq!(codex.remaining_percent, Some(65.0));
        assert_eq!(codex.reset_at, Some(1700000000));
        assert!(codex.detail.unwrap().contains("Credits: unlimited"));

        let anth = parse_anthropic_oauth_quota(&json!({
            "five_hour": { "utilization": 12.0 },
            "seven_day": { "utilization": 50.0 }
        }))
        .unwrap();
        assert_eq!(anth.summary, "5h 88% · 7d 50%");
        assert_eq!(anth.remaining_percent, Some(50.0));

        let copilot = parse_copilot_quota(&json!({
            "quota_snapshots": {
                "premium_interactions": { "percent_remaining": 92.4 }
            }
        }))
        .unwrap();
        assert_eq!(copilot.summary, "92%");
        assert_eq!(copilot.remaining_percent, Some(92.4));
        assert!(parse_copilot_quota(&json!({})).is_none());
    }
}
