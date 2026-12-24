import React from "react";
import { create } from "zustand";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  File,
  FileCode,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  PanelRight,
  Pin,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  backend,
  isTauriRuntime,
  type DesktopExtensionBundle,
  type DesktopExtensionsSnapshot,
} from "../lib/tauri";
import {
  usePiStore,
  type ActiveModal,
  type PiDesktopStore,
} from "../store/usePiStore";
import type { ThinkingLevel } from "../protocol/pi-rpc";
import { translate } from "../i18n";
import { renderMarkdown } from "../lib/markdown";
import { registerDesktopSlashCommandExecutor } from "./command-bridge";
import {
  DESKTOP_SDK_VERSION,
  type DesktopExtensionMeta,
  type DesktopExtensionModule,
  type DesktopSlashCommandSpec,
  type DesktopSlotName,
  type LoadedExtensionRecord,
  type PiDesktopExtensionAPI,
  type PiDesktopStateSnapshot,
  type RegisteredDesktopSlashCommand,
  type SlotContribution,
  type SlotContributionKind,
} from "./types";

const VALID_SLOTS = new Set<DesktopSlotName>([
  "layout.centerPanel",
  "layout.rightPanel",
  "layout.bottomPanel",
  "header.left",
  "header.center",
  "header.right",
  "sidebar.header",
  "sidebar.top",
  "sidebar.bottom",
  "chat.top",
  "chat.empty",
  "chat.minimap",
  "chat.scrollToBottom",
  "chat.turnLoading",
  "chat.turnFooter",
  "chat.toolGroup",
  "chat.userMessageFooter",
  "composer.above",
  "composer.toolbarLeft",
  "composer.toolbarRight",
  "composer.below",
  "overlay.floating",
]);

export const SDK_ICONS: Record<string, React.ComponentType<any>> = Object.freeze({
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Check,
  Copy,
  ExternalLink,
  Eye,
  File,
  FileCode,
  FileImage,
  FileText,
  Loader2,
  Sparkles,
  Terminal,
  Plus,
  X,
  Search,
  Settings,
  RefreshCw,
  Square,
  SlidersHorizontal,
  Folder,
  FolderOpen,
  PanelRight,
  Pin,
  Trash2,
  Puzzle,
  Wand2,
});

const snapshotCache = new WeakMap<PiDesktopStore, PiDesktopStateSnapshot>();

export function buildStateSnapshot(s: PiDesktopStore): PiDesktopStateSnapshot {
  const cached = snapshotCache.get(s);
  if (cached) return cached;

  const isStreaming = Boolean(s.sessionState?.isStreaming || s.streamingAssistant);
  const isAgentBusy = Boolean(
    isStreaming || Object.keys(s.activeTools).length > 0 || s.liveBash?.running
  );
  const snap: PiDesktopStateSnapshot = Object.freeze({
    cwd: s.cwd,
    theme: s.theme,
    locale: s.locale,
    uiZoom: s.uiZoom,
    sidebarOpen: s.sidebarOpen,
    isStreaming,
    isAgentBusy,
    composerText: s.composerText,
    sessionState: s.sessionState,
    sessionStats: s.sessionStats,
    messages: s.messages,
    activeTools: s.activeTools,
    liveBash: s.liveBash,
    sessions: s.sessions,
    backgroundSessions: s.backgroundSessions,
    availableModels: s.availableModels,
    providers: s.providers,
  });
  snapshotCache.set(s, snap);
  return snap;
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== "object" ||
    a === null ||
    typeof b !== "object" ||
    b === null
  ) {
    return false;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key]
      )
    ) {
      return false;
    }
  }
  return true;
}

function useDesktopStateSelector<T>(
  selector: (state: PiDesktopStateSnapshot) => T
): T {
  const prevRef = React.useRef<{ initialized: boolean; value: T }>({
    initialized: false,
    value: undefined as T,
  });
  return usePiStore((storeState) => {
    const next = selector(buildStateSnapshot(storeState));
    if (prevRef.current.initialized && shallowEqual(prevRef.current.value, next)) {
      return prevRef.current.value;
    }
    prevRef.current = { initialized: true, value: next };
    return next;
  });
}

