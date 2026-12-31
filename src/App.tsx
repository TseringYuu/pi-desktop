import React, { Suspense, lazy, useEffect, useRef } from "react";
import { ArrowUpCircle, PanelLeft, RefreshCw, X } from "lucide-react";
import { usePiStore } from "./store/usePiStore";
import { Sidebar } from "./components/Sidebar";
import { ChatView } from "./components/ChatView";
import { Composer } from "./components/Composer";
import { ExtensionUIDialog } from "./components/ExtensionUIDialog";
import { BootSplash } from "./components/BootSplash";
import { PiInstallOverlay } from "./components/PiInstallOverlay";
import { ContextMenuHost } from "./components/ui/ContextMenu";
import { FileDropOverlay } from "./components/FileDropOverlay";
import { ConfirmDialog } from "./components/Modals/ConfirmDialog";
import { basename } from "./lib/relative-time";
import { matchesPiAction } from "./lib/keybindings";
import { isMacPlatform } from "./lib/platform";
import { isSessionRuntimeBusy } from "./lib/session-runtime";
import { backend, isTauriRuntime } from "./lib/tauri";
import { translate, useI18n } from "./i18n";
import { Slot, useExtensionHostStore } from "./sdk";

const SettingsModal = lazy(() =>
  import("./components/Modals/SettingsModal").then((m) => ({
    default: m.SettingsModal,
  }))
);
const TreeModal = lazy(() =>
  import("./components/Modals/TreeModal").then((m) => ({
    default: m.TreeModal,
  }))
);
const AuthModal = lazy(() =>
  import("./components/Modals/AuthModal").then((m) => ({
    default: m.AuthModal,
  }))
);
const ExtensionsModal = lazy(() =>
  import("./components/Modals/ExtensionsModal").then((m) => ({
    default: m.ExtensionsModal,
  }))
);
const RpcInspectorDrawer = lazy(() =>
  import("./components/Modals/RpcInspectorDrawer").then((m) => ({
    default: m.RpcInspectorDrawer,
  }))
);
const BugReportModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.BugReportModal,
  }))
);
const ChangelogModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.ChangelogModal,
  }))
);
const ForkModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.ForkModal,
  }))
);
const HotkeysModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.HotkeysModal,
  }))
);
const ResumeModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.ResumeModal,
  }))
);
const ScopedModelsModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.ScopedModelsModal,
  }))
);
const SessionInfoModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.SessionInfoModal,
  }))
);
const TrustModal = lazy(() =>
  import("./components/Modals/SessionModals").then((m) => ({
    default: m.TrustModal,
  }))
);

