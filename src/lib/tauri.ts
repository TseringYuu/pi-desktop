import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";

export type { DragDropEvent };
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

export interface PiInstallation {
  binaryPath: string;
  version: string | null;
  compatVersion: string;
  isExactCompat: boolean;
  packageDir: string | null;
  nodePath: string | null;
  agentDir: string;
}

export interface PiUpdateStatus {
  currentVersion: string | null;
  compatVersion: string;
  latestVersion: string | null;
  releaseNote: string | null;
  hasUpdate: boolean;
  isOlderThanCompat: boolean;
  isExactCompat: boolean;
  binaryPath: string;
  checkError: string | null;
}

export interface DesktopUpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string | null;
  checkError: string | null;
}

export type PiUpgradeTarget = "self" | "all" | "models";

export interface PiUpgradeLogEvent {
  stream: "stdout" | "stderr" | "system";
  line: string;
}

export interface PiUpgradeResult {
  success: boolean;
  target: PiUpgradeTarget;
  exitCode: number | null;
  beforeVersion: string | null;
  afterVersion: string | null;
  changed: boolean;
  output: string;
  installation: PiInstallation | null;
}

export interface PiInstallResult {
  success: boolean;
  exitCode: number | null;
  version: string | null;
  binaryPath: string | null;
  output: string;
  installation: PiInstallation | null;
  error: string | null;
}

export interface RpcProcessInfo {
  runtimeId: number;
  running: boolean;
  cwd: string;
  sessionPath: string | null;
  bridgeLoaded: boolean;
  piVersion: string | null;
  compatVersion: string;
  binaryPath: string;
}

export interface RpcRawLogEntry {
  seq: number;
  runtimeId: number;
  timestampMs: number;
  direction: "in" | "out" | "stderr" | "system";
  payload: string;
}

export interface RpcMessageEvent {
  runtimeId: number;
  line: string;
}

export interface RpcExitEvent {
  runtimeId: number;
  code: number | null;
}

export interface SessionSummary {
  id: string;
  path: string;
  cwd: string;
  name: string | null;
  firstMessage: string;
  lastMessage?: string | null;
  messageCount: number;
  toolCallCount?: number;
  createdAt: string;
  updatedAt: number;
  parentSession: string | null;
  lastModel: string | null;
}

export interface SettingsBundle {
  user: Record<string, unknown>;
  project: Record<string, unknown>;
  userPath: string;
  projectPath: string | null;
}

export interface KeybindingsLoadResult {
  bindings: Record<string, unknown>;
  error: string | null;
}

export interface TrustStatus {
  cwd: string;
  decision: boolean | null;
  defaultPolicy: string;
  hasProjectConfig: boolean;
}

export interface ProviderQuotaInfo {
  summary: string;
  remainingPercent: number | null;
  detail: string | null;
  resetAt: number | null;
}

export interface ConfiguredProviderInfo {
  id: string;
  displayName: string;
  authType: string;
  source: string;
  quota: ProviderQuotaInfo | null;
}

export type CustomModelType = "chat" | "classifier" | "image";

export interface CustomModelSpec {
  id: string;
  name?: string | null;
  modelType?: CustomModelType | null;
  api?: string | null;
  reasoning: boolean;
  supportsImage: boolean;
  contextWindow?: number | null;
  maxTokens?: number | null;
}

export interface CustomProviderConfig {
  id: string;
  name?: string | null;
  baseUrl?: string | null;
  api?: string | null;
  hasApiKey: boolean;
  apiKeyHint?: string | null;
  authHeader: boolean;
  models: CustomModelSpec[];
}

export interface SaveCustomProviderPayload {
  id: string;
  originalId?: string | null;
  name?: string | null;
  baseUrl?: string | null;
  api?: string | null;
  apiKey?: string | null;
  clearApiKey?: boolean;
  authHeader?: boolean;
  models: CustomModelSpec[];
}

export interface WorkspaceFileEntry {
  path: string;
  isDir: boolean;
}

export interface ResolvedLocalPath {
  path: string;
  exists: boolean;
  isDir: boolean;
  isFile: boolean;
  existingParent: string | null;
}

export interface ImageAttachmentPayload {
  data: string;
  mimeType: string;
  name: string;
}

export interface ShareResult {
  destination: string;
  url: string | null;
  localPath: string | null;
  message: string;
}

export interface DesktopExtensionBundle {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string | null;
  enabled: boolean;
  entryPath: string;
  dirPath: string;
  code: string;
  css: string | null;
  updatedAt: number;
}

