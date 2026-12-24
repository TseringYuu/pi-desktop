/**
 * Canonical Pi CLI v1.11.0 built-in slash commands, hotkeys, and provider catalog.
 * Exact 1:1 parity with `dist/core/slash-commands.js` & `docs/keybindings.md`.
 */
import type { MessageKey } from "../i18n";

export interface BuiltinSlashCommand {
  name: string;
  description: string;
  descriptionKey: MessageKey;
  argumentHint?: string;
  category: "model" | "session" | "export" | "runtime";
}

export const BUILTIN_SLASH_COMMANDS: BuiltinSlashCommand[] = [
  // Models & settings
  { name: "model", description: "Select a model", descriptionKey: "cmd.desc.model", argumentHint: "[provider/model]", category: "model" },
  { name: "thinking", description: "Set thinking level", descriptionKey: "cmd.desc.thinking", argumentHint: "[level]", category: "model" },
  { name: "scoped-models", description: "Configure models for cycling", descriptionKey: "cmd.desc.scoped-models", category: "model" },
  { name: "settings", description: "Open settings", descriptionKey: "cmd.desc.settings", category: "model" },
  { name: "login", description: "Add provider authentication", descriptionKey: "cmd.desc.login", argumentHint: "[provider]", category: "model" },
  { name: "logout", description: "Remove provider authentication", descriptionKey: "cmd.desc.logout", category: "model" },

  // Sessions & context
  { name: "new", description: "Start a new session", descriptionKey: "cmd.desc.new", category: "session" },
  { name: "resume", description: "Resume another session", descriptionKey: "cmd.desc.resume", category: "session" },
  { name: "name", description: "Set session display name", descriptionKey: "cmd.desc.name", argumentHint: "[name]", category: "session" },
  { name: "session", description: "Show session info and statistics", descriptionKey: "cmd.desc.session", category: "session" },
  { name: "tree", description: "Navigate session tree (switch branches)", descriptionKey: "cmd.desc.tree", category: "session" },
  { name: "fork", description: "Fork from an earlier user message", descriptionKey: "cmd.desc.fork", category: "session" },
  { name: "clone", description: "Duplicate current session at current position", descriptionKey: "cmd.desc.clone", category: "session" },
  { name: "compact", description: "Compact conversation context", descriptionKey: "cmd.desc.compact", argumentHint: "[instructions]", category: "session" },
  { name: "import", description: "Import a JSONL session file", descriptionKey: "cmd.desc.import", argumentHint: "<path>", category: "session" },

  // Export & share
  { name: "copy", description: "Copy last assistant message", descriptionKey: "cmd.desc.copy", category: "export" },
  { name: "export", description: "Export session (.html or .jsonl)", descriptionKey: "cmd.desc.export", argumentHint: "[path]", category: "export" },
  { name: "share", description: "Share session via GitHub gist or HTML", descriptionKey: "cmd.desc.share", category: "export" },
  { name: "bug", description: "Prepare a diagnostics bug report", descriptionKey: "cmd.desc.bug", argumentHint: "[description]", category: "export" },

  // Runtime & project
  { name: "trust", description: "Save project trust decision", descriptionKey: "cmd.desc.trust", category: "runtime" },
  { name: "reload", description: "Reload settings, extensions, skills, and prompts", descriptionKey: "cmd.desc.reload", category: "runtime" },
  { name: "extensions", description: "Manage MCP, Skills, Packages, Prompts & Desktop SDK", descriptionKey: "cmd.desc.extensions", argumentHint: "[mcp|skills|packages|prompts|sdk]", category: "runtime" },
  { name: "hotkeys", description: "Show active keyboard shortcuts", descriptionKey: "cmd.desc.hotkeys", category: "runtime" },
  { name: "changelog", description: "Show changelog entries", descriptionKey: "cmd.desc.changelog", category: "runtime" },
  { name: "debug", description: "Write diagnostic snapshot to pi-debug.log", descriptionKey: "cmd.desc.debug", category: "runtime" },
  { name: "quit", description: "Quit pi desktop", descriptionKey: "cmd.desc.quit", category: "runtime" },
];

export interface HotkeyDefinition {
  id: string;
  section: string;
  sectionKey: MessageKey;
  defaultKeys: string;
  description: string;
  descriptionKey: MessageKey;
}