function toBase64Utf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  if (typeof btoa === "function") {
    return btoa(binary);
  }
  // Node fallback
  const bufCtor = (globalThis as { Buffer?: { from: (s: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
  if (bufCtor) {
    return bufCtor.from(input, "utf8").toString("base64");
  }
  throw new Error("Base64 encoding is unavailable in this environment");
}

export async function loadExtensionModuleFromSource(
  code: string,
  extensionId: string
): Promise<DesktopExtensionModule> {
  const source = `${code}\n//# sourceURL=pi-desktop-extension://${extensionId}/index.js\n`;
  const hasBrowserDom =
    typeof window !== "undefined" &&
    typeof document !== "undefined" &&
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function";

  if (hasBrowserDom) {
    const blob = new Blob([source], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    try {
      return (await import(/* @vite-ignore */ url)) as DesktopExtensionModule;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const dataUrl = `data:text/javascript;base64,${toBase64Utf8(source)}`;
  return (await import(/* @vite-ignore */ dataUrl)) as DesktopExtensionModule;
}

const APPROVED_EXTENSIONS_STORAGE_KEY = "pi_desktop_approved_extensions_v1";

interface ExtensionRuntimeHandle {
  extensionId: string;
  disposers: Array<() => void>;
  styleElements: Set<HTMLStyleElement>;
  slots: Set<DesktopSlotName>;
  commands: Set<string>;
}

const activeHandles = new Map<string, ExtensionRuntimeHandle>();
const lastBundleUpdatedAt = new Map<string, number>();
const notifiedPendingIds = new Set<string>();
let approvedIdsCache: Set<string> | null = null;
let lastAppliedSnapshot: DesktopExtensionsSnapshot | null = null;
let reloadSeq = 0;
let contributionSeq = 0;
let unlistenWatcher: (() => void) | null = null;
let initialized = false;

function readStoredApprovedIds(): Set<string> | null {
  if (approvedIdsCache !== null) return approvedIdsCache;
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(APPROVED_EXTENSIONS_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      approvedIdsCache = new Set(
        parsed.filter((item): item is string => typeof item === "string" && item.length > 0)
      );
      return approvedIdsCache;
    }
  } catch {
    // Fall through to re-seed cleanly
  }
  return null;
}

function writeStoredApprovedIds(ids: Set<string>): void {
  approvedIdsCache = new Set(ids);
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      APPROVED_EXTENSIONS_STORAGE_KEY,
      JSON.stringify(Array.from(approvedIdsCache).sort())
    );
  } catch {
    // Non-fatal
  }
}

function ensureApprovedIdsForSnapshot(
  snapshot: DesktopExtensionsSnapshot,
  isWatcherEvent: boolean
): Set<string> {
  const existing = readStoredApprovedIds();
  if (existing !== null) {
    return existing;
  }
  // One-time migration on first startup: trust already-enabled extensions on disk
  // so upgrading users never lose working extensions, while strictly gating any new
  // extension dropped afterwards (e.g. an Agent writing a temp debug overlay).
  const seeded = new Set<string>();
  if (!isWatcherEvent) {
    for (const bundle of snapshot.extensions) {
      if (bundle.enabled) {
        seeded.add(bundle.id);
      }
    }
  }
  writeStoredApprovedIds(seeded);
  return seeded;
}

function markExtensionApproved(id: string): void {
  const next = new Set(readStoredApprovedIds() ?? []);
  next.add(id);
  notifiedPendingIds.delete(id);
  writeStoredApprovedIds(next);
}

function unapproveExtensionId(id: string): void {
  const existing = readStoredApprovedIds();
  notifiedPendingIds.delete(id);
  if (!existing || !existing.has(id)) return;
  const next = new Set(existing);
  next.delete(id);
  writeStoredApprovedIds(next);
}

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message || String(err);
  return String(err);
}

function injectTrackedStyle(
  handle: ExtensionRuntimeHandle,
  css: string,
  key?: string
): () => void {
  if (typeof document === "undefined" || !document.head) {
    return () => {};
  }
  const styleKey = key || `style-${handle.styleElements.size + 1}`;
  // Replace existing style with same extensionId + key if present
  for (const el of handle.styleElements) {
    if (el.dataset.piExtKey === styleKey) {
      el.textContent = css;
      return () => {
        el.remove();
        handle.styleElements.delete(el);
      };
    }
  }
  const el = document.createElement("style");
  el.dataset.piExt = handle.extensionId;
  el.dataset.piExtKey = styleKey;
  el.textContent = css;
  document.head.appendChild(el);
  handle.styleElements.add(el);

  return () => {
    el.remove();
    handle.styleElements.delete(el);
  };
}

function disposeHandle(handle: ExtensionRuntimeHandle): void {
  for (let i = handle.disposers.length - 1; i >= 0; i -= 1) {
    try {
      handle.disposers[i]();
    } catch {
      // Never let extension teardown break host
    }
  }
  handle.disposers.length = 0;
  for (const el of handle.styleElements) {
    try {
      el.remove();
    } catch {
      // Non-fatal
    }
  }
  handle.styleElements.clear();
}

function disposeAllHandles(): void {
  for (const handle of activeHandles.values()) {
    disposeHandle(handle);
  }
  activeHandles.clear();
}

function normalizeSlotMap(): Record<DesktopSlotName, SlotContribution[]> {
  return {} as Record<DesktopSlotName, SlotContribution[]>;
}

export interface ExtensionHostStore {
  sdkVersion: string;
  dirPath: string;
  sdkDocPath: string;
  skillPath: string;
  safeMode: boolean;
  loading: boolean;
  extensions: LoadedExtensionRecord[];
  slots: Record<DesktopSlotName, SlotContribution[]>;
  commands: RegisteredDesktopSlashCommand[];

  init: () => Promise<void>;
  reload: (opts?: { fromWatcher?: boolean }) => Promise<void>;
  applySnapshot: (
    snapshot: DesktopExtensionsSnapshot,
    opts?: { notifyInactiveChanges?: boolean; enforceApproval?: boolean }
  ) => Promise<void>;
  approveExtension: (id: string) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  setSafeMode: (safeMode: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  installSample: () => Promise<void>;
  recordSlotError: (
    extensionId: string,
    slotName: DesktopSlotName,
    error: unknown
  ) => void;
}

export const useExtensionHostStore = create<ExtensionHostStore>((set, get) => {
  const removeExtensionContributions = (extensionId: string) => {
    set((state) => {
      const nextSlots: Record<DesktopSlotName, SlotContribution[]> =
        normalizeSlotMap();
      for (const [slotName, list] of Object.entries(state.slots) as Array<
        [DesktopSlotName, SlotContribution[]]
      >) {
        const kept = list.filter((c) => c.extensionId !== extensionId);
        if (kept.length > 0) {
          nextSlots[slotName] = kept;
        }
      }
      const nextCommands = state.commands.filter(
        (c) => c.extensionId !== extensionId
      );
      return { slots: nextSlots, commands: nextCommands };
    });
  };

  const addSlotContribution = (contrib: SlotContribution) => {
    set((state) => {
      const existing = state.slots[contrib.slot] ?? [];
      const nextList = [...existing, contrib].sort(
        (a, b) => b.priority - a.priority
      );
      return {
        slots: {
          ...state.slots,
          [contrib.slot]: nextList,
        },
      };
    });
  };

  const removeSlotContributionById = (slot: DesktopSlotName, id: string) => {
    set((state) => {
      const existing = state.slots[slot];
      if (!existing) return {};
      const kept = existing.filter((c) => c.id !== id);
      const nextSlots = { ...state.slots };
      if (kept.length > 0) {
        nextSlots[slot] = kept;
      } else {
        delete nextSlots[slot];
      }
      return { slots: nextSlots };
    });
  };

  const createExtensionApi = (
    extensionId: string,
    handle: ExtensionRuntimeHandle,
    loadVersion: number
  ): PiDesktopExtensionAPI => {
    const storagePrefix = `pi_desktop_ext:${extensionId}:`;

    const registerSlotKind = (
      kind: SlotContributionKind,
      slot: DesktopSlotName,
      render: (...args: any[]) => React.ReactNode,
      opts?: { priority?: number }
    ): (() => void) => {
      if (!VALID_SLOTS.has(slot)) {
        throw new Error(`Unknown Pi Desktop UI slot: "${String(slot)}"`);
      }
      if (typeof render !== "function") {
        throw new Error(
          `Slot "${slot}" renderer must be a function (received ${typeof render})`
        );
      }
      const id = `${extensionId}:${slot}:${++contributionSeq}`;
      const contrib: SlotContribution = {
        id,
        extensionId,
        slot,
        kind,
        priority: typeof opts?.priority === "number" ? opts.priority : 0,
        version: loadVersion,
        render,
      };
      handle.slots.add(slot);
      addSlotContribution(contrib);
      const dispose = () => removeSlotContributionById(slot, id);
      handle.disposers.push(dispose);
      return dispose;
    };

    const api: PiDesktopExtensionAPI = {
      version: DESKTOP_SDK_VERSION,
      extensionId,
      React,
      Fragment: React.Fragment,
      h: React.createElement,
      hooks: {
        useState: React.useState,
        useEffect: React.useEffect,
        useMemo: React.useMemo,
        useRef: React.useRef,
        useCallback: React.useCallback,
        useSelector: useDesktopStateSelector,
      },
      icons: SDK_ICONS,
      ui: {
        registerSlot: (slot, render, opts) =>
          registerSlotKind("append", slot, render, opts),
        replaceSlot: (slot, render, opts) =>
          registerSlotKind("replace", slot, render, opts),
        wrapSlot: (slot, wrap, opts) =>
          registerSlotKind("wrap", slot, wrap, opts),
      },
      fs: {
        readDir: async (relPath = "", opts) => {
          const cwd = usePiStore.getState().cwd;
          if (!cwd) throw new Error("No active workspace selected");
          return backend.sdkFsReadDir(
            cwd,
            relPath,
            opts?.includeHidden !== false
          );
        },
        readFile: async (relPath: string, opts) => {
          const cwd = usePiStore.getState().cwd;
          if (!cwd) throw new Error("No active workspace selected");
          return backend.sdkFsReadFile(cwd, relPath, opts?.maxBytes ?? null);
        },
        readDataUrl: async (relPath: string, opts) => {
          const cwd = usePiStore.getState().cwd;
          if (!cwd) throw new Error("No active workspace selected");
          return backend.sdkFsReadDataUrl(cwd, relPath, opts?.maxBytes ?? null);
        },
        stat: async (relPath: string) => {
          const cwd = usePiStore.getState().cwd;
          if (!cwd) throw new Error("No active workspace selected");
          return backend.sdkFsStat(cwd, relPath);
        },
        reveal: async (relPath = "") => {
          const cwd = usePiStore.getState().cwd;
          if (!cwd) throw new Error("No active workspace selected");
          const resolved = await backend.sdkFsResolveRevealPath(cwd, relPath);
          await backend.revealInFinder(resolved);
        },
        quickLook: async (relPath: string) => {
          const cwd = usePiStore.getState().cwd;
          if (!cwd) throw new Error("No active workspace selected");
          await backend.sdkFsQuickLook(cwd, relPath);
        },
      },
      markdown: {
        render: (source: string, opts) => renderMarkdown(String(source ?? ""), opts),
      },
      styles: {
        inject: (css: string, key?: string) => {
          if (typeof css !== "string") return () => {};
          return injectTrackedStyle(handle, css, key);
        },
      },
      commands: {
        register: (spec: DesktopSlashCommandSpec) => {
          const cleanName = String(spec?.name ?? "")
            .trim()
            .replace(/^\/+/, "")
            .toLowerCase();
          if (!cleanName || typeof spec?.run !== "function") {
            throw new Error(
              `Invalid slash command registration in "${extensionId}"`
            );
          }
          const entry: RegisteredDesktopSlashCommand = {
            name: cleanName,
            description: spec.description ?? "",
            argumentHint: spec.argumentHint,
            run: spec.run,
            extensionId,
          };
          handle.commands.add(cleanName);
          set((state) => ({
            commands: [
              ...state.commands.filter(
                (c) =>
                  !(c.extensionId === extensionId && c.name === cleanName)
              ),
              entry,
            ],
          }));
          const dispose = () => {
            set((state) => ({
              commands: state.commands.filter(
                (c) =>
                  !(c.extensionId === extensionId && c.name === cleanName)
              ),
            }));
          };
          handle.disposers.push(dispose);
          return dispose;
        },
      },
      state: {
        get: () => buildStateSnapshot(usePiStore.getState()),
        subscribe: (listener) => {
          if (typeof listener !== "function") return () => {};
          let prev = buildStateSnapshot(usePiStore.getState());
          const unsub = usePiStore.subscribe((nextStore) => {
            const nextSnap = buildStateSnapshot(nextStore);
            if (nextSnap !== prev) {
              prev = nextSnap;
              try {
                listener(nextSnap);
              } catch {
                // Guard extension subscriber errors
              }
            }
          });
          handle.disposers.push(unsub);
          return unsub;
        },
        useSelector: useDesktopStateSelector,
      },
      actions: {
        sendPrompt: (text, mode = "default") =>
          usePiStore.getState().submitInput(text, mode),
        abort: () => usePiStore.getState().abortActive(),
        runBash: (command, excludeFromContext = false) =>
          usePiStore.getState().runBash(command, excludeFromContext),
        startNewSession: () => usePiStore.getState().startNewSession(),
        openSession: async (idOrPath: string) => {
          const store = usePiStore.getState();
          const found = store.sessions.find(
            (s) => s.id === idOrPath || s.path === idOrPath
          );
          if (found) {
            await store.openSession(found);
          } else {
            store.pushToast(`Session not found: ${idOrPath}`, "warning");
          }
        },
        switchWorkspace: (cwd, openRecent = false) =>
          usePiStore.getState().switchWorkspace(cwd, openRecent),
        selectModel: (provider, modelId) =>
          usePiStore.getState().selectModel(provider, modelId),
        selectThinkingLevel: (level) =>
          usePiStore
            .getState()
            .selectThinkingLevel(level as ThinkingLevel),
        setComposerText: (text) =>
          usePiStore.getState().setComposerText(text),
        toggleSidebar: () => {
          const st = usePiStore.getState();
          st.setSidebarOpen(!st.sidebarOpen);
        },
        openModal: (modal) =>
          usePiStore.getState().setActiveModal(modal as ActiveModal),
        scrollToBottom: () => usePiStore.getState().requestScrollToBottom(),
        toast: (message, level = "info") =>
          usePiStore.getState().pushToast(String(message), level),
        copyText: (text) => backend.copyText(String(text)),
        reloadRuntime: () => usePiStore.getState().reloadRuntime(),
        reloadExtensions: () => get().reload(),
        openExternalUrl: (url) => backend.openExternalUrl(String(url)),
      },
      storage: {
        get: <T = unknown>(key: string, fallback?: T): T => {
          try {
            if (typeof localStorage === "undefined") return fallback as T;
            const raw = localStorage.getItem(`${storagePrefix}${key}`);
            if (raw === null) return fallback as T;
            return JSON.parse(raw) as T;
          } catch {
            return fallback as T;
          }
        },
        set: (key: string, value: unknown) => {
          try {
            if (typeof localStorage === "undefined") return;
            localStorage.setItem(
              `${storagePrefix}${key}`,
              JSON.stringify(value)
            );
          } catch {
            // Ignore quota errors
          }
        },
        remove: (key: string) => {
          try {
            if (typeof localStorage === "undefined") return;
            localStorage.removeItem(`${storagePrefix}${key}`);
          } catch {
            // Ignore
          }
        },
      },
      onCleanup: (fn: () => void) => {
        if (typeof fn === "function") {
          handle.disposers.push(fn);
        }
      },
    };

    return Object.freeze(api);
  };

  const applySnapshot = async (
    snapshot: DesktopExtensionsSnapshot,
    opts?: { notifyInactiveChanges?: boolean; enforceApproval?: boolean }
  ) => {
    const mySeq = ++reloadSeq;
    lastAppliedSnapshot = snapshot;
    const enforceApproval = opts?.enforceApproval ?? true;
    const fromWatcher = Boolean(opts?.notifyInactiveChanges);
    const approvedIds = enforceApproval
      ? ensureApprovedIdsForSnapshot(snapshot, fromWatcher)
      : null;

    const currentIds = new Set(snapshot.extensions.map((b) => b.id));
    for (const id of Array.from(notifiedPendingIds)) {
      if (!currentIds.has(id)) {
        notifiedPendingIds.delete(id);
      }
    }

    const prevUpdatedAt = new Map(lastBundleUpdatedAt);
    lastBundleUpdatedAt.clear();
    for (const bundle of snapshot.extensions) {
      lastBundleUpdatedAt.set(bundle.id, bundle.updatedAt);
    }
    disposeAllHandles();

    set({
      sdkVersion: snapshot.sdkVersion,
      dirPath: snapshot.dirPath,
      sdkDocPath: snapshot.sdkDocPath,
      skillPath: snapshot.skillPath,
      safeMode: snapshot.safeMode,
      slots: normalizeSlotMap(),
      commands: [],
      loading: true,
    });

    if (snapshot.safeMode) {
      const records: LoadedExtensionRecord[] = snapshot.extensions.map(
        (bundle) => {
          const isPending = Boolean(
            bundle.enabled && approvedIds && !approvedIds.has(bundle.id)
          );
          if (fromWatcher) {
            const prev = prevUpdatedAt.get(bundle.id);
            if (prev === undefined || bundle.updatedAt > prev) {
              const store = usePiStore.getState();
              store.pushToast(
                translate(store.locale, "ext.updatedWhileSafeMode", {
                  name: bundle.name || bundle.id,
                }),
                "warning"
              );
            }
          }
          return {
            bundle,
            meta: {
              name: bundle.name,
              version: bundle.version,
              description: bundle.description,
              author: bundle.author ?? undefined,
            },
            status: !bundle.enabled
              ? "disabled"
              : isPending
              ? "pending"
              : "safe-mode",
            slots: [],
            commands: [],
          };
        }
      );
      if (mySeq === reloadSeq) {
        set({ extensions: records, loading: false });
      }
      return;
    }

    const records: LoadedExtensionRecord[] = [];

    for (const bundle of snapshot.extensions) {
      if (mySeq !== reloadSeq) return;

      const baseMeta: DesktopExtensionMeta = {
        name: bundle.name,
        version: bundle.version,
        description: bundle.description,
        author: bundle.author ?? undefined,
      };

      if (!bundle.enabled) {
        if (fromWatcher) {
          const prev = prevUpdatedAt.get(bundle.id);
          if (prev !== undefined && bundle.updatedAt > prev) {
            const store = usePiStore.getState();
            store.pushToast(
              translate(store.locale, "ext.updatedWhileDisabled", {
                name: baseMeta.name || bundle.id,
              }),
              "warning"
            );
          }
        }
        records.push({
          bundle,
          meta: baseMeta,
          status: "disabled",
          slots: [],
          commands: [],
        });
        continue;
      }

      if (approvedIds && !approvedIds.has(bundle.id)) {
        if (fromWatcher && !notifiedPendingIds.has(bundle.id)) {
          notifiedPendingIds.add(bundle.id);
          const store = usePiStore.getState();
          store.pushToast(
            translate(store.locale, "ext.pendingApprovalToast", {
              name: baseMeta.name || bundle.id,
            }),
            "info",
            {
              label: translate(store.locale, "ext.approveEnable"),
              onClick: () => {
                void get().approveExtension(bundle.id);
              },
            }
          );
        }
        records.push({
          bundle,
          meta: baseMeta,
          status: "pending",
          slots: [],
          commands: [],
        });
        continue;
      }

      const handle: ExtensionRuntimeHandle = {
        extensionId: bundle.id,
        disposers: [],
        styleElements: new Set(),
        slots: new Set(),
        commands: new Set(),
      };

      try {
        if (bundle.css && bundle.css.trim()) {
          injectTrackedStyle(handle, bundle.css, "manifest-style");
        }

        const mod = await loadExtensionModuleFromSource(bundle.code, bundle.id);
        if (mySeq !== reloadSeq) {
          disposeHandle(handle);
          return;
        }

        const activate = mod.default ?? mod.activate;
        if (typeof activate !== "function") {
          throw new Error(
            'Extension must export a default function activate(api) { ... }'
          );
        }

        const mergedMeta: DesktopExtensionMeta = {
          name: mod.meta?.name || baseMeta.name || bundle.id,
          version: mod.meta?.version || baseMeta.version || "1.0.0",
          description: mod.meta?.description || baseMeta.description || "",
          author: mod.meta?.author || baseMeta.author,
        };

        const api = createExtensionApi(bundle.id, handle, mySeq);
        const maybeCleanup = await activate(api);
        if (mySeq !== reloadSeq) {
          if (typeof maybeCleanup === "function") {
            handle.disposers.push(maybeCleanup);
          }
          disposeHandle(handle);
          removeExtensionContributions(bundle.id);
          return;
        }

        if (typeof maybeCleanup === "function") {
          handle.disposers.push(maybeCleanup);
        }

        activeHandles.set(bundle.id, handle);
        records.push({
          bundle,
          meta: mergedMeta,
          status: "active",
          slots: Array.from(handle.slots),
          commands: Array.from(handle.commands),
        });
      } catch (err) {
        disposeHandle(handle);
        removeExtensionContributions(bundle.id);
        const message = formatError(err);
        records.push({
          bundle,
          meta: baseMeta,
          status: "error",
          error: message,
          slots: [],
          commands: [],
        });
        usePiStore
          .getState()
          .pushToast(
            `Desktop extension "${baseMeta.name || bundle.id}" failed: ${message}`,
            "warning"
          );
      }
    }

    if (mySeq === reloadSeq) {
      set({ extensions: records, loading: false });
    }
  };

  return {
    sdkVersion: DESKTOP_SDK_VERSION,
    dirPath: "",
    sdkDocPath: "",
    skillPath: "",
    safeMode: false,
    loading: false,
    extensions: [],
    slots: normalizeSlotMap(),
    commands: [],

    applySnapshot,

    init: async () => {
      if (initialized) return;
      initialized = true;
      if (!isTauriRuntime()) return;
      if (!unlistenWatcher) {
        try {
          unlistenWatcher = await backend.onDesktopExtensionsChanged(() => {
            void get().reload({ fromWatcher: true });
          });
        } catch {
          // Non-fatal
        }
      }
      await get().reload();
    },

    reload: async (opts) => {
      if (!isTauriRuntime()) return;
      set({ loading: true });
      try {
        const snap = await backend.listDesktopExtensions();
        await get().applySnapshot(snap, {
          notifyInactiveChanges: Boolean(opts?.fromWatcher),
        });
      } catch (err) {
        set({ loading: false });
        usePiStore
          .getState()
          .pushToast(`Failed loading desktop extensions: ${formatError(err)}`, "error");
      }
    },

    approveExtension: async (id: string) => {
      markExtensionApproved(id);
      if (isTauriRuntime()) {
        const snap = await backend.setDesktopExtensionEnabled(id, true);
        await get().applySnapshot(snap, { enforceApproval: true });
      } else if (lastAppliedSnapshot) {
        await get().applySnapshot(
          {
            ...lastAppliedSnapshot,
            extensions: lastAppliedSnapshot.extensions.map((b) =>
              b.id === id ? { ...b, enabled: true } : b
            ),
          },
          { enforceApproval: true }
        );
      }
    },

    setEnabled: async (id: string, enabled: boolean) => {
      if (enabled) {
        markExtensionApproved(id);
      }
      if (!isTauriRuntime()) return;
      const snap = await backend.setDesktopExtensionEnabled(id, enabled);
      await get().applySnapshot(snap, { enforceApproval: true });
    },

    setSafeMode: async (safeMode: boolean) => {
      if (!isTauriRuntime()) return;
      const snap = await backend.setDesktopExtensionsSafeMode(safeMode);
      await get().applySnapshot(snap, { enforceApproval: true });
    },

    remove: async (id: string) => {
      unapproveExtensionId(id);
      if (!isTauriRuntime()) return;
      const snap = await backend.deleteDesktopExtension(id);
      await get().applySnapshot(snap, { enforceApproval: true });
    },

    installSample: async () => {
      markExtensionApproved("centered-scroll-loader");
      if (!isTauriRuntime()) return;
      const snap = await backend.installSampleDesktopExtension();
      await get().applySnapshot(snap, { enforceApproval: true });
    },

    recordSlotError: (extensionId, slotName, error) => {
      const handle = activeHandles.get(extensionId);
      if (handle) {
        disposeHandle(handle);
        activeHandles.delete(extensionId);
      }
      removeExtensionContributions(extensionId);

      const message = `Slot "${slotName}" error: ${formatError(error)}`;
      let displayName = extensionId;

      set((state) => ({
        extensions: state.extensions.map((rec) => {
          if (rec.bundle.id !== extensionId) return rec;
          displayName = rec.meta.name || rec.bundle.name || extensionId;
          return {
            ...rec,
            status: "error",
            error: message,
            slots: [],
            commands: [],
          };
        }),
      }));

      usePiStore
        .getState()
        .pushToast(
          `Extension "${displayName}" crashed in ${slotName}; reverted to built-in UI.`,
          "warning"
        );
    },
  };
});

// Wire SDK slash commands into usePiStore.submitInput without circular imports
registerDesktopSlashCommandExecutor(async (cmdName, arg) => {
  const state = useExtensionHostStore.getState();
  if (state.safeMode) return false;
  const cmd = state.commands.find((c) => c.name === cmdName);
  if (!cmd) return false;
  try {
    await cmd.run(arg);
  } catch (err) {
    usePiStore
      .getState()
      .pushToast(
        `Extension command "/${cmdName}" failed: ${formatError(err)}`,
        "error"
      );
  }
  return true;
});

// Expose read-only diagnostic handle for DevTools & extension authors
if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__PI_DESKTOP_SDK__ = Object.freeze({
    version: DESKTOP_SDK_VERSION,
    getState: () => buildStateSnapshot(usePiStore.getState()),
    getExtensions: () => useExtensionHostStore.getState().extensions,
    getSlots: () => Object.keys(useExtensionHostStore.getState().slots),
    reload: () => useExtensionHostStore.getState().reload(),
  });
}

// Test helpers (used by Vitest to verify ESM loading, slots, cleanup, and fault isolation)
export async function loadExtensionBundlesForTest(
  bundles: DesktopExtensionBundle[],
  opts?: { safeMode?: boolean; enforceApproval?: boolean; fromWatcher?: boolean }
): Promise<void> {
  await useExtensionHostStore.getState().applySnapshot(
    {
      sdkVersion: DESKTOP_SDK_VERSION,
      dirPath: "/tmp/pi-desktop-ext-test",
      sdkDocPath: "/tmp/pi-desktop-ext-test/SDK.md",
      skillPath: "/tmp/pi-desktop-ext-test/SKILL.md",
      safeMode: opts?.safeMode ?? false,
      extensions: bundles,
    },
    {
      notifyInactiveChanges: opts?.fromWatcher ?? false,
      enforceApproval: opts?.enforceApproval ?? false,
    }
  );
}

export function resetExtensionHostForTest(): void {
  reloadSeq += 1;
  approvedIdsCache = null;
  lastAppliedSnapshot = null;
  lastBundleUpdatedAt.clear();
  notifiedPendingIds.clear();
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(APPROVED_EXTENSIONS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  disposeAllHandles();
  useExtensionHostStore.setState({
    safeMode: false,
    loading: false,
    extensions: [],
    slots: normalizeSlotMap(),
    commands: [],
  });
}
