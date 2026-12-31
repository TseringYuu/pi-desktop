import { create } from "zustand";
import {
  extractAssistantPlainText,
  PI_COMPAT_VERSION,
  type AgentMessage,
  type AssistantMessage,
  type BashExecutionMessage,
  type BashResult,
  type CompactionResult,
  type ForkMessageCandidate,
  type ImageContent,
  type PiModel,
  type PiRpcEvent,
  type QueueMode,
  type RpcCommand,
  type RpcExtensionUIRequest,
  type RpcExtensionUIResponse,
  type RpcResponseBase,
  type RpcSessionState,
  type RpcSlashCommand,
  type SessionEntry,
  type SessionStats,
  type SessionTreeNode,
  type ThinkingLevel,
} from "../protocol/pi-rpc";
import { HistoryChannel, type HistoryPage, type HistoryWindow } from "../lib/history-channel";
import {
  buildDisplayMessagesFromEntries,
  getMessageEntryId,
} from "../lib/transcript-turns";
import {
  applyRpcEventToSlice,
  isSessionRuntimeBusy,
  matchesSessionIdentity,
  type ActiveToolExecution,
  type ApplyRpcEventResult,
  type LiveBashExecution,
  type RetryNotice,
  type SessionRuntimeSlice,
} from "../lib/session-runtime";
import {
  backend,
  isTauriRuntime,
  type SessionSummary,
} from "../lib/tauri";
import { translate, type MessageKey } from "../i18n/core";
import { tryRunDesktopSlashCommand } from "../sdk/command-bridge";
import { resolveModelFromQuery } from "../lib/model-search";
import { compareSemver } from "../lib/semver";
import { readWithDeadline, traceStartupStage, type StartupStage } from "../lib/startup-diagnostics";
import { formatPiFileMention } from "../lib/file-drop";
import {
  emptyComposerHistory,
  pushComposerUndo,
  stepComposerRedo,
  stepComposerUndo,
  type ComposerHistoryState,
} from "../lib/composer-history";
import {
  createEmptyDraft,
  getSessionDraftKeyForPath,
  getSessionDraftKeyForSummary,
  hasAnyDraftState,
  hasDraftComposerContent,
  isUnsavedNewSession,
  loadPersistedSessionDrafts,
  NEW_SESSION_DRAFT_KEY,
  recomputeDraftFilesForWorkspace,
  resolveActiveSessionDraftKey,
  savePersistedSessionDrafts,
  type DraftModelRef,
  type SessionDraft,
} from "../lib/session-drafts";
import {
  applyDocumentLang,
  applyDocumentTheme,
  filterVisibleWorkspaces,
  hasExplicitSavedThemeSetting,
  loadHiddenWorkspaces,
  loadPersistedLastSession,
  resolveStartupSessionTarget,
  resolveTheme,
  saveHiddenWorkspaces,
  savePersistedLastSession,
} from "./preferences";
import { createUpdateSlice } from "./slices/updateSlice";
import { createUiSlice } from "./slices/uiSlice";
import type {
  BackgroundSessionRuntime,
  ExtensionsTab,
  ExtensionWidget,
  PiDesktopStore,
  ToastAction,
  ToastNotice,
} from "./types";

export type { ActiveToolExecution, LiveBashExecution, RetryNotice };
export {
  filterVisibleWorkspaces,
  HIDDEN_WORKSPACES_STORAGE_KEY,
  THEME_SETTING_STORAGE_KEY,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  ZOOM_STORAGE_KEY,
  type ThemeSetting,
} from "./preferences";
export type {
  ActiveModal,
  BackgroundSessionRuntime,
  ComposerAttachment,
  ComposerFileAttachment,
  ExtensionsTab,
  ExtensionWidget,
  PiDesktopStore,
  SetComposerTextOptions,
  TaggedExtensionUIRequest,
  ToastAction,
  ToastNotice,
} from "./types";

