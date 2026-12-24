import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  Check,
  MoreHorizontal,
  Plus,
  Search,
  X,
} from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import {
  groupSessionsByWorkspace,
  normalizeWorkspacePath,
  type WorkspaceSessionGroup,
} from "../lib/session-groups";
import { useImeCompositionGuard } from "../lib/ime";
import { isMacPlatform } from "../lib/platform";
import { shortenPath } from "../lib/relative-time";
import {
  isSessionRuntimeBusy,
  matchesSessionIdentity,
} from "../lib/session-runtime";
import {
  getSessionDraftKeyForSummary,
  hasDraftComposerContent,
  isUnsavedNewSession,
  NEW_SESSION_DRAFT_KEY,
} from "../lib/session-drafts";
import type { SessionSummary } from "../lib/tauri";
import { useI18n } from "../i18n";
import { OverlayScrollbarThumb, useOverlayScrollbar } from "./ui/OverlayScrollbar";
import { Collapsible } from "./ui/Collapsible";
import { Slot, useExtensionHostStore } from "../sdk";
import { SessionRunningIndicator } from "./sidebar/SessionRunningIndicator";
import { SessionSummaryCard } from "./sidebar/SessionSummaryCard";
import { ProviderQuotaFooter } from "./sidebar/ProviderQuotaFooter";
import { WorkspaceFolderIcon } from "./sidebar/WorkspaceFolderIcon";
import {
  SessionActionMenu,
  type ActionMenuState,
} from "./sidebar/SessionActionMenu";
import { ConfirmDialog } from "./Modals/ConfirmDialog";

interface HoverSummaryState {
  session: SessionSummary;
  left: number;
  top: number;
}

type PendingConfirmAction =
  | {
      kind: "session";
      session: SessionSummary;
      isRunning: boolean;
    }
  | {
      kind: "workspace";
      groupId: string;
      cwd: string;
      label: string;
      sessionPaths: string[];
      runningCount: number;
    };

const SIDEBAR_WIDTH_STORAGE_KEY = "pi_desktop_sidebar_width";
const COLLAPSED_WORKSPACES_STORAGE_KEY = "pi_desktop_collapsed_workspaces_v1";
const SIDEBAR_DEFAULT_WIDTH = 256;
const SIDEBAR_MIN_WIDTH = 210;
const SIDEBAR_MAX_WIDTH = 420;

function clampSidebarWidth(width: number): number {
  const viewportCap =
    typeof window !== "undefined" && window.innerWidth > 0
      ? Math.max(SIDEBAR_MIN_WIDTH, Math.floor(window.innerWidth * 0.45))
      : SIDEBAR_MAX_WIDTH;
  const maxW = Math.min(SIDEBAR_MAX_WIDTH, viewportCap);
  return Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxW, width)));
}

function loadSavedSidebarWidth(): number {
  if (typeof localStorage === "undefined") return SIDEBAR_DEFAULT_WIDTH;
  const raw = Number(localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
  if (!Number.isFinite(raw)) return SIDEBAR_DEFAULT_WIDTH;
  return clampSidebarWidth(raw);
}

function loadCollapsedWorkspaces(): Record<string, true> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(COLLAPSED_WORKSPACES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return {};
    const out: Record<string, true> = {};
    for (const item of parsed) {
      if (typeof item === "string") out[item] = true;
    }
    return out;
  } catch {
    return {};
  }
}

