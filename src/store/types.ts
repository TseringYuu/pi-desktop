import type {
  AgentMessage,
  AssistantMessage,
  ForkMessageCandidate,
  PiModel,
  QueueMode,
  RpcCommand,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
  RpcSessionState,
  RpcSlashCommand,
  SessionStats,
  SessionTreeNode,
  ThinkingLevel,
} from "../protocol/pi-rpc";
import type {
  ActiveToolExecution,
  LiveBashExecution,
  RetryNotice,
  SessionRuntimeSlice,
} from "../lib/session-runtime";
import type {
  ConfiguredProviderInfo,
  DesktopUpdateStatus,
  PiInstallation,
  PiUpdateStatus,
  PiUpgradeLogEvent,
  PiUpgradeResult,
  PiUpgradeTarget,
  RpcProcessInfo,
  RpcRawLogEntry,
  SessionSummary,
  SettingsBundle,
  TrustStatus,
} from "../lib/tauri";
import type { LocaleSetting, ResolvedLocale } from "../i18n/core";
import type { ComposerHistoryState } from "../lib/composer-history";
import type { SessionDraft } from "../lib/session-drafts";
import type { ThemeSetting } from "./preferences";

export type ExtensionsTab = "mcp" | "skills" | "packages" | "prompts" | "desktop";

export type ActiveModal =
  | null
  | { type: "settings" }
  | { type: "tree" }
  | { type: "session" }
  | { type: "scoped-models" }
  | {
      type: "auth";
      initialProvider?: string;
      mode?: "overview" | "login" | "logout" | "custom";
    }
  | { type: "fork" }
  | { type: "hotkeys" }
  | { type: "changelog" }
  | { type: "bug"; initialDescription?: string }
  | { type: "trust" }
  | { type: "resume" }
  | { type: "extensions"; tab?: ExtensionsTab };

export type TaggedExtensionUIRequest = RpcExtensionUIRequest & {
  runtimeId: number;
};

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastNotice {
  id: string;
  message: string;
  level: "info" | "warning" | "error" | "success";
  createdAt: number;
  action?: ToastAction;
}

export interface ExtensionWidget {
  key: string;
  lines: string[];
  placement: "aboveEditor" | "belowEditor";
}

export interface ComposerAttachment {
  id: string;
  name: string;
  mimeType: string;
  data: string; // base64
  /** Optional local filesystem path when attached via drag-and-drop or file picker */
  path?: string;
}

export interface ComposerFileAttachment {
  id: string;
  /** Resolved local path or raw path string */
  path: string;
  /** Workspace-relative or absolute path serialized into Pi CLI `@path` on send */
  displayPath: string;
  /** Basename shown prominently on the file block */
  name: string;
  /** Optional parent directory context shown as subtle metadata */
  parentDir: string | null;
  /** Whether the attachment represents a directory */
  isDir: boolean;
}

export interface SetComposerTextOptions {
  /** Whether to push the previous snapshot to the undo stack (default true) */
  recordHistory?: boolean;
  /** Whether rapid sequential typing should coalesce into one undo step (default false) */
  coalesce?: boolean;
  /** Caret offset before the edit so Undo restores the exact cursor position */
  prevCursor?: number;
}

export interface BackgroundSessionRuntime extends SessionRuntimeSlice {
  runtimeId: number;
  processInfo: RpcProcessInfo;
  cwd: string;
  trustStatus: TrustStatus | null;
  sessionStats: SessionStats | null;
  historyWindow: import("../lib/history-channel").HistoryWindow | null;
  availableModels: PiModel[];
  availableThinkingLevels: ThinkingLevel[];
  dynamicCommands: RpcSlashCommand[];
  extensionStatuses: Record<string, string>;
  extensionWidgets: Record<string, ExtensionWidget>;
  composerText: string;
  composerAttachments: ComposerAttachment[];
  composerFiles: ComposerFileAttachment[];
}

export interface UpdateSlice {
  piUpdateStatus: PiUpdateStatus | null;
  piUpdateChecking: boolean;
  piUpdateLastCheckedAt: number;
  piUpgrading: boolean;
  piUpgradeTarget: PiUpgradeTarget | null;
  piUpgradeLogs: PiUpgradeLogEvent[];
  piUpgradeResult: PiUpgradeResult | null;
  piUpgradeNeedsReload: boolean;
  piUpdatePillDismissed: boolean;
  desktopUpdateStatus: DesktopUpdateStatus | null;
  desktopUpdateChecking: boolean;
  checkPiUpdate: (options?: { silent?: boolean }) => Promise<PiUpdateStatus | null>;
  checkDesktopUpdate: (options?: {
    silent?: boolean;
  }) => Promise<DesktopUpdateStatus | null>;
  upgradePiCli: (target?: PiUpgradeTarget) => Promise<PiUpgradeResult | null>;
  dismissPiUpdatePill: () => void;
  clearPiUpgradeLogs: () => void;
}