export const App: React.FC = () => {
  const { t } = useI18n();
  const initialized = usePiStore((s) => s.initialized);
  const failedWithoutRuntime = usePiStore((s) => s.startupFailed && s.activeRuntimeId === null);
  const bootstrap = usePiStore((s) => s.bootstrap);
  const sidebarOpen = usePiStore((s) => s.sidebarOpen);
  const windowFullscreen = usePiStore((s) => s.windowFullscreen);
  const setSidebarOpen = usePiStore((s) => s.setSidebarOpen);
  const sessionState = usePiStore((s) => s.sessionState);
  const loadingSession = usePiStore((s) => s.loadingSession);
  const extensionStatuses = usePiStore((s) => s.extensionStatuses);
  const activeModal = usePiStore((s) => s.activeModal);
  const setActiveModal = usePiStore((s) => s.setActiveModal);
  const closeConfirmOpen = usePiStore((s) => s.closeConfirmOpen);
  const setCloseConfirmOpen = usePiStore((s) => s.setCloseConfirmOpen);
  const confirmAppExit = usePiStore((s) => s.confirmAppExit);
  const rpcInspectorOpen = usePiStore((s) => s.rpcInspectorOpen);
  const cwd = usePiStore((s) => s.cwd);
  const theme = usePiStore((s) => s.theme);
  const locale = usePiStore((s) => s.locale);
  const streamingAssistant = usePiStore((s) => s.streamingAssistant);
  const activeTools = usePiStore((s) => s.activeTools);
  const liveBash = usePiStore((s) => s.liveBash);
  const retryNotice = usePiStore((s) => s.retryNotice);
  const compactionReason = usePiStore((s) => s.compactionReason);
  const backgroundSessions = usePiStore((s) => s.backgroundSessions);
  const uiZoom = usePiStore((s) => s.uiZoom);
  const zoomHudVisible = usePiStore((s) => s.zoomHudVisible);
  const piUpdateStatus = usePiStore((s) => s.piUpdateStatus);
  const piUpgrading = usePiStore((s) => s.piUpgrading);
  const piUpgradeNeedsReload = usePiStore((s) => s.piUpgradeNeedsReload);
  const piUpdatePillDismissed = usePiStore((s) => s.piUpdatePillDismissed);
  const dismissPiUpdatePill = usePiStore((s) => s.dismissPiUpdatePill);
  const reloadRuntime = usePiStore((s) => s.reloadRuntime);

  const lastEscTimeRef = useRef<number>(0);

  useEffect(() => {
    void bootstrap();
    void useExtensionHostStore.getState().init();
  }, [bootstrap]);

  // Follow OS system Dark/Light mode live when desktop appearance is set to "system"
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => usePiStore.getState().syncSystemTheme();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Sync native OS window chrome (e.g. Windows 11 dark/light title bar) with app theme
  useEffect(() => {
    void backend.setWindowTheme(theme);
  }, [theme]);

  // Track native window fullscreen state so macOS traffic-light top/left insets collapse cleanly
  useEffect(() => {
    let active = true;
    let rafId: number | null = null;
    let unlisten: (() => void) | null = null;

    const syncFullscreen = () => {
      void backend.isWindowFullscreen().then((fs) => {
        if (!active) return;
        if (usePiStore.getState().windowFullscreen !== fs) {
          usePiStore.getState().setWindowFullscreen(fs);
        }
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncFullscreen();
      });
    };

    syncFullscreen();
    void backend
      .onWindowFullscreen((fs) => {
        if (active) usePiStore.getState().setWindowFullscreen(fs);
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });

    window.addEventListener("resize", scheduleSync);
    document.addEventListener("fullscreenchange", scheduleSync);

    return () => {
      active = false;
      if (rafId !== null) cancelAnimationFrame(rafId);
      unlisten?.();
      window.removeEventListener("resize", scheduleSync);
      document.removeEventListener("fullscreenchange", scheduleSync);
    };
  }, []);

  // Intercept window close / Cmd+Q / Dock Quit and present a friendly confirmation dialog
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    void backend
      .onAppCloseRequested(() => {
        if (active) {
          usePiStore.getState().requestAppExit();
        }
      })
      .then((fn) => {
        if (active) {
          unlisten = fn;
          void backend.setCloseGuardReady(true);
        } else {
          fn();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      void backend.setCloseGuardReady(false);
      unlisten?.();
    };
  }, []);

  // Harden desktop WebView: disable file-drop navigation and pinch-zoom
  // (contextmenu suppression & link/file menus are handled globally by ContextMenuHost)
  useEffect(() => {
    const preventDragNav = (e: DragEvent) => {
      e.preventDefault();
    };
    const preventGesture = (e: Event) => {
      e.preventDefault();
    };
    const preventWheelZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };

    window.addEventListener("dragover", preventDragNav);
    window.addEventListener("drop", preventDragNav);
    window.addEventListener("gesturestart", preventGesture);
    window.addEventListener("gesturechange", preventGesture);
    window.addEventListener("wheel", preventWheelZoom, { passive: false });

    return () => {
      window.removeEventListener("dragover", preventDragNav);
      window.removeEventListener("drop", preventDragNav);
      window.removeEventListener("gesturestart", preventGesture);
      window.removeEventListener("gesturechange", preventGesture);
      window.removeEventListener("wheel", preventWheelZoom);
    };
  }, []);

  // Global Pi CLI + Desktop Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!usePiStore.getState().initialized) return;
      if (e.isComposing || e.key === "Process" || e.keyCode === 229) return;
      const store = usePiStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const lowerKey = e.key.toLowerCase();

      // Suppress browser-only shortcuts (reload, print, save, view-source, browser history nav, native find)
      if (
        e.key === "F5" ||
        e.key === "F3" ||
        e.key === "F7" ||
        (mod && (lowerKey === "r" || lowerKey === "s" || lowerKey === "u" || lowerKey === "g")) ||
        (e.metaKey && !e.ctrlKey && (lowerKey === "p" || e.key === "[" || e.key === "]")) ||
        (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight"))
      ) {
        e.preventDefault();
        return;
      }

      // Redirect Cmd/Ctrl + F to in-app transcript search instead of WebView native find bar
      if (mod && !e.shiftKey && !e.altKey && lowerKey === "f") {
        e.preventDefault();
        if (!store.activeModal && store.extensionDialogs.length === 0) {
          store.setTranscriptSearchOpen(true);
        }
        return;
      }

      // Cmd/Ctrl + =/+ -> Zoom In, Cmd/Ctrl + - -> Zoom Out, Cmd/Ctrl + 0 -> Reset Zoom
      if (mod && !e.altKey) {
        if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") {
          e.preventDefault();
          void store.zoomIn();
          return;
        }
        if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") {
          e.preventDefault();
          void store.zoomOut();
          return;
        }
        if ((e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") && !e.shiftKey) {
          e.preventDefault();
          void store.resetZoom();
          return;
        }
      }

      // Cmd/Ctrl + Shift + E -> Open Pi Desktop Extensions Manager (always reachable, never hijackable)
      if (mod && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        store.setActiveModal(
          store.activeModal?.type === "extensions" ? null : { type: "extensions" }
        );
        return;
      }

      // Cmd/Ctrl + Shift + D -> Toggle RPC Wire Inspector (dev debug tool)
      if (mod && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        store.setRpcInspectorOpen(!store.rpcInspectorOpen);
        return;
      }

      // Cmd/Ctrl + B -> Toggle Sidebar
      if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        store.setSidebarOpen(!store.sidebarOpen);
        return;
      }

      // Cmd/Ctrl + N -> New Session
      if (mod && !e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        void store.startNewSession();
        return;
      }

      const kb = store.keybindings;

      // Transcript Search (honors `tui.altScreen.search` from keybindings.json; default Ctrl+Shift+F / Cmd+Shift+F)
      if (matchesPiAction(e, "tui.altScreen.search", kb)) {
        e.preventDefault();
        store.setTranscriptSearchOpen(!store.transcriptSearchOpen);
        return;
      }

      // Skip Pi CLI editor shortcuts while a modal is open
      if (store.activeModal || store.extensionDialogs.length > 0) return;

      // Global Composer Undo / Redo when focus is outside the textarea (e.g. after clicking × on a file/image block)
      if (!e.defaultPrevented) {
        const active = document.activeElement as HTMLElement | null;
        const inTextControl =
          active &&
          (active.tagName === "INPUT" ||
            active.tagName === "TEXTAREA" ||
            active.isContentEditable);
        if (!inTextControl) {
          if (mod && !e.altKey && !e.shiftKey && lowerKey === "z") {
            e.preventDefault();
            window.dispatchEvent(new CustomEvent("pi-desktop:composer-undo"));
            return;
          }
          if (
            (mod && !e.altKey && e.shiftKey && lowerKey === "z") ||
            (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && lowerKey === "y")
          ) {
            e.preventDefault();
            window.dispatchEvent(new CustomEvent("pi-desktop:composer-redo"));
            return;
          }
        }
      }

      // Optional Pi CLI session actions bound via keybindings.json
      if (matchesPiAction(e, "app.session.new", kb)) {
        e.preventDefault();
        void store.startNewSession();
        return;
      }
      if (matchesPiAction(e, "app.session.tree", kb)) {
        e.preventDefault();
        void store.loadTree().then(() => store.setActiveModal({ type: "tree" }));
        return;
      }
      if (matchesPiAction(e, "app.session.fork", kb)) {
        e.preventDefault();
        void store.loadForkCandidates().then(() => store.setActiveModal({ type: "fork" }));
        return;
      }
      if (matchesPiAction(e, "app.session.resume", kb)) {
        e.preventDefault();
        store.setActiveModal({ type: "resume" });
        return;
      }

      // Open Model & Thinking Selector (`app.model.select`, default Ctrl+L)
      if (matchesPiAction(e, "app.model.select", kb)) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("pi-desktop:open-model-picker"));
        return;
      }

      // Cycle Model (`app.model.cycleForward`, default Ctrl+P)
      if (matchesPiAction(e, "app.model.cycleForward", kb)) {
        e.preventDefault();
        void store.cycleModel();
        return;
      }

      // Cycle Thinking Level (`app.thinking.cycle`, default Shift+Tab)
      if (matchesPiAction(e, "app.thinking.cycle", kb)) {
        e.preventDefault();
        void store.cycleThinkingLevel();
        return;
      }

      // Toggle Reasoning / Thinking Visibility (`app.thinking.toggle`, default Ctrl+T)
      if (matchesPiAction(e, "app.thinking.toggle", kb)) {
        e.preventDefault();
        const nextVisible = !store.thinkingVisible;
        store.toggleThinkingVisible();
        store.pushToast(
          translate(
            store.locale,
            nextVisible ? "toast.thinkingShown" : "toast.thinkingHidden"
          ),
          "info"
        );
        return;
      }

      // Expand / Collapse Tool Output (`app.tools.expand`, default Ctrl+O)
      if (matchesPiAction(e, "app.tools.expand", kb)) {
        e.preventDefault();
        store.toggleToolsExpanded();
        return;
      }

      // Copy Last Assistant Message (`app.message.copy`, default Ctrl+X)
      if (matchesPiAction(e, "app.message.copy", kb)) {
        const sel = window.getSelection()?.toString();
        const activeEl = document.activeElement;
        const hasInputSelection =
          (activeEl instanceof HTMLTextAreaElement ||
            activeEl instanceof HTMLInputElement) &&
          activeEl.selectionStart !== null &&
          activeEl.selectionEnd !== null &&
          activeEl.selectionStart !== activeEl.selectionEnd;
        if (!sel && !hasInputSelection) {
          e.preventDefault();
          void store.copyLastAssistant();
        }
        return;
      }

      // Jump between user prompts (`tui.altScreen.previousPrompt` / `tui.altScreen.nextPrompt`)
      const jumpPrev = matchesPiAction(e, "tui.altScreen.previousPrompt", kb);
      const jumpNext = !jumpPrev && matchesPiAction(e, "tui.altScreen.nextPrompt", kb);
      if (jumpPrev || jumpNext) {
        e.preventDefault();
        const nodes = Array.from(document.querySelectorAll<HTMLElement>("[data-user-message]"));
        if (nodes.length === 0) return;
        const viewMid = window.innerHeight * 0.45;
        if (jumpPrev) {
          const prev = [...nodes].reverse().find((n) => n.getBoundingClientRect().top < viewMid - 20);
          (prev ?? nodes[0]).scrollIntoView({ behavior: "smooth", block: "center" });
        } else {
          const next = nodes.find((n) => n.getBoundingClientRect().top > viewMid + 20);
          (next ?? nodes[nodes.length - 1]).scrollIntoView({ behavior: "smooth", block: "center" });
        }
        return;
      }

      // Interrupt (`app.interrupt`, default Escape) -> Abort active run/bash/retry, or double-Esc on empty editor -> /tree or /fork
      if (matchesPiAction(e, "app.interrupt", kb)) {
        if (store.sessionState?.isStreaming || store.liveBash?.running || store.retryNotice) {
          e.preventDefault();
          void store.abortActive();
          return;
        }
        if (
          !store.composerText.trim() &&
          store.composerFiles.length === 0 &&
          store.composerAttachments.length === 0
        ) {
          const now = Date.now();
          if (now - lastEscTimeRef.current < 450) {
            lastEscTimeRef.current = 0;
            const action = String(
              store.settings?.project?.doubleEscapeAction ??
                store.settings?.user?.doubleEscapeAction ??
                "tree"
            );
            if (action === "tree") {
              void store.loadTree().then(() => store.setActiveModal({ type: "tree" }));
            } else if (action === "fork") {
              void store.loadForkCandidates().then(() => store.setActiveModal({ type: "fork" }));
            }
          } else {
            lastEscTimeRef.current = now;
          }
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Route macOS native Edit -> Undo / Redo menu events to Composer (or native input in modals)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];

    const routeEditCommand = (kind: "undo" | "redo") => {
      const active = document.activeElement as HTMLElement | null;
      const isNonComposerInput =
        active &&
        !active.classList.contains("pi-composer-textarea") &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.isContentEditable);

      if (isNonComposerInput) {
        try {
          document.execCommand(kind);
        } catch {
          // Ignore unsupported environments
        }
        return;
      }

      const store = usePiStore.getState();
      if (!store.activeModal && store.extensionDialogs.length === 0) {
        window.dispatchEvent(
          new CustomEvent(
            kind === "undo"
              ? "pi-desktop:composer-undo"
              : "pi-desktop:composer-redo"
          )
        );
      }
    };

    void Promise.all([
      backend.onEditUndo(() => routeEditCommand("undo")),
      backend.onEditRedo(() => routeEditCommand("redo")),
    ])
      .then((fns) => {
        if (disposed) {
          fns.forEach((fn) => Promise.resolve(fn()).catch(() => {}));
        } else {
          unlisteners.push(...fns);
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      unlisteners.forEach((fn) => Promise.resolve(fn()).catch(() => {}));
    };
  }, []);

  const closeModal = () => setActiveModal(null);
  const statusBadges = Object.entries(extensionStatuses);
  const isStreaming = Boolean(sessionState?.isStreaming || streamingAssistant);
  const isAgentBusy = Boolean(
    isStreaming || Object.keys(activeTools).length > 0 || liveBash?.running
  );
  const isForegroundBusy = isSessionRuntimeBusy({
    sessionState,
    messages: [],
    streamingAssistant,
    activeTools,
    liveBash,
    steeringQueue: [],
    followUpQueue: [],
    retryNotice,
    compactionReason,
  });
  const runningSessionCount =
    (isForegroundBusy ? 1 : 0) +
    Object.values(backgroundSessions).filter(isSessionRuntimeBusy).length;
  const headerSessionName = loadingSession
    ? loadingSession.name || loadingSession.firstMessage || (cwd ? basename(cwd) : "")
    : sessionState?.sessionName || (cwd ? basename(cwd) : "");
  const headerSlotProps = {
    cwd,
    sessionName: headerSessionName,
    isStreaming,
  };

  return (
    <div
      data-pi-region="app"
      className="pi-region-app h-full w-full flex overflow-hidden"
    >
      {/* Left Minimal Sidebar */}
      {initialized && <Sidebar />}

      {/* Center Workbench Panel SDK Slot (3D Studio, Design Canvas, Live Preview, etc.) */}
      <Slot
        name="layout.centerPanel"
        props={{ cwd, theme, locale, isAgentBusy }}
      />

      {/* Main Conversation Column */}
      <main data-pi-region="main" className="flex-1 min-w-0 h-full flex flex-col">
        {/* Ultra-minimal top titlebar / window drag strip — clears macOS traffic lights when windowed, aligns cleanly with Sidebar search row in fullscreen & Windows/Linux */}
        <header
          data-pi-region="header"
          data-tauri-drag-region
          className="shrink-0 select-none"
          style={{
            height:
              isMacPlatform() && !windowFullscreen
                ? `${Math.max(36 / uiZoom, 32)}px`
                : "46px",
            transition: "height 160ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <div
            data-tauri-drag-region
            className="flex items-center justify-between pr-4"
            style={{
              height:
                isMacPlatform() && !windowFullscreen ? `${29 / uiZoom}px` : "100%",
              paddingLeft:
                !isMacPlatform() || windowFullscreen || sidebarOpen
                  ? "14px"
                  : `${Math.round(78 / uiZoom)}px`,
              transition: "padding-left 160ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                disabled={!initialized}
                onClick={() => setSidebarOpen(!sidebarOpen)}
                className="inline-flex items-center justify-center w-6 h-6 rounded-md border-none bg-transparent cursor-pointer transition-colors shrink-0"
                style={{ color: "var(--text-tertiary)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                  e.currentTarget.style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--text-tertiary)";
                }}
                title={t("sidebar.toggle")}
                aria-label={t("sidebar.toggle")}
              >
                <PanelLeft size={14.5} />
              </button>

              <span
                data-tauri-drag-region
                className="truncate text-[12.5px] leading-none font-medium"
                style={{ color: "var(--text-secondary)" }}
              >
                {headerSessionName}
              </span>
              <Slot name="header.left" props={headerSlotProps} />
            </div>

            <div className="flex items-center justify-center gap-1.5 min-w-0">
              <Slot name="header.center" props={headerSlotProps} />
            </div>

            {/* Extension setStatus badges, Pi CLI update pill & header.right SDK slot */}
            <div className="flex items-center gap-2 min-w-0">
              <Slot name="header.right" props={headerSlotProps} />
              {piUpgrading ? (
                <button
                  type="button"
                  onClick={() => setActiveModal({ type: "settings" })}
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition-colors"
                  style={{
                    background: "var(--bg-surface)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-medium)",
                  }}
                  title={t("piUpdate.upgradingTitle")}
                >
                  <RefreshCw size={11} className="animate-spin shrink-0" />
                  <span>{t("piUpdate.upgradingPill")}</span>
                </button>
              ) : piUpgradeNeedsReload ? (
                <button
                  type="button"
                  onClick={() => void reloadRuntime()}
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium cursor-pointer transition-colors"
                  style={{
                    background: "rgba(99, 179, 130, 0.14)",
                    color: "var(--status-ok)",
                    border: "1px solid rgba(99, 179, 130, 0.32)",
                  }}
                  title={t("piUpdate.reloadNeededHint")}
                >
                  <RefreshCw size={11} className="shrink-0" />
                  <span>{t("piUpdate.reloadPill")}</span>
                </button>
              ) : (piUpdateStatus?.isOlderThanCompat || piUpdateStatus?.hasUpdate) &&
                !piUpdatePillDismissed ? (
                <div
                  className="inline-flex items-center rounded-full overflow-hidden text-[11px]"
                  style={{
                    background: piUpdateStatus.isOlderThanCompat
                      ? "rgba(222, 176, 86, 0.13)"
                      : "var(--bg-surface)",
                    border: `1px solid ${
                      piUpdateStatus.isOlderThanCompat
                        ? "rgba(222, 176, 86, 0.34)"
                        : "var(--border-medium)"
                    }`,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => setActiveModal({ type: "settings" })}
                    className="inline-flex items-center gap-1 pl-2 pr-1.5 py-0.5 border-none bg-transparent cursor-pointer font-medium"
                    style={{
                      color: piUpdateStatus.isOlderThanCompat
                        ? "var(--status-warn)"
                        : "var(--text-secondary)",
                    }}
                    title={t("piUpdate.pillTooltip", {
                      current: piUpdateStatus.currentVersion ?? "?",
                      target:
                        piUpdateStatus.latestVersion ?? piUpdateStatus.compatVersion,
                    })}
                  >
                    <ArrowUpCircle size={11.5} className="shrink-0" />
                    <span className="font-mono">
                      Pi {piUpdateStatus.latestVersion ?? piUpdateStatus.compatVersion}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => dismissPiUpdatePill()}
                    className="inline-flex items-center justify-center pr-1.5 pl-0.5 py-0.5 border-none bg-transparent cursor-pointer opacity-70 hover:opacity-100"
                    style={{
                      color: piUpdateStatus.isOlderThanCompat
                        ? "var(--status-warn)"
                        : "var(--text-tertiary)",
                    }}
                    aria-label={t("common.close")}
                  >
                    <X size={10.5} />
                  </button>
                </div>
              ) : null}
              {statusBadges.map(([k, text]) => (
                <span
                  key={k}
                  className="truncate max-w-[200px] rounded-md px-2 py-0.5 text-[11px] font-mono"
                  style={{
                    background: "var(--bg-surface)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {text}
                </span>
              ))}
            </div>
          </div>
        </header>

        {/* Transcript Canvas */}
        <ChatView />

        {/* Composer */}
        <BootSplash />
        {initialized && !failedWithoutRuntime && <Composer />}

        {/* Dockable Bottom Panel SDK Slot */}
        <Slot
          name="layout.bottomPanel"
          props={{ cwd, theme, locale, isAgentBusy }}
        />
      </main>

      {/* Dockable Right Panel SDK Slot (File Explorer, Preview, Outline, etc.) */}
      <Slot
        name="layout.rightPanel"
        props={{ cwd, theme, locale, isAgentBusy }}
      />

      {/* Optional Dev RPC Inspector Drawer (Cmd+Shift+D) */}
      {rpcInspectorOpen && (
        <Suspense fallback={null}>
          <RpcInspectorDrawer />
        </Suspense>
      )}

      {/* Extension UI Dialogs & Toasts */}
      <ExtensionUIDialog />

      {/* Global Link & File Right-Click Context Menu */}
      <ContextMenuHost />

      {/* Global Native OS & HTML5 File Drag-and-Drop Overlay */}
      <FileDropOverlay />

      {/* Global SDK Floating Overlay Layer (rendered below core modals so recovery UI is never obscured) */}
      <Slot
        name="overlay.floating"
        props={{ theme, locale, isAgentBusy }}
      />

      {/* Transient Zoom Percentage HUD */}
      {zoomHudVisible && (
        <div
          className="pointer-events-none fixed top-12 left-1/2 -translate-x-1/2 z-[90] rounded-full px-3.5 py-1 text-[12px] font-mono tabular-nums"
          style={{
            background: "var(--bg-elevated)",
            color: "var(--text-primary)",
            boxShadow: "var(--shadow-popover)",
          }}
        >
          {t("zoom.hud", { pct: Math.round(uiZoom * 100) })}
        </div>
      )}

      {/* Pi CLI Modals (code-split via React.lazy) */}
      {activeModal && (
        <Suspense fallback={null}>
          {activeModal.type === "settings" && <SettingsModal onClose={closeModal} />}
          {activeModal.type === "tree" && <TreeModal onClose={closeModal} />}
          {activeModal.type === "session" && <SessionInfoModal onClose={closeModal} />}
          {activeModal.type === "scoped-models" && (
            <ScopedModelsModal onClose={closeModal} />
          )}
          {activeModal.type === "auth" && (
            <AuthModal
              initialProvider={activeModal.initialProvider}
              mode={activeModal.mode}
              onClose={closeModal}
            />
          )}
          {activeModal.type === "fork" && <ForkModal onClose={closeModal} />}
          {activeModal.type === "hotkeys" && <HotkeysModal onClose={closeModal} />}
          {activeModal.type === "changelog" && (
            <ChangelogModal onClose={closeModal} />
          )}
          {activeModal.type === "bug" && (
            <BugReportModal
              initialDescription={activeModal.initialDescription}
              onClose={closeModal}
            />
          )}
          {activeModal.type === "trust" && <TrustModal onClose={closeModal} />}
          {activeModal.type === "resume" && <ResumeModal onClose={closeModal} />}
          {activeModal.type === "extensions" && (
            <ExtensionsModal initialTab={activeModal.tab} onClose={closeModal} />
          )}
        </Suspense>
      )}

      {/* Friendly App Quit Confirmation Dialog */}
      {closeConfirmOpen && (
        <ConfirmDialog
          title={t("app.quitTitle")}
          description={t("app.quitDesc")}
          warning={
            runningSessionCount > 0
              ? t("app.quitRunningWarn", { count: runningSessionCount })
              : piUpgrading
              ? t("app.quitUpgradingWarn")
              : undefined
          }
          cancelLabel={t("app.quitCancel")}
          confirmLabel={t("app.quitConfirm")}
          danger={runningSessionCount > 0 || piUpgrading}
          onCancel={() => setCloseConfirmOpen(false)}
          onConfirm={confirmAppExit}
        />
      )}

      {/* Auto-install Pi CLI onboarding overlay when Pi is missing */}
      <PiInstallOverlay />


    </div>
  );
};
