import type React from "react";
import type {
  AgentMessage,
  PiModel,
  RpcSessionState,
  SessionStats,
  ToolCallContent,
} from "../protocol/pi-rpc";
import type {
  ConfiguredProviderInfo,
  DesktopExtensionBundle,
  SdkFsDataUrlResult,
  SdkFsDirEntry,
  SdkFsReadFileResult,
  SdkFsStatResult,
  SessionSummary,
} from "../lib/tauri";
import type { ResolvedLocale } from "../i18n";
import type {
  AssistantTurnItem,
  TranscriptItem,
} from "../lib/transcript-turns";
import type { VirtualLayout } from "../lib/chat-virtualizer";

export const DESKTOP_SDK_VERSION = "1.1.0" as const;

export type DesktopSlotName =
  | "layout.centerPanel"
  | "layout.rightPanel"
  | "layout.bottomPanel"
  | "header.left"
  | "header.center"
  | "header.right"
  | "sidebar.header"
  | "sidebar.top"
  | "sidebar.bottom"
  | "chat.top"
  | "chat.empty"
  | "chat.minimap"
  | "chat.scrollToBottom"
  | "chat.turnLoading"
  | "chat.turnFooter"
  | "chat.toolGroup"
  | "chat.userMessageFooter"
  | "composer.above"
  | "composer.toolbarLeft"
  | "composer.toolbarRight"
  | "composer.below"
  | "overlay.floating";

export interface LayoutPanelSlotProps {
  cwd: string;
  theme: "dark" | "light";
  locale: ResolvedLocale;
  isAgentBusy: boolean;
}

export interface HeaderSlotProps {
  cwd: string;
  sessionName: string;
  isStreaming: boolean;
}

export interface SidebarSlotProps {
  cwd: string;
  sessionCount: number;
}

export interface ChatTopSlotProps {
  isEmpty: boolean;
  isAgentBusy: boolean;
  messageCount: number;
}

export interface ChatEmptySlotProps {
  cwd: string;
  connecting: boolean;
}

export interface ChatMinimapSlotProps {
  items: TranscriptItem[];
  layout: VirtualLayout;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onJumpToIndex: (index: number) => void;
  onScrubRatio: (ratio: number) => void;
  onScrubStateChange?: (scrubbing: boolean) => void;
}

export interface ChatScrollToBottomSlotProps {
  visible: boolean;
  isAgentBusy: boolean;
  isStreaming: boolean;
  liveStatus: string | null;
  onScrollToBottom: () => void;
}

export interface ChatTurnLoadingSlotProps {
  isAgentBusy: boolean;
  isStreaming: boolean;
  liveStatus: string | null;
  isShowingToolStatus: boolean;
}

export interface ChatTurnFooterSlotProps {
  turn: AssistantTurnItem;
}

export interface ChatToolGroupSlotProps {
  calls: ToolCallContent[];
  activeStatus: string | null;
  isActiveInTurn: boolean;
}

export interface ChatUserMessageFooterSlotProps {
  text: string;
}

export interface ComposerSlotProps {
  isStreaming: boolean;
  isBusy: boolean;
  composerText: string;
}

export interface OverlayFloatingSlotProps {
  theme: "dark" | "light";
  locale: ResolvedLocale;
  isAgentBusy: boolean;
}

export interface DesktopSlotPropsMap {
  "layout.centerPanel": LayoutPanelSlotProps;
  "layout.rightPanel": LayoutPanelSlotProps;
  "layout.bottomPanel": LayoutPanelSlotProps;
  "header.left": HeaderSlotProps;
  "header.center": HeaderSlotProps;
  "header.right": HeaderSlotProps;
  "sidebar.header": SidebarSlotProps;
  "sidebar.top": SidebarSlotProps;
  "sidebar.bottom": SidebarSlotProps;
  "chat.top": ChatTopSlotProps;
  "chat.empty": ChatEmptySlotProps;
  "chat.minimap": ChatMinimapSlotProps;
  "chat.scrollToBottom": ChatScrollToBottomSlotProps;
  "chat.turnLoading": ChatTurnLoadingSlotProps;
  "chat.turnFooter": ChatTurnFooterSlotProps;
  "chat.toolGroup": ChatToolGroupSlotProps;
  "chat.userMessageFooter": ChatUserMessageFooterSlotProps;
  "composer.above": ComposerSlotProps;
  "composer.toolbarLeft": ComposerSlotProps;
  "composer.toolbarRight": ComposerSlotProps;
  "composer.below": ComposerSlotProps;
  "overlay.floating": OverlayFloatingSlotProps;
}

export type DesktopSlotReplaceProps<K extends DesktopSlotName> = DesktopSlotPropsMap[K] & {
  DefaultComponent: React.ComponentType<Partial<DesktopSlotPropsMap[K]>>;
};

export interface DesktopExtensionMeta {
  name?: string;
  version?: string;
  description?: string;
  author?: string;
}

export interface DesktopSlashCommandSpec {
  name: string;
  description: string;
  argumentHint?: string;
  run: (arg: string) => void | Promise<void>;
}

export interface RegisteredDesktopSlashCommand extends DesktopSlashCommandSpec {
  extensionId: string;
}