interface PendingRpcRequest {
  runtimeId: number;
  commandType: RpcCommand["type"];
  resolve: (res: RpcResponseBase) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pendingRequests = new Map<string, PendingRpcRequest>();
const retireTimers = new Map<number, ReturnType<typeof setTimeout>>();
const draftHistories = new Map<string, ComposerHistoryState>();
let persistDraftsTimer: ReturnType<typeof setTimeout> | null = null;
let reqSeq = 0;
let navSeq = 0;
let listenerSetup: Promise<void> | null = null;
let quotaRefreshInterval: ReturnType<typeof setInterval> | null = null;
let updateCheckInterval: ReturnType<typeof setInterval> | null = null;

function hasInFlightWorkRequest(runtimeId: number | null): boolean {
  if (runtimeId === null) return false;
  for (const pending of pendingRequests.values()) {
    if (
      pending.runtimeId === runtimeId &&
      (pending.commandType === "prompt" ||
        pending.commandType === "bash" ||
        pending.commandType === "compact")
    ) {
      return true;
    }
  }
  return false;
}

export const usePiStore = create<PiDesktopStore>((set, get) => {
  let lastKeybindingsError: string | null = null;

  const tr = (key: MessageKey, params?: Record<string, string | number>) =>
    translate(get().locale, key, params);

  const pushToast = (
    message: string,
    level: ToastNotice["level"] = "info",
    action?: ToastAction
  ) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({
      toasts: [
        ...s.toasts.slice(-4),
        { id, message, level, createdAt: Date.now(), action },
      ],
    }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, action ? 8500 : 4500);
  };

  const extractForegroundSlice = (s: PiDesktopStore): SessionRuntimeSlice => ({
    sessionState: s.sessionState,
    messages: s.messages,
    streamingAssistant: s.streamingAssistant,
    activeTools: s.activeTools,
    liveBash: s.liveBash,
    steeringQueue: s.steeringQueue,
    followUpQueue: s.followUpQueue,
    retryNotice: s.retryNotice,
    compactionReason: s.compactionReason,
  });

  const isForegroundBusy = (): boolean => {
    const s = get();
    return Boolean(
      s.activeRuntimeId !== null &&
        s.processInfo?.running &&
        (isSessionRuntimeBusy(extractForegroundSlice(s)) ||
          hasInFlightWorkRequest(s.activeRuntimeId))
    );
  };

  const schedulePersistDrafts = (
    drafts: Record<string, SessionDraft>,
    immediate = false
  ) => {
    if (persistDraftsTimer) {
      clearTimeout(persistDraftsTimer);
      persistDraftsTimer = null;
    }
    if (immediate) {
      savePersistedSessionDrafts(drafts);
      return;
    }
    persistDraftsTimer = setTimeout(() => {
      persistDraftsTimer = null;
      savePersistedSessionDrafts(get().sessionDrafts);
    }, 220);
  };

  const getActiveDraftKey = (s: PiDesktopStore = get()): string =>
    s.loadingSession
      ? getSessionDraftKeyForSummary(s.loadingSession)
      : resolveActiveSessionDraftKey({
          messagesCount: s.messages.length,
          hasStreaming: Boolean(s.streamingAssistant || s.sessionState?.isStreaming),
          hasLiveBash: Boolean(s.liveBash?.running),
          sessionFile: s.sessionState?.sessionFile,
          processSessionPath: s.processInfo?.sessionPath,
          sessionId: s.sessionState?.sessionId,
          knownSessions: s.sessions,
        });

  const persistActiveSessionPointer = (s: PiDesktopStore = get()) => {
    if (s.loadingSession) {
      savePersistedLastSession({
        mode: "session",
        path: s.loadingSession.path,
        id: s.loadingSession.id,
        cwd: s.loadingSession.cwd || s.cwd,
      });
      return;
    }

    const sessionFile = s.sessionState?.sessionFile || s.processInfo?.sessionPath;
    const isNew = isUnsavedNewSession({
      messagesCount: s.messages.length,
      hasStreaming: Boolean(s.streamingAssistant || s.sessionState?.isStreaming),
      hasLiveBash: Boolean(s.liveBash?.running),
      sessionFile,
      sessionId: s.sessionState?.sessionId,
      knownSessions: s.sessions,
    });

    if (!isNew && sessionFile) {
      savePersistedLastSession({
        mode: "session",
        path: sessionFile,
        id: s.sessionState?.sessionId ?? null,
        cwd: s.cwd,
      });
    } else if (s.initialized) {
      savePersistedLastSession({
        mode: "new",
        cwd: s.cwd || null,
      });
    }
  };

  const updateDraftForKey = (
    key: string,
    updater: (prev: SessionDraft) => SessionDraft,
    options?: { immediate?: boolean }
  ) => {
    let nextDraftsRef: Record<string, SessionDraft> | null = null;
    set((s) => {
      const prev = s.sessionDrafts[key] ?? createEmptyDraft();
      const next = updater(prev);
      const keep = hasAnyDraftState(next, key);
      if (!keep) {
        if (!(key in s.sessionDrafts)) return {};
        const copy = { ...s.sessionDrafts };
        delete copy[key];
        draftHistories.delete(key);
        nextDraftsRef = copy;
        return { sessionDrafts: copy };
      }
      const copy = {
        ...s.sessionDrafts,
        [key]: { ...next, updatedAt: Date.now() },
      };
      nextDraftsRef = copy;
      return { sessionDrafts: copy };
    });
    if (nextDraftsRef) {
      schedulePersistDrafts(nextDraftsRef, Boolean(options?.immediate));
    }
  };

  const deleteDraftForKey = (key: string, immediate = true) => {
    draftHistories.delete(key);
    let nextDraftsRef: Record<string, SessionDraft> | null = null;
    set((s) => {
      if (!(key in s.sessionDrafts)) return {};
      const copy = { ...s.sessionDrafts };
      delete copy[key];
      nextDraftsRef = copy;
      return { sessionDrafts: copy };
    });
    if (nextDraftsRef) {
      schedulePersistDrafts(nextDraftsRef, immediate);
    }
  };

  const saveActiveDraft = (options?: {
    immediate?: boolean;
    overrideKey?: string;
    cwdOverride?: string | null;
    modelOverride?: DraftModelRef | null;
    thinkingOverride?: ThinkingLevel | null;
    clearModelOverride?: boolean;
    clearThinkingOverride?: boolean;
  }) => {
    const s = get();
    const key = options?.overrideKey ?? getActiveDraftKey(s);
    if (
      s.composerHistory.undoStack.length > 0 ||
      s.composerHistory.redoStack.length > 0
    ) {
      draftHistories.set(key, s.composerHistory);
    } else {
      draftHistories.delete(key);
    }
    updateDraftForKey(
      key,
      (prev) => {
        const hasContent =
          s.composerText.trim().length > 0 ||
          s.composerAttachments.length > 0 ||
          s.composerFiles.length > 0;
        const resolvedCwd =
          options?.cwdOverride !== undefined
            ? options.cwdOverride
            : prev.cwd ||
              (key === NEW_SESSION_DRAFT_KEY && hasContent && s.cwd
                ? s.cwd
                : null);
        const resolvedModel = options?.clearModelOverride
          ? null
          : options?.modelOverride !== undefined
          ? options.modelOverride
          : prev.model;
        const resolvedThinking = options?.clearThinkingOverride
          ? null
          : options?.thinkingOverride !== undefined
          ? options.thinkingOverride
          : prev.thinkingLevel;

        return {
          text: s.composerText,
          attachments: s.composerAttachments,
          files: s.composerFiles,
          cwd: resolvedCwd,
          model: resolvedModel,
          thinkingLevel: resolvedThinking,
          updatedAt: Date.now(),
        };
      },
      { immediate: options?.immediate }
    );
  };

  const rehydrateDraftAttachments = async (
    draftKey: string,
    attachments: PiDesktopStore["composerAttachments"]
  ) => {
    const missingData = attachments.filter((a) => !a.data && a.path);
    if (missingData.length === 0 || !isTauriRuntime()) return;

    const loaded = new Map<string, string>();
    await Promise.all(
      missingData.map(async (att) => {
        if (!att.path) return;
        try {
          const payload = await backend.readImageFile(att.path);
          if (payload?.data) {
            loaded.set(att.id, payload.data);
          }
        } catch {
          // Image file may have been moved/deleted since draft was saved
        }
      })
    );
    if (loaded.size === 0) return;

    set((s) => {
      const updateList = (list: PiDesktopStore["composerAttachments"]) =>
        list.map((a) => (loaded.has(a.id) ? { ...a, data: loaded.get(a.id)! } : a));
      const nextDraft = s.sessionDrafts[draftKey]
        ? {
            ...s.sessionDrafts[draftKey],
            attachments: updateList(s.sessionDrafts[draftKey].attachments),
          }
        : undefined;
      const isCurrentlyActive = getActiveDraftKey(s) === draftKey;
      return {
        ...(nextDraft
          ? { sessionDrafts: { ...s.sessionDrafts, [draftKey]: nextDraft } }
          : {}),
        ...(isCurrentlyActive
          ? { composerAttachments: updateList(s.composerAttachments) }
          : {}),
      };
    });
  };

  const restoreComposerFromDraft = (
    key: string,
    options?: {
      targetCwd?: string | null;
      fallbackComposer?: {
        text: string;
        attachments: PiDesktopStore["composerAttachments"];
        files: PiDesktopStore["composerFiles"];
      };
    }
  ): SessionDraft | null => {
    const draft = get().sessionDrafts[key] ?? null;
    const rawFiles = draft
      ? draft.files
      : options?.fallbackComposer?.files ?? [];
    const targetCwd = options?.targetCwd ?? draft?.cwd ?? get().cwd ?? null;
    const files =
      draft && targetCwd && draft.cwd && targetCwd !== draft.cwd
        ? recomputeDraftFilesForWorkspace(rawFiles, targetCwd)
        : rawFiles;
    const text = draft ? draft.text : options?.fallbackComposer?.text ?? "";
    const attachments = draft
      ? draft.attachments
      : options?.fallbackComposer?.attachments ?? [];
    const history = draftHistories.get(key) ?? emptyComposerHistory();

    set({
      composerText: text,
      composerAttachments: attachments,
      composerFiles: files,
      composerHistory: history,
    });

    if (attachments.some((a) => !a.data && a.path)) {
      void rehydrateDraftAttachments(key, attachments);
    }

    return draft;
  };

  const applyDraftModelAndThinking = async (
    rid: number,
    draft: SessionDraft | null,
    expectedNav: number
  ) => {
    if (!draft || (!draft.model && !draft.thinkingLevel)) return;
    if (expectedNav !== navSeq || get().activeRuntimeId !== rid) return;

    try {
      if (draft.model) {
        const cur = get().sessionState?.model;
        const alreadyMatches =
          cur?.provider === draft.model.provider && cur?.id === draft.model.id;
        if (!alreadyMatches) {
          const models = get().availableModels;
          const exists =
            models.length === 0 ||
            models.some(
              (m) =>
                m.provider === draft.model!.provider && m.id === draft.model!.id
            );
          if (exists) {
            const appliedModel = await get().sendRpc<PiModel>(
              {
                type: "set_model",
                provider: draft.model.provider,
                modelId: draft.model.id,
              },
              15_000,
              rid
            );
            if (expectedNav !== navSeq || get().activeRuntimeId !== rid) return;
            const [levelsRes, stateRes] = await Promise.all([
              get().sendRpc<{ levels: ThinkingLevel[] }>(
                { type: "get_available_thinking_levels" },
                15_000,
                rid
              ),
              get().sendRpc<RpcSessionState>({ type: "get_state" }, 15_000, rid),
            ]);
            if (expectedNav !== navSeq || get().activeRuntimeId !== rid) return;
            set({
              sessionState: { ...stateRes, model: appliedModel },
              availableThinkingLevels: levelsRes?.levels?.length
                ? levelsRes.levels
                : ["off"],
            });
          }
        }
      }

      if (draft.thinkingLevel) {
        if (expectedNav !== navSeq || get().activeRuntimeId !== rid) return;
        const curLevel = get().sessionState?.thinkingLevel;
        const supported = get().availableThinkingLevels;
        if (
          curLevel !== draft.thinkingLevel &&
          supported.includes(draft.thinkingLevel)
        ) {
          await get().sendRpc(
            { type: "set_thinking_level", level: draft.thinkingLevel },
            15_000,
            rid
          );
          if (expectedNav !== navSeq || get().activeRuntimeId !== rid) return;
          set((s) => ({
            sessionState: s.sessionState
              ? { ...s.sessionState, thinkingLevel: draft.thinkingLevel! }
              : s.sessionState,
          }));
        }
      }
    } catch {
      // Non-fatal: model/provider may no longer be available since draft was saved
    }
  };

  const findBackgroundBySession = (session: {
    id: string;
    path: string;
  }): BackgroundSessionRuntime | undefined =>
    Object.values(get().backgroundSessions).find((bg) =>
      matchesSessionIdentity(
        {
          sessionId: bg.sessionState?.sessionId,
          sessionFile: bg.sessionState?.sessionFile,
          processSessionPath: bg.processInfo.sessionPath,
        },
        session
      )
    );

  const findBackgroundByPath = (
    sessionPath: string
  ): BackgroundSessionRuntime | undefined =>
    Object.values(get().backgroundSessions).find((bg) =>
      bg.sessionState?.sessionFile
        ? bg.sessionState.sessionFile === sessionPath
        : bg.processInfo.sessionPath === sessionPath
    );

  const cancelRetireTimer = (runtimeId: number) => {
    const existing = retireTimers.get(runtimeId);
    if (existing) {
      clearTimeout(existing);
      retireTimers.delete(runtimeId);
    }
  };

  const scheduleBackgroundRetire = (runtimeId: number) => {
    cancelRetireTimer(runtimeId);
    const timer = setTimeout(() => {
      retireTimers.delete(runtimeId);
      const s = get();
      if (s.activeRuntimeId === runtimeId) return;
      const bg = s.backgroundSessions[runtimeId];
      if (!bg) return;
      if (isSessionRuntimeBusy(bg) || hasInFlightWorkRequest(runtimeId)) return;

      set((cur) => {
        if (cur.activeRuntimeId === runtimeId || !cur.backgroundSessions[runtimeId]) {
          return {};
        }
        const nextBg = { ...cur.backgroundSessions };
        delete nextBg[runtimeId];
        return { backgroundSessions: nextBg };
      });

      void backend.rpcStop(runtimeId).finally(() => {
        void get().refreshSessions();
      });
    }, 500);
    retireTimers.set(runtimeId, timer);
  };

  const pendingStreamUpdates: Array<{ runtimeId: number; event: PiRpcEvent }> = [];
  let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;

  const flushPendingStreamUpdates = () => {
    if (streamFlushTimer !== null) {
      clearTimeout(streamFlushTimer);
      streamFlushTimer = null;
    }
    if (pendingStreamUpdates.length === 0) return;
    const batch = pendingStreamUpdates.splice(0, pendingStreamUpdates.length);

    set((s) => {
      let nextForeground: SessionRuntimeSlice | null = null;
      let nextBg: Record<number, BackgroundSessionRuntime> | null = null;

      for (const item of batch) {
        if (s.activeRuntimeId === item.runtimeId) {
          const base = nextForeground ?? extractForegroundSlice(s);
          const res = applyRpcEventToSlice(base, item.event);
          if (res.changed) nextForeground = res.next;
        } else {
          const curBgMap: Record<number, BackgroundSessionRuntime> =
            nextBg ?? s.backgroundSessions;
          const bg = curBgMap[item.runtimeId];
          if (bg) {
            const res = applyRpcEventToSlice(bg, item.event);
            if (res.changed) {
              nextBg = {
                ...curBgMap,
                [item.runtimeId]: { ...bg, ...res.next },
              };
            }
          }
        }
      }

      if (!nextForeground && !nextBg) return {};
      return {
        ...(nextForeground ?? {}),
        ...(nextBg ? { backgroundSessions: nextBg } : {}),
      };
    });
  };

  const enqueueStreamUpdate = (runtimeId: number, event: PiRpcEvent) => {
    pendingStreamUpdates.push({ runtimeId, event });
    if (streamFlushTimer === null) {
      streamFlushTimer = setTimeout(() => {
        streamFlushTimer = null;
        flushPendingStreamUpdates();
      }, 32);
    }
  };

  const parkForegroundToBackground = (): number | null => {
    flushPendingStreamUpdates();
    const s = get();
    const curId = s.activeRuntimeId;
    if (curId === null || !s.processInfo?.running) return null;
    cancelRetireTimer(curId);

    const snapshot: BackgroundSessionRuntime = {
      runtimeId: curId,
      processInfo: s.processInfo,
      cwd: s.cwd,
      trustStatus: s.trustStatus,
      sessionState: s.sessionState,
      sessionStats: s.sessionStats,
      historyWindow: s.historyWindow,
      messages: s.messages,
      streamingAssistant: s.streamingAssistant,
      activeTools: s.activeTools,
      liveBash: s.liveBash,
      steeringQueue: s.steeringQueue,
      followUpQueue: s.followUpQueue,
      retryNotice: s.retryNotice,
      compactionReason: s.compactionReason,
      availableModels: s.availableModels,
      availableThinkingLevels: s.availableThinkingLevels,
      dynamicCommands: s.dynamicCommands,
      extensionStatuses: s.extensionStatuses,
      extensionWidgets: s.extensionWidgets,
      composerText: s.composerText,
      composerAttachments: s.composerAttachments,
      composerFiles: s.composerFiles,
    };

    set((cur) => ({
      activeRuntimeId: null,
      processInfo: null,
      sessionState: null,
      sessionStats: null,
      historyWindow: null,
      startupHistory: null,
      messages: [],
      streamingAssistant: null,
      activeTools: {},
      liveBash: null,
      steeringQueue: [],
      followUpQueue: [],
      retryNotice: null,
      compactionReason: null,
      extensionStatuses: {},
      extensionWidgets: {},
      composerText: "",
      composerAttachments: [],
      composerFiles: [],
      composerHistory: emptyComposerHistory(),
      forkCandidates: [],
      treeData: null,
      backgroundSessions: {
        ...cur.backgroundSessions,
        [curId]: snapshot,
      },
    }));
    return curId;
  };

  const rejectPendingForRuntime = (runtimeId: number, reason: string) => {
    for (const [id, pending] of pendingRequests) {
      if (pending.runtimeId !== runtimeId) continue;
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      pendingRequests.delete(id);
    }
  };

  const historyChannel = new HistoryChannel((line, runtime) => backend.rpcSend(line, runtime));
  const windowFor = (runtime: number, page: HistoryPage, previous?: HistoryWindow): HistoryWindow => ({
    runtime, session: page.session, leaf: page.leaf, next: page.next,
    omitted: page.omitted || Boolean(previous?.omitted), split: page.split,
    failed: false, busy: false,
  });

  const normalizeSessionPathKey = (raw: string): string => {
    const slashed = raw.trim().replace(/\\/g, "/");
    return /^[A-Za-z]:\//.test(slashed)
      ? `${slashed[0].toLowerCase()}${slashed.slice(1)}`
      : slashed;
  };

  const mergePagedHistoryOnSync = (
    runtime: number,
    prevMessages: AgentMessage[],
    prevWindow: HistoryWindow | null | undefined,
    freshMessages: AgentMessage[],
    freshPage: HistoryPage
  ): { messages: AgentMessage[]; historyWindow: HistoryWindow } => {
    const freshWindow = windowFor(runtime, freshPage);
    if (
      !prevWindow ||
      prevWindow.session !== freshPage.session ||
      prevMessages.length === 0 ||
      freshPage.next === null
    ) {
      return { messages: freshMessages, historyWindow: freshWindow };
    }
    const freshIds = new Set(freshPage.entries.map((e) => e.id));
    let overlapIdx = -1;
    for (let i = 0; i < prevMessages.length; i++) {
      const id = getMessageEntryId(prevMessages[i]);
      if (id && freshIds.has(id)) {
        overlapIdx = i;
        break;
      }
    }
    if (overlapIdx > 0) {
      return {
        messages: [...prevMessages.slice(0, overlapIdx), ...freshMessages],
        historyWindow: {
          runtime,
          session: freshPage.session,
          leaf: freshPage.leaf,
          next: prevWindow.next,
          omitted: prevWindow.omitted || freshPage.omitted,
          split: prevWindow.split,
          failed: false,
          busy: false,
        },
      };
    }
    return { messages: freshMessages, historyWindow: freshWindow };
  };

  const handleRpcLine = (runtimeId: number, rawLine: string) => {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(rawLine) as Record<string, unknown>;
    } catch {
      return;
    }

    // 1. Command response (works for both foreground and background runtimes)
    if (record.type === "response") {
      const resp = record as unknown as RpcResponseBase;
      if (resp.id && pendingRequests.has(resp.id)) {
        const pending = pendingRequests.get(resp.id)!;
        if (pending.runtimeId !== runtimeId) return;
        clearTimeout(pending.timer);
        pendingRequests.delete(resp.id);
        pending.resolve(resp);
      } else if (!resp.success && resp.error) {
        pushToast(resp.error, "error");
      }
      return;
    }

    // 2. Extension UI subprotocol
    if (record.type === "extension_ui_request") {
      if (historyChannel.receive(runtimeId, record)) return;
      const req = record as unknown as RpcExtensionUIRequest;
      switch (req.method) {
        case "notify":
          pushToast(req.message, req.notifyType ?? "info");
          break;
        case "setStatus":
          set((s) => {
            if (s.activeRuntimeId === runtimeId) {
              const next = { ...s.extensionStatuses };
              if (!req.statusText) {
                delete next[req.statusKey];
              } else {
                next[req.statusKey] = req.statusText;
              }
              return { extensionStatuses: next };
            }
            const bg = s.backgroundSessions[runtimeId];
            if (!bg) return {};
            const next = { ...bg.extensionStatuses };
            if (!req.statusText) {
              delete next[req.statusKey];
            } else {
              next[req.statusKey] = req.statusText;
            }
            return {
              backgroundSessions: {
                ...s.backgroundSessions,
                [runtimeId]: { ...bg, extensionStatuses: next },
              },
            };
          });
          break;
        case "setWidget":
          set((s) => {
            const applyWidget = (prev: Record<string, ExtensionWidget>) => {
              const next = { ...prev };
              if (!req.widgetLines || req.widgetLines.length === 0) {
                delete next[req.widgetKey];
              } else {
                next[req.widgetKey] = {
                  key: req.widgetKey,
                  lines: req.widgetLines,
                  placement: req.widgetPlacement ?? "aboveEditor",
                };
              }
              return next;
            };
            if (s.activeRuntimeId === runtimeId) {
              return { extensionWidgets: applyWidget(s.extensionWidgets) };
            }
            const bg = s.backgroundSessions[runtimeId];
            if (!bg) return {};
            return {
              backgroundSessions: {
                ...s.backgroundSessions,
                [runtimeId]: {
                  ...bg,
                  extensionWidgets: applyWidget(bg.extensionWidgets),
                },
              },
            };
          });
          break;
        case "setTitle":
          if (get().activeRuntimeId === runtimeId) {
            void backend.setWindowTitle(req.title);
          }
          break;
        case "set_editor_text":
          set((s) => {
            if (s.activeRuntimeId === runtimeId) {
              const nextHistory = pushComposerUndo(
                s.composerHistory,
                {
                  text: s.composerText,
                  attachments: s.composerAttachments,
                  files: s.composerFiles,
                  cursor: s.composerText.length,
                },
                {
                  text: req.text,
                  attachments: s.composerAttachments,
                  files: s.composerFiles,
                },
                { coalesce: false }
              );
              return { composerText: req.text, composerHistory: nextHistory };
            }
            const bg = s.backgroundSessions[runtimeId];
            if (!bg) return {};
            return {
              backgroundSessions: {
                ...s.backgroundSessions,
                [runtimeId]: { ...bg, composerText: req.text },
              },
            };
          });
          break;
        case "select":
        case "confirm":
        case "input":
        case "editor":
          set((s) => ({
            extensionDialogs: [...s.extensionDialogs, { ...req, runtimeId }],
          }));
          break;
      }
      return;
    }

    // 3. Session Event Stream (routed strictly by runtimeId to foreground or background)
    const event = record as unknown as PiRpcEvent;

    // Coalesce high-frequency streaming deltas (~30fps) so 100+ token/sec bursts never
    // saturate React/WKWebView layout & GPU compositing, while preserving strict ordering
    // by flushing immediately before any non-delta lifecycle event.
    if (event.type === "message_update") {
      enqueueStreamUpdate(runtimeId, event);
      return;
    }

    flushPendingStreamUpdates();

    const resultBox: {
      outcome: ApplyRpcEventResult | null;
      target: "foreground" | "background" | "none";
    } = { outcome: null, target: "none" };

    set((s) => {
      if (s.activeRuntimeId === runtimeId) {
        const res = applyRpcEventToSlice(extractForegroundSlice(s), event);
        resultBox.outcome = res;
        resultBox.target = "foreground";
        return res.changed ? res.next : {};
      }
      const bg = s.backgroundSessions[runtimeId];
      if (bg) {
        const res = applyRpcEventToSlice(bg, event);
        resultBox.outcome = res;
        resultBox.target = "background";
        if (!res.changed) return {};
        return {
          backgroundSessions: {
            ...s.backgroundSessions,
            [runtimeId]: { ...bg, ...res.next },
          },
        };
      }
      return {};
    });

    const outcome = resultBox.outcome;
    if (!outcome) return;

    const refreshAffected = () => {
      const state = get();
      const source = state.activeRuntimeId === runtimeId ? state : state.backgroundSessions[runtimeId];
      void state.refreshSessions(source?.sessionState?.sessionFile || source?.processInfo?.sessionPath || undefined);
    };
    if (!outcome.settled && (outcome.agentStarted || outcome.userMessageEnded || outcome.sessionInfoChanged)) {
      refreshAffected();
    }

    if (outcome.compactionError) {
      pushToast(
        tr("toast.compactionFailed", { error: outcome.compactionError }),
        "error"
      );
    } else if (outcome.compactedTokensBefore !== undefined) {
      pushToast(
        tr("toast.compacted", {
          k: Math.round(outcome.compactedTokensBefore / 1000),
        }),
        "info"
      );
      void get().syncSessionFromRpc(runtimeId);
    }

    if (outcome.retryFailed) {
      pushToast(tr("toast.retryFailed", { error: outcome.retryFailed }), "error");
    }

    if (outcome.extensionError) {
      pushToast(
        tr("toast.extensionError", {
          event: outcome.extensionError.event,
          error: outcome.extensionError.error,
        }),
        "warning"
      );
    }

    if (outcome.settled) {
      if (resultBox.target === "foreground") {
        void get().syncSessionFromRpc(runtimeId);
        refreshAffected();
        void get().refreshProviders(true);
      } else if (resultBox.target === "background") {
        refreshAffected();
        void get().refreshProviders(true);
        if (!isSessionRuntimeBusy(outcome.next)) {
          scheduleBackgroundRetire(runtimeId);
        }
      }
    } else if (
      resultBox.target === "background" &&
      event.type === "compaction_end" &&
      !isSessionRuntimeBusy(outcome.next)
    ) {
      scheduleBackgroundRetire(runtimeId);
    }
  };