export interface DesktopExtensionsSnapshot {
  sdkVersion: string;
  dirPath: string;
  sdkDocPath: string;
  skillPath: string;
  safeMode: boolean;
  extensions: DesktopExtensionBundle[];
}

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

// ============================================================================
// Pi CLI v1.10.0 Native Capabilities (MCP, Skills, Packages, Prompt Templates)
// ============================================================================

export type CapabilityScope = "user" | "project";

export type McpExposure = "codemode" | "deferred" | "direct" | "hidden";

export type McpProtocol = "auto" | "2026-07-28";

export interface CliCommandResult {
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface McpOAuthConfig {
  clientId?: string | null;
  clientSecret?: string | null;
  clientName?: string | null;
  scope?: string | null;
  callbackPort?: number | null;
  callbackUrl?: string | null;
  clientRegistration?: string | null;
  authServerMetadataUrl?: string | null;
}

export interface McpServerView {
  name: string;
  scope: CapabilityScope;
  hasProjectOverride: boolean;
  transport: "stdio" | "http";
  enabled: boolean;
  exposure: McpExposure;
  protocol: McpProtocol;
  description: string | null;
  timeout: number | null;
  command: string | null;
  args: string[];
  cwd: string | null;
  env: Record<string, string>;
  url: string | null;
  headers: Record<string, string>;
  oauth: McpOAuthConfig | null;
  authProvider: string | null;
  hasOauthCredentials: boolean;
  hasAuthHeader: boolean;
  toolExposure: Record<string, string>;
}

export interface McpConfigSnapshot {
  userPath: string;
  projectPath: string | null;
  autoEnableCodemode: boolean;
  servers: McpServerView[];
  logTail: string;
}

export interface SaveMcpServerPayload {
  name: string;
  originalName?: string | null;
  transport: "stdio" | "http";
  enabled?: boolean;
  exposure?: McpExposure;
  protocol?: McpProtocol;
  description?: string | null;
  timeout?: number | null;
  command?: string | null;
  args?: string[];
  cwd?: string | null;
  env?: Record<string, string>;
  url?: string | null;
  headers?: Record<string, string>;
  oauth?: McpOAuthConfig | null;
  authProvider?: string | null;
}

export interface McpDiagnosticsResult {
  success: boolean;
  output: string;
  logTail: string;
}

export interface PiSkillInfo {
  name: string;
  description: string;
  scope: CapabilityScope;
  source: "pi-user" | "agents-user" | "pi-project" | "agents-project";
  dirPath: string;
  filePath: string;
  settingsRef: string;
  enabled: boolean;
  disableModelInvocation: boolean;
  body: string;
}

export interface SkillsSnapshot {
  userDir: string;
  projectDir: string | null;
  enableSkillCommands: boolean;
  skills: PiSkillInfo[];
}

export interface SaveSkillPayload {
  name: string;
  description: string;
  body: string;
  disableModelInvocation?: boolean;
  existingFilePath?: string | null;
}

export interface PiPackageItem {
  source: string;
  kind: "npm" | "git" | "url" | "local";
  scope: CapabilityScope;
  hasFilters: boolean;
  filterSummary: string | null;
}

export interface PiExtensionResourceItem {
  id: string;
  name: string;
  description: string;
  kind: "builtin" | "local";
  scope: CapabilityScope;
  settingsRef: string;
  path: string | null;
  enabled: boolean;
}

export interface PackagesSnapshot {
  packages: PiPackageItem[];
  extensions: PiExtensionResourceItem[];
}

export interface PackageActionResult {
  success: boolean;
  output: string;
  snapshot: PackagesSnapshot;
}

export interface PiPromptTemplateInfo {
  name: string;
  description: string;
  argumentHint: string | null;
  scope: CapabilityScope;
  filePath: string;
  settingsRef: string;
  enabled: boolean;
  body: string;
}

export interface PromptsSnapshot {
  userDir: string;
  projectDir: string | null;
  prompts: PiPromptTemplateInfo[];
}

export interface SavePromptPayload {
  name: string;
  description?: string | null;
  argumentHint?: string | null;
  body: string;
  existingFilePath?: string | null;
}

export const isTauriRuntime = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const backend = {
  detectPi: () => invoke<PiInstallation>("detect_pi"),
  checkPiUpdate: () => invoke<PiUpdateStatus>("check_pi_update"),
  checkDesktopUpdate: () => invoke<DesktopUpdateStatus>("check_desktop_update"),
  upgradePiCli: (target: PiUpgradeTarget = "self", cwd?: string | null) =>
    invoke<PiUpgradeResult>("upgrade_pi_cli", { target, cwd: cwd ?? null }),
  installPiCli: () => invoke<PiInstallResult>("install_pi_cli"),
  getDefaultWorkspace: () => invoke<string>("get_default_workspace"),

  rpcStart: (args: {
    cwd: string;
    sessionPath?: string | null;
    continueRecent?: boolean;
    noSession?: boolean;
    keepPrevious?: boolean;
  }) => invoke<RpcProcessInfo>("rpc_start", args),
  rpcFocus: (runtimeId: number) =>
    invoke<RpcProcessInfo>("rpc_focus", { runtimeId }),
  rpcSend: (jsonLine: string, runtimeId?: number | null) =>
    invoke<void>("rpc_send", { jsonLine, runtimeId: runtimeId ?? null }),
  rpcStop: (runtimeId?: number | null) =>
    invoke<void>("rpc_stop", { runtimeId: runtimeId ?? null }),
  rpcStatus: () => invoke<RpcProcessInfo>("rpc_status"),
  rpcGetRawLogs: () => invoke<RpcRawLogEntry[]>("rpc_get_raw_logs"),
  rpcClearRawLogs: () => invoke<void>("rpc_clear_raw_logs"),

  listSessions: (cwdFilter?: string | null) =>
    invoke<SessionSummary[]>("list_sessions", { cwdFilter: cwdFilter ?? null }),
  listKnownWorkspaces: () => invoke<string[]>("list_known_workspaces"),
  startupSessionHeader: (sessionPath: string) =>
    invoke<SessionSummary | null>("startup_session_header", { sessionPath }),
  refreshSessionSummary: (sessionPath: string) =>
    invoke<SessionSummary | null>("refresh_session_summary", { sessionPath }),
  listSessionSnapshot: () =>
    invoke<{ sessions: SessionSummary[]; workspaces: string[] }>("list_session_snapshot"),
  deleteSession: (sessionPath: string) =>
    invoke<void>("delete_session", { sessionPath }),
  renameSessionOnDisk: (sessionPath: string, newName: string) =>
    invoke<void>("rename_session_on_disk", { sessionPath, newName }),
  importSession: (sourcePath: string) =>
    invoke<SessionSummary>("import_session", { sourcePath }),
  exportSessionJsonl: (sessionPath: string, outputPath: string) =>
    invoke<string>("export_session_jsonl", { sessionPath, outputPath }),

  loadSettings: (cwd?: string | null) =>
    invoke<SettingsBundle>("load_settings", { cwd: cwd ?? null }),
  saveSettings: (
    scope: "user" | "project",
    cwd: string | null,
    patch: Record<string, unknown>
  ) => invoke<SettingsBundle>("save_settings", { scope, cwd, patch }),

  getTrustStatus: (cwd: string) => invoke<TrustStatus>("get_trust_status", { cwd }),
  setProjectTrust: (cwd: string, decision: boolean | null) =>
    invoke<TrustStatus>("set_project_trust", { cwd, decision }),

  saveProviderApiKey: (
    provider: string,
    apiKey: string,
    extraEnv?: Record<string, string>
  ) =>
    invoke<void>("save_provider_api_key", {
      provider,
      apiKey,
      extraEnv: extraEnv ?? null,
    }),
  removeProviderAuth: (provider: string) =>
    invoke<boolean>("remove_provider_auth", { provider }),

  loadCustomProviders: () => invoke<CustomProviderConfig[]>("load_custom_providers"),
  saveCustomProvider: (payload: SaveCustomProviderPayload) =>
    invoke<CustomProviderConfig[]>("save_custom_provider", { payload }),
  deleteCustomProvider: (providerId: string) =>
    invoke<CustomProviderConfig[]>("delete_custom_provider", { providerId }),

  startOAuthLogin: (provider: string) =>
    invoke<void>("start_oauth_login", { provider }),
  sendOAuthResponse: (jsonLine: string) =>
    invoke<void>("send_oauth_response", { jsonLine }),
  cancelOAuthLogin: () => invoke<void>("cancel_oauth_login"),

  listProvidersWithQuota: (fetchQuota = true) =>
    invoke<ConfiguredProviderInfo[]>("list_providers_with_quota", { fetchQuota }),

  loadKeybindings: () => invoke<KeybindingsLoadResult>("load_keybindings"),
  loadChangelog: () => invoke<string>("load_changelog"),
  searchWorkspaceFiles: (cwd: string, query: string, limit = 30) =>
    invoke<WorkspaceFileEntry[]>("search_workspace_files", { cwd, query, limit }),
  resolveLocalPath: (rawPath: string, cwd?: string | null) =>
    invoke<ResolvedLocalPath>("resolve_local_path", {
      rawPath,
      cwd: cwd ?? null,
    }),
  copyFileToClipboard: (path: string) =>
    invoke<void>("copy_file_to_clipboard", { path }),
  readImageFile: (filePath: string) =>
    invoke<ImageAttachmentPayload>("read_image_file", { filePath }),
  shareSessionHtml: (htmlPath: string, sessionName?: string | null) =>
    invoke<ShareResult>("share_session_html", {
      htmlPath,
      sessionName: sessionName ?? null,
    }),
  exportBugReport: (args: {
    description: string;
    sessionPath?: string | null;
    outputPath?: string | null;
  }) => invoke<string>("export_bug_report", args),
  writeDebugLog: (content: string) => invoke<string>("write_debug_log", { content }),

  listDesktopExtensions: () =>
    invoke<DesktopExtensionsSnapshot>("list_desktop_extensions"),
  setDesktopExtensionEnabled: (id: string, enabled: boolean) =>
    invoke<DesktopExtensionsSnapshot>("set_desktop_extension_enabled", { id, enabled }),
  setDesktopExtensionsSafeMode: (safeMode: boolean) =>
    invoke<DesktopExtensionsSnapshot>("set_desktop_extensions_safe_mode", { safeMode }),
  deleteDesktopExtension: (id: string) =>
    invoke<DesktopExtensionsSnapshot>("delete_desktop_extension", { id }),
  installSampleDesktopExtension: () =>
    invoke<DesktopExtensionsSnapshot>("install_sample_desktop_extension"),

  sdkFsReadDir: (
    cwd: string,
    relPath?: string | null,
    includeHidden = true
  ) =>
    invoke<SdkFsDirEntry[]>("sdk_fs_read_dir", {
      cwd,
      relPath: relPath ?? null,
      includeHidden,
    }),
  sdkFsReadFile: (cwd: string, relPath: string, maxBytes?: number | null) =>
    invoke<SdkFsReadFileResult>("sdk_fs_read_file", {
      cwd,
      relPath,
      maxBytes: maxBytes ?? null,
    }),
  sdkFsReadDataUrl: (cwd: string, relPath: string, maxBytes?: number | null) =>
    invoke<SdkFsDataUrlResult>("sdk_fs_read_data_url", {
      cwd,
      relPath,
      maxBytes: maxBytes ?? null,
    }),
  sdkFsStat: (cwd: string, relPath: string) =>
    invoke<SdkFsStatResult>("sdk_fs_stat", { cwd, relPath }),
  sdkFsResolveRevealPath: (cwd: string, relPath?: string | null) =>
    invoke<string>("sdk_fs_resolve_reveal_path", {
      cwd,
      relPath: relPath ?? null,
    }),
  sdkFsQuickLook: (cwd: string, relPath: string) =>
    invoke<void>("sdk_fs_quick_look", { cwd, relPath }),

  // Pi CLI v1.10.0 Native Capabilities (MCP, Skills, Packages, Prompts)
  loadMcpConfig: (cwd?: string | null) =>
    invoke<McpConfigSnapshot>("load_mcp_config", { cwd: cwd ?? null }),
  saveMcpServer: (
    scope: CapabilityScope,
    cwd: string | null,
    payload: SaveMcpServerPayload
  ) => invoke<McpConfigSnapshot>("save_mcp_server", { scope, cwd, payload }),
  deleteMcpServer: (scope: CapabilityScope, cwd: string | null, name: string) =>
    invoke<McpConfigSnapshot>("delete_mcp_server", { scope, cwd, name }),
  setMcpServerState: (args: {
    scope: CapabilityScope;
    cwd: string | null;
    name: string;
    enabled?: boolean | null;
    exposure?: McpExposure | null;
  }) =>
    invoke<McpConfigSnapshot>("set_mcp_server_state", {
      scope: args.scope,
      cwd: args.cwd,
      name: args.name,
      enabled: args.enabled ?? null,
      exposure: args.exposure ?? null,
    }),
  checkMcpStatus: (cwd?: string | null) =>
    invoke<McpDiagnosticsResult>("check_mcp_status", { cwd: cwd ?? null }),
  runMcpAuthAction: (
    action: "login" | "logout",
    name: string,
    cwd?: string | null
  ) =>
    invoke<CliCommandResult>("run_mcp_auth_action", {
      action,
      name,
      cwd: cwd ?? null,
    }),

  listPiSkills: (cwd?: string | null) =>
    invoke<SkillsSnapshot>("list_pi_skills", { cwd: cwd ?? null }),
  savePiSkill: (
    scope: CapabilityScope,
    cwd: string | null,
    payload: SaveSkillPayload
  ) => invoke<SkillsSnapshot>("save_pi_skill", { scope, cwd, payload }),
  deletePiSkill: (skillDirPath: string, cwd?: string | null) =>
    invoke<SkillsSnapshot>("delete_pi_skill", {
      skillDirPath,
      cwd: cwd ?? null,
    }),
  togglePiSkill: (
    scope: CapabilityScope,
    cwd: string | null,
    settingsRef: string,
    enabled: boolean
  ) =>
    invoke<SkillsSnapshot>("toggle_pi_skill", {
      scope,
      cwd,
      settingsRef,
      enabled,
    }),

  listPiPackages: (cwd?: string | null) =>
    invoke<PackagesSnapshot>("list_pi_packages", { cwd: cwd ?? null }),
  installPiPackage: (
    source: string,
    scope: CapabilityScope,
    cwd?: string | null
  ) =>
    invoke<PackageActionResult>("install_pi_package", {
      source,
      scope,
      cwd: cwd ?? null,
    }),
  removePiPackage: (
    source: string,
    scope: CapabilityScope,
    cwd?: string | null
  ) =>
    invoke<PackageActionResult>("remove_pi_package", {
      source,
      scope,
      cwd: cwd ?? null,
    }),
  updatePiPackages: (cwd?: string | null) =>
    invoke<PackageActionResult>("update_pi_packages", { cwd: cwd ?? null }),
  togglePiExtensionResource: (
    scope: CapabilityScope,
    cwd: string | null,
    settingsRef: string,
    enabled: boolean
  ) =>
    invoke<PackagesSnapshot>("toggle_pi_extension_resource", {
      scope,
      cwd,
      settingsRef,
      enabled,
    }),

  listPiPrompts: (cwd?: string | null) =>
    invoke<PromptsSnapshot>("list_pi_prompts", { cwd: cwd ?? null }),
  savePiPrompt: (
    scope: CapabilityScope,
    cwd: string | null,
    payload: SavePromptPayload
  ) => invoke<PromptsSnapshot>("save_pi_prompt", { scope, cwd, payload }),
  deletePiPrompt: (filePath: string, cwd?: string | null) =>
    invoke<PromptsSnapshot>("delete_pi_prompt", {
      filePath,
      cwd: cwd ?? null,
    }),
  togglePiPrompt: (
    scope: CapabilityScope,
    cwd: string | null,
    settingsRef: string,
    enabled: boolean
  ) =>
    invoke<PromptsSnapshot>("toggle_pi_prompt", {
      scope,
      cwd,
      settingsRef,
      enabled,
    }),

  onRpcMessage: (cb: (ev: RpcMessageEvent) => void): Promise<UnlistenFn> =>
    listen<RpcMessageEvent>("pi://rpc-message", (ev) => cb(ev.payload)),
  onRpcRaw: (cb: (entry: RpcRawLogEntry) => void): Promise<UnlistenFn> =>
    listen<RpcRawLogEntry>("pi://rpc-raw", (ev) => cb(ev.payload)),
  onRpcStderr: (cb: (line: string) => void): Promise<UnlistenFn> =>
    listen<string>("pi://rpc-stderr", (ev) => cb(ev.payload)),
  onRpcExit: (cb: (ev: RpcExitEvent) => void): Promise<UnlistenFn> =>
    listen<RpcExitEvent>("pi://rpc-exit", (ev) => cb(ev.payload)),
  onOAuthEvent: (cb: (line: string) => void): Promise<UnlistenFn> =>
    listen<string>("pi://oauth-event", (ev) => cb(ev.payload)),
  onDesktopExtensionsChanged: (cb: () => void): Promise<UnlistenFn> =>
    listen<void>("pi://desktop-extensions-changed", () => cb()),
  onPiUpgradeLog: (cb: (ev: PiUpgradeLogEvent) => void): Promise<UnlistenFn> =>
    listen<PiUpgradeLogEvent>("pi://upgrade-log", (ev) => cb(ev.payload)),
  onPiInstallLog: (cb: (ev: PiUpgradeLogEvent) => void): Promise<UnlistenFn> =>
    listen<PiUpgradeLogEvent>("pi://install-log", (ev) => cb(ev.payload)),
  onEditUndo: (cb: () => void): Promise<UnlistenFn> =>
    listen<void>("pi://edit-undo", () => cb()),
  onEditRedo: (cb: () => void): Promise<UnlistenFn> =>
    listen<void>("pi://edit-redo", () => cb()),
  onWindowFullscreen: async (
    cb: (fullscreen: boolean) => void
  ): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) {
      return () => {};
    }
    return listen<boolean>("pi://window-fullscreen", (ev) =>
      cb(Boolean(ev.payload))
    );
  },
  onAppCloseRequested: async (cb: () => void): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) {
      return () => {};
    }
    return listen<void>("pi://app-close-requested", () => cb());
  },
  setCloseGuardReady: async (ready: boolean): Promise<void> => {
    if (!isTauriRuntime()) return;
    await invoke<void>("set_close_guard_ready", { ready });
  },
  confirmAppExit: async (): Promise<void> => {
    if (!isTauriRuntime()) return;
    await invoke<void>("confirm_app_exit");
  },
  isWindowFullscreen: async (): Promise<boolean> => {
    if (!isTauriRuntime()) {
      return typeof document !== "undefined" && Boolean(document.fullscreenElement);
    }
    try {
      return await getCurrentWindow().isFullscreen();
    } catch {
      return false;
    }
  },
  onDragDropEvent: async (
    cb: (ev: DragDropEvent) => void
  ): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) {
      return () => {};
    }
    return getCurrentWebview().onDragDropEvent((ev) => cb(ev.payload));
  },

  pickFolder: async (defaultPath?: string): Promise<string | null> => {
    const selected = await openDialog({
      directory: true,
      multiple: false,
      defaultPath,
      title: "Select Workspace Folder",
    });
    return typeof selected === "string" ? selected : null;
  },

  pickImageFiles: async (): Promise<string[]> => {
    const selected = await openDialog({
      multiple: true,
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] },
      ],
      title: "Attach Images",
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  pickFiles: async (): Promise<string[]> => {
    const selected = await openDialog({
      multiple: true,
      title: "Attach Files",
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  pickJsonlFile: async (): Promise<string | null> => {
    const selected = await openDialog({
      multiple: false,
      filters: [{ name: "Pi Session JSONL", extensions: ["jsonl"] }],
      title: "Import Pi Session",
    });
    return typeof selected === "string" ? selected : null;
  },

  pickExportPath: async (defaultName: string, ext: "html" | "jsonl"): Promise<string | null> => {
    const selected = await saveDialog({
      defaultPath: defaultName,
      filters: [
        ext === "html"
          ? { name: "HTML Document", extensions: ["html"] }
          : { name: "Pi Session JSONL", extensions: ["jsonl"] },
      ],
    });
    return typeof selected === "string" ? selected : null;
  },

  copyText: async (text: string): Promise<void> => {
    try {
      await writeText(text);
    } catch {
      await navigator.clipboard.writeText(text);
    }
  },

  openExternalUrl: async (url: string): Promise<void> => {
    await openUrl(url);
  },

  openLocalPath: async (path: string): Promise<void> => {
    await openPath(path);
  },

  revealInFinder: async (path: string): Promise<void> => {
    await revealItemInDir(path);
  },

  setWindowTitle: async (title: string): Promise<void> => {
    if (!isTauriRuntime()) {
      document.title = title;
      return;
    }
    try {
      await getCurrentWindow().setTitle(title);
    } catch {
      document.title = title;
    }
  },

  setWindowTheme: async (theme: "dark" | "light"): Promise<void> => {
    if (!isTauriRuntime()) return;
    try {
      await invoke<void>("set_window_theme", { theme });
    } catch {
      // Non-fatal on platforms without native titlebar theme sync
    }
  },

  closeWindow: async (): Promise<void> => {
    if (!isTauriRuntime()) return;
    await getCurrentWindow().close();
  },

  setWebviewZoom: async (scaleFactor: number): Promise<void> => {
    const clamped = Math.round(Math.max(0.7, Math.min(1.6, scaleFactor)) * 100) / 100;
    if (isTauriRuntime()) {
      try {
        await getCurrentWebview().setZoom(clamped);
        return;
      } catch {
        // Fallback to CSS zoom if native capability unavailable
      }
    }
    if (typeof document !== "undefined") {
      document.documentElement.style.zoom = clamped === 1 ? "" : String(clamped);
    }
  },
};
