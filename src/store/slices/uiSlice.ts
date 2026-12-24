import type { StoreApi } from "zustand";
import { backend } from "../../lib/tauri";
import {
  loadSavedLocaleSetting,
  LOCALE_STORAGE_KEY,
  resolveLocale,
} from "../../i18n/core";
import {
  applyDocumentLang,
  applyDocumentTheme,
  loadSavedThemeSetting,
  loadSavedZoom,
  resolveTheme,
  THEME_SETTING_STORAGE_KEY,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  ZOOM_STORAGE_KEY,
} from "../preferences";
import type { PiDesktopStore, ToastAction, ToastNotice, UiSlice } from "../types";

let zoomHudTimer: ReturnType<typeof setTimeout> | null = null;

interface UiSliceDeps {
  set: StoreApi<PiDesktopStore>["setState"];
  get: StoreApi<PiDesktopStore>["getState"];
  pushToast: (
    message: string,
    level?: ToastNotice["level"],
    action?: ToastAction
  ) => void;
}

export function createUiSlice({ set, get, pushToast }: UiSliceDeps): UiSlice {
  const initialThemeSetting = loadSavedThemeSetting();
  const initialLocaleSetting = loadSavedLocaleSetting();

  return {
    sidebarOpen: true,
    windowFullscreen: false,
    themeSetting: initialThemeSetting,
    theme: resolveTheme(initialThemeSetting),
    localeSetting: initialLocaleSetting,
    locale: resolveLocale(initialLocaleSetting),
    uiZoom: loadSavedZoom(),
    zoomHudVisible: false,
    toolsExpanded: false,
    thinkingVisible: false,
    showLinkUrls: false,
    scrollToBottomNonce: 0,
    activeModal: null,
    closeConfirmOpen: false,
    transcriptSearchOpen: false,
    transcriptSearchQuery: "",
    rpcInspectorOpen: false,
    toasts: [],

    setSidebarOpen: (open) => set({ sidebarOpen: open }),
    setWindowFullscreen: (fullscreen) => set({ windowFullscreen: fullscreen }),
    setActiveModal: (modal) => set({ activeModal: modal }),
    setCloseConfirmOpen: (open) => set({ closeConfirmOpen: open }),

    setLocale: (setting) => {
      const resolved = resolveLocale(setting);
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(LOCALE_STORAGE_KEY, setting);
      }
      applyDocumentLang(resolved);
      set({ localeSetting: setting, locale: resolved });
    },

    setThemeSetting: (setting) => {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(THEME_SETTING_STORAGE_KEY, setting);
      }
      const resolved = resolveTheme(setting);
      applyDocumentTheme(resolved);
      set({ themeSetting: setting, theme: resolved });
    },

    syncSystemTheme: () => {
      if (get().themeSetting !== "system") return;
      const resolved = resolveTheme("system");
      applyDocumentTheme(resolved);
      set({ theme: resolved });
    },

    setUiZoom: async (factor, showHud = true) => {
      const clamped =
        Math.round(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, factor)) * 100) / 100;
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(ZOOM_STORAGE_KEY, String(clamped));
      }
      set({ uiZoom: clamped, zoomHudVisible: showHud });
      await backend.setWebviewZoom(clamped);
      if (showHud) {
        if (zoomHudTimer) clearTimeout(zoomHudTimer);
        zoomHudTimer = setTimeout(() => {
          set({ zoomHudVisible: false });
        }, 1200);
      }
    },

    zoomIn: async () => {
      await get().setUiZoom(get().uiZoom + ZOOM_STEP, true);
    },

    zoomOut: async () => {
      await get().setUiZoom(get().uiZoom - ZOOM_STEP, true);
    },

    resetZoom: async () => {
      await get().setUiZoom(1, true);
    },

    toggleToolsExpanded: () => set((s) => ({ toolsExpanded: !s.toolsExpanded })),
    requestScrollToBottom: () =>
      set((s) => ({ scrollToBottomNonce: s.scrollToBottomNonce + 1 })),
    toggleThinkingVisible: () =>
      set((s) => ({ thinkingVisible: !s.thinkingVisible })),
    setTranscriptSearchOpen: (open) =>
      set({
        transcriptSearchOpen: open,
        transcriptSearchQuery: open ? get().transcriptSearchQuery : "",
      }),
    setTranscriptSearchQuery: (q) => set({ transcriptSearchQuery: q }),
    setRpcInspectorOpen: (open) => set({ rpcInspectorOpen: open }),
    pushToast,
    dismissToast: (id) =>
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  };
}