  const attachListenersOnce = async () => {
    if (!isTauriRuntime()) return;
    if (listenerSetup) return listenerSetup;
    const unlisten: Array<() => void> = [];
    listenerSetup = registerListeners(unlisten).catch((error) => {
      for (const off of unlisten.reverse()) off();
      listenerSetup = null;
      throw error;
    });
    return listenerSetup;
  };

  const registerListeners = async (unlisten: Array<() => void>) => {
    const register = async (pending: Promise<() => void>) => {
      unlisten.push(await pending);
    };
    await register(backend.onRpcMessage((ev) => {
      handleRpcLine(ev.runtimeId, ev.line);
    }));

    await register(backend.onRpcRaw((entry) => {
      // Only mirror bounded inspector previews into Zustand while the developer drawer is open
      if (!get().rpcInspectorOpen) return;
      set((s) => ({
        rawLogs:
          s.rawLogs.length >= 300
            ? [...s.rawLogs.slice(-299), entry]
            : [...s.rawLogs, entry],
      }));
    }));

    await register(backend.onRpcExit((ev) => {
      flushPendingStreamUpdates();
      const { runtimeId, code } = ev;
      historyChannel.close(runtimeId);
      if (get().historyWindow?.runtime === runtimeId) set({ historyWindow: null });
      cancelRetireTimer(runtimeId);
      rejectPendingForRuntime(
        runtimeId,
        `Pi RPC process exited (code ${code ?? "signal"})`
      );
      set((s) => {
        const remainingDialogs = s.extensionDialogs.filter(
          (d) => d.runtimeId !== runtimeId
        );
        if (s.activeRuntimeId === runtimeId) {
          return {
            activeRuntimeId: null,
            processInfo: s.processInfo
              ? { ...s.processInfo, running: false }
              : null,
            streamingAssistant: null,
            activeTools: {},
            liveBash: null,
            retryNotice: null,
            compactionReason: null,
            sessionState: s.sessionState
              ? { ...s.sessionState, isStreaming: false, isCompacting: false }
              : null,
            extensionDialogs: remainingDialogs,
          };
        }
        if (s.backgroundSessions[runtimeId]) {
          const nextBg = { ...s.backgroundSessions };
          delete nextBg[runtimeId];
          return {
            backgroundSessions: nextBg,
            extensionDialogs: remainingDialogs,
          };
        }
        return remainingDialogs.length !== s.extensionDialogs.length
          ? { extensionDialogs: remainingDialogs }
          : {};
      });
      void get().refreshSessions();
    }));

    await register(backend.onPiUpgradeLog((ev) => {
      set((s) => ({
        piUpgradeLogs:
          s.piUpgradeLogs.length >= 500
            ? [...s.piUpgradeLogs.slice(-499), ev]
            : [...s.piUpgradeLogs, ev],
      }));
    }));

    await register(backend.onPiInstallLog((ev) => {
      set((s) => ({
        piInstallLogs:
          s.piInstallLogs.length >= 500
            ? [...s.piInstallLogs.slice(-499), ev]
            : [...s.piInstallLogs, ev],
      }));
    }));

    if (typeof window !== "undefined") {
      window.addEventListener("beforeunload", () => {
        if (persistDraftsTimer) {
          clearTimeout(persistDraftsTimer);
          persistDraftsTimer = null;
        }
        savePersistedSessionDrafts(get().sessionDrafts);
      });
    }
  };

  // First sync must never reinstall an old get_state or clobber a live turn.
  const hydrateStartup = (rid: number, nav: number) => {
    const base = get();
    const current = () => navSeq === nav && get().activeRuntimeId === rid &&
      get().sessionState?.sessionId === base.sessionState?.sessionId;
    const load = <T>(request: Promise<T>, apply: (result: T) => void) => {
      void request.then((value) => { if (current()) apply(value); }).catch(() => {
        // Optional metadata is retried by normal session synchronization.
      });
    };
    const rpc = base.sendRpc;
    load(rpc<{ levels: ThinkingLevel[] }>({ type: "get_available_thinking_levels" }, 45000, rid),
      ({ levels }) => { if (get().availableThinkingLevels === base.availableThinkingLevels && levels?.length) set({ availableThinkingLevels: levels }); });
    load(rpc<SessionStats>({ type: "get_session_stats" }, 45000, rid),
      (stats) => { if (get().sessionStats === base.sessionStats) set({ sessionStats: stats }); });
    load(rpc<{ models: PiModel[] }>({ type: "get_available_models" }, 45000, rid),
      ({ models }) => { if (get().availableModels === base.availableModels) set({ availableModels: models ?? [] }); });
    load(rpc<{ commands: RpcSlashCommand[] }>({ type: "get_commands" }, 45000, rid),
      ({ commands }) => { if (get().dynamicCommands === base.dynamicCommands) set({ dynamicCommands: commands.filter((c) => !c.name.startsWith("pi-desktop:")) }); });
    set({ startupHistory: "loading" });
    const history = async () => {
      if (historyChannel.supported(rid) && base.sessionState?.sessionId) {
        const page = await historyChannel.read(rid, base.sessionState.sessionId);
        if (current() && get().messages === base.messages) set({
          messages: buildDisplayMessagesFromEntries(page.entries, page.start),
          historyWindow: windowFor(rid, page),
        });
        return;
      }
      const entries = await rpc<{ entries: SessionEntry[]; leafId: string | null }>(
        { type: "get_entries" }, 45000, rid
      ).catch(() => null);
      if (!current()) return;
      const messages = entries ? buildDisplayMessagesFromEntries(entries.entries, entries.leafId)
        : (await rpc<{ messages: AgentMessage[] }>({ type: "get_messages" }, 45000, rid)).messages.filter((m) => m.role !== "system");
      if (current() && get().messages === base.messages) set({ messages });
    };
    void history().then(
      () => set({ startupHistory: null }),
      () => set({ startupHistory: current() ? "failed" : null })
    );
  };

  type Snapshot = Awaited<ReturnType<typeof backend.listSessionSnapshot>>;
  const pathRevisions = new Map<string, number>();
  let revision = 0;
  let scanGeneration = 0;
  let scanning: Promise<Snapshot> | null = null;
  const scanSessions = () => {
    if (!scanning) scanGeneration++;
    scanning ??= traceStartupStage("session-scan", () => backend.listSessionSnapshot())
      .finally(() => { scanning = null; });
    return scanning;
  };

  // Coalesce bursts but re-read once after a mutation during an in-flight scan.
  let refreshing: Promise<void> | null = null;
  let dirty = false;
  const refreshSnapshot = (pending: Promise<Snapshot> | null = null): Promise<void> => {
    if (refreshing) {
      if (!pending) dirty = true;
      return refreshing;
    }
    const run = async () => {
      do {
        dirty = false;
        try {
          const snapshot = await (pending ?? scanSessions());
          if (!dirty) set({
            sessions: snapshot.sessions,
            knownWorkspaces: filterVisibleWorkspaces(
              snapshot.workspaces, loadHiddenWorkspaces(), get().cwd
            ),
          });
        } catch {
          // Keep the last good list; scan diagnostics record only the failing stage.
        }
        pending = null;
      } while (dirty);
      refreshing = null;
    };
    refreshing = run();
    return refreshing;
  };