export const PI_DEFAULT_HOTKEYS: HotkeyDefinition[] = [
  { id: "tui.input.submit", section: "Composer", sectionKey: "hotkeys.sec.composer", defaultKeys: "Enter", description: "Submit prompt (or steer while streaming)", descriptionKey: "hotkeys.desc.submit" },
  { id: "tui.input.newLine", section: "Composer", sectionKey: "hotkeys.sec.composer", defaultKeys: "Shift+Enter", description: "Insert new line", descriptionKey: "hotkeys.desc.newLine" },
  { id: "app.message.followUp", section: "Composer", sectionKey: "hotkeys.sec.composer", defaultKeys: "Alt+Enter", description: "Queue follow-up message while streaming", descriptionKey: "hotkeys.desc.followUp" },
  { id: "app.message.dequeue", section: "Composer", sectionKey: "hotkeys.sec.composer", defaultKeys: "Alt+Up", description: "Return queued messages to editor", descriptionKey: "hotkeys.desc.dequeue" },
  { id: "app.interrupt", section: "Composer", sectionKey: "hotkeys.sec.composer", defaultKeys: "Escape", description: "Abort run / bash / retry (double Esc opens /tree or /fork)", descriptionKey: "hotkeys.desc.interrupt" },

  { id: "app.model.select", section: "Model & Thinking", sectionKey: "hotkeys.sec.model", defaultKeys: "Ctrl+L", description: "Open model & thinking selector", descriptionKey: "hotkeys.desc.modelSelect" },
  { id: "app.model.cycleForward", section: "Model & Thinking", sectionKey: "hotkeys.sec.model", defaultKeys: "Ctrl+P", description: "Cycle to next model", descriptionKey: "hotkeys.desc.modelCycle" },
  { id: "app.thinking.cycle", section: "Model & Thinking", sectionKey: "hotkeys.sec.model", defaultKeys: "Shift+Tab", description: "Cycle thinking level", descriptionKey: "hotkeys.desc.thinkingCycle" },
  { id: "app.thinking.toggle", section: "Model & Thinking", sectionKey: "hotkeys.sec.model", defaultKeys: "Ctrl+T", description: "Expand or collapse reasoning blocks", descriptionKey: "hotkeys.desc.thinkingToggle" },

  { id: "app.tools.expand", section: "Transcript", sectionKey: "hotkeys.sec.transcript", defaultKeys: "Ctrl+O", description: "Expand or collapse all tool outputs", descriptionKey: "hotkeys.desc.toolsExpand" },
  { id: "app.message.copy", section: "Transcript", sectionKey: "hotkeys.sec.transcript", defaultKeys: "Ctrl+X", description: "Copy last assistant response", descriptionKey: "hotkeys.desc.copyLast" },
  { id: "tui.altScreen.search", section: "Transcript", sectionKey: "hotkeys.sec.transcript", defaultKeys: "Cmd/Ctrl+Shift+F", description: "Search transcript", descriptionKey: "hotkeys.desc.search" },
  { id: "tui.altScreen.previousPrompt", section: "Transcript", sectionKey: "hotkeys.sec.transcript", defaultKeys: "Ctrl+Shift+Up", description: "Jump to previous user message", descriptionKey: "hotkeys.desc.prevPrompt" },
  { id: "tui.altScreen.nextPrompt", section: "Transcript", sectionKey: "hotkeys.sec.transcript", defaultKeys: "Ctrl+Shift+Down", description: "Jump to next user message", descriptionKey: "hotkeys.desc.nextPrompt" },

  { id: "desktop.session.new", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl+N", description: "Start new session", descriptionKey: "hotkeys.desc.newSession" },
  { id: "desktop.sidebar.toggle", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl+B", description: "Toggle sidebar", descriptionKey: "hotkeys.desc.toggleSidebar" },
  { id: "desktop.zoom.in", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl++", description: "Zoom in UI & font size", descriptionKey: "hotkeys.desc.zoomIn" },
  { id: "desktop.zoom.out", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl+-", description: "Zoom out UI & font size", descriptionKey: "hotkeys.desc.zoomOut" },
  { id: "desktop.zoom.reset", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl+0", description: "Reset UI zoom to 100%", descriptionKey: "hotkeys.desc.zoomReset" },
  { id: "desktop.extensions.open", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl+Shift+E", description: "Open Desktop Extensions Manager", descriptionKey: "hotkeys.desc.extensions" },
  { id: "desktop.rpc.inspector", section: "Desktop", sectionKey: "hotkeys.sec.desktop", defaultKeys: "Cmd/Ctrl+Shift+D", description: "Toggle Pi RPC Wire Inspector", descriptionKey: "hotkeys.desc.rpcInspector" },
];

export interface ProviderAuthCatalogItem {
  id: string;
  name: string;
  envVar?: string;
  supportsOAuth?: boolean;
  supportsApiKey: boolean;
  extraEnvKeys?: string[];
}

export const PROVIDER_CATALOG: ProviderAuthCatalogItem[] = [
  { id: "anthropic", name: "Anthropic", envVar: "ANTHROPIC_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "openai-codex", name: "OpenAI Codex (ChatGPT Account)", supportsOAuth: true, supportsApiKey: false },
  { id: "openai", name: "OpenAI", envVar: "OPENAI_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "deepseek", name: "DeepSeek", envVar: "DEEPSEEK_API_KEY", supportsApiKey: true },
  { id: "google", name: "Google Gemini", envVar: "GEMINI_API_KEY", supportsApiKey: true },
  { id: "google-ai-ultra", name: "Google AI Ultra Plan", supportsOAuth: true, supportsApiKey: false },
  { id: "github-copilot", name: "GitHub Copilot", envVar: "COPILOT_GITHUB_TOKEN", supportsOAuth: true, supportsApiKey: true },
  { id: "openrouter", name: "OpenRouter", envVar: "OPENROUTER_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "radius", name: "Radius (Earendil Works)", envVar: "RADIUS_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "moonshot", name: "Moonshot AI", envVar: "MOONSHOT_API_KEY", supportsApiKey: true },
  { id: "kimi-coding", name: "Kimi For Coding", envVar: "KIMI_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "xai", name: "xAI", envVar: "XAI_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "meta", name: "Meta", envVar: "META_API_KEY", supportsOAuth: true, supportsApiKey: true },
  { id: "groq", name: "Groq", envVar: "GROQ_API_KEY", supportsApiKey: true },
  { id: "mistral", name: "Mistral", envVar: "MISTRAL_API_KEY", supportsApiKey: true },
  { id: "cerebras", name: "Cerebras", envVar: "CEREBRAS_API_KEY", supportsApiKey: true },
  { id: "minimax", name: "MiniMax", envVar: "MINIMAX_API_KEY", supportsApiKey: true },
  { id: "minimax-cn", name: "MiniMax (China)", envVar: "MINIMAX_CN_API_KEY", supportsApiKey: true },
  { id: "zai", name: "ZAI Coding Plan (Global)", envVar: "ZAI_API_KEY", supportsApiKey: true },
  { id: "zai-cn", name: "ZAI Coding Plan (China)", envVar: "ZAI_CODING_CN_API_KEY", supportsApiKey: true },
  { id: "opencode", name: "OpenCode Zen", envVar: "OPENCODE_API_KEY", supportsApiKey: true },
  { id: "opencode-go", name: "OpenCode Go", envVar: "OPENCODE_API_KEY", supportsApiKey: true },
  { id: "baseten", name: "Baseten", envVar: "BASETEN_API_KEY", supportsApiKey: true },
  { id: "fireworks", name: "Fireworks", envVar: "FIREWORKS_API_KEY", supportsApiKey: true },
  { id: "together", name: "Together AI", envVar: "TOGETHER_API_KEY", supportsApiKey: true },
  { id: "huggingface", name: "Hugging Face", envVar: "HF_TOKEN", supportsApiKey: true },
  { id: "nvidia", name: "NVIDIA NIM", envVar: "NVIDIA_API_KEY", supportsApiKey: true },
  { id: "vercel-ai-gateway", name: "Vercel AI Gateway", envVar: "AI_GATEWAY_API_KEY", supportsApiKey: true },
  { id: "azure", name: "Azure OpenAI", envVar: "AZURE_OPENAI_API_KEY", supportsApiKey: true, extraEnvKeys: ["AZURE_OPENAI_BASE_URL", "AZURE_OPENAI_RESOURCE_NAME"] },
  { id: "cloudflare-workers-ai", name: "Cloudflare Workers AI", envVar: "CLOUDFLARE_API_KEY", supportsApiKey: true, extraEnvKeys: ["CLOUDFLARE_ACCOUNT_ID"] },
  { id: "cloudflare-ai-gateway", name: "Cloudflare AI Gateway", envVar: "CLOUDFLARE_API_KEY", supportsApiKey: true, extraEnvKeys: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_GATEWAY_ID"] },
  { id: "siliconflow", name: "SiliconFlow", envVar: "SILICONFLOW_API_KEY", supportsApiKey: true },
  { id: "qwen-token-plan", name: "Qwen Token Plan (Team)", envVar: "QWEN_TOKEN_PLAN_TEAM_API_KEY", supportsApiKey: true },
  { id: "qwen-token-plan-cn", name: "Qwen Token Plan (Team · China)", envVar: "QWEN_TOKEN_PLAN_TEAM_CN_API_KEY", supportsApiKey: true },
  { id: "qwen-token-plan-individual", name: "Qwen Token Plan (Personal)", envVar: "QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY", supportsApiKey: true },
  { id: "qwen-token-plan-individual-cn", name: "Qwen Token Plan (Personal · China)", envVar: "QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY", supportsApiKey: true },
  { id: "xiaomi", name: "Xiaomi MiMo", envVar: "XIAOMI_API_KEY", supportsApiKey: true },
  { id: "xiaomi-token-plan-cn", name: "Xiaomi MiMo Plan (China)", envVar: "XIAOMI_TOKEN_PLAN_CN_API_KEY", supportsApiKey: true },
  { id: "xiaomi-token-plan-ams", name: "Xiaomi MiMo Plan (Europe)", envVar: "XIAOMI_TOKEN_PLAN_AMS_API_KEY", supportsApiKey: true },
  { id: "xiaomi-token-plan-sgp", name: "Xiaomi MiMo Plan (Singapore)", envVar: "XIAOMI_TOKEN_PLAN_SGP_API_KEY", supportsApiKey: true },
];
