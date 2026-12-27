import type { ResolvedLocale } from "./index";

/**
 * Localize dynamic OAuth prompts, placeholders, instructions, select options,
 * progress messages, and errors emitted by Pi CLI / @earendil-works/pi-ai.
 */
const OAUTH_EXACT_ZH: Record<string, string> = {
  // GitHub Copilot
  "GitHub Enterprise URL/domain (blank for github.com)":
    "GitHub Enterprise 域名或地址（使用 github.com 请留空）",
  "company.ghe.com": "例如 company.ghe.com（留空默认 github.com）",
  "Enabling models...": "正在启用可用模型...",
  "Invalid device token response": "设备令牌响应无效",

  // Anthropic
  "Select Anthropic login method:": "选择 Anthropic 登录方式：",
  "Browser login (default)": "浏览器登录（默认）",
  "Copy code login (headless)": "复制授权码登录（无浏览器）",
  "Complete login in your browser. If the browser is on another machine, paste the final redirect URL here.":
    "请在浏览器中完成登录；如果浏览器在其他设备上，请将最终回调链接粘贴到下方。",
  "Complete login in your browser, or paste the authorization code / redirect URL here:":
    "请在浏览器中完成登录，或在此粘贴授权码 / 回调链接：",
  "Complete login in your browser, then copy the code Anthropic shows and paste it here.":
    "请在浏览器中完成登录，然后复制页面显示的授权码并粘贴到下方。",
  "Paste the code Anthropic shows after you sign in:":
    "请粘贴登录后 Anthropic 页面显示的授权码：",
  "code#state": "粘贴授权码（格式：code#state）",
  "Exchanging authorization code for tokens...": "正在使用授权码换取访问令牌...",

  // OpenAI Codex & ChatGPT
  "Select OpenAI Codex login method:": "选择 OpenAI Codex 登录方式：",
  "Device code login (headless)": "设备验证码登录（无浏览器）",
  "A browser window should open. Complete login to finish.":
    "已打开浏览器窗口，请完成登录以继续。",
  "Complete sign-in in your browser. If the callback does not complete, paste the final redirect URL here.":
    "请在浏览器中完成登录；如果未自动跳转完成，请将最终回调链接粘贴到下方。",
  "Complete login in your browser, or paste the final redirect URL here:":
    "请在浏览器中完成登录，或在此粘贴最终回调链接：",

  // OpenRouter
  "Complete sign-in in your browser. If the browser is on another machine, paste the final redirect URL here.":
    "请在浏览器中完成登录；如果浏览器在其他设备上，请将最终回调链接粘贴到下方。",
  "Complete sign-in in your browser, or paste the authorization code / redirect URL here:":
    "请在浏览器中完成登录，或在此粘贴授权码 / 回调链接：",
  "Exchanging authorization code for an API key...": "正在使用授权码换取 API Key...",

  // Radius
  "Continue in your browser.": "请在浏览器中继续操作。",
  "Sign in with browser (recommended)": "使用浏览器登录（推荐）",
  "Sign in with device code (when signing in from another device)":
    "使用设备验证码登录（在其他设备上登录）",
  "Device authorization expired.": "设备授权已过期，请重新发起登录。",
  "Device authorization was denied.": "设备授权已被拒绝。",

  // Meta
  "Enabling Meta Model API access...": "正在启用 Meta 模型 API 访问权限...",
  "Meta login was denied.": "Meta 登录授权已被拒绝。",
  "Meta device authorization expired. Please restart login.":
    "Meta 设备授权已过期，请重新登录。",

  // xAI
  "xAI device authorization was denied": "xAI 设备授权已被拒绝",
  "xAI device code expired": "xAI 设备验证码已过期",

  // Kimi Coding
  "Kimi Code login was denied.": "Kimi Code 登录授权已被拒绝。",
  "Kimi Code device authorization expired. Please restart login.":
    "Kimi Code 设备授权已过期，请重新登录。",

  // Google AI Ultra (Pi 1.9.0 / 1.12.0)
  "Google AI Ultra plan connected": "Google AI Ultra 套餐已连接",
  "Google AI Ultra login cancelled": "Google AI Ultra 登录已取消",
  "Your Google AI Ultra plan sign-in is no longer valid. Please sign in again.":
    "Google AI Ultra 套餐登录状态已失效，请重新登录。",

  // Generic helper errors
  "Login cancelled": "登录已取消",
};

