import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  Check,
  ChevronRight,
  Folder,
  MoreHorizontal,
  Pin,
  Plus,
  Search,
  X,
} from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import { PiLogo } from "./Logo";
import { groupSessionsByRecency } from "../lib/session-groups";
import { useImeCompositionGuard } from "../lib/ime";
import { isMacPlatform } from "../lib/platform";
import {
  assignSessionGroup,
  deleteSessionGroup,
  getSessionOrgKey,
  loadSessionOrg,
  moveSessionToDropTarget,
  saveSessionOrg,
  toggleSessionArchived,
  toggleSessionPinned,
  type SessionDropTarget,
  type SessionOrgState,
} from "../lib/session-org";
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
import { useI18n, type MessageKey } from "../i18n";
import { OverlayScrollbarThumb, useOverlayScrollbar } from "./ui/OverlayScrollbar";
import { Collapsible } from "./ui/Collapsible";
import { Slot, useExtensionHostStore } from "../sdk";
import { SessionRunningIndicator } from "./sidebar/SessionRunningIndicator";
import { SessionSummaryCard } from "./sidebar/SessionSummaryCard";
import { ProviderQuotaFooter } from "./sidebar/ProviderQuotaFooter";
import {
  SessionActionMenu,
  type ActionMenuState,
} from "./sidebar/SessionActionMenu";

interface SidebarSection {
  id: string;
  label: string;
  sessions: SessionSummary[];
  defaultCollapsed: boolean;
  kind: "pinned" | "custom" | "recency" | "archived";
}

interface HoverSummaryState {
  session: SessionSummary;
  left: number;
  top: number;
}

interface DragState {
  session: SessionSummary;
  sourceSectionId: string;
  sourceKind: SidebarSection["kind"];
  x: number;
  y: number;
  overSectionId: string | null;
  overTarget: SessionDropTarget | null;
}

interface PendingDrag {
  session: SessionSummary;
  sourceSectionId: string;
  sourceKind: SidebarSection["kind"];
  startX: number;
  startY: number;
}

const SIDEBAR_WIDTH_STORAGE_KEY = "pi_desktop_sidebar_width";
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

/**
 * Minimalist Redesigned Left Sidebar:
 * - Resting item: strictly single-row title + running indicator (spinner if running, relative time if idle).
 * - Hover item: right-side `⋯` action dropdown (rename, pin, group, archive, delete) + floating task summary card to the right of the sidebar.
 * - Right-click on any session item also opens the custom action menu.
 * - Organized sections: Pinned -> Custom Groups -> Recency (Today / Yesterday / 7d / 30d collapsed / Earlier collapsed) -> Archived (collapsed).
 */