function saveCollapsedWorkspaces(map: Record<string, true>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      COLLAPSED_WORKSPACES_STORAGE_KEY,
      JSON.stringify(Object.keys(map))
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Minimalist Left Sidebar:
 * - Compact search bar + New Session button directly beneath macOS traffic-light drag strip.
 * - Sessions automatically grouped by workspace (`cwd`).
 * - Both workspace groups and sessions within each group sort by `updatedAt` descending.
 * - Hover reveals right-side `⋯` action dropdown (to the right of the sidebar) + floating Markdown progress card.
 */
export const Sidebar: React.FC = () => {
  const { t } = useI18n();
  const sidebarOpen = usePiStore((s) => s.sidebarOpen);
  const windowFullscreen = usePiStore((s) => s.windowFullscreen);
  const sessions = usePiStore((s) => s.sessions);
  const messages = usePiStore((s) => s.messages);
  const sessionState = usePiStore((s) => s.sessionState);
  const loadingSession = usePiStore((s) => s.loadingSession);
  const sessionDrafts = usePiStore((s) => s.sessionDrafts);
  const streamingAssistant = usePiStore((s) => s.streamingAssistant);
  const activeTools = usePiStore((s) => s.activeTools);
  const liveBash = usePiStore((s) => s.liveBash);
  const retryNotice = usePiStore((s) => s.retryNotice);
  const compactionReason = usePiStore((s) => s.compactionReason);
  const processInfo = usePiStore((s) => s.processInfo);
  const backgroundSessions = usePiStore((s) => s.backgroundSessions);
  const cwd = usePiStore((s) => s.cwd);
  const startNewSession = usePiStore((s) => s.startNewSession);
  const openSession = usePiStore((s) => s.openSession);
  const deleteSession = usePiStore((s) => s.deleteSession);
  const deleteSessions = usePiStore((s) => s.deleteSessions);
  const renameSession = usePiStore((s) => s.renameSession);
  const providers = usePiStore((s) => s.providers);
  const providersLoading = usePiStore((s) => s.providersLoading);
  const refreshProviders = usePiStore((s) => s.refreshProviders);
  const setActiveModal = usePiStore((s) => s.setActiveModal);
  const uiZoom = usePiStore((s) => s.uiZoom);
  const sdkExtensions = useExtensionHostStore((s) => s.extensions);
  const errorExtCount = useMemo(
    () => sdkExtensions.filter((e) => e.status === "error").length,
    [sdkExtensions]
  );

  const [query, setQuery] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [collapsedWorkspaces, setCollapsedWorkspaces] = useState<Record<string, true>>(
    () => loadCollapsedWorkspaces()
  );
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [actionMenu, setActionMenu] = useState<ActionMenuState | null>(null);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [hoverSummary, setHoverSummary] = useState<HoverSummaryState | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSavedSidebarWidth());
  const [resizingSidebar, setResizingSidebar] = useState(false);

  const asideRef = useRef<HTMLElement>(null);
  const sessionListRef = useRef<HTMLDivElement>(null);
  const actionMenuRef = useRef<HTMLDivElement>(null);
  const renameBoxRef = useRef<HTMLDivElement>(null);
  const renameRowRef = useRef<HTMLDivElement>(null);
  const renameIme = useImeCompositionGuard();
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { thumbRef: sessionThumbRef, onScroll: onSessionThumbScroll } =
    useOverlayScrollbar(sessionListRef);

  const clearHoverSummary = useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverSummary(null);
  }, []);

  const handleSessionsScroll = useCallback(() => {
    clearHoverSummary();
    onSessionThumbScroll();
  }, [clearHoverSummary, onSessionThumbScroll]);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  // Keep sidebar width within safe bounds when window resizes
  useEffect(() => {
    const onResize = () => {
      setSidebarWidth((prev) => clampSidebarWidth(prev));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      clearHoverSummary();
      setActionMenu(null);

      const startX = e.clientX;
      const startWidth = sidebarWidth;
      let latestWidth = startWidth;
      setResizingSidebar(true);

      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      const onMove = (ev: PointerEvent) => {
        latestWidth = clampSidebarWidth(startWidth + (ev.clientX - startX));
        setSidebarWidth(latestWidth);
      };

      const cleanup = () => {
        setResizingSidebar(false);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);
        try {
          localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(latestWidth));
        } catch {
          // Ignore storage quota errors
        }
      };

      const onUp = () => {
        cleanup();
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
    },
    [clearHoverSummary, sidebarWidth]
  );

  const handleResizeDoubleClick = useCallback(() => {
    const reset = clampSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    setSidebarWidth(reset);
    try {
      localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(reset));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  // Refresh relative timestamps in hover summary cards every 60s
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // Cancel inline rename when clicking anywhere outside the active rename row
  useEffect(() => {
    if (!renamingPath) return;

    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && renameRowRef.current?.contains(target)) return;
      setRenamingPath(null);
    };

    document.addEventListener("mousedown", onOutsideMouseDown, true);
    return () => {
      document.removeEventListener("mousedown", onOutsideMouseDown, true);
    };
  }, [renamingPath]);

  // Close action dropdown on outside click, Escape, or window resize
  useEffect(() => {
    if (!actionMenu) return;

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && actionMenuRef.current?.contains(target)) return;
      setActionMenu(null);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActionMenu(null);
      }
    };

    const onResize = () => {
      setActionMenu(null);
    };

    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [actionMenu]);

  const isSessionActive = useCallback(
    (session: SessionSummary) => {
      if (loadingSession) {
        return matchesSessionIdentity(
          {
            sessionId: loadingSession.id,
            sessionFile: loadingSession.path,
            processSessionPath: loadingSession.path,
          },
          session
        );
      }
      return matchesSessionIdentity(
        {
          sessionId: sessionState?.sessionId,
          sessionFile: sessionState?.sessionFile,
          processSessionPath: processInfo?.sessionPath,
        },
        session
      );
    },
    [
      loadingSession,
      sessionState?.sessionId,
      sessionState?.sessionFile,
      processInfo?.sessionPath,
    ]
  );

  const isActiveBusy = useMemo(
    () =>
      isSessionRuntimeBusy({
        sessionState,
        messages: [],
        streamingAssistant,
        activeTools,
        liveBash,
        steeringQueue: [],
        followUpQueue: [],
        retryNotice,
        compactionReason,
      }),
    [
      sessionState,
      streamingAssistant,
      activeTools,
      liveBash,
      retryNotice,
      compactionReason,
    ]
  );

  const isSessionRunning = useCallback(
    (session: SessionSummary) => {
      if (isSessionActive(session) && isActiveBusy) return true;
      return Object.values(backgroundSessions).some(
        (bg) =>
          isSessionRuntimeBusy(bg) &&
          matchesSessionIdentity(
            {
              sessionId: bg.sessionState?.sessionId,
              sessionFile: bg.sessionState?.sessionFile,
              processSessionPath: bg.processInfo.sessionPath,
            },
            session
          )
      );
    },
    [isSessionActive, isActiveBusy, backgroundSessions]
  );

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        (s.name ?? "").toLowerCase().includes(q) ||
        s.firstMessage.toLowerCase().includes(q) ||
        (s.lastMessage ?? "").toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q)
    );
  }, [sessions, query]);

  // Automatically group all sessions by workspace, sorted by updatedAt descending (both groups & items)
  const workspaceGroups = useMemo(
    () =>
      groupSessionsByWorkspace(
        filteredSessions,
        t("sidebar.unknownWorkspace")
      ),
    [filteredSessions, t]
  );

  const hasSearchQuery = query.trim().length > 0;

  if (!sidebarOpen) return null;

  const startRenameFor = (session: SessionSummary) => {
    clearHoverSummary();
    setActionMenu(null);
    setRenamingPath(session.path);
    setRenameDraft(session.name || session.firstMessage || "");
  };

  const commitRename = async (sessionPath: string) => {
    const val = renameDraft.trim();
    setRenamingPath(null);
    if (val) {
      await renameSession(sessionPath, val);
    }
  };

  const openMenuAt = (
    session: SessionSummary,
    anchorX: number,
    anchorTop: number,
    anchorBottom = anchorTop
  ) => {
    clearHoverSummary();
    const menuWidth = 172;
    const estHeight = 96;
    const x = Math.min(Math.max(8, anchorX), window.innerWidth - menuWidth - 8);
    const openUp =
      window.innerHeight - anchorTop < estHeight && anchorBottom > estHeight;
    const y = openUp
      ? Math.min(window.innerHeight - 8, Math.max(8, anchorBottom))
      : Math.max(8, Math.min(anchorTop, window.innerHeight - 8));
    setActionMenu({ session, x, y, openUp });
  };

  const handleOpenTriggerMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    session: SessionSummary
  ) => {
    e.stopPropagation();
    if (actionMenu?.session.path === session.path) {
      setActionMenu(null);
      return;
    }
    const rowEl =
      e.currentTarget.closest<HTMLElement>(".pi-session-item") ?? e.currentTarget;
    const rowRect = rowEl.getBoundingClientRect();
    const sidebarRight =
      asideRef.current?.getBoundingClientRect().right ?? rowRect.right;
    openMenuAt(session, sidebarRight + 6, rowRect.top, rowRect.bottom);
  };

  const handleRowContextMenu = (
    e: React.MouseEvent<HTMLDivElement>,
    session: SessionSummary
  ) => {
    e.preventDefault();
    e.stopPropagation();
    openMenuAt(session, e.clientX, e.clientY);
  };

  const scheduleHoverSummary = (
    session: SessionSummary,
    rowEl: HTMLElement
  ) => {
    if (actionMenu || renamingPath || confirmAction) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);

    const rowRect = rowEl.getBoundingClientRect();
    const sidebarRight =
      asideRef.current?.getBoundingClientRect().right ?? rowRect.right;

    hoverTimerRef.current = setTimeout(() => {
      const cardWidth = 276;
      const cardMaxHeight = 220;
      const left = Math.min(sidebarRight + 8, window.innerWidth - cardWidth - 10);
      const top = Math.max(
        10,
        Math.min(rowRect.top - 4, window.innerHeight - cardMaxHeight - 10)
      );
      setHoverSummary({ session, left, top });
    }, 110);
  };

  const toggleWorkspaceGroup = (groupId: string) => {
    setCollapsedWorkspaces((prev) => {
      const next = { ...prev };
      if (next[groupId]) {
        delete next[groupId];
      } else {
        next[groupId] = true;
      }
      saveCollapsedWorkspaces(next);
      return next;
    });
  };

  const requestArchiveWorkspace = (group: WorkspaceSessionGroup) => {
    clearHoverSummary();
    setActionMenu(null);
    // Include every session belonging to this workspace even if search filtering is active
    const allWorkspaceSessions = sessions.filter(
      (s) => normalizeWorkspacePath(s.cwd) === group.cwd
    );
    const targetSessions =
      allWorkspaceSessions.length > 0 ? allWorkspaceSessions : group.sessions;
    if (targetSessions.length === 0) return;

    setConfirmAction({
      kind: "workspace",
      groupId: group.id,
      cwd: group.cwd,
      label: group.label,
      sessionPaths: targetSessions.map((s) => s.path),
      runningCount: targetSessions.filter(isSessionRunning).length,
    });
  };

  const requestDeleteSession = (session: SessionSummary) => {
    clearHoverSummary();
    setActionMenu(null);
    setConfirmAction({
      kind: "session",
      session,
      isRunning: isSessionRunning(session),
    });
  };

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    if (confirmAction.kind === "session") {
      await deleteSession(confirmAction.session.path);
      setConfirmAction(null);
      return;
    }

    await deleteSessions(confirmAction.sessionPaths, confirmAction.label);
    setCollapsedWorkspaces((prev) => {
      if (!prev[confirmAction.groupId]) return prev;
      const next = { ...prev };
      delete next[confirmAction.groupId];
      saveCollapsedWorkspaces(next);
      return next;
    });
    setConfirmAction(null);
  };

  const isOnUnsavedNewSession =
    !loadingSession &&
    isUnsavedNewSession({
    messagesCount: messages.length,
    hasStreaming: Boolean(streamingAssistant || sessionState?.isStreaming),
    hasLiveBash: Boolean(liveBash?.running),
    sessionFile: sessionState?.sessionFile ?? processInfo?.sessionPath,
    sessionId: sessionState?.sessionId,
    knownSessions: sessions,
  });
  const hasNewSessionDraft =
    !isOnUnsavedNewSession &&
    hasDraftComposerContent(sessionDrafts[NEW_SESSION_DRAFT_KEY]);

  const showMacTrafficLightInset = isMacPlatform() && !windowFullscreen;

  return (
    <aside
      ref={asideRef}
      data-pi-region="sidebar"
      className="pi-region-sidebar relative h-full shrink-0 flex flex-col select-none"
      style={{
        width: `${sidebarWidth}px`,
      }}
    >
      {/* Top drag area (clears macOS traffic lights when windowed; collapses cleanly in fullscreen & Windows/Linux) */}
      <div
        data-tauri-drag-region
        data-testid="sidebar-top-inset"
        className="shrink-0 flex items-center justify-end px-3"
        style={{
          height: showMacTrafficLightInset
            ? `${Math.max(36 / uiZoom, 32)}px`
            : "8px",
          transition: "height 160ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        <Slot
          name="sidebar.header"
          props={{ cwd, sessionCount: sessions.length }}
        />
      </div>

      {/* Compact Session Search & New Session Action */}
      <div className="px-3 pb-2 space-y-1.5">
        <Slot
          name="sidebar.top"
          props={{ cwd, sessionCount: sessions.length }}
        />
        <div
          className="flex items-center gap-1.5"
          data-testid="sidebar-search-row"
        >
          <div
            className="flex-1 min-w-0 flex items-center gap-2 h-[30px] rounded-lg px-2.5"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <Search
              size={12.5}
              style={{ color: "var(--text-tertiary)" }}
              className="shrink-0"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("sidebar.searchSessions")}
              className="w-full min-w-0 bg-transparent border-none outline-none text-[12px]"
              style={{ color: "var(--text-primary)" }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="p-0 border-none bg-transparent cursor-pointer shrink-0"
                style={{ color: "var(--text-tertiary)" }}
              >
                <X size={11.5} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => void startNewSession()}
            className="relative shrink-0 inline-flex items-center justify-center w-[30px] h-[30px] rounded-lg cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "var(--bg-surface-hover)";
              e.currentTarget.style.color = "var(--text-primary)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "var(--bg-surface)";
              e.currentTarget.style.color = "var(--text-secondary)";
            }}
            title={
              hasNewSessionDraft
                ? t("sidebar.newSessionDraft")
                : t("sidebar.newSession")
            }
            aria-label={
              hasNewSessionDraft
                ? t("sidebar.newSessionDraft")
                : t("sidebar.newSession")
            }
          >
            <Plus size={14.5} strokeWidth={1.9} />
            {hasNewSessionDraft && (
              <span
                aria-hidden="true"
                data-testid="new-session-draft-dot"
                className="pointer-events-none absolute top-1 right-1 w-[5px] h-[5px] rounded-full"
                style={{ background: "var(--status-warn)" }}
              />
            )}
          </button>
        </div>
      </div>

      {/* Session List — automatically grouped by workspace, sorted by updatedAt desc */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={sessionListRef}
          onScroll={handleSessionsScroll}
          onMouseLeave={clearHoverSummary}
          className="pi-scroll-auto pi-sidebar-scroll flex-1 min-h-0 px-2 pb-2"
        >
          {workspaceGroups.length === 0 ? (
            <div
              className="px-2 py-8 text-center text-[12px]"
              style={{ color: "var(--text-tertiary)" }}
            >
              {query ? t("sidebar.noMatchingSessions") : t("sidebar.noSessions")}
            </div>
          ) : (
            <div className="space-y-2">
              {workspaceGroups.map((group) => {
                const containsActive = group.sessions.some(isSessionActive);
                const containsRunning = group.sessions.some(isSessionRunning);
                const isExpanded = hasSearchQuery
                  ? true
                  : !collapsedWorkspaces[group.id];

                return (
                  <div
                    key={group.id}
                    data-workspace-group={group.cwd || group.id}
                  >
                    <div className="pi-workspace-header relative flex items-center">
                      <button
                        type="button"
                        onClick={() => toggleWorkspaceGroup(group.id)}
                        className="pi-workspace-trigger flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border-none bg-transparent cursor-pointer transition-colors"
                        style={{ color: "var(--text-tertiary)" }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = "var(--text-secondary)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = "var(--text-tertiary)";
                        }}
                        title={group.cwd ? shortenPath(group.cwd) : group.label}
                        aria-expanded={isExpanded}
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0">
                          <WorkspaceFolderIcon open={isExpanded} />
                          <span className="truncate text-[11px] font-medium tracking-wide">
                            {group.label}
                          </span>
                          {!isExpanded && containsRunning ? (
                            <span className="ml-0.5 inline-flex items-center">
                              <SessionRunningIndicator size="sm" />
                            </span>
                          ) : !isExpanded && containsActive ? (
                            <span
                              className="ml-0.5 inline-block w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ background: "var(--session-active-bar)" }}
                            />
                          ) : null}
                        </span>
                        {!isExpanded && (
                          <span
                            className="pi-workspace-count text-[10px] tabular-nums shrink-0"
                            style={{ color: "var(--text-faint)" }}
                          >
                            {group.sessions.length}
                          </span>
                        )}
                      </button>

                      {/* Hover action: archive all sessions belonging to this workspace (with confirmation) */}
                      <div className="pi-workspace-actions absolute inset-y-0 right-1 flex items-center pl-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            requestArchiveWorkspace(group);
                          }}
                          className="inline-flex items-center justify-center w-5 h-5 rounded-md border-none bg-transparent cursor-pointer transition-colors"
                          style={{ color: "var(--text-tertiary)" }}
                          onMouseEnter={(e) => {
                            e.currentTarget.style.color = "var(--text-primary)";
                            e.currentTarget.style.background = "var(--bg-surface-hover)";
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.color = "var(--text-tertiary)";
                            e.currentTarget.style.background = "transparent";
                          }}
                          aria-label={t("sidebar.archiveWorkspace")}
                          title={t("sidebar.archiveWorkspace")}
                        >
                          <Archive size={12} />
                        </button>
                      </div>
                    </div>

                    <Collapsible open={isExpanded}>
                      <div className="mt-0.5 space-y-0.5">
                        {group.sessions.map((session) => {
                          const isActive = isSessionActive(session);
                          const isRunning = isSessionRunning(session);
                          const title =
                            session.name ||
                            session.firstMessage ||
                            t("sidebar.untitledSession");
                          const isEditing = renamingPath === session.path;
                          const isMenuOpen = actionMenu?.session.path === session.path;

                          return (
                            <div
                              key={session.path}
                              ref={isEditing ? renameRowRef : undefined}
                              data-active={isActive ? "true" : undefined}
                              data-menu-open={isMenuOpen ? "true" : undefined}
                              onClick={() => {
                                if (!isEditing && !isActive) {
                                  clearHoverSummary();
                                  void openSession(session);
                                }
                              }}
                              onContextMenu={(e) => handleRowContextMenu(e, session)}
                              onMouseEnter={(e) =>
                                scheduleHoverSummary(session, e.currentTarget)
                              }
                              onMouseLeave={clearHoverSummary}
                              className="pi-session-item relative flex items-center h-[32px] rounded-lg px-2.5 cursor-pointer"
                            >
                              {isEditing ? (
                                <div
                                  ref={renameBoxRef}
                                  className="flex items-center gap-1 w-full h-[22px]"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    autoFocus
                                    type="text"
                                    value={renameDraft}
                                    onChange={(e) => setRenameDraft(e.target.value)}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onBlur={(e) => {
                                      const next = e.relatedTarget as Node | null;
                                      if (!renameBoxRef.current?.contains(next)) {
                                        setRenamingPath(null);
                                      }
                                    }}
                                    onCompositionStart={renameIme.onCompositionStart}
                                    onCompositionEnd={renameIme.onCompositionEnd}
                                    onKeyDown={(e) => {
                                      if (renameIme.isImeEvent(e)) return;
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        void commitRename(session.path);
                                      } else if (e.key === "Escape") {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setRenamingPath(null);
                                      }
                                    }}
                                    className="pi-field-input w-full h-[22px] rounded px-1.5 text-[12px]"
                                  />
                                  <button
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => void commitRename(session.path)}
                                    className="p-0.5 border-none bg-transparent cursor-pointer shrink-0"
                                    style={{ color: "var(--status-ok)" }}
                                    aria-label={t("common.confirm")}
                                  >
                                    <Check size={12.5} />
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <div className="flex items-center justify-between gap-2 w-full min-w-0">
                                    <span className="pi-session-title truncate text-[12.5px] leading-none">
                                      {title}
                                    </span>

                                    {isRunning ? (
                                      <span className="pi-session-meta shrink-0 flex items-center">
                                        <SessionRunningIndicator size="md" />
                                      </span>
                                    ) : !isActive &&
                                      hasDraftComposerContent(
                                        sessionDrafts[getSessionDraftKeyForSummary(session)]
                                      ) ? (
                                      <span
                                        className="pi-session-meta shrink-0 text-[10px] font-medium"
                                        style={{ color: "var(--status-warn)" }}
                                        data-testid="session-draft-badge"
                                      >
                                        {t("sidebar.draftBadge")}
                                      </span>
                                    ) : null}
                                  </div>

                                  {/* Hover dropdown trigger (`⋯`) */}
                                  <div className="pi-session-actions absolute inset-y-[1px] right-1.5 flex items-center rounded-md pl-1">
                                    <button
                                      type="button"
                                      onClick={(e) => handleOpenTriggerMenu(e, session)}
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-md border-none bg-transparent cursor-pointer transition-colors"
                                      style={{
                                        color: isMenuOpen
                                          ? "var(--text-primary)"
                                          : "var(--text-tertiary)",
                                      }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.color =
                                          "var(--text-primary)";
                                      }}
                                      onMouseLeave={(e) => {
                                        if (!isMenuOpen) {
                                          e.currentTarget.style.color =
                                            "var(--text-tertiary)";
                                        }
                                      }}
                                      aria-label={t("sidebar.moreActions")}
                                    >
                                      <MoreHorizontal size={14} />
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </Collapsible>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <OverlayScrollbarThumb thumbRef={sessionThumbRef} />
      </div>

      <Slot
        name="sidebar.bottom"
        props={{ cwd, sessionCount: sessions.length }}
      />

      <ProviderQuotaFooter
        providers={providers}
        providersLoading={providersLoading}
        errorExtCount={errorExtCount}
        onRefreshProviders={() => void refreshProviders(true)}
        onOpenModal={setActiveModal}
      />

      {/* Portaled Session Action Dropdown (Rename, Move to Trash) */}
      {actionMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <SessionActionMenu
            menuRef={actionMenuRef}
            actionMenu={actionMenu}
            onRename={startRenameFor}
            onDelete={() => requestDeleteSession(actionMenu.session)}
          />,
          document.body
        )}

      {/* Confirmation Dialog for Single-Session Delete & Workspace Batch Archive */}
      {confirmAction &&
        (confirmAction.kind === "session" ? (
          <ConfirmDialog
            title={t("sidebar.deleteSessionTitle")}
            description={t("sidebar.deleteSessionDesc")}
            detail={
              confirmAction.session.name ||
              confirmAction.session.firstMessage ||
              t("sidebar.untitledSession")
            }
            detailMono={
              confirmAction.session.cwd
                ? shortenPath(confirmAction.session.cwd)
                : undefined
            }
            warning={
              confirmAction.isRunning
                ? t("sidebar.deleteSessionRunningWarn")
                : undefined
            }
            confirmLabel={t("sidebar.moveToTrash")}
            danger
            onCancel={() => setConfirmAction(null)}
            onConfirm={executeConfirmedAction}
          />
        ) : (
          <ConfirmDialog
            title={t("sidebar.archiveWorkspaceTitle")}
            description={t("sidebar.archiveWorkspaceDesc", {
              workspace: confirmAction.label,
              count: confirmAction.sessionPaths.length,
            })}
            detail={confirmAction.label}
            detailMono={
              confirmAction.cwd ? shortenPath(confirmAction.cwd) : undefined
            }
            warning={
              confirmAction.runningCount > 0
                ? t("sidebar.archiveWorkspaceRunningWarn", {
                    count: confirmAction.runningCount,
                  })
                : undefined
            }
            confirmLabel={t("sidebar.archiveWorkspaceConfirm")}
            danger
            onCancel={() => setConfirmAction(null)}
            onConfirm={executeConfirmedAction}
          />
        ))}

      {/* Portaled Floating Right-Side Task Summary Card on Hover */}
      {hoverSummary &&
        !actionMenu &&
        !renamingPath &&
        !confirmAction &&
        typeof document !== "undefined" &&
        createPortal(
          <SessionSummaryCard
            session={hoverSummary.session}
            left={hoverSummary.left}
            top={hoverSummary.top}
            isRunning={isSessionRunning(hoverSummary.session)}
            nowTick={nowTick}
          />,
          document.body
        )}

      {/* Drag-to-resize right edge handle (min 210px, max 420px; double-click resets to 256px) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-valuenow={sidebarWidth}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        onPointerDown={handleResizePointerDown}
        onDoubleClick={handleResizeDoubleClick}
        className="group/resize absolute top-0 -right-[4px] bottom-0 w-[8px] z-20 cursor-col-resize flex justify-center"
      >
        <span
          aria-hidden="true"
          className={`h-full w-[2px] transition-opacity duration-150 ${
            resizingSidebar
              ? "opacity-100"
              : "opacity-0 group-hover/resize:opacity-100"
          }`}
          style={{
            background: resizingSidebar
              ? "var(--session-running-dot)"
              : "var(--border-strong)",
          }}
        />
      </div>
    </aside>
  );
};