export function localizeOAuthText(locale: ResolvedLocale, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || locale !== "zh-CN") return raw;

  const exact = OAUTH_EXACT_ZH[trimmed];
  if (exact) return exact;

  // Dynamic patterns from pi-ai OAuth providers
  let m: RegExpMatchArray | null;

  m = trimmed.match(/^Listening for OpenRouter OAuth callback on (.+)$/);
  if (m) return `正在监听 OpenRouter 回调地址：${m[1]}`;

  m = trimmed.match(/^Listening for OAuth callback on (.+)$/);
  if (m) return `正在监听 OAuth 回调地址：${m[1]}`;

  m = trimmed.match(/^Sign in to (.+):$/);
  if (m) return `登录到 ${m[1]}：`;

  m = trimmed.match(/^Select (.+) login method:$/);
  if (m) return `选择 ${m[1]} 登录方式：`;

  m = trimmed.match(/^Enter (.+)$/);
  if (m) return `请输入 ${m[1]}`;

  m = trimmed.match(/^Device flow failed:\s*(.+)$/);
  if (m) return `设备授权失败：${m[1]}`;

  m = trimmed.match(/^Provider "(.+)" is not registered in Pi CLI\.$/);
  if (m) return `Pi CLI 中未注册服务商「${m[1]}」`;

  m = trimmed.match(/^Provider "(.+)" does not support OAuth login\.$/);
  if (m) return `服务商「${m[1]}」不支持 OAuth 登录`;

  return raw;
}

/**
 * Localize provider catalog display suffixes (e.g. "(ChatGPT Account)", "(China)", "(Global)").
 */
export function localizeProviderName(locale: ResolvedLocale, name: string): string {
  if (locale !== "zh-CN") return name;
  return name
    .replace(/\s*\(ChatGPT Account\)/, "（ChatGPT 账号）")
    .replace(/\s*\(Team · China\)/, "（团队版 · 中国区）")
    .replace(/\s*\(Personal · China\)/, "（个人版 · 中国区）")
    .replace(/\s*\(Team\)/, "（团队版）")
    .replace(/\s*\(Personal\)/, "（个人版）")
    .replace(/\s*\(China\)/, "（中国区）")
    .replace(/\s*\(Global\)/, "（国际版）")
    .replace(/\s*\(Europe\)/, "（欧洲区）")
    .replace(/\s*\(Singapore\)/, "（新加坡）");
}

/**
 * Localize backend provider quota summaries and detail tooltips (`7d 95%`, `Plan: ...`, etc.).
 */
export function localizeQuotaText(locale: ResolvedLocale, text: string): string {
  if (!text || locale !== "zh-CN") return text;

  return text
    .replace(/\b(\d+)d\b/g, "$1天")
    .replace(/\b(\d+)h\b/g, "$1小时")
    .replace(/\b(\d+)m\b/g, "$1分钟")
    .replace(/\bPlan:\s*/g, "套餐：")
    .replace(/\bCredits:\s*/g, "余额：")
    .replace(/\bAvailable balance:\s*/g, "可用余额：")
    .replace(/\bTotal balance:\s*/g, "总余额：")
    .replace(/\bAnthropic subscription:\s*/g, "Anthropic 订阅：")
    .replace(/\bCopilot premium remaining:\s*/g, "Copilot 高级额度剩余：")
    .replace(/\bremaining:\s*/g, "剩余：")
    .replace(/\bBalance:\s*/g, "余额：")
    .replace(/\bgranted\s+/g, "赠送 ")
    .replace(/\btopped up\s+/g, "充值 ")
    .replace(/\bLimit:\s*/g, "限额：")
    .replace(/\bUsed:\s*/g, "已用：");
}