  return {
    ...createUiSlice({ set, get, pushToast }),
    ...createUpdateSlice({
      set,
      get,
      pushToast,
      isForegroundBusy,
      cancelRetireTimer,
    }),

    initialized: false,
    connecting: false,
    startupStage: null,
    startupFailed: false,
    startupHistory: null,
    historyWindow: null,
    loadEarlier: async (full = false) => {
      const state = get();
      const cursor = state.historyWindow;
      if (!cursor || cursor.busy || state.loadingSession || state.connecting ||
          cursor.runtime !== state.activeRuntimeId || state.sessionState?.sessionId !== cursor.session ||
          (!full && !cursor.next)) return;
      const nav = navSeq;
      const active = { ...cursor, busy: true };
      set({ historyWindow: active });
      const current = () => nav === navSeq && get().historyWindow === active &&
        get().activeRuntimeId === cursor.runtime && get().sessionState?.sessionId === cursor.session;
      try {
        if (full) {
          const result = await state.sendRpc<{ entries: SessionEntry[]; leafId: string | null }>(
            { type: "get_entries" }, 45000, cursor.runtime
          );
          if (!result.leafId) throw new Error("Branch changed");
          if (current()) set({ messages: buildDisplayMessagesFromEntries(result.entries, result.leafId), historyWindow: null });
        } else {
          const page = await historyChannel.read(cursor.runtime, cursor.session, cursor);
          if (current()) {
            const olderMessages = buildDisplayMessagesFromEntries(page.entries, page.start);
            const liveMessages = get().messages;
            const olderIds = new Set(page.entries.map((e) => e.id));
            const dedupedTail = liveMessages.filter((m) => {
              const id = getMessageEntryId(m);
              return !id || !olderIds.has(id);
            });
            set({
              messages: [...olderMessages, ...dedupedTail],
              historyWindow: windowFor(cursor.runtime, page, cursor),
            });
          }
        }
      } catch {
        // Preserve the last good window. A changed branch requires a fresh sync.
      } finally {
        if (get().historyWindow === active) set({ historyWindow: { ...cursor, busy: false, failed: true } });
      }
    },
    skipStartupScan: null,
    retryStartup: async () => {
      if (!get().startupFailed || get().connecting || get().activeRuntimeId !== null) return;
      set({ initialized: false });
      await get().bootstrap();
    },
    loadingSession: null,
    connectionError: null,
    piMissing: false,
    piInstalling: false,
    piInstallLogs: [],
    piInstallError: null,
    installation: null,
    activeRuntimeId: null,
    processInfo: null,
    backgroundSessions: {},

    cwd: "",
    knownWorkspaces: [],
    trustStatus: null,

    sessionState: null,
    sessionStats: null,
    messages: [],
    streamingAssistant: null,
    activeTools: {},
    liveBash: null,
    steeringQueue: [],
    followUpQueue: [],
    retryNotice: null,
    compactionReason: null,

    availableModels: [],
    modelsRefreshing: false,
    availableThinkingLevels: ["off"],
    dynamicCommands: [],

    sessions: [],
    providers: [],
    providersLoading: false,

    settings: null,
    keybindings: {},
    autoRetryEnabled: true,

    composerText: "",
    composerAttachments: [],
    composerFiles: [],
    composerHistory: emptyComposerHistory(),
    promptHistory: [],
    sessionDrafts: loadPersistedSessionDrafts(),

    extensionDialogs: [],
    extensionStatuses: {},
    extensionWidgets: {},

    rawLogs: [],
    forkCandidates: [],
    treeData: null,

    sendRpc: async <T = unknown>(
      command: RpcCommand,
      timeoutMs = 45000,
      targetRuntimeId?: number | null
    ): Promise<T> => {
      const rid = targetRuntimeId ?? get().activeRuntimeId;
      if (rid === null) {
        throw new Error("Pi RPC process is not running");
      }
      const id = command.id ?? `req-${++reqSeq}`;
      const payload = { ...command, id };

      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingRequests.delete(id);
          reject(new Error(`RPC command '${command.type}' timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        pendingRequests.set(id, {
          runtimeId: rid,
          commandType: command.type,
          resolve: (res) => {
            if (!res.success) {
              reject(new Error(res.error || `RPC command '${command.type}' failed`));
            } else {
              resolve(res.data as T);
            }
          },
          reject,
          timer,
        });

        backend.rpcSend(JSON.stringify(payload), rid).catch((err) => {
          clearTimeout(timer);
          pendingRequests.delete(id);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
      });
    },

    syncSessionFromRpc: async (
      targetRuntimeId?: number | null,
      options?: { expectedNav?: number; skipStaticCatalog?: boolean }
    ) => {
      const rid = targetRuntimeId ?? get().activeRuntimeId;
      if (rid === null) return;
      const expectedNav = options?.expectedNav;
      const stateSnap = get();
      const isForegroundTarget = stateSnap.activeRuntimeId === rid;
      const skipCatalog =
        Boolean(options?.skipStaticCatalog) &&
        isForegroundTarget &&
        stateSnap.availableModels.length > 0;
      const { sendRpc } = get();
      try {
        const stateRequest = sendRpc<RpcSessionState>({ type: "get_state" }, 45000, rid);
        const historyRequest = stateRequest.then(async (state) => {
          if (historyChannel.supported(rid)) {
            const page = await historyChannel.read(rid, state.sessionId);
            return { entries: page.entries, leafId: page.start, page };
          }
          return sendRpc<{ entries: SessionEntry[]; leafId: string | null }>(
            { type: "get_entries" }, 45000, rid
          ).catch(() => null);
        });
        const [
          stateData,
          entriesData,
          levelsData,
          statsData,
          modelsData,
          cmdsData,
        ] = await Promise.all([
          stateRequest,
          historyRequest,
          sendRpc<{ levels: ThinkingLevel[] }>(
            { type: "get_available_thinking_levels" },
            45000,
            rid
          ),
          sendRpc<SessionStats>({ type: "get_session_stats" }, 45000, rid),
          skipCatalog
            ? Promise.resolve(null)
            : sendRpc<{ models: PiModel[] }>({ type: "get_available_models" }, 45000, rid),
          skipCatalog
            ? Promise.resolve(null)
            : sendRpc<{ commands: RpcSlashCommand[] }>({ type: "get_commands" }, 45000, rid),
        ]);

        if (expectedNav !== undefined && expectedNav !== navSeq) return;

        let msgsData: { messages: AgentMessage[] } | null = null;
        if (!entriesData && !msgsData) {
          msgsData = await sendRpc<{ messages: AgentMessage[] }>(
            { type: "get_messages" },
            45000,
            rid
          ).catch(() => null);
          if (expectedNav !== undefined && expectedNav !== navSeq) return;
        }

        const visibleCommands = cmdsData
          ? (cmdsData.commands ?? []).filter((c) => !c.name.startsWith("pi-desktop:"))
          : null;
        const contextMessages = (msgsData?.messages ?? []).filter(
          (m) => m.role !== "system"
        );
        const entryMessages = entriesData
          ? buildDisplayMessagesFromEntries(
              entriesData.entries ?? [],
              entriesData.leafId ?? null
            )
          : [];
        const filteredMessages = entriesData ? entryMessages : contextMessages;
        const resolvedLevels = levelsData?.levels?.length
          ? levelsData.levels
          : (["off"] as ThinkingLevel[]);

        set((s) => {
          if (expectedNav !== undefined && expectedNav !== navSeq) return {};
          const freshPage =
            entriesData && "page" in entriesData
              ? (entriesData.page as HistoryPage)
              : null;
          if (s.activeRuntimeId === rid) {
            const isLiveMidTurn =
              Boolean(s.sessionState?.isStreaming) ||
              s.streamingAssistant !== null ||
              Object.keys(s.activeTools).length > 0;
            if (isLiveMidTurn && s.messages.length > filteredMessages.length) {
              return {
                sessionState: stateData,
                processInfo: s.processInfo
                  ? { ...s.processInfo, sessionPath: stateData.sessionFile ?? null }
                  : s.processInfo,
                availableThinkingLevels: resolvedLevels,
                sessionStats: statsData,
                availableModels: modelsData
                  ? modelsData.models ?? []
                  : s.availableModels,
                dynamicCommands: visibleCommands ?? s.dynamicCommands,
              };
            }
            const merged = freshPage
              ? mergePagedHistoryOnSync(
                  rid,
                  s.messages,
                  s.historyWindow,
                  filteredMessages,
                  freshPage
                )
              : { messages: filteredMessages, historyWindow: null };
            return {
              sessionState: stateData,
              processInfo: s.processInfo
                ? { ...s.processInfo, sessionPath: stateData.sessionFile ?? null }
                : s.processInfo,
              messages: merged.messages,
              historyWindow: merged.historyWindow,
              startupHistory: null,
              availableThinkingLevels: resolvedLevels,
              sessionStats: statsData,
              availableModels: modelsData
                ? modelsData.models ?? []
                : s.availableModels,
              dynamicCommands: visibleCommands ?? s.dynamicCommands,
            };
          }
          const bg = s.backgroundSessions[rid];
          if (bg) {
            const busyBg = isSessionRuntimeBusy(bg);
            const mergedBg = busyBg
              ? { messages: bg.messages, historyWindow: bg.historyWindow }
              : freshPage
              ? mergePagedHistoryOnSync(
                  rid,
                  bg.messages,
                  bg.historyWindow,
                  filteredMessages,
                  freshPage
                )
              : { messages: filteredMessages, historyWindow: null };
            return {
              backgroundSessions: {
                ...s.backgroundSessions,
                [rid]: {
                  ...bg,
                  sessionState: stateData,
                  processInfo: {
                    ...bg.processInfo,
                    sessionPath: stateData.sessionFile ?? null,
                  },
                  messages: mergedBg.messages,
                  historyWindow: mergedBg.historyWindow,
                  availableThinkingLevels: resolvedLevels,
                  sessionStats: statsData,
                  availableModels: modelsData
                    ? modelsData.models ?? []
                    : bg.availableModels,
                  dynamicCommands: visibleCommands ?? bg.dynamicCommands,
                },
              },
            };
          }
          return {};
        });

        const afterSync = get();
        if (
          afterSync.activeRuntimeId === rid &&
          (expectedNav === undefined || expectedNav === navSeq) &&
          stateData.sessionFile &&
          (filteredMessages.length > 0 ||
            afterSync.sessions.some((s) => s.path === stateData.sessionFile))
        ) {
          savePersistedLastSession({
            mode: "session",
            path: stateData.sessionFile,
            id: stateData.sessionId ?? null,
            cwd: afterSync.cwd,
          });
        }
      } catch (err) {
        if (
          get().activeRuntimeId === rid &&
          (expectedNav === undefined || expectedNav === navSeq)
        ) {
          pushToast(
            `Failed syncing Pi state: ${err instanceof Error ? err.message : String(err)}`,
            "error"
          );
        }
      }
    },

    refreshSessions: async (path) => {
      if (!isTauriRuntime()) return;
      const targetKey = path ? normalizeSessionPathKey(path) : "";
      const prior = targetKey
        ? get().sessions.find((s) => normalizeSessionPathKey(s.path) === targetKey)
        : undefined;
      if (!path || !prior || refreshing || scanning) return refreshSnapshot();
      const canonicalPath = prior.path;
      const generation = scanGeneration;
      const ticket = ++revision;
      pathRevisions.set(canonicalPath, ticket);
      try {
        const row = await backend.refreshSessionSummary(canonicalPath).catch(() => null);
        if (generation !== scanGeneration || pathRevisions.get(canonicalPath) !== ticket) return;
        if (
          !row ||
          normalizeSessionPathKey(row.path) !== targetKey ||
          row.cwd !== prior.cwd ||
          row.id !== prior.id
        ) {
          return refreshSnapshot();
        }
        set((state) => ({ sessions: state.sessions.map((s) => s === prior ? row : s)
          .sort((a,b) => b.updatedAt - a.updatedAt) }));
      } finally {
        if (pathRevisions.get(canonicalPath) === ticket) pathRevisions.delete(canonicalPath);
      }
    },

    refreshProviders: async (fetchQuota = true) => {
      if (!isTauriRuntime()) return;
      set({ providersLoading: true });
      try {
        const providers = await backend.listProvidersWithQuota(fetchQuota);
        set({ providers, providersLoading: false });
      } catch {
        set({ providersLoading: false });
      }
    },

    refreshSettings: async () => {
      if (!isTauriRuntime()) return;
      try {
        const cwd = get().cwd;
        const bundle = await backend.loadSettings(cwd || null);

        // Respect desktop appearance independently of Pi CLI TUI `theme` so custom CLI themes
        // are never overwritten. Only seed once if user has never chosen a desktop theme.
        let nextThemeSetting = get().themeSetting;
        if (!hasExplicitSavedThemeSetting()) {
          const cliTheme = bundle.project.theme ?? bundle.user.theme;
          if (cliTheme === "dark" || cliTheme === "light") {
            nextThemeSetting = cliTheme;
          }
        }
        const resolved = resolveTheme(nextThemeSetting);
        applyDocumentTheme(resolved);

        const hideThinking = Boolean(
          bundle.project.hideThinkingBlock ?? bundle.user.hideThinkingBlock ?? false
        );
        const projectMd = bundle.project.markdown as { showLinkUrls?: boolean } | undefined;
        const userMd = bundle.user.markdown as { showLinkUrls?: boolean } | undefined;
        const showLinkUrls = Boolean(
          projectMd?.showLinkUrls ?? userMd?.showLinkUrls ?? false
        );
        const retryObj = (bundle.project.retry ?? bundle.user.retry) as
          | { enabled?: boolean }
          | undefined;
        const autoRetry = retryObj?.enabled !== false;

        set({
          settings: bundle,
          themeSetting: nextThemeSetting,
          theme: resolved,
          thinkingVisible: !hideThinking,
          showLinkUrls,
          autoRetryEnabled: autoRetry,
        });
      } catch {
        // Non-fatal
      }
    },

    refreshKeybindings: async (options?: { forceWarn?: boolean }) => {
      if (!isTauriRuntime()) return;
      try {
        const res = await backend.loadKeybindings();
        set({ keybindings: res?.bindings ?? {} });
        if (res?.error) {
          if (options?.forceWarn || res.error !== lastKeybindingsError) {
            lastKeybindingsError = res.error;
            pushToast(res.error, "warning");
          }
        } else {
          lastKeybindingsError = null;
        }
      } catch {
        // Non-fatal
      }
    },

    bootstrap: async () => {
      if (get().initialized || get().connecting) return;
      set({ connecting: true, connectionError: null, startupFailed: false });
      const stage = <T>(name: StartupStage, action: () => Promise<T>) => {
        set({ startupStage: name });
        return traceStartupStage(name, () =>
          name === "session-header" || name === "workspace" || name === "trust"
            ? readWithDeadline(name, action()) : action()
        );
      };

      applyDocumentLang(get().locale);
      applyDocumentTheme(resolveTheme(get().themeSetting));
      if (get().uiZoom !== 1) {
        void backend.setWebviewZoom(get().uiZoom);
      }

      if (!isTauriRuntime()) {
        set({
          initialized: true,
          connecting: false,
          connectionError: tr("chat.browserPreviewNotice"),
        });
        return;
      }

      try {
        await stage("listeners", attachListenersOnce);

        let install;
        try {
          install = await stage("detect-pi", () => backend.detectPi());
        } catch (detectErr) {
          const msg =
            detectErr instanceof Error ? detectErr.message : String(detectErr);
          const isExplicitBadOverride = msg.includes("PI_BIN points to a missing file");
          const isMissingBinary =
            !isExplicitBadOverride && msg.includes("Could not locate `pi` CLI binary");

          if (isMissingBinary) {
            set({
              initialized: true,
              connecting: false,
              piMissing: true,
              piInstallError: null,
              connectionError: null,
            });
            void get().installPiCli();
            return;
          }
          throw detectErr;
        }

        const defaultCwd = await stage("workspace", () => backend.getDefaultWorkspace());
        const savedCwd = typeof localStorage !== "undefined"
          ? localStorage.getItem("pi_desktop_last_cwd") : null;
        const hidden = loadHiddenWorkspaces();
        const persistedNewDraft = get().sessionDrafts[NEW_SESSION_DRAFT_KEY] ?? null;
        const savedStartupTarget = loadPersistedLastSession();
        const resumeDraft = savedStartupTarget?.mode === "new" &&
          hasDraftComposerContent(persistedNewDraft) &&
          Boolean(persistedNewDraft?.cwd || savedStartupTarget.cwd || savedCwd);
        const header = savedStartupTarget?.mode === "session"
          ? await stage("session-header", () => backend.startupSessionHeader(savedStartupTarget.path))
              .catch(() => null)
          : null;
        // Only the full activity-sorted list can resolve a missing path by id or pick the latest.
        let snapshot: Snapshot | null = null;
        let pendingScan: Promise<Snapshot> | null = null;
        const beforeScan = scanGeneration;
        if (!resumeDraft && !header) {
          const skip = new Promise<null>((resolve) => set({ skipStartupScan: () => resolve(null) }));
          set({ startupStage: "session-scan" });
          pendingScan = scanSessions();
          try {
            snapshot = await Promise.race([pendingScan, skip]);
          } finally {
            set({ skipStartupScan: null });
          }
        }
        const allSessions = snapshot?.sessions ?? (header ? [header] : []);
        const workspaces = snapshot?.workspaces ?? (header ? [header.cwd] : []);
        const visibleWorkspaces = filterVisibleWorkspaces(workspaces, hidden);
        const fallbackCwd = savedCwd || (header ? defaultCwd : visibleWorkspaces[0]) || defaultCwd;
        const resolvedStartup = resolveStartupSessionTarget({
          savedTarget: savedStartupTarget,
          allSessions,
          hasNewSessionDraft: hasDraftComposerContent(persistedNewDraft),
          newSessionDraftCwd: persistedNewDraft?.cwd,
          savedCwd,
          visibleWorkspaces,
          defaultCwd,
        });

        let startCwd = resolvedStartup.cwd;
        let startupSession = resolvedStartup.session;

        set({
          installation: install,
          sessions: allSessions,
          cwd: startCwd,
          loadingSession: startupSession,
          knownWorkspaces: filterVisibleWorkspaces(workspaces, hidden, startCwd),
        });

        const initialDraft = startupSession
          ? restoreComposerFromDraft(getSessionDraftKeyForSummary(startupSession), {
              targetCwd: startCwd,
            })
          : persistedNewDraft
          ? restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, { targetCwd: startCwd })
          : null;

        if (install.version && !install.isExactCompat) {
          const cmp = compareSemver(install.version, PI_COMPAT_VERSION);
          const isOlder = cmp === -1;
          pushToast(
            tr("toast.versionMismatch", {
              actual: install.version,
              compat: PI_COMPAT_VERSION,
            }),
            "warning",
            isOlder
              ? {
                  label: tr("piUpdate.syncNow"),
                  onClick: () => {
                    set({ activeModal: { type: "settings" } });
                    void get().upgradePiCli("self");
                  },
                }
              : undefined
          );
        }

        await stage("settings", () =>
          Promise.all([get().refreshSettings(), get().refreshKeybindings()])
        );

        let proc;
        try {
          proc = await stage("rpc-start", () => backend.rpcStart({
            cwd: startCwd,
            sessionPath: startupSession?.path,
            continueRecent: false,
            keepPrevious: false,
          }));
        } catch (startErr) {
          if (startupSession || startCwd !== fallbackCwd) {
            // Saved session file or workspace directory may have been removed; gracefully fall back
            startupSession = null;
            startCwd = fallbackCwd;
            set({
              cwd: startCwd,
              loadingSession: null,
              knownWorkspaces: filterVisibleWorkspaces(workspaces, hidden, startCwd),
            });
            if (persistedNewDraft) {
              updateDraftForKey(
                NEW_SESSION_DRAFT_KEY,
                (prev) => ({
                  ...prev,
                  cwd: startCwd,
                  files: recomputeDraftFilesForWorkspace(prev.files, startCwd),
                }),
                { immediate: true }
              );
              restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, { targetCwd: startCwd });
            }
            proc = await stage("rpc-start", () => backend.rpcStart({
              cwd: startCwd,
              continueRecent: false,
              keepPrevious: false,
            }));
          } else {
            throw startErr;
          }
        }

        const bootNav = navSeq;
        try {
          const trust = await stage("trust", () => backend.getTrustStatus(startCwd));
          if (trust.cwd !== startCwd || proc.cwd !== startCwd) throw new Error("Workspace mismatch");
          const state = await stage("sync", () =>
            get().sendRpc<RpcSessionState>({ type: "get_state" }, 45000, proc.runtimeId)
          );
          if (!state?.sessionId || (startupSession && (state.sessionId !== startupSession.id ||
              state.sessionFile !== startupSession.path))) throw new Error("Pi session mismatch");
          if (bootNav !== navSeq) {
            await backend.rpcStop(proc.runtimeId);
            set({ initialized: true, startupStage: null });
            return;
          }
          set({ trustStatus: trust, activeRuntimeId: proc.runtimeId, sessionState: state,
            processInfo: { ...proc, sessionPath: state.sessionFile ?? null } });
        } catch (error) {
          await backend.rpcStop(proc.runtimeId);
          throw error;
        }
        if (initialDraft && startupSession === resolvedStartup.session) {
          await applyDraftModelAndThinking(proc.runtimeId, initialDraft, bootNav);
        }
        if (bootNav !== navSeq) {
          set({ initialized: true, startupStage: null });
          return;
        }
        if (get().activeRuntimeId !== proc.runtimeId) throw new Error("Pi exited during startup");
        set({ initialized: true, connecting: false, loadingSession: null, startupStage: null });
        persistActiveSessionPointer();

        // Reuse a skipped scan. Its late result may populate the sidebar, never navigate.
        if (!snapshot && (pendingScan ? scanGeneration === beforeScan + 1 : scanGeneration === beforeScan)) {
          void refreshSnapshot(pendingScan);
        }

        hydrateStartup(proc.runtimeId, bootNav);

        // Non-blocking refreshes against disk sessions, provider quotas, Pi CLI & Desktop Releases
        void get().refreshProviders(true);
        void get().checkPiUpdate({ silent: true });
        void get().checkDesktopUpdate({ silent: true });

        if (!quotaRefreshInterval) {
          quotaRefreshInterval = setInterval(() => {
            void get().refreshProviders(true);
          }, 5 * 60 * 1000);
        }
        if (!updateCheckInterval) {
          updateCheckInterval = setInterval(() => {
            void get().checkPiUpdate({ silent: true });
            void get().checkDesktopUpdate({ silent: true });
          }, 2 * 60 * 60 * 1000);
        }
      } catch (err) {
        set({
          startupStage: null,
          startupFailed: get().activeRuntimeId === null,
          skipStartupScan: null,
          initialized: true,
          connecting: false,
          loadingSession: null,
          connectionError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    requestAppExit: () => {
      set({ closeConfirmOpen: true });
    },

    confirmAppExit: async () => {
      flushPendingStreamUpdates();
      saveActiveDraft({ immediate: true });
      persistActiveSessionPointer();
      set({ closeConfirmOpen: false });
      await backend.confirmAppExit();
    },

    installPiCli: async () => {
      if (!isTauriRuntime() || get().piInstalling) return false;
      set({
        piMissing: true,
        piInstalling: true,
        piInstallLogs: [],
        piInstallError: null,
        connectionError: null,
      });

      try {
        await attachListenersOnce();
        const res = await backend.installPiCli();
        if (res.success && res.installation) {
          set({
            piMissing: false,
            piInstalling: false,
            piInstallError: null,
            installation: res.installation,
            initialized: false,
          });
          if (res.version) {
            pushToast(
              tr("piInstall.installedToast", { version: res.version }),
              "success"
            );
          }
          await get().bootstrap();
          return true;
        }

        set({
          piInstalling: false,
          piInstallError:
            res.error ||
            (res.output ? res.output.split("\n").slice(-3).join("\n") : null) ||
            tr("piInstall.failedTitle"),
        });
        return false;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        set((s) => ({
          piInstalling: false,
          piInstallError: msg,
          piInstallLogs: [
            ...s.piInstallLogs,
            { stream: "stderr", line: msg },
          ],
        }));
        return false;
      }
    },

    recheckPiCli: async () => {
      if (!isTauriRuntime() || get().piInstalling) return;
      try {
        const install = await backend.detectPi();
        set({
          piMissing: false,
          piInstallError: null,
          installation: install,
          initialized: false,
        });
        await get().bootstrap();
      } catch (err) {
        set({
          piInstallError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    switchWorkspace: async (newCwd: string, openRecent = false) => {
      if (!newCwd) return;
      const myNav = ++navSeq;
      const busy = isForegroundBusy();
      const outgoingKey = getActiveDraftKey();
      const wasNewSession = outgoingKey === NEW_SESSION_DRAFT_KEY;
      const oldIdleId = busy ? null : get().activeRuntimeId;

      if (wasNewSession && !openRecent) {
        // User is choosing the workspace for the New Session currently being composed:
        // preserve unsent text, images, files (re-rooted to newCwd), undo history, model & thinking!
        const cur = get();
        const adjustedFiles = recomputeDraftFilesForWorkspace(
          cur.composerFiles,
          newCwd
        );
        set({ composerFiles: adjustedFiles });
        saveActiveDraft({
          immediate: true,
          overrideKey: NEW_SESSION_DRAFT_KEY,
          cwdOverride: newCwd,
        });
      } else {
        // Leaving an existing session (or opening recent in newCwd): save outgoing draft first
        saveActiveDraft({ immediate: true, overrideKey: outgoingKey });
        if (!openRecent) {
          // Switching workspace from an existing session opens the New Session in `newCwd`
          const existingNew = get().sessionDrafts[NEW_SESSION_DRAFT_KEY];
          if (existingNew) {
            const adjustedFiles = recomputeDraftFilesForWorkspace(
              existingNew.files,
              newCwd
            );
            updateDraftForKey(
              NEW_SESSION_DRAFT_KEY,
              (prev) => ({
                ...prev,
                cwd: newCwd,
                files: adjustedFiles,
              }),
              { immediate: true }
            );
          } else {
            updateDraftForKey(
              NEW_SESSION_DRAFT_KEY,
              (prev) => ({ ...prev, cwd: newCwd }),
              { immediate: true }
            );
          }
          restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, { targetCwd: newCwd });
        }
      }

      if (busy) {
        parkForegroundToBackground();
        if (!openRecent) {
          // parkForegroundToBackground clears composer; restore the new-session draft immediately
          restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, { targetCwd: newCwd });
        }
      } else {
        set((s) => ({
          loadingSession: null,
          activeRuntimeId: null,
          processInfo: null,
          sessionState: null,
          sessionStats: null,
          messages: [],
          streamingAssistant: null,
          activeTools: {},
          liveBash: null,
          steeringQueue: [],
          followUpQueue: [],
          retryNotice: null,
          compactionReason: null,
          extensionStatuses: {},
          extensionWidgets: {},
          forkCandidates: [],
          treeData: null,
          extensionDialogs:
            oldIdleId !== null
              ? s.extensionDialogs.filter((d) => d.runtimeId !== oldIdleId)
              : s.extensionDialogs,
        }));
      }

      set({ connecting: true, connectionError: null });
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem("pi_desktop_last_cwd", newCwd);
        }
        const proc = await backend.rpcStart({
          cwd: newCwd,
          continueRecent: openRecent,
          keepPrevious: true,
        });
        if (myNav !== navSeq) {
          void backend.rpcStop(proc.runtimeId);
          if (oldIdleId !== null) void backend.rpcStop(oldIdleId);
          return;
        }
        if (oldIdleId !== null && oldIdleId !== proc.runtimeId) {
          void backend.rpcStop(oldIdleId);
        }

        const trust = await backend.getTrustStatus(newCwd);
        if (myNav !== navSeq) return;

        const hidden = loadHiddenWorkspaces();
        if (hidden.delete(newCwd)) {
          saveHiddenWorkspaces(hidden);
        }

        set((s) => ({
          cwd: newCwd,
          activeRuntimeId: proc.runtimeId,
          processInfo: proc,
          trustStatus: trust,
          knownWorkspaces: s.knownWorkspaces.includes(newCwd)
            ? s.knownWorkspaces
            : [newCwd, ...s.knownWorkspaces],
        }));
        await Promise.all([get().refreshSettings(), get().refreshKeybindings()]);
        await get().syncSessionFromRpc(proc.runtimeId);
        if (myNav !== navSeq) return;

        let targetDraft: SessionDraft | null;
        if (openRecent) {
          const openedKey = getActiveDraftKey();
          targetDraft = restoreComposerFromDraft(openedKey, { targetCwd: newCwd });
        } else {
          targetDraft = get().sessionDrafts[NEW_SESSION_DRAFT_KEY] ?? null;
        }
        await applyDraftModelAndThinking(proc.runtimeId, targetDraft, myNav);
        await get().refreshSessions();
        if (myNav === navSeq) {
          set({ connecting: false });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (myNav === navSeq) {
          set({ connecting: false, connectionError: msg });
        }
        pushToast(`Failed to switch workspace: ${msg}`, "error");
      }
    },

    removeKnownWorkspace: (workspacePath: string) => {
      if (!workspacePath || workspacePath === get().cwd) return;
      const hidden = loadHiddenWorkspaces();
      hidden.add(workspacePath);
      saveHiddenWorkspaces(hidden);
      set((s) => ({
        knownWorkspaces: s.knownWorkspaces.filter((w) => w !== workspacePath),
      }));
    },

    startNewSession: async () => {
      const current = get();
      const outgoingKey = getActiveDraftKey(current);

      // Already on an active unsaved New Session: preserve its draft & simply focus composer
      if (
        !current.loadingSession &&
        outgoingKey === NEW_SESSION_DRAFT_KEY &&
        current.processInfo?.running &&
        current.activeRuntimeId !== null &&
        !isForegroundBusy()
      ) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("pi-desktop:focus-composer"));
        }
        return;
      }

      // Save outgoing session's draft before leaving it
      if (outgoingKey !== NEW_SESSION_DRAFT_KEY) {
        saveActiveDraft({ immediate: true, overrideKey: outgoingKey });
      }

      const newDraft = get().sessionDrafts[NEW_SESSION_DRAFT_KEY] ?? null;
      const targetCwd = newDraft?.cwd || current.cwd;
      savePersistedLastSession({ mode: "new", cwd: targetCwd || null });
      const myNav = ++navSeq;
      const busy = isForegroundBusy();
      const needsRespawn =
        busy ||
        !current.processInfo?.running ||
        current.activeRuntimeId === null ||
        Boolean(targetCwd && targetCwd !== current.cwd);

      try {
        if (needsRespawn) {
          const oldIdleId = busy ? null : current.activeRuntimeId;
          if (busy) {
            parkForegroundToBackground();
          } else {
            set((s) => ({
              loadingSession: null,
              activeRuntimeId: null,
              processInfo: null,
              sessionState: null,
              sessionStats: null,
              messages: [],
              streamingAssistant: null,
              activeTools: {},
              liveBash: null,
              steeringQueue: [],
              followUpQueue: [],
              retryNotice: null,
              compactionReason: null,
              extensionStatuses: {},
              extensionWidgets: {},
              treeData: null,
              forkCandidates: [],
              extensionDialogs:
                oldIdleId !== null
                  ? s.extensionDialogs.filter((d) => d.runtimeId !== oldIdleId)
                  : s.extensionDialogs,
            }));
          }
          set({ loadingSession: null });

          restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, { targetCwd });
          set({ connecting: true, connectionError: null });

          let effectiveCwd = targetCwd;
          let proc;
          try {
            proc = await backend.rpcStart({
              cwd: effectiveCwd,
              continueRecent: false,
              keepPrevious: true,
            });
          } catch (spawnErr) {
            if (effectiveCwd !== current.cwd && current.cwd) {
              // Saved draft workspace no longer exists; fall back to current workspace
              effectiveCwd = current.cwd;
              updateDraftForKey(
                NEW_SESSION_DRAFT_KEY,
                (prev) => ({
                  ...prev,
                  cwd: effectiveCwd,
                  files: recomputeDraftFilesForWorkspace(prev.files, effectiveCwd),
                }),
                { immediate: true }
              );
              restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, {
                targetCwd: effectiveCwd,
              });
              proc = await backend.rpcStart({
                cwd: effectiveCwd,
                continueRecent: false,
                keepPrevious: true,
              });
            } else {
              throw spawnErr;
            }
          }

          if (myNav !== navSeq) {
            void backend.rpcStop(proc.runtimeId);
            if (oldIdleId !== null) void backend.rpcStop(oldIdleId);
            return;
          }
          if (oldIdleId !== null && oldIdleId !== proc.runtimeId) {
            void backend.rpcStop(oldIdleId);
          }

          if (typeof localStorage !== "undefined" && effectiveCwd) {
            localStorage.setItem("pi_desktop_last_cwd", effectiveCwd);
          }
          const trust = await backend.getTrustStatus(effectiveCwd);
          if (myNav !== navSeq) return;

          const hidden = loadHiddenWorkspaces();
          if (hidden.delete(effectiveCwd)) {
            saveHiddenWorkspaces(hidden);
          }

          set((s) => ({
            cwd: effectiveCwd,
            activeRuntimeId: proc.runtimeId,
            processInfo: proc,
            trustStatus: trust,
            knownWorkspaces: s.knownWorkspaces.includes(effectiveCwd)
              ? s.knownWorkspaces
              : [effectiveCwd, ...s.knownWorkspaces],
          }));
          if (effectiveCwd !== current.cwd) {
            await Promise.all([get().refreshSettings(), get().refreshKeybindings()]);
          }
          await get().syncSessionFromRpc(proc.runtimeId);
          await applyDraftModelAndThinking(
            proc.runtimeId,
            get().sessionDrafts[NEW_SESSION_DRAFT_KEY] ?? null,
            myNav
          );
          await get().refreshSessions();
          if (myNav === navSeq) {
            set({ connecting: false });
          }
          return;
        }

        const rid = current.activeRuntimeId!;
        // Switch UI immediately to blank New Session & its saved draft before RPC settles
        set((s) => ({
          loadingSession: null,
          connecting: false,
          connectionError: null,
          historyWindow: null,
          startupHistory: null,
          messages: [],
          sessionStats: null,
          sessionState: s.sessionState
            ? {
                ...s.sessionState,
                sessionId: "",
                sessionFile: undefined,
                sessionName: undefined,
                isStreaming: false,
                isCompacting: false,
                messageCount: 0,
              }
            : null,
          processInfo: s.processInfo ? { ...s.processInfo, sessionPath: null } : null,
          streamingAssistant: null,
          activeTools: {},
          liveBash: null,
          steeringQueue: [],
          followUpQueue: [],
          retryNotice: null,
          compactionReason: null,
          treeData: null,
          forkCandidates: [],
        }));
        restoreComposerFromDraft(NEW_SESSION_DRAFT_KEY, { targetCwd });

        const res = await get().sendRpc<{ cancelled: boolean }>(
          { type: "new_session" },
          45000,
          rid
        );
        if (myNav !== navSeq) return;
        if (res?.cancelled) {
          await get().syncSessionFromRpc(rid, { expectedNav: myNav, skipStaticCatalog: true });
          if (myNav === navSeq) {
            restoreComposerFromDraft(getActiveDraftKey(), { targetCwd: get().cwd });
          }
          pushToast(tr("toast.cancelledByExtension"), "info");
          return;
        }
        await get().syncSessionFromRpc(rid, {
          expectedNav: myNav,
          skipStaticCatalog: true,
        });
        if (myNav !== navSeq) return;
        await applyDraftModelAndThinking(
          rid,
          get().sessionDrafts[NEW_SESSION_DRAFT_KEY] ?? null,
          myNav
        );
        void get().refreshSessions();
      } catch (err) {
        if (myNav === navSeq) {
          set({ connecting: false, loadingSession: null });
        }
        pushToast(
          `Failed starting new session: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    openSession: async (session: SessionSummary) => {
      const current = get();
      if (
        current.loadingSession &&
        matchesSessionIdentity(
          {
            sessionId: current.loadingSession.id,
            sessionFile: current.loadingSession.path,
            processSessionPath: current.loadingSession.path,
          },
          session
        )
      ) {
        return;
      }
      if (
        !current.loadingSession &&
        current.activeRuntimeId !== null &&
        current.processInfo?.running &&
        matchesSessionIdentity(
          {
            sessionId: current.sessionState?.sessionId,
            sessionFile: current.sessionState?.sessionFile,
            processSessionPath: current.processInfo.sessionPath,
          },
          session
        )
      ) {
        return;
      }

      // Always snapshot outgoing session's draft (including unsaved New Session draft!) before switching
      saveActiveDraft({ immediate: true });

      const targetKey = getSessionDraftKeyForSummary(session);
      const myNav = ++navSeq;
      const busy = isForegroundBusy();

      // Case A: Target session is already alive in backgroundSessions -> focus it instantaneously
      const bg = findBackgroundBySession(session);
      if (bg) {
        cancelRetireTimer(bg.runtimeId);
        try {
          const oldIdleId = busy ? null : current.activeRuntimeId;
          if (busy) {
            parkForegroundToBackground();
          }

          const focused = await backend.rpcFocus(bg.runtimeId);
          if (myNav !== navSeq) return;

          const latestBg = get().backgroundSessions[bg.runtimeId] ?? bg;
          if (typeof localStorage !== "undefined" && latestBg.cwd) {
            localStorage.setItem("pi_desktop_last_cwd", latestBg.cwd);
          }
          savePersistedLastSession({
            mode: "session",
            path: session.path,
            id: session.id,
            cwd: latestBg.cwd || session.cwd,
          });

          set((s) => {
            const nextBg = { ...s.backgroundSessions };
            delete nextBg[bg.runtimeId];
            return {
              connecting: false,
              loadingSession: null,
              connectionError: null,
              activeRuntimeId: bg.runtimeId,
              processInfo: focused,
              cwd: latestBg.cwd,
              trustStatus: latestBg.trustStatus,
              sessionState: latestBg.sessionState,
              sessionStats: latestBg.sessionStats,
              historyWindow: latestBg.historyWindow ?? null,
              startupHistory: null,
              messages: latestBg.messages,
              streamingAssistant: latestBg.streamingAssistant,
              activeTools: latestBg.activeTools,
              liveBash: latestBg.liveBash,
              steeringQueue: latestBg.steeringQueue,
              followUpQueue: latestBg.followUpQueue,
              retryNotice: latestBg.retryNotice,
              compactionReason: latestBg.compactionReason,
              availableModels: latestBg.availableModels,
              availableThinkingLevels: latestBg.availableThinkingLevels,
              dynamicCommands: latestBg.dynamicCommands,
              extensionStatuses: latestBg.extensionStatuses,
              extensionWidgets: latestBg.extensionWidgets,
              forkCandidates: [],
              treeData: null,
              backgroundSessions: nextBg,
            };
          });

          const targetDraft = restoreComposerFromDraft(targetKey, {
            targetCwd: latestBg.cwd,
            fallbackComposer: {
              text: latestBg.composerText,
              attachments: latestBg.composerAttachments,
              files: latestBg.composerFiles ?? [],
            },
          });

          if (oldIdleId !== null && oldIdleId !== bg.runtimeId) {
            void backend.rpcStop(oldIdleId);
          }

          await get().refreshSettings();
          if (!isForegroundBusy()) {
            await get().syncSessionFromRpc(bg.runtimeId, {
              expectedNav: myNav,
              skipStaticCatalog: true,
            });
            await applyDraftModelAndThinking(bg.runtimeId, targetDraft, myNav);
          }
          void get().refreshSessions();
          return;
        } catch {
          // Runtime settled/exited right before focus -> remove stale snapshot & open from disk
          set((s) => {
            if (!s.backgroundSessions[bg.runtimeId]) return {};
            const nextBg = { ...s.backgroundSessions };
            delete nextBg[bg.runtimeId];
            return { backgroundSessions: nextBg };
          });
        }
      }

      // Case B: Target session is not currently running in background
      try {
        const latest = get();
        const stillBusy = isForegroundBusy();
        const targetCwd = session.cwd || latest.cwd;

        // Fast path: idle foreground in the same cwd -> switch UI immediately (0ms) and load in background
        if (
          !stillBusy &&
          latest.activeRuntimeId !== null &&
          latest.processInfo?.running &&
          (!session.cwd || session.cwd === latest.cwd)
        ) {
          const rid = latest.activeRuntimeId;
          savePersistedLastSession({
            mode: "session",
            path: session.path,
            id: session.id,
            cwd: targetCwd,
          });
          set({
            loadingSession: session,
            connecting: false,
            connectionError: null,
            cwd: targetCwd,
            historyWindow: null,
            startupHistory: null,
            messages: [],
            sessionStats: null,
            streamingAssistant: null,
            activeTools: {},
            liveBash: null,
            steeringQueue: [],
            followUpQueue: [],
            retryNotice: null,
            compactionReason: null,
            treeData: null,
            forkCandidates: [],
          });
          const targetDraft = restoreComposerFromDraft(targetKey, {
            targetCwd,
          });

          const res = await get().sendRpc<{ cancelled: boolean }>(
            {
              type: "switch_session",
              sessionPath: session.path,
            },
            45000,
            rid
          );
          if (myNav !== navSeq) return;
          if (res?.cancelled) {
            set({ loadingSession: null });
            await get().syncSessionFromRpc(rid, {
              expectedNav: myNav,
              skipStaticCatalog: true,
            });
            if (myNav === navSeq) {
              restoreComposerFromDraft(getActiveDraftKey(), { targetCwd: get().cwd });
            }
            pushToast(tr("toast.cancelledByExtension"), "info");
            return;
          }
          await get().syncSessionFromRpc(rid, {
            expectedNav: myNav,
            skipStaticCatalog: true,
          });
          if (myNav !== navSeq) return;
          set({ loadingSession: null });
          await applyDraftModelAndThinking(rid, targetDraft, myNav);
          void get().refreshSessions();
          return;
        }

        const oldIdleId = stillBusy ? null : latest.activeRuntimeId;
        if (stillBusy) {
          parkForegroundToBackground();
        } else {
          set((s) => ({
            activeRuntimeId: null,
            processInfo: null,
            sessionState: null,
            sessionStats: null,
            messages: [],
            streamingAssistant: null,
            activeTools: {},
            liveBash: null,
            steeringQueue: [],
            followUpQueue: [],
            retryNotice: null,
            compactionReason: null,
            extensionStatuses: {},
            extensionWidgets: {},
            treeData: null,
            forkCandidates: [],
            extensionDialogs:
              oldIdleId !== null
                ? s.extensionDialogs.filter((d) => d.runtimeId !== oldIdleId)
                : s.extensionDialogs,
          }));
        }

        // Optimistically switch UI to target session immediately (0ms) with loading state
        set({
          loadingSession: session,
          connecting: true,
          connectionError: null,
          cwd: targetCwd,
        });
        const targetDraft = restoreComposerFromDraft(targetKey, { targetCwd });
        if (typeof localStorage !== "undefined" && targetCwd) {
          localStorage.setItem("pi_desktop_last_cwd", targetCwd);
        }
        savePersistedLastSession({
          mode: "session",
          path: session.path,
          id: session.id,
          cwd: targetCwd,
        });

        const proc = await backend.rpcStart({
          cwd: targetCwd,
          sessionPath: session.path,
          keepPrevious: true,
        });
        if (myNav !== navSeq) {
          void backend.rpcStop(proc.runtimeId);
          if (oldIdleId !== null) void backend.rpcStop(oldIdleId);
          return;
        }
        if (oldIdleId !== null && oldIdleId !== proc.runtimeId) {
          void backend.rpcStop(oldIdleId);
        }

        const trust = await backend.getTrustStatus(targetCwd);
        if (myNav !== navSeq) return;

        const hidden = loadHiddenWorkspaces();
        if (hidden.delete(targetCwd)) {
          saveHiddenWorkspaces(hidden);
        }

        set((s) => ({
          cwd: targetCwd,
          activeRuntimeId: proc.runtimeId,
          processInfo: proc,
          trustStatus: trust,
          knownWorkspaces: s.knownWorkspaces.includes(targetCwd)
            ? s.knownWorkspaces
            : [targetCwd, ...s.knownWorkspaces],
        }));
        await Promise.all([
          get().refreshSettings(),
          get().refreshKeybindings(),
          get().syncSessionFromRpc(proc.runtimeId, { expectedNav: myNav }),
        ]);
        if (myNav !== navSeq) return;
        set({ connecting: false, loadingSession: null });
        await applyDraftModelAndThinking(proc.runtimeId, targetDraft, myNav);
        void get().refreshSessions();
      } catch (err) {
        if (myNav === navSeq) {
          set({ connecting: false, loadingSession: null });
        }
        pushToast(
          `Failed opening session: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    deleteSession: async (sessionPath: string) => {
      try {
        const bg = findBackgroundByPath(sessionPath);
        if (bg) {
          cancelRetireTimer(bg.runtimeId);
          set((s) => {
            const nextBg = { ...s.backgroundSessions };
            delete nextBg[bg.runtimeId];
            return { backgroundSessions: nextBg };
          });
          await backend.rpcStop(bg.runtimeId);
        }

        const isCurrent =
          get().loadingSession?.path === sessionPath ||
          get().sessionState?.sessionFile === sessionPath ||
          get().processInfo?.sessionPath === sessionPath;

        if (isCurrent) {
          const oldId = get().activeRuntimeId;
          set({
            loadingSession: null,
            activeRuntimeId: null,
            processInfo: null,
            sessionState: null,
            historyWindow: null,
            startupHistory: null,
            messages: [],
            streamingAssistant: null,
            activeTools: {},
            liveBash: null,
            retryNotice: null,
            compactionReason: null,
            composerText: "",
            composerAttachments: [],
            composerFiles: [],
            composerHistory: emptyComposerHistory(),
          });
          if (oldId !== null) {
            await backend.rpcStop(oldId);
          }
        }

        await backend.deleteSession(sessionPath);
        deleteDraftForKey(getSessionDraftKeyForPath(sessionPath), true);
        const persistedLast = loadPersistedLastSession();
        if (persistedLast?.mode === "session" && persistedLast.path === sessionPath) {
          savePersistedLastSession(null);
        }
        await get().refreshSessions();
        if (isCurrent) {
          await get().startNewSession();
        }
        pushToast(tr("toast.sessionTrashed"), "info");
      } catch (err) {
        pushToast(
          `Delete failed: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    deleteSessions: async (sessionPaths: string[], workspaceLabel?: string) => {
      const uniquePaths = Array.from(new Set(sessionPaths.filter(Boolean)));
      if (uniquePaths.length === 0) return;
      const targetSet = new Set(uniquePaths);

      try {
        const bgIdsToStop: number[] = [];
        const nextBg = { ...get().backgroundSessions };
        let bgChanged = false;
        for (const [key, bg] of Object.entries(nextBg)) {
          const bgPath = bg.sessionState?.sessionFile ?? bg.processInfo.sessionPath;
          if (bgPath && targetSet.has(bgPath)) {
            cancelRetireTimer(bg.runtimeId);
            delete nextBg[Number(key)];
            bgIdsToStop.push(bg.runtimeId);
            bgChanged = true;
          }
        }
        if (bgChanged) {
          set({ backgroundSessions: nextBg });
          await Promise.allSettled(bgIdsToStop.map((id) => backend.rpcStop(id)));
        }

        const currentLoadingPath = get().loadingSession?.path;
        const currentSessionFile = get().sessionState?.sessionFile;
        const currentProcessPath = get().processInfo?.sessionPath;
        const isCurrent =
          (!!currentLoadingPath && targetSet.has(currentLoadingPath)) ||
          (!!currentSessionFile && targetSet.has(currentSessionFile)) ||
          (!!currentProcessPath && targetSet.has(currentProcessPath));

        if (isCurrent) {
          const oldId = get().activeRuntimeId;
          set({
            loadingSession: null,
            activeRuntimeId: null,
            processInfo: null,
            sessionState: null,
            historyWindow: null,
            startupHistory: null,
            messages: [],
            streamingAssistant: null,
            activeTools: {},
            liveBash: null,
            retryNotice: null,
            compactionReason: null,
            composerText: "",
            composerAttachments: [],
            composerFiles: [],
            composerHistory: emptyComposerHistory(),
          });
          if (oldId !== null) {
            await backend.rpcStop(oldId);
          }
        }

        let deletedCount = 0;
        let failedCount = 0;
        let lastError: unknown = null;

        for (const path of uniquePaths) {
          try {
            await backend.deleteSession(path);
            deleteDraftForKey(getSessionDraftKeyForPath(path), true);
            deletedCount += 1;
          } catch (err) {
            failedCount += 1;
            lastError = err;
          }
        }

        const persistedLast = loadPersistedLastSession();
        if (persistedLast?.mode === "session" && targetSet.has(persistedLast.path)) {
          savePersistedLastSession(null);
        }

        await get().refreshSessions();
        if (isCurrent) {
          await get().startNewSession();
        }

        if (deletedCount > 0 && failedCount === 0) {
          if (workspaceLabel) {
            pushToast(
              tr("toast.workspaceArchived", {
                workspace: workspaceLabel,
                count: deletedCount,
              }),
              "info"
            );
          } else {
            pushToast(tr("toast.sessionTrashed"), "info");
          }
        } else if (deletedCount > 0 && failedCount > 0) {
          pushToast(
            tr("toast.workspaceArchivePartial", {
              deleted: deletedCount,
              failed: failedCount,
            }),
            "error"
          );
        } else {
          pushToast(
            `Delete failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
            "error"
          );
        }
      } catch (err) {
        pushToast(
          `Delete failed: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    renameSession: async (sessionPath: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) return;
      try {
        const bg = findBackgroundByPath(sessionPath);
        if (get().sessionState?.sessionFile === sessionPath) {
          await get().sendRpc({ type: "set_session_name", name: trimmed });
        } else if (bg) {
          await get().sendRpc(
            { type: "set_session_name", name: trimmed },
            45000,
            bg.runtimeId
          );
        } else {
          await backend.renameSessionOnDisk(sessionPath, trimmed);
        }
        await get().refreshSessions();
        pushToast(tr("toast.sessionRenamed", { name: trimmed }), "success");
      } catch (err) {
        pushToast(
          `Rename failed: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    importSessionFile: async (sourcePath: string) => {
      try {
        const imported = await backend.importSession(sourcePath);
        await get().refreshSessions();
        await get().openSession(imported);
        pushToast(tr("toast.sessionImported"), "success");
      } catch (err) {
        pushToast(
          `Import failed: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    reloadRuntime: async (options?: { silentToast?: boolean }) => {
      const myNav = ++navSeq;
      const { cwd, sessionState, activeRuntimeId } = get();
      const oldId = activeRuntimeId;
      set({ connecting: true, connectionError: null });
      try {
        const proc = await backend.rpcStart({
          cwd,
          sessionPath: sessionState?.sessionFile ?? null,
          keepPrevious: true,
        });
        if (myNav !== navSeq) {
          void backend.rpcStop(proc.runtimeId);
          return;
        }
        if (oldId !== null && oldId !== proc.runtimeId) {
          void backend.rpcStop(oldId);
        }
        const trust = await backend.getTrustStatus(cwd);
        if (myNav !== navSeq) return;
        set({
          activeRuntimeId: proc.runtimeId,
          processInfo: proc,
          trustStatus: trust,
          connecting: false,
          piUpgradeNeedsReload: false,
        });
        await Promise.all([
          get().refreshSettings(),
          get().refreshKeybindings({ forceWarn: true }),
        ]);
        await get().syncSessionFromRpc(proc.runtimeId);
        await applyDraftModelAndThinking(
          proc.runtimeId,
          get().sessionDrafts[getActiveDraftKey()] ?? null,
          myNav
        );
        await get().refreshProviders(true);
        if (!options?.silentToast) {
          pushToast(tr("toast.runtimeReloaded"), "success");
        }
      } catch (err) {
        if (myNav === navSeq) {
          set({ connecting: false });
        }
        pushToast(
          `Reload failed: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    setComposerText: (text, options) => {
      let changed = false;
      set((s) => {
        if (text === s.composerText) return {};
        changed = true;
        if (options?.recordHistory === false) {
          return { composerText: text };
        }
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: options?.prevCursor ?? s.composerText.length,
          },
          {
            text,
            attachments: s.composerAttachments,
            files: s.composerFiles,
          },
          { coalesce: options?.coalesce }
        );
        return {
          composerText: text,
          composerHistory: nextHistory,
        };
      });
      if (changed) {
        saveActiveDraft();
      }
    },

    addComposerAttachments: (items) => {
      let changed = false;
      set((s) => {
        if (items.length === 0) return {};
        const existingPaths = new Set(
          s.composerAttachments
            .map((a) => a.path)
            .filter((p): p is string => Boolean(p))
        );
        const toAdd = items.filter((item) => {
          if (!item.path) return true;
          if (existingPaths.has(item.path)) return false;
          existingPaths.add(item.path);
          return true;
        });
        if (toAdd.length === 0) return {};
        changed = true;
        const nextAttachments = [...s.composerAttachments, ...toAdd];
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: s.composerText.length,
          },
          {
            text: s.composerText,
            attachments: nextAttachments,
            files: s.composerFiles,
          },
          { coalesce: false }
        );
        return {
          composerAttachments: nextAttachments,
          composerHistory: nextHistory,
        };
      });
      if (changed) {
        saveActiveDraft({ immediate: true });
      }
    },

    removeComposerAttachment: (id) => {
      let changed = false;
      set((s) => {
        const nextAttachments = s.composerAttachments.filter((a) => a.id !== id);
        if (nextAttachments.length === s.composerAttachments.length) return {};
        changed = true;
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: s.composerText.length,
          },
          {
            text: s.composerText,
            attachments: nextAttachments,
            files: s.composerFiles,
          },
          { coalesce: false }
        );
        return {
          composerAttachments: nextAttachments,
          composerHistory: nextHistory,
        };
      });
      if (changed) {
        saveActiveDraft({ immediate: true });
      }
    },

    addComposerFiles: (items) => {
      let changed = false;
      set((s) => {
        if (items.length === 0) return {};
        const seen = new Set(s.composerFiles.map((f) => f.path));
        const toAdd = items.filter((f) => {
          if (seen.has(f.path)) return false;
          seen.add(f.path);
          return true;
        });
        if (toAdd.length === 0) return {};
        changed = true;
        const nextFiles = [...s.composerFiles, ...toAdd];
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: s.composerText.length,
          },
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: nextFiles,
          },
          { coalesce: false }
        );
        return {
          composerFiles: nextFiles,
          composerHistory: nextHistory,
        };
      });
      if (changed) {
        saveActiveDraft({ immediate: true });
      }
    },

    removeComposerFile: (id) => {
      let changed = false;
      set((s) => {
        const nextFiles = s.composerFiles.filter((f) => f.id !== id);
        if (nextFiles.length === s.composerFiles.length) return {};
        changed = true;
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: s.composerText.length,
          },
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: nextFiles,
          },
          { coalesce: false }
        );
        return {
          composerFiles: nextFiles,
          composerHistory: nextHistory,
        };
      });
      if (changed) {
        saveActiveDraft({ immediate: true });
      }
    },

    removeLastComposerBlock: () => {
      const s = get();
      if (s.composerFiles.length > 0) {
        const nextFiles = s.composerFiles.slice(0, -1);
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: 0,
          },
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: nextFiles,
          },
          { coalesce: false }
        );
        set({ composerFiles: nextFiles, composerHistory: nextHistory });
        saveActiveDraft({ immediate: true });
        return true;
      }
      if (s.composerAttachments.length > 0) {
        const nextAttachments = s.composerAttachments.slice(0, -1);
        const nextHistory = pushComposerUndo(
          s.composerHistory,
          {
            text: s.composerText,
            attachments: s.composerAttachments,
            files: s.composerFiles,
            cursor: 0,
          },
          {
            text: s.composerText,
            attachments: nextAttachments,
            files: s.composerFiles,
          },
          { coalesce: false }
        );
        set({ composerAttachments: nextAttachments, composerHistory: nextHistory });
        saveActiveDraft({ immediate: true });
        return true;
      }
      return false;
    },

    undoComposer: (currentCursor) => {
      const s = get();
      const { history, restored } = stepComposerUndo(s.composerHistory, {
        text: s.composerText,
        attachments: s.composerAttachments,
        files: s.composerFiles,
        cursor: currentCursor ?? s.composerText.length,
      });
      if (!restored) return null;
      set({
        composerText: restored.text,
        composerAttachments: restored.attachments,
        composerFiles: restored.files,
        composerHistory: history,
      });
      saveActiveDraft();
      return Math.min(restored.cursor, restored.text.length);
    },

    redoComposer: (currentCursor) => {
      const s = get();
      const { history, restored } = stepComposerRedo(s.composerHistory, {
        text: s.composerText,
        attachments: s.composerAttachments,
        files: s.composerFiles,
        cursor: currentCursor ?? s.composerText.length,
      });
      if (!restored) return null;
      set({
        composerText: restored.text,
        composerAttachments: restored.attachments,
        composerFiles: restored.files,
        composerHistory: history,
      });
      saveActiveDraft();
      return Math.min(restored.cursor, restored.text.length);
    },

    clearComposerUndoHistory: () =>
      set({ composerHistory: emptyComposerHistory() }),

    submitInput: async (overrideText?: string, mode: "default" | "followUp" = "default") => {
      const state = get();
      // Never submit a prompt into the previous session while an optimistic session switch is in flight
      if (state.loadingSession || !state.initialized || (state.startupFailed && state.activeRuntimeId === null)) return;
      const isDirectOverride = overrideText !== undefined;
      const raw = overrideText ?? state.composerText;
      const text = raw.trim();
      const attachments = isDirectOverride ? [] : state.composerAttachments;
      const files = isDirectOverride ? [] : state.composerFiles;

      if (!text && attachments.length === 0 && files.length === 0) return;

      const fileLine =
        files.length > 0
          ? files
              .map((f) => formatPiFileMention(f.displayPath, { isDir: f.isDir }))
              .join(" ")
          : "";
      const composedMessage = fileLine
        ? text
          ? `${fileLine}\n\n${text}`
          : fileLine
        : text;

      // Record prompt history
      if (composedMessage) {
        set((s) => ({
          promptHistory: [
            composedMessage,
            ...s.promptHistory.filter((h) => h !== composedMessage).slice(0, 99),
          ],
        }));
      }

      // 1. Direct bash execution (!cmd / !!cmd) matching Pi CLI
      if (text.startsWith("!") && files.length === 0) {
        const excludeFromContext = text.startsWith("!!");
        const command = (excludeFromContext ? text.slice(2) : text.slice(1)).trim();
        if (command) {
          const outgoingKey = getActiveDraftKey();
          if (!isDirectOverride) {
            deleteDraftForKey(outgoingKey, true);
          }
          set((s) => ({
            composerText: "",
            composerAttachments: [],
            composerFiles: [],
            composerHistory: emptyComposerHistory(),
            scrollToBottomNonce: s.scrollToBottomNonce + 1,
          }));
          await get().runBash(command, excludeFromContext);
          return;
        }
      }

      // 2. Built-in Pi CLI Slash Commands (exact 24-command parity)
      if (text.startsWith("/") && files.length === 0 && mode === "default") {
        const spaceIdx = text.indexOf(" ");
        const cmdName = (spaceIdx === -1 ? text.slice(1) : text.slice(1, spaceIdx)).toLowerCase();
        const arg = spaceIdx === -1 ? "" : text.slice(spaceIdx + 1).trim();

        const clearComposer = () => {
          set({
            composerText: "",
            composerAttachments: [],
            composerFiles: [],
            composerHistory: emptyComposerHistory(),
          });
          saveActiveDraft({ immediate: true });
        };

        switch (cmdName) {
          case "settings":
            clearComposer();
            set({ activeModal: { type: "settings" } });
            return;
          case "scoped-models":
            clearComposer();
            set({ activeModal: { type: "scoped-models" } });
            return;
          case "model": {
            clearComposer();
            if (arg) {
              const found = resolveModelFromQuery(state.availableModels, arg);
              if (found) {
                await get().selectModel(found.provider, found.id);
              } else {
                pushToast(tr("toast.modelNotFound", { model: arg }), "error");
              }
            } else {
              window.dispatchEvent(new CustomEvent("pi-desktop:open-model-picker"));
            }
            return;
          }
          case "thinking": {
            clearComposer();
            if (arg) {
              const target = arg.toLowerCase() as ThinkingLevel;
              if (state.availableThinkingLevels.includes(target)) {
                await get().selectThinkingLevel(target);
              } else {
                pushToast(
                  tr("toast.thinkingUnsupported", {
                    level: arg,
                    levels: state.availableThinkingLevels.join(", "),
                  }),
                  "warning"
                );
              }
            } else {
              await get().cycleThinkingLevel();
            }
            return;
          }
          case "login":
            clearComposer();
            set({ activeModal: { type: "auth", mode: "login", initialProvider: arg || undefined } });
            return;
          case "logout":
            clearComposer();
            set({ activeModal: { type: "auth", mode: "logout" } });
            return;
          case "new":
            clearComposer();
            await get().startNewSession();
            return;
          case "resume":
            clearComposer();
            set({ activeModal: { type: "resume" } });
            return;
          case "name":
            clearComposer();
            if (arg) {
              try {
                await get().sendRpc({ type: "set_session_name", name: arg });
                await get().syncSessionFromRpc();
                await get().refreshSessions();
                pushToast(tr("toast.sessionRenamed", { name: arg }), "success");
              } catch (err) {
                pushToast(err instanceof Error ? err.message : String(err), "error");
              }
            } else {
              const current = get().sessionState?.sessionName;
              pushToast(
                current ? tr("toast.sessionCurrentName", { name: current }) : tr("toast.sessionNoName"),
                "info"
              );
            }
            return;
          case "session":
            clearComposer();
            await get().syncSessionFromRpc();
            set({ activeModal: { type: "session" } });
            return;
          case "tree":
            clearComposer();
            await get().loadTree();
            set({ activeModal: { type: "tree" } });
            return;
          case "fork":
            clearComposer();
            await get().loadForkCandidates();
            set({ activeModal: { type: "fork" } });
            return;
          case "clone":
            clearComposer();
            await get().cloneSession();
            return;
          case "compact":
            clearComposer();
            await get().runCompaction(arg || undefined);
            return;
          case "import":
            clearComposer();
            if (arg) {
              await get().importSessionFile(arg);
            } else {
              const picked = await backend.pickJsonlFile();
              if (picked) await get().importSessionFile(picked);
            }
            return;
          case "copy":
            clearComposer();
            await get().copyLastAssistant();
            return;
          case "export":
            clearComposer();
            await get().exportSession(arg || undefined);
            return;
          case "share":
            clearComposer();
            await get().shareSession();
            return;
          case "bug":
            clearComposer();
            set({ activeModal: { type: "bug", initialDescription: arg || undefined } });
            return;
          case "trust":
            clearComposer();
            set({ activeModal: { type: "trust" } });
            return;
          case "reload":
            clearComposer();
            await get().reloadRuntime();
            return;
          case "hotkeys":
            clearComposer();
            set({ activeModal: { type: "hotkeys" } });
            return;
          case "changelog":
            clearComposer();
            set({ activeModal: { type: "changelog" } });
            return;
          case "debug":
            clearComposer();
            await get().writeDebugSnapshot();
            return;
          case "quit":
            clearComposer();
            get().requestAppExit();
            return;
          case "extensions":
          case "ext": {
            clearComposer();
            const sub = arg.toLowerCase();
            const tab: ExtensionsTab | undefined =
              sub === "mcp"
                ? "mcp"
                : sub === "skills" || sub === "skill"
                ? "skills"
                : sub === "packages" || sub === "pkg" || sub === "package"
                ? "packages"
                : sub === "prompts" || sub === "prompt"
                ? "prompts"
                : sub === "desktop" || sub === "sdk"
                ? "desktop"
                : undefined;
            set({ activeModal: { type: "extensions", tab } });
            return;
          }
          default: {
            // Check Pi Desktop SDK custom slash commands before forwarding to Pi RPC
            const handledByDesktopSdk = await tryRunDesktopSlashCommand(cmdName, arg);
            if (handledByDesktopSdk) {
              clearComposer();
              return;
            }
            // Not a built-in or desktop-SDK command -> forward through RPC prompt (handles Pi CLI extension commands like /mcp, /llama, skills /skill:*, prompt templates!)
            break;
          }
        }
      }

      // 3. Send prompt / steer / follow_up via Pi RPC
      const images: ImageContent[] | undefined =
        attachments.length > 0
          ? attachments.map((a) => ({
              type: "image",
              data: a.data,
              mimeType: a.mimeType,
            }))
          : undefined;

      const outgoingDraftKey = getActiveDraftKey();
      const prevDraftBeforeSend = !isDirectOverride
        ? get().sessionDrafts[outgoingDraftKey] ?? null
        : null;

      if (!isDirectOverride) {
        deleteDraftForKey(outgoingDraftKey, true);
      }

      set((s) =>
        isDirectOverride
          ? { scrollToBottomNonce: s.scrollToBottomNonce + 1 }
          : {
              composerText: "",
              composerAttachments: [],
              composerFiles: [],
              composerHistory: emptyComposerHistory(),
              scrollToBottomNonce: s.scrollToBottomNonce + 1,
            }
      );

      const rid = get().activeRuntimeId;
      try {
        const isStreaming = Boolean(
          get().sessionState?.isStreaming ||
            get().streamingAssistant ||
            Object.keys(get().activeTools).length > 0
        );
        if (mode === "followUp") {
          await get().sendRpc(
            {
              type: "follow_up",
              message: composedMessage,
              images,
            },
            45000,
            rid
          );
        } else if (isStreaming) {
          await get().sendRpc(
            {
              type: "prompt",
              message: composedMessage,
              images,
              streamingBehavior: "steer",
            },
            45000,
            rid
          );
        } else {
          const res = await get().sendRpc<{ disposition: string }>(
            {
              type: "prompt",
              message: composedMessage,
              images,
            },
            45000,
            rid
          );
          if (res?.disposition === "handled") {
            await get().syncSessionFromRpc(rid);
          }
        }
      } catch (err) {
        // Restore editor & draft on preflight error only if still on the same runtime
        if (!isDirectOverride && get().activeRuntimeId === rid) {
          set({
            composerText: raw,
            composerAttachments: attachments,
            composerFiles: files,
          });
          saveActiveDraft({
            immediate: true,
            overrideKey: outgoingDraftKey,
            cwdOverride: prevDraftBeforeSend?.cwd,
            modelOverride: prevDraftBeforeSend?.model,
            thinkingOverride: prevDraftBeforeSend?.thinkingLevel,
          });
        }
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    runBash: async (command: string, excludeFromContext: boolean) => {
      if (get().liveBash?.running) {
        pushToast(tr("toast.bashBusy"), "warning");
        return;
      }
      const rid = get().activeRuntimeId;
      if (rid === null) {
        pushToast("Pi RPC process is not running", "error");
        return;
      }
      const id = `bash-${++reqSeq}`;
      set((s) => ({
        liveBash: {
          id,
          command,
          output: "",
          excludeFromContext,
          running: true,
        },
        scrollToBottomNonce: s.scrollToBottomNonce + 1,
      }));
      try {
        const result = await get().sendRpc<BashResult>(
          {
            id,
            type: "bash",
            command,
            excludeFromContext,
          },
          600_000,
          rid
        );
        const msg: BashExecutionMessage = {
          role: "bashExecution",
          command,
          output: result.output,
          exitCode: result.exitCode,
          cancelled: result.cancelled,
          truncated: result.truncated,
          fullOutputPath: result.fullOutputPath,
          fullOutputError: result.fullOutputError,
          excludeFromContext,
          timestamp: Date.now(),
        };
        let bgNowIdle = false;
        set((s) => {
          if (s.activeRuntimeId === rid) {
            return {
              liveBash: null,
              messages: [...s.messages, msg],
            };
          }
          const bg = s.backgroundSessions[rid];
          if (bg) {
            const updated: BackgroundSessionRuntime = {
              ...bg,
              liveBash: null,
              messages: [...bg.messages, msg],
            };
            bgNowIdle = !isSessionRuntimeBusy(updated);
            return {
              backgroundSessions: {
                ...s.backgroundSessions,
                [rid]: updated,
              },
            };
          }
          return {};
        });
        void get().refreshSessions();
        if (bgNowIdle) {
          scheduleBackgroundRetire(rid);
        }
      } catch (err) {
        let bgNowIdle = false;
        set((s) => {
          if (s.activeRuntimeId === rid) {
            return { liveBash: null };
          }
          const bg = s.backgroundSessions[rid];
          if (bg) {
            const updated: BackgroundSessionRuntime = {
              ...bg,
              liveBash: null,
            };
            bgNowIdle = !isSessionRuntimeBusy(updated);
            return {
              backgroundSessions: {
                ...s.backgroundSessions,
                [rid]: updated,
              },
            };
          }
          return {};
        });
        if (bgNowIdle) {
          scheduleBackgroundRetire(rid);
        }
        pushToast(
          `Bash error: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },

    abortActive: async () => {
      const { liveBash, retryNotice, sessionState, sendRpc } = get();
      try {
        if (liveBash?.running) {
          await sendRpc({ type: "abort_bash" });
          return;
        }
        if (retryNotice) {
          await sendRpc({ type: "abort_retry" });
          set({ retryNotice: null });
        }
        if (sessionState?.isStreaming) {
          // Pi RPC spec: clear_queue before abort so queued text returns to editor cleanly
          const cleared = await sendRpc<{ steering: string[]; followUp: string[] }>({
            type: "clear_queue",
          });
          const restored = [...(cleared?.steering ?? []), ...(cleared?.followUp ?? [])].join("\n");
          if (restored && !get().composerText.trim()) {
            get().setComposerText(restored, { coalesce: false });
          }
          await sendRpc({ type: "abort" });
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    dequeueToEditor: async () => {
      try {
        const cleared = await get().sendRpc<{ steering: string[]; followUp: string[] }>({
          type: "clear_queue",
        });
        const items = [...(cleared?.steering ?? []), ...(cleared?.followUp ?? [])];
        if (items.length > 0) {
          const existing = get().composerText;
          const combined = existing ? `${existing}\n${items.join("\n")}` : items.join("\n");
          get().setComposerText(combined, { coalesce: false });
          set({ steeringQueue: [], followUpQueue: [] });
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    abortRetry: async () => {
      try {
        await get().sendRpc({ type: "abort_retry" });
        set({ retryNotice: null });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    refreshAvailableModels: async (options?: {
      force?: boolean;
      silent?: boolean;
    }) => {
      const force = Boolean(options?.force);
      const silent = options?.silent ?? true;
      const rid = get().activeRuntimeId;
      if (rid === null || !get().processInfo?.running) return null;

      set({ modelsRefreshing: true });
      try {
        if (get().processInfo?.bridgeLoaded) {
          // Run Pi's native `modelRegistry.refresh({ allowNetwork: true, force })` in-place
          // inside the live RPC process (executes immediately even while streaming).
          await get()
            .sendRpc(
              {
                type: "prompt",
                message: `/pi-desktop:refresh-models ${JSON.stringify({ force })}`,
              },
              20_000,
              rid
            )
            .catch(() => {});
        } else if (force && isTauriRuntime()) {
          // Graceful pure-RPC fallback when the optional bridge extension is unavailable
          await get().upgradePiCli("models");
          set({ modelsRefreshing: false });
          return get().availableModels;
        }

        const [modelsRes, levelsRes, stateRes] = await Promise.all([
          get().sendRpc<{ models: PiModel[] }>(
            { type: "get_available_models" },
            15_000,
            rid
          ),
          get().sendRpc<{ levels: ThinkingLevel[] }>(
            { type: "get_available_thinking_levels" },
            15_000,
            rid
          ),
          get().sendRpc<RpcSessionState>({ type: "get_state" }, 15_000, rid),
        ]);

        const models = modelsRes?.models ?? [];
        const resolvedLevels = levelsRes?.levels?.length
          ? levelsRes.levels
          : (["off"] as ThinkingLevel[]);

        set((s) => {
          if (s.activeRuntimeId === rid) {
            return {
              availableModels: models,
              availableThinkingLevels: resolvedLevels,
              sessionState: stateRes ?? s.sessionState,
              modelsRefreshing: false,
            };
          }
          const bg = s.backgroundSessions[rid];
          if (bg) {
            return {
              modelsRefreshing: false,
              backgroundSessions: {
                ...s.backgroundSessions,
                [rid]: {
                  ...bg,
                  availableModels: models,
                  availableThinkingLevels: resolvedLevels,
                  sessionState: stateRes ?? bg.sessionState,
                },
              },
            };
          }
          return { modelsRefreshing: false };
        });

        if (!silent) {
          pushToast(tr("model.refreshed", { count: models.length }), "success");
        }
        return models;
      } catch (err) {
        set({ modelsRefreshing: false });
        if (!silent) {
          pushToast(
            tr("model.refreshFailed", {
              error: err instanceof Error ? err.message : String(err),
            }),
            "error"
          );
        }
        return null;
      }
    },

    selectModel: async (provider: string, modelId: string) => {
      try {
        const model = await get().sendRpc<PiModel>({
          type: "set_model",
          provider,
          modelId,
        });
        const [levelsRes, stateRes] = await Promise.all([
          get().sendRpc<{ levels: ThinkingLevel[] }>({
            type: "get_available_thinking_levels",
          }),
          get().sendRpc<RpcSessionState>({ type: "get_state" }),
        ]);
        const nextLevels = levelsRes?.levels?.length ? levelsRes.levels : (["off"] as ThinkingLevel[]);
        set({
          sessionState: { ...stateRes, model },
          availableThinkingLevels: nextLevels,
        });
        const activeKey = getActiveDraftKey();
        saveActiveDraft({
          immediate: true,
          overrideKey: activeKey,
          cwdOverride: activeKey === NEW_SESSION_DRAFT_KEY ? get().cwd || null : undefined,
          modelOverride: { provider: model.provider, id: model.id },
          thinkingOverride: stateRes.thinkingLevel ?? undefined,
        });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    cycleModel: async () => {
      try {
        const res = await get().sendRpc<{
          model: PiModel;
          thinkingLevel: ThinkingLevel;
          isScoped: boolean;
        } | null>({ type: "cycle_model" });
        if (!res) {
          pushToast(tr("toast.onlyOneModel"), "info");
          return;
        }
        const levelsRes = await get().sendRpc<{ levels: ThinkingLevel[] }>({
          type: "get_available_thinking_levels",
        });
        set((s) => ({
          sessionState: s.sessionState
            ? { ...s.sessionState, model: res.model, thinkingLevel: res.thinkingLevel }
            : s.sessionState,
          availableThinkingLevels: levelsRes?.levels?.length ? levelsRes.levels : ["off"],
        }));
        const activeKey = getActiveDraftKey();
        saveActiveDraft({
          immediate: true,
          overrideKey: activeKey,
          cwdOverride: activeKey === NEW_SESSION_DRAFT_KEY ? get().cwd || null : undefined,
          modelOverride: { provider: res.model.provider, id: res.model.id },
          thinkingOverride: res.thinkingLevel,
        });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    selectThinkingLevel: async (level: ThinkingLevel) => {
      try {
        await get().sendRpc({ type: "set_thinking_level", level });
        set((s) => ({
          sessionState: s.sessionState
            ? { ...s.sessionState, thinkingLevel: level }
            : s.sessionState,
        }));
        const activeKey = getActiveDraftKey();
        saveActiveDraft({
          immediate: true,
          overrideKey: activeKey,
          cwdOverride: activeKey === NEW_SESSION_DRAFT_KEY ? get().cwd || null : undefined,
          thinkingOverride: level,
        });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    cycleThinkingLevel: async () => {
      try {
        const res = await get().sendRpc<{ level: ThinkingLevel } | null>({
          type: "cycle_thinking_level",
        });
        if (!res) {
          pushToast(tr("toast.noReasoningModel"), "info");
          return;
        }
        set((s) => ({
          sessionState: s.sessionState
            ? { ...s.sessionState, thinkingLevel: res.level }
            : s.sessionState,
        }));
        const activeKey = getActiveDraftKey();
        saveActiveDraft({
          immediate: true,
          overrideKey: activeKey,
          cwdOverride: activeKey === NEW_SESSION_DRAFT_KEY ? get().cwd || null : undefined,
          thinkingOverride: res.level,
        });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    setSteeringMode: async (mode: QueueMode) => {
      try {
        await get().sendRpc({ type: "set_steering_mode", mode });
        set((s) => ({
          sessionState: s.sessionState ? { ...s.sessionState, steeringMode: mode } : s.sessionState,
        }));
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    setFollowUpMode: async (mode: QueueMode) => {
      try {
        await get().sendRpc({ type: "set_follow_up_mode", mode });
        set((s) => ({
          sessionState: s.sessionState ? { ...s.sessionState, followUpMode: mode } : s.sessionState,
        }));
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    setAutoCompaction: async (enabled: boolean) => {
      try {
        await get().sendRpc({ type: "set_auto_compaction", enabled });
        set((s) => ({
          sessionState: s.sessionState
            ? { ...s.sessionState, autoCompactionEnabled: enabled }
            : s.sessionState,
        }));
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    setAutoRetry: async (enabled: boolean) => {
      try {
        await get().sendRpc({ type: "set_auto_retry", enabled });
        set({ autoRetryEnabled: enabled });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    runCompaction: async (customInstructions?: string) => {
      try {
        const res = await get().sendRpc<CompactionResult>(
          { type: "compact", customInstructions },
          180_000
        );
        await get().syncSessionFromRpc();
        pushToast(
          tr("toast.compacted", { k: Math.round(res.tokensBefore / 1000) }),
          "success"
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    loadForkCandidates: async () => {
      try {
        const res = await get().sendRpc<{ messages: ForkMessageCandidate[] }>({
          type: "get_fork_messages",
        });
        set({ forkCandidates: res?.messages ?? [] });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    forkFromEntry: async (entryId: string) => {
      try {
        saveActiveDraft({ immediate: true });
        const res = await get().sendRpc<{ text: string; cancelled: boolean }>({
          type: "fork",
          entryId,
        });
        if (res?.cancelled) {
          pushToast(tr("toast.cancelledByExtension"), "info");
          return;
        }
        set({
          activeModal: null,
          composerText: res?.text ?? "",
          composerAttachments: [],
          composerFiles: [],
          composerHistory: emptyComposerHistory(),
        });
        await get().syncSessionFromRpc();
        if (res?.text) {
          saveActiveDraft({ immediate: true });
        }
        await get().refreshSessions();
        pushToast(tr("toast.forked"), "success");
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    cloneSession: async () => {
      try {
        saveActiveDraft({ immediate: true });
        const res = await get().sendRpc<{ cancelled: boolean }>({ type: "clone" });
        if (res?.cancelled) {
          pushToast(tr("toast.cancelledByExtension"), "info");
          return;
        }
        set({
          composerText: "",
          composerAttachments: [],
          composerFiles: [],
          composerHistory: emptyComposerHistory(),
        });
        await get().syncSessionFromRpc();
        await get().refreshSessions();
        pushToast(tr("toast.cloned"), "success");
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    loadTree: async () => {
      try {
        const res = await get().sendRpc<{
          tree: SessionTreeNode[];
          leafId: string | null;
        }>({ type: "get_tree" });
        set({ treeData: res });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    navigateTreeNode: async (targetId, opts) => {
      try {
        if (get().processInfo?.bridgeLoaded) {
          const payload = JSON.stringify({ targetId, ...opts });
          await get().sendRpc({
            type: "prompt",
            message: `/pi-desktop:navigate-tree ${payload}`,
          });
          await get().syncSessionFromRpc();
          await get().loadTree();
          set({ activeModal: null });
          pushToast(tr("toast.branchSwitched"), "success");
        } else {
          // Graceful pure-RPC fallback when bridge extension is disabled
          await get().forkFromEntry(targetId);
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    setTreeNodeLabel: async (targetId: string, label: string) => {
      try {
        if (!get().processInfo?.bridgeLoaded) {
          pushToast(tr("toast.bridgeRequired"), "warning");
          return;
        }
        const payload = JSON.stringify({ targetId, label });
        await get().sendRpc({
          type: "prompt",
          message: `/pi-desktop:set-label ${payload}`,
        });
        await get().loadTree();
        pushToast(
          label.trim() ? tr("toast.labelSaved", { label: label.trim() }) : tr("toast.labelCleared"),
          "success"
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    copyLastAssistant: async () => {
      try {
        const res = await get().sendRpc<{ text: string | null }>({
          type: "get_last_assistant_text",
        });
        if (res?.text) {
          await backend.copyText(res.text);
          pushToast(tr("toast.copiedLast"), "success");
        } else {
          // Fallback to local transcript search
          const last = [...get().messages]
            .reverse()
            .find((m): m is AssistantMessage => m.role === "assistant");
          const localText = last ? extractAssistantPlainText(last) : "";
          if (localText) {
            await backend.copyText(localText);
            pushToast(tr("toast.copiedLast"), "success");
          } else {
            pushToast(tr("toast.noAssistantCopy"), "info");
          }
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    exportSession: async (targetPath?: string) => {
      try {
        const state = get().sessionState;
        const base = state?.sessionName || state?.sessionId?.slice(0, 8) || "pi-session";

        let outPath = targetPath;
        if (!outPath) {
          const picked = await backend.pickExportPath(`${base}.html`, "html");
          if (!picked) return;
          outPath = picked;
        }

        if (outPath.toLowerCase().endsWith(".jsonl")) {
          if (!state?.sessionFile) {
            pushToast(tr("toast.sessionNotPersisted"), "warning");
            return;
          }
          const saved = await backend.exportSessionJsonl(state.sessionFile, outPath);
          pushToast(tr("toast.exportedJsonl", { path: saved }), "success");
        } else {
          const res = await get().sendRpc<{ path: string }>({
            type: "export_html",
            outputPath: outPath,
          });
          pushToast(tr("toast.exportedHtml", { path: res.path }), "success");
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    shareSession: async () => {
      try {
        const exported = await get().sendRpc<{ path: string }>({ type: "export_html" });
        const result = await backend.shareSessionHtml(
          exported.path,
          get().sessionState?.sessionName
        );
        if (result.url) {
          await backend.copyText(result.url);
          pushToast(tr("toast.viewerUrlCopied", { message: result.message }), "success");
        } else {
          pushToast(result.message, "info");
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    writeDebugSnapshot: async () => {
      try {
        const s = get();
        const snapshot = JSON.stringify(
          {
            timestamp: new Date().toISOString(),
            cwd: s.cwd,
            activeRuntimeId: s.activeRuntimeId,
            backgroundRuntimeIds: Object.keys(s.backgroundSessions).map(Number),
            installation: s.installation,
            sessionState: s.sessionState,
            sessionStats: s.sessionStats,
            messageCount: s.messages.length,
            recentRpcLogs: s.rawLogs.slice(-80),
          },
          null,
          2
        );
        const path = await backend.writeDebugLog(snapshot);
        pushToast(tr("toast.debugSaved", { path }), "success");
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    respondExtensionUI: async (response: RpcExtensionUIResponse) => {
      const targetDialog = get().extensionDialogs.find((d) => d.id === response.id);
      set((s) => ({
        extensionDialogs: s.extensionDialogs.filter((d) => d.id !== response.id),
      }));
      try {
        await backend.rpcSend(
          JSON.stringify(response),
          targetDialog?.runtimeId ?? get().activeRuntimeId
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    updateSettings: async (scope, patch) => {
      try {
        const bundle = await backend.saveSettings(scope, get().cwd || null, patch);

        const hideThinking = Boolean(
          bundle.project.hideThinkingBlock ?? bundle.user.hideThinkingBlock ?? false
        );
        const projectMd = bundle.project.markdown as { showLinkUrls?: boolean } | undefined;
        const userMd = bundle.user.markdown as { showLinkUrls?: boolean } | undefined;
        const showLinkUrls = Boolean(
          projectMd?.showLinkUrls ?? userMd?.showLinkUrls ?? false
        );

        set({
          settings: bundle,
          thinkingVisible: !hideThinking,
          showLinkUrls,
        });

        // Apply live RPC setters immediately for interactive parity
        if (patch.steeringMode === "all" || patch.steeringMode === "one-at-a-time") {
          await get().setSteeringMode(patch.steeringMode);
        }
        if (patch.followUpMode === "all" || patch.followUpMode === "one-at-a-time") {
          await get().setFollowUpMode(patch.followUpMode);
        }
        if (
          patch.compaction &&
          typeof patch.compaction === "object" &&
          "enabled" in patch.compaction
        ) {
          await get().setAutoCompaction(
            Boolean((patch.compaction as { enabled: boolean }).enabled)
          );
        }
        if (
          patch.retry &&
          typeof patch.retry === "object" &&
          "enabled" in patch.retry
        ) {
          await get().setAutoRetry(
            Boolean((patch.retry as { enabled: boolean }).enabled)
          );
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    updateProjectTrust: async (decision) => {
      try {
        const status = await backend.setProjectTrust(get().cwd, decision);
        set({ trustStatus: status });
        pushToast(
          decision === true
            ? tr("toast.trustAllowed")
            : decision === false
            ? tr("toast.trustDenied")
            : tr("toast.trustReset"),
          "info"
        );
        if (decision !== null) {
          await get().reloadRuntime();
        }
      } catch (err) {
        pushToast(err instanceof Error ? err.message : String(err), "error");
      }
    },

    clearRawLogs: async () => {
      set({ rawLogs: [] });
      if (isTauriRuntime()) {
        await backend.rpcClearRawLogs().catch(() => {});
      }
    },
  };
});