export interface UiSlice {
  sidebarOpen: boolean;
  windowFullscreen: boolean;
  themeSetting: ThemeSetting;
  theme: "dark" | "light";
  localeSetting: LocaleSetting;
  locale: ResolvedLocale;
  uiZoom: number;
  zoomHudVisible: boolean;
  toolsExpanded: boolean;
  thinkingVisible: boolean;
  showLinkUrls: boolean;
  scrollToBottomNonce: number;
  activeModal: ActiveModal;
  closeConfirmOpen: boolean;
  transcriptSearchOpen: boolean;
  transcriptSearchQuery: string;
  rpcInspectorOpen: boolean;
  toasts: ToastNotice[];
  requestScrollToBottom: () => void;
  setSidebarOpen: (open: boolean) => void;
  setWindowFullscreen: (fullscreen: boolean) => void;
  setActiveModal: (modal: ActiveModal) => void;
  setCloseConfirmOpen: (open: boolean) => void;
  setLocale: (setting: LocaleSetting) => void;
  setThemeSetting: (setting: ThemeSetting) => void;
  syncSystemTheme: () => void;
  setUiZoom: (factor: number, showHud?: boolean) => Promise<void>;
  zoomIn: () => Promise<void>;
  zoomOut: () => Promise<void>;
  resetZoom: () => Promise<void>;
  toggleToolsExpanded: () => void;
  toggleThinkingVisible: () => void;
  setTranscriptSearchOpen: (open: boolean) => void;
  setTranscriptSearchQuery: (q: string) => void;
  setRpcInspectorOpen: (open: boolean) => void;
  pushToast: (
    message: string,
    level?: ToastNotice["level"],
    action?: ToastAction
  ) => void;
  dismissToast: (id: string) => void;
}

export interface PiDesktopStore extends UpdateSlice, UiSlice {
  // Boot & process state
  initialized: boolean;
  startupStage: import("../lib/startup-diagnostics").StartupStage | null;
  startupFailed: boolean;
  startupHistory: "loading" | "failed" | null;
  historyWindow: import("../lib/history-channel").HistoryWindow | null;
  loadEarlier: (full?: boolean) => Promise<void>;
  skipStartupScan: (() => void) | null;
  retryStartup: () => Promise<void>;
  connecting: boolean;
  /** Optimistic target session currently being switched into (cleared once synced) */
  loadingSession: SessionSummary | null;
  connectionError: string | null;
  piMissing: boolean;
  piInstalling: boolean;
  piInstallLogs: PiUpgradeLogEvent[];
  piInstallError: string | null;
  installation: PiInstallation | null;
  activeRuntimeId: number | null;
  processInfo: RpcProcessInfo | null;
  backgroundSessions: Record<number, BackgroundSessionRuntime>;

  // Workspace & trust
  cwd: string;
  knownWorkspaces: string[];
  trustStatus: TrustStatus | null;

  // Pi session state
  sessionState: RpcSessionState | null;
  sessionStats: SessionStats | null;
  messages: AgentMessage[];
  streamingAssistant: AssistantMessage | null;
  activeTools: Record<string, ActiveToolExecution>;
  liveBash: LiveBashExecution | null;
  steeringQueue: string[];
  followUpQueue: string[];
  retryNotice: RetryNotice | null;
  compactionReason: string | null;

  // Models, thinking, commands
  availableModels: PiModel[];
  modelsRefreshing: boolean;
  availableThinkingLevels: ThinkingLevel[];
  dynamicCommands: RpcSlashCommand[];

  // Sessions sidebar & configured providers
  sessions: SessionSummary[];
  providers: ConfiguredProviderInfo[];
  providersLoading: boolean;

  // Settings & preferences
  settings: SettingsBundle | null;
  keybindings: Record<string, unknown>;
  autoRetryEnabled: boolean;

  // Composer state & per-session drafts
  composerText: string;
  composerAttachments: ComposerAttachment[];
  composerFiles: ComposerFileAttachment[];
  composerHistory: ComposerHistoryState;
  promptHistory: string[];
  sessionDrafts: Record<string, SessionDraft>;