export const Sidebar: React.FC = () => {
  const { t } = useI18n();
  const sidebarOpen = usePiStore((s) => s.sidebarOpen);
  const sessions = usePiStore((s) => s.sessions);
  const messages = usePiStore((s) => s.messages);
  const sessionState = usePiStore((s) => s.sessionState);
  const sessionDrafts = usePiStore((s) => s.sessionDrafts);
  const streamingAssistant = usePiStore((s) => s.streamingAssistant);
  const activeTools = usePiStore((s) => s.activeTools);
  const liveBash = usePiStore((s) => s.liveBash);
  const retryNotice = usePiStore((s) => s.retryNotice);
  const compactionReason = usePiStore((s) => s.compactionReason);
  const processInfo = usePiStore((s) => s.processInfo);
  const backgroundSessions = usePiStore((s) => s.backgroundSessions);
  const cwd = usePiStore((s) => s.cwd);
  const filterByWorkspace = usePiStore((s) => s.sidebarFilterByWorkspace);
  const setFilterByWorkspace = usePiStore((s) => s.setSidebarFilterByWorkspace);
  const startNewSession = usePiStore((s) => s.startNewSession);
  const openSession = usePiStore((s) => s.openSession);
  const deleteSession = usePiStore((s) => s.deleteSession);
  const renameSession = usePiStore((s) => s.renameSession);
  const providers = usePiStore((s) => s.providers);
  const providersLoading = usePiStore((s) => s.providersLoading);
  const refreshProviders = usePiStore((s) => s.refreshProviders);
  const setActiveModal = usePiStore((s) => s.setActiveModal);
  const uiZoom = usePiStore((s) => s.uiZoom);
  const sdkExtensions = useExtensionHostStore((s) => s.extensions);
  const sdkSafeMode = useExtensionHostStore((s) => s.safeMode);
  const activeExtCount = useMemo(
    () => sdkExtensions.filter((e) => e.status === "active").length,
    [sdkExtensions]
  );
  const errorExtCount = useMemo(
    () => sdkExtensions.filter((e) => e.status === "error").length,
    [sdkExtensions]
  );

  const [query, setQuery] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [sectionOverrides, setSectionOverrides] = useState<Record<string, boolean>>({});
  const [org, setOrg] = useState<SessionOrgState>(() => loadSessionOrg());
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Portaled dropdown menu, right-side floating hover summary, and pointer drag state
  const [actionMenu, setActionMenu] = useState<ActionMenuState | null>(null);
  const [groupPickerOpen, setGroupPickerOpen] = useState(false);
  const [newGroupDraft, setNewGroupDraft] = useState("");
  const [hoverSummary, setHoverSummary] = useState<HoverSummaryState | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => loadSavedSidebarWidth());
  const [resizingSidebar, setResizingSidebar] = useState(false);

  const asideRef = useRef<HTMLElement>(null);
  const sessionListRef = useRef<HTMLDivElement>(null);
  const actionMenuRef = useRef<HTMLDivElement>(null);
  const renameBoxRef = useRef<HTMLDivElement>(null);
  const renameRowRef = useRef<HTMLDivElement>(null);
  const renameIme = useImeCompositionGuard();
  const suppressNextRowClickRef = useRef(false);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const dragStateRef = useRef<DragState | null>(null);

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  const clearHoverSummary = useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverSummary((prev) => (prev === null ? prev : null));
  }, []);

  const { thumbRef: sessionThumbRef, onScroll: onSessionThumbScroll } =
    useOverlayScrollbar(sessionListRef);

  const handleSessionsScroll = useCallback(() => {
    onSessionThumbScroll();
    clearHoverSummary();
  }, [onSessionThumbScroll, clearHoverSummary]);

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
        window.removeEventListener("pointerup", onEnd, true);
        window.removeEventListener("pointercancel", onEnd, true);
        try {
          localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(latestWidth));
        } catch {
          // Non-fatal
        }
      };

      const onEnd = () => cleanup();

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onEnd, true);
      window.addEventListener("pointercancel", onEnd, true);
    },
    [clearHoverSummary, sidebarWidth]
  );

  const handleResizeDoubleClick = useCallback(() => {
    const reset = clampSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    setSidebarWidth(reset);
    try {
      localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(reset));
    } catch {
      // Non-fatal
    }
  }, []);

  // Keep relative timestamps and day-bucket boundaries fresh
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const updateOrg = useCallback((updater: (prev: SessionOrgState) => SessionOrgState) => {
    setOrg((prev) => {
      const next = updater(prev);
      saveSessionOrg(next);
      return next;
    });
  }, []);

  // Cancel inline rename when clicking anywhere outside the active rename input box
  useEffect(() => {
    if (!renamingPath) return;

    const onOutsideMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (renameBoxRef.current?.contains(target)) return;

      if (renameRowRef.current?.contains(target)) {
        suppressNextRowClickRef.current = true;
        setTimeout(() => {
          suppressNextRowClickRef.current = false;
        }, 0);
      }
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
      setGroupPickerOpen(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setActionMenu(null);
        setGroupPickerOpen(false);
      }
    };

    const onResize = () => {
      setActionMenu(null);
      setGroupPickerOpen(false);
    };

    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [actionMenu]);

  const isSessionActive = useCallback(
    (session: SessionSummary) =>
      matchesSessionIdentity(
        {
          sessionId: sessionState?.sessionId,
          sessionFile: sessionState?.sessionFile,
          processSessionPath: processInfo?.sessionPath,
        },
        session
      ),
    [sessionState?.sessionId, sessionState?.sessionFile, processInfo?.sessionPath]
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
    return sessions.filter((s) => {
      if (filterByWorkspace && cwd && s.cwd !== cwd) return false;
      if (!q) return true;
      const key = getSessionOrgKey(s);
      const grp = org.sessionGroup[key] ?? "";
      return (
        (s.name ?? "").toLowerCase().includes(q) ||
        s.firstMessage.toLowerCase().includes(q) ||
        (s.lastMessage ?? "").toLowerCase().includes(q) ||
        s.cwd.toLowerCase().includes(q) ||
        grp.toLowerCase().includes(q)
      );
    });
  }, [sessions, query, filterByWorkspace, cwd, org.sessionGroup]);

  // Assemble ordered sections: Pinned -> Custom Groups -> Recency -> Archived
  const sections = useMemo<SidebarSection[]>(() => {
    const pinnedSet = new Set(org.pinned);
    const archivedSet = new Set(org.archived);

    const pinnedList: SessionSummary[] = [];
    const archivedList: SessionSummary[] = [];
    const customBuckets = new Map<string, SessionSummary[]>();
    const ungroupedActive: SessionSummary[] = [];

    for (const s of filteredSessions) {
      const key = getSessionOrgKey(s);
      if (archivedSet.has(key)) {
        archivedList.push(s);
      } else if (pinnedSet.has(key)) {
        pinnedList.push(s);
      } else {
        const groupName = org.sessionGroup[key];
        if (groupName) {
          const arr = customBuckets.get(groupName) ?? [];
          arr.push(s);
          customBuckets.set(groupName, arr);
        } else {
          ungroupedActive.push(s);
        }
      }
    }

    // Preserve pinned ordering
    pinnedList.sort(
      (a, b) =>
        org.pinned.indexOf(getSessionOrgKey(a)) -
        org.pinned.indexOf(getSessionOrgKey(b))
    );

    const out: SidebarSection[] = [];

    if (pinnedList.length > 0) {
      out.push({
        id: "pinned",
        label: t("sidebar.group.pinned"),
        sessions: pinnedList,
        defaultCollapsed: false,
        kind: "pinned",
      });
    }

    // Custom groups in saved order (keep explicitly created groups visible even when empty so sessions can be dropped into them)
    const seenGroups = new Set<string>();
    const hasQ = query.trim().length > 0;
    const orderedGroupNames = [
      ...org.groups,
      ...Array.from(customBuckets.keys()),
    ].filter((name) => {
      if (seenGroups.has(name)) return false;
      seenGroups.add(name);
      if (hasQ) return (customBuckets.get(name)?.length ?? 0) > 0;
      return true;
    });

    for (const name of orderedGroupNames) {
      out.push({
        id: `custom:${name}`,
        label: name,
        sessions: customBuckets.get(name) ?? [],
        defaultCollapsed: false,
        kind: "custom",
      });
    }

    const recencyGroups = groupSessionsByRecency(ungroupedActive, nowTick);
    for (const rg of recencyGroups) {
      out.push({
        id: `recency:${rg.key}`,
        label: t(`sidebar.group.${rg.key}` as MessageKey),
        sessions: rg.sessions,
        defaultCollapsed: rg.defaultCollapsed,
        kind: "recency",
      });
    }

    if (archivedList.length > 0) {
      out.push({
        id: "archived",
        label: t("sidebar.group.archived"),
        sessions: archivedList,
        defaultCollapsed: true,
        kind: "archived",
      });
    }

    return out;
  }, [filteredSessions, org, nowTick, query, t]);

  const hasSearchQuery = query.trim().length > 0;

  // Hit-test drop target section under pointer coordinates during drag
  const detectDropTarget = useCallback(
    (
      clientX: number,
      clientY: number,
      sourceSectionId: string,
      sourceKind: SidebarSection["kind"]
    ): { sectionId: string; target: SessionDropTarget } | null => {
      const els = document.elementsFromPoint(clientX, clientY);
      for (const el of els) {
        const dropEl = (el as HTMLElement).closest?.<HTMLElement>(
          "[data-drop-section-id]"
        );
        if (!dropEl) continue;
        const sectionId = dropEl.dataset.dropSectionId;
        const kind = dropEl.dataset.dropKind as SidebarSection["kind"] | undefined;
        if (!sectionId || !kind) continue;

        // Dropping back onto the exact same section (or recency -> recency) is a no-op
        if (sectionId === sourceSectionId) return null;
        if (kind === "recency" && sourceKind === "recency") return null;

        if (kind === "custom") {
          const groupName = dropEl.dataset.dropGroup;
          if (!groupName) continue;
          return { sectionId, target: { kind: "custom", groupName } };
        }
        if (kind === "pinned") return { sectionId, target: { kind: "pinned" } };
        if (kind === "archived") return { sectionId, target: { kind: "archived" } };
        if (kind === "recency") return { sectionId, target: { kind: "recency" } };
      }
      return null;
    },
    []
  );

  // Clean up pointer listeners on unmount
  useEffect(() => {
    return () => {
      document.body.style.cursor = "";
    };
  }, []);

  const beginSessionPointerDown = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      session: SessionSummary,
      section: SidebarSection
    ) => {
      if (e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest("button, input")) return;

      pendingDragRef.current = {
        session,
        sourceSectionId: section.id,
        sourceKind: section.kind,
        startX: e.clientX,
        startY: e.clientY,
      };

      const onMove = (ev: PointerEvent) => {
        const pending = pendingDragRef.current;
        if (!pending) return;

        const dist = Math.hypot(
          ev.clientX - pending.startX,
          ev.clientY - pending.startY
        );

        if (!dragStateRef.current) {
          if (dist < 6) return;
          clearHoverSummary();
          setActionMenu(null);
          setGroupPickerOpen(false);
          document.body.style.cursor = "grabbing";
        }

        // Gentle edge auto-scroll when dragging near top/bottom of session list
        const listEl = sessionListRef.current;
        if (listEl) {
          const rect = listEl.getBoundingClientRect();
          if (ev.clientY < rect.top + 32) {
            listEl.scrollTop -= 8;
          } else if (ev.clientY > rect.bottom - 32) {
            listEl.scrollTop += 8;
          }
        }

        const hit = detectDropTarget(
          ev.clientX,
          ev.clientY,
          pending.sourceSectionId,
          pending.sourceKind
        );

        const next: DragState = {
          session: pending.session,
          sourceSectionId: pending.sourceSectionId,
          sourceKind: pending.sourceKind,
          x: ev.clientX,
          y: ev.clientY,
          overSectionId: hit?.sectionId ?? null,
          overTarget: hit?.target ?? null,
        };
        dragStateRef.current = next;
        setDragState(next);
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancel, true);
        window.removeEventListener("keydown", onKey, true);
        pendingDragRef.current = null;
        dragStateRef.current = null;
        document.body.style.cursor = "";
        setDragState(null);
      };

      const onCancel = () => {
        cleanup();
      };

      const onKey = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          cleanup();
        }
      };

      const onUp = () => {
        const active = dragStateRef.current;
        if (active) {
          suppressNextRowClickRef.current = true;
          setTimeout(() => {
            suppressNextRowClickRef.current = false;
          }, 0);

          if (active.overTarget && active.overSectionId) {
            const key = getSessionOrgKey(active.session);
            const target = active.overTarget;
            const targetSectionId = active.overSectionId;
            updateOrg((prev) => moveSessionToDropTarget(prev, key, target));
            if (target.kind === "custom" || target.kind === "pinned") {
              setSectionOverrides((prev) => ({ ...prev, [targetSectionId]: true }));
            }
          }
        }
        cleanup();
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancel, true);
      window.addEventListener("keydown", onKey, true);
    },
    [clearHoverSummary, detectDropTarget, updateOrg]
  );

  if (!sidebarOpen) return null;

  const startRenameFor = (session: SessionSummary) => {
    clearHoverSummary();
    setActionMenu(null);
    setGroupPickerOpen(false);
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

  const openMenuAt = (session: SessionSummary, anchorX: number, anchorY: number) => {
    clearHoverSummary();
    setGroupPickerOpen(false);
    setNewGroupDraft("");
    const menuWidth = 196;
    const estHeight = 230;
    const x = Math.min(Math.max(8, anchorX), window.innerWidth - menuWidth - 8);
    const openUp = window.innerHeight - anchorY < estHeight && anchorY > estHeight;
    setActionMenu({ session, x, y: anchorY, openUp });
  };

  const handleOpenTriggerMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    session: SessionSummary
  ) => {
    e.stopPropagation();
    if (actionMenu?.session.path === session.path) {
      setActionMenu(null);
      setGroupPickerOpen(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    openMenuAt(session, rect.right - 196, rect.bottom + 4);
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
    if (actionMenu || renamingPath || dragStateRef.current) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);

    const rowRect = rowEl.getBoundingClientRect();
    const sidebarRight = asideRef.current?.getBoundingClientRect().right ?? rowRect.right;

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

  const toggleSection = (id: string, currentlyExpanded: boolean) => {
    setSectionOverrides((prev) => ({
      ...prev,
      [id]: !currentlyExpanded,
    }));
  };

  const activeMenuKey = actionMenu ? getSessionOrgKey(actionMenu.session) : "";
  const activeMenuPinned = actionMenu ? org.pinned.includes(activeMenuKey) : false;
  const activeMenuArchived = actionMenu ? org.archived.includes(activeMenuKey) : false;
  const activeMenuGroup = actionMenu ? org.sessionGroup[activeMenuKey] ?? null : null;
  const isOnUnsavedNewSession = isUnsavedNewSession({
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

  return (
    <aside
      ref={asideRef}
      data-pi-region="sidebar"
      className="pi-region-sidebar relative h-full shrink-0 flex flex-col select-none"
      style={{
        width: `${sidebarWidth}px`,
      }}
    >
      {/* Top drag area (clears macOS traffic lights on macOS; crisp native top padding on Windows/Linux) */}
      <div
        data-tauri-drag-region
        className="flex items-center justify-between px-4 pb-3"
        style={{
          paddingTop: isMacPlatform()
            ? `${Math.max(36, Math.ceil(34 / uiZoom))}px`
            : "14px",
        }}
      >
        <div data-tauri-drag-region className="flex items-center">
          <PiLogo size="md" />
        </div>
        <div className="flex items-center gap-1">
          <Slot
            name="sidebar.header"
            props={{ cwd, sessionCount: sessions.length }}
          />
          <button
            type="button"
            onClick={() => void startNewSession()}
            className="relative inline-flex items-center justify-center w-7 h-7 rounded-lg border-none bg-transparent cursor-pointer transition-colors"
            style={{ color: "var(--text-secondary)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = "var(--bg-surface-hover)";
              e.currentTarget.style.color = "var(--text-primary)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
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
            <Plus size={15} strokeWidth={1.9} />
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

      {/* Compact Session Search & Workspace Filter */}
      <div className="px-3 pb-2 space-y-1.5">
        <Slot
          name="sidebar.top"
          props={{ cwd, sessionCount: sessions.length }}
        />
        <div
          className="flex items-center gap-2 rounded-lg px-2.5 py-1.5"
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
            className="w-full bg-transparent border-none outline-none text-[12px]"
            style={{ color: "var(--text-primary)" }}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="p-0 border-none bg-transparent cursor-pointer"
              style={{ color: "var(--text-tertiary)" }}
            >
              <X size={11.5} />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between px-0.5">
          <span
            className="text-[10.5px] font-medium uppercase tracking-wider"
            style={{ color: "var(--text-tertiary)" }}
          >
            {t("sidebar.sessions")}
          </span>
          <button
            type="button"
            onClick={() => setFilterByWorkspace(!filterByWorkspace)}
            className="text-[10.5px] bg-transparent border-none p-0 cursor-pointer transition-colors"
            style={{
              color: filterByWorkspace
                ? "var(--text-primary)"
                : "var(--text-tertiary)",
            }}
            title={t("sidebar.filterTooltip")}
          >
            {filterByWorkspace
              ? t("sidebar.currentWorkspace")
              : t("sidebar.allWorkspaces")}
          </button>
        </div>
      </div>

      {/* Session List — paint-isolated 0px-layout floating scrollbar + single-row minimalist items */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={sessionListRef}
          onScroll={handleSessionsScroll}
          onMouseLeave={clearHoverSummary}
          className="pi-scroll-auto pi-sidebar-scroll flex-1 min-h-0 px-2 pb-2"
        >
        {filteredSessions.length === 0 && sections.length === 0 ? (
          <div
            className="px-2 py-8 text-center text-[12px]"
            style={{ color: "var(--text-tertiary)" }}
          >
            {query ? t("sidebar.noMatchingSessions") : t("sidebar.noSessions")}
          </div>
        ) : (
          <div className="space-y-2">
            {sections.map((section) => {
              const containsActive = section.sessions.some(isSessionActive);
              const containsRunning = section.sessions.some(isSessionRunning);
              const override = sectionOverrides[section.id];
              const isExpanded = hasSearchQuery
                ? true
                : override !== undefined
                ? override
                : containsActive
                ? true
                : !section.defaultCollapsed;
              const isDropOver = dragState?.overSectionId === section.id;

              return (
                <div
                  key={section.id}
                  className="pi-drop-section p-0.5 -mx-0.5"
                  data-drop-section-id={section.id}
                  data-drop-kind={section.kind}
                  data-drop-group={section.kind === "custom" ? section.label : undefined}
                  data-drop-over={isDropOver ? "true" : undefined}
                >
                  <div className="group/sec flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => toggleSection(section.id, isExpanded)}
                      className="flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2 py-1 rounded-md border-none bg-transparent cursor-pointer transition-colors"
                      style={{
                        color: isDropOver
                          ? "var(--text-primary)"
                          : "var(--text-tertiary)",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.color = "var(--text-secondary)";
                      }}
                      onMouseLeave={(e) => {
                        if (!isDropOver) {
                          e.currentTarget.style.color = "var(--text-tertiary)";
                        }
                      }}
                      aria-expanded={isExpanded}
                    >
                      <span className="inline-flex items-center gap-1 min-w-0">
                        <ChevronRight
                          size={11}
                          strokeWidth={2}
                          className="shrink-0 transition-transform duration-150"
                          style={{
                            transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)",
                          }}
                        />
                        {section.kind === "pinned" && (
                          <Pin size={10} className="shrink-0 opacity-75" />
                        )}
                        {section.kind === "custom" && (
                          <Folder size={10} className="shrink-0 opacity-75" />
                        )}
                        {section.kind === "archived" && (
                          <Archive size={10} className="shrink-0 opacity-75" />
                        )}
                        <span className="truncate text-[10.5px] font-medium tracking-wide">
                          {section.label}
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
                          className="text-[10px] tabular-nums shrink-0"
                          style={{ color: "var(--text-faint)" }}
                        >
                          {section.sessions.length}
                        </span>
                      )}
                    </button>

                    {/* Allow cleanly deleting empty custom groups */}
                    {section.kind === "custom" && section.sessions.length === 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateOrg((prev) => deleteSessionGroup(prev, section.label))
                        }
                        className="opacity-0 group-hover/sec:opacity-100 p-1 rounded border-none bg-transparent cursor-pointer transition-opacity shrink-0"
                        style={{ color: "var(--text-faint)" }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = "var(--status-err)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = "var(--text-faint)";
                        }}
                        title={t("sidebar.deleteGroup")}
                        aria-label={t("sidebar.deleteGroup")}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>

                  <Collapsible open={isExpanded}>
                    <div className="mt-0.5 space-y-0.5">
                      {section.sessions.length === 0 && section.kind === "custom" && (
                        <div
                          className="mx-1 rounded-md px-2.5 py-1.5 text-[11px] text-center"
                          style={{
                            color: isDropOver
                              ? "var(--text-secondary)"
                              : "var(--text-faint)",
                            border: `1px dashed ${
                              isDropOver
                                ? "var(--session-active-bar)"
                                : "var(--border-subtle)"
                            }`,
                          }}
                        >
                          {t("sidebar.dropEmptyGroup")}
                        </div>
                      )}
                      {section.sessions.map((session) => {
                        const isActive = isSessionActive(session);
                        const isRunning = isSessionRunning(session);
                        const title =
                          session.name ||
                          session.firstMessage ||
                          t("sidebar.untitledSession");
                        const isEditing = renamingPath === session.path;
                        const isMenuOpen = actionMenu?.session.path === session.path;
                        const isBeingDragged = dragState?.session.path === session.path;

                        return (
                          <div
                            key={session.path}
                            ref={isEditing ? renameRowRef : undefined}
                            data-active={isActive ? "true" : undefined}
                            data-menu-open={isMenuOpen ? "true" : undefined}
                            onPointerDown={(e) => {
                              if (!isEditing) {
                                beginSessionPointerDown(e, session, section);
                              }
                            }}
                            onClick={() => {
                              if (suppressNextRowClickRef.current) return;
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
                            className={`pi-session-item relative flex items-center h-[32px] rounded-lg px-2.5 cursor-pointer ${
                              isBeingDragged ? "opacity-35" : ""
                            }`}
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
                                {/* Minimalist resting row: title + running status (timestamp lives in hover card) */}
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

                                {/* Hover dropdown trigger (`⋯`) — zero opacity/transform animation to prevent WKWebView layer flicker */}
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
        activeExtCount={activeExtCount}
        errorExtCount={errorExtCount}
        sdkSafeMode={sdkSafeMode}
        onRefreshProviders={() => void refreshProviders(true)}
        onOpenModal={setActiveModal}
      />

      {/* Portaled Session Action Dropdown (Rename, Pin, Group, Archive, Delete) */}
      {actionMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <SessionActionMenu
            menuRef={actionMenuRef}
            actionMenu={actionMenu}
            org={org}
            activeMenuPinned={activeMenuPinned}
            activeMenuArchived={activeMenuArchived}
            activeMenuGroup={activeMenuGroup}
            groupPickerOpen={groupPickerOpen}
            newGroupDraft={newGroupDraft}
            onToggleGroupPicker={() => setGroupPickerOpen((v) => !v)}
            onNewGroupDraftChange={setNewGroupDraft}
            onRename={startRenameFor}
            onTogglePin={() => {
              updateOrg((prev) => toggleSessionPinned(prev, activeMenuKey));
              setActionMenu(null);
            }}
            onAssignGroup={(grp) => {
              updateOrg((prev) => assignSessionGroup(prev, activeMenuKey, grp));
              setNewGroupDraft("");
              setActionMenu(null);
              setGroupPickerOpen(false);
            }}
            onToggleArchive={() => {
              updateOrg((prev) => toggleSessionArchived(prev, activeMenuKey));
              setActionMenu(null);
            }}
            onDelete={(targetPath) => {
              setActionMenu(null);
              void deleteSession(targetPath);
            }}
          />,
          document.body
        )}

      {/* Portaled Floating Right-Side Task Summary Card on Hover */}
      {hoverSummary &&
        !actionMenu &&
        !renamingPath &&
        !dragState &&
        typeof document !== "undefined" &&
        createPortal(
          <SessionSummaryCard
            session={hoverSummary.session}
            left={hoverSummary.left}
            top={hoverSummary.top}
            isRunning={isSessionRunning(hoverSummary.session)}
            isPinned={org.pinned.includes(getSessionOrgKey(hoverSummary.session))}
            groupName={org.sessionGroup[getSessionOrgKey(hoverSummary.session)] ?? null}
            nowTick={nowTick}
          />,
          document.body
        )}

      {/* Portaled Floating Drag Preview Pill */}
      {dragState &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="pointer-events-none fixed z-[140] max-w-[232px] rounded-lg px-2.5 py-1.5 flex items-center gap-2 select-none"
            style={{
              left: Math.min(dragState.x + 12, window.innerWidth - 244),
              top: Math.max(8, dragState.y - 16),
              background: "var(--bg-elevated)",
              border: "1px solid var(--border-strong)",
              boxShadow: "var(--shadow-popover)",
            }}
          >
            <span
              className="truncate text-[12px] font-medium"
              style={{ color: "var(--text-primary)" }}
            >
              {dragState.session.name ||
                dragState.session.firstMessage ||
                t("sidebar.untitledSession")}
            </span>
            {dragState.overTarget && (
              <span
                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  background: "var(--session-active-bg)",
                  color: "var(--session-running-dot)",
                }}
              >
                {dragState.overTarget.kind === "custom"
                  ? t("sidebar.dropToGroup", {
                      name: dragState.overTarget.groupName,
                    })
                  : dragState.overTarget.kind === "pinned"
                  ? t("sidebar.dropToPinned")
                  : dragState.overTarget.kind === "archived"
                  ? t("sidebar.dropToArchived")
                  : t("sidebar.dropToUngrouped")}
              </span>
            )}
          </div>,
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