export interface PiDesktopStateSnapshot {
  cwd: string;
  theme: "dark" | "light";
  locale: ResolvedLocale;
  uiZoom: number;
  sidebarOpen: boolean;
  isStreaming: boolean;
  isAgentBusy: boolean;
  composerText: string;
  sessionState: RpcSessionState | null;
  sessionStats: SessionStats | null;
  messages: AgentMessage[];
  activeTools: Record<string, unknown>;
  liveBash: unknown;
  sessions: SessionSummary[];
  backgroundSessions: Record<number, unknown>;
  availableModels: PiModel[];
  providers: ConfiguredProviderInfo[];
}

export type SlotContributionKind = "append" | "replace" | "wrap";

export interface SlotContribution {
  id: string;
  extensionId: string;
  slot: DesktopSlotName;
  kind: SlotContributionKind;
  priority: number;
  version: number;
  render: (...args: any[]) => React.ReactNode;
}

export interface LoadedExtensionRecord {
  bundle: DesktopExtensionBundle;
  meta: DesktopExtensionMeta;
  status: "active" | "disabled" | "pending" | "error" | "safe-mode";
  error?: string;
  slots: DesktopSlotName[];
  commands: string[];
}

export interface PiDesktopExtensionAPI {
  readonly version: typeof DESKTOP_SDK_VERSION;
  readonly extensionId: string;
  readonly React: typeof React;
  readonly Fragment: typeof React.Fragment;
  readonly h: typeof React.createElement;
  readonly hooks: {
    useState: typeof React.useState;
    useEffect: typeof React.useEffect;
    useMemo: typeof React.useMemo;
    useRef: typeof React.useRef;
    useCallback: typeof React.useCallback;
    useSelector: <T>(selector: (state: PiDesktopStateSnapshot) => T) => T;
  };
  readonly icons: Record<string, React.ComponentType<any>>;
  readonly ui: {
    registerSlot: <K extends DesktopSlotName>(
      slot: K,
      render: (props: DesktopSlotPropsMap[K]) => React.ReactNode,
      opts?: { priority?: number }
    ) => () => void;
    replaceSlot: <K extends DesktopSlotName>(
      slot: K,
      render: (props: DesktopSlotReplaceProps<K>) => React.ReactNode,
      opts?: { priority?: number }
    ) => () => void;
    wrapSlot: <K extends DesktopSlotName>(
      slot: K,
      wrap: (
        props: DesktopSlotPropsMap[K],
        Inner: React.ComponentType<Record<string, unknown>>
      ) => React.ReactNode,
      opts?: { priority?: number }
    ) => () => void;
  };
  readonly fs: {
    readDir: (
      relPath?: string,
      opts?: { includeHidden?: boolean }
    ) => Promise<SdkFsDirEntry[]>;
    readFile: (
      relPath: string,
      opts?: { maxBytes?: number }
    ) => Promise<SdkFsReadFileResult>;
    readDataUrl: (
      relPath: string,
      opts?: { maxBytes?: number }
    ) => Promise<SdkFsDataUrlResult>;
    stat: (relPath: string) => Promise<SdkFsStatResult>;
    reveal: (relPath?: string) => Promise<void>;
    quickLook: (relPath: string) => Promise<void>;
  };
  readonly markdown: {
    render: (source: string, opts?: { breaks?: boolean }) => string;
  };
  readonly styles: {
    inject: (css: string, key?: string) => () => void;
  };
  readonly commands: {
    register: (spec: DesktopSlashCommandSpec) => () => void;
  };
  readonly state: {
    get: () => PiDesktopStateSnapshot;
    subscribe: (listener: (state: PiDesktopStateSnapshot) => void) => () => void;
    useSelector: <T>(selector: (state: PiDesktopStateSnapshot) => T) => T;
  };
  readonly actions: {
    sendPrompt: (text: string, mode?: "default" | "followUp") => Promise<void>;
    abort: () => Promise<void>;
    runBash: (command: string, excludeFromContext?: boolean) => Promise<void>;
    startNewSession: () => Promise<void>;
    openSession: (idOrPath: string) => Promise<void>;
    switchWorkspace: (cwd: string, openRecent?: boolean) => Promise<void>;
    selectModel: (provider: string, modelId: string) => Promise<void>;
    selectThinkingLevel: (level: string) => Promise<void>;
    setComposerText: (text: string) => void;
    toggleSidebar: () => void;
    openModal: (modal: Record<string, unknown> | null) => void;
    scrollToBottom: () => void;
    toast: (
      message: string,
      level?: "info" | "warning" | "error" | "success"
    ) => void;
    copyText: (text: string) => Promise<void>;
    reloadRuntime: () => Promise<void>;
    reloadExtensions: () => Promise<void>;
    openExternalUrl: (url: string) => Promise<void>;
  };
  readonly storage: {
    get: <T = unknown>(key: string, fallback?: T) => T;
    set: (key: string, value: unknown) => void;
    remove: (key: string) => void;
  };
  readonly onCleanup: (fn: () => void) => void;
}

export type DesktopExtensionActivateFn = (
  api: PiDesktopExtensionAPI
) => void | (() => void) | Promise<void | (() => void)>;

export interface DesktopExtensionModule {
  default?: DesktopExtensionActivateFn;
  activate?: DesktopExtensionActivateFn;
  meta?: DesktopExtensionMeta;
}