  // Extension UI subprotocol
  extensionDialogs: TaggedExtensionUIRequest[];
  extensionStatuses: Record<string, string>;
  extensionWidgets: Record<string, ExtensionWidget>;

  // Inspector & session navigation modals data
  rawLogs: RpcRawLogEntry[];
  forkCandidates: ForkMessageCandidate[];
  treeData: { tree: SessionTreeNode[]; leafId: string | null } | null;

  // Core actions
  bootstrap: () => Promise<void>;
  requestAppExit: () => void;
  confirmAppExit: () => Promise<void>;
  installPiCli: () => Promise<boolean>;
  recheckPiCli: () => Promise<void>;
  sendRpc: <T = unknown>(
    command: RpcCommand,
    timeoutMs?: number,
    targetRuntimeId?: number | null
  ) => Promise<T>;
  syncSessionFromRpc: (
    targetRuntimeId?: number | null,
    options?: { expectedNav?: number; skipStaticCatalog?: boolean }
  ) => Promise<void>;
  refreshSessions: (sessionPath?: string) => Promise<void>;
  refreshProviders: (fetchQuota?: boolean) => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshKeybindings: (options?: { forceWarn?: boolean }) => Promise<void>;

  // Workspace & session navigation
  switchWorkspace: (newCwd: string, openRecent?: boolean) => Promise<void>;
  removeKnownWorkspace: (workspacePath: string) => void;
  startNewSession: () => Promise<void>;
  openSession: (session: SessionSummary) => Promise<void>;
  deleteSession: (sessionPath: string) => Promise<void>;
  deleteSessions: (sessionPaths: string[], workspaceLabel?: string) => Promise<void>;
  renameSession: (sessionPath: string, newName: string) => Promise<void>;
  importSessionFile: (path: string) => Promise<void>;
  reloadRuntime: (options?: { silentToast?: boolean }) => Promise<void>;

  // Prompting & execution
  setComposerText: (text: string, options?: SetComposerTextOptions) => void;
  addComposerAttachments: (items: ComposerAttachment[]) => void;
  removeComposerAttachment: (id: string) => void;
  addComposerFiles: (items: ComposerFileAttachment[]) => void;
  removeComposerFile: (id: string) => void;
  removeLastComposerBlock: () => boolean;
  undoComposer: (currentCursor?: number) => number | null;
  redoComposer: (currentCursor?: number) => number | null;
  clearComposerUndoHistory: () => void;
  submitInput: (
    overrideText?: string,
    mode?: "default" | "followUp"
  ) => Promise<void>;
  runBash: (command: string, excludeFromContext: boolean) => Promise<void>;
  abortActive: () => Promise<void>;
  dequeueToEditor: () => Promise<void>;
  abortRetry: () => Promise<void>;

  // Model & Thinking
  refreshAvailableModels: (options?: {
    force?: boolean;
    silent?: boolean;
  }) => Promise<PiModel[] | null>;
  selectModel: (provider: string, modelId: string) => Promise<void>;
  cycleModel: () => Promise<void>;
  selectThinkingLevel: (level: ThinkingLevel) => Promise<void>;
  cycleThinkingLevel: () => Promise<void>;

  // Queue / compaction / session RPC helpers
  setSteeringMode: (mode: QueueMode) => Promise<void>;
  setFollowUpMode: (mode: QueueMode) => Promise<void>;
  setAutoCompaction: (enabled: boolean) => Promise<void>;
  setAutoRetry: (enabled: boolean) => Promise<void>;
  runCompaction: (customInstructions?: string) => Promise<void>;
  loadForkCandidates: () => Promise<void>;
  forkFromEntry: (entryId: string) => Promise<void>;
  cloneSession: () => Promise<void>;
  loadTree: () => Promise<void>;
  navigateTreeNode: (
    targetId: string,
    opts?: {
      summarize?: boolean;
      customInstructions?: string;
      label?: string;
    }
  ) => Promise<void>;
  setTreeNodeLabel: (targetId: string, label: string) => Promise<void>;
  copyLastAssistant: () => Promise<void>;
  exportSession: (targetPath?: string) => Promise<void>;
  shareSession: () => Promise<void>;
  writeDebugSnapshot: () => Promise<void>;

  // Extension UI response
  respondExtensionUI: (response: RpcExtensionUIResponse) => Promise<void>;

  // Settings & Trust
  updateSettings: (
    scope: "user" | "project",
    patch: Record<string, unknown>
  ) => Promise<void>;
  updateProjectTrust: (decision: boolean | null) => Promise<void>;
  clearRawLogs: () => Promise<void>;
}
