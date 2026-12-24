import type { ResolvedLocale } from "../i18n/core";
import type { SessionSummary } from "../lib/tauri";

export const ZOOM_STORAGE_KEY = "pi_desktop_ui_zoom";
export const ZOOM_MIN = 0.7;
export const ZOOM_MAX = 1.6;
export const ZOOM_STEP = 0.1;
export const HIDDEN_WORKSPACES_STORAGE_KEY = "pi_desktop_hidden_workspaces";
export const THEME_SETTING_STORAGE_KEY = "pi_desktop_theme_setting";
export const LAST_SESSION_STORAGE_KEY = "pi_desktop_last_session_v1";

export type ThemeSetting = "dark" | "light" | "system";

export type PersistedStartupTarget =
  | {
      mode: "session";
      path: string;
      id?: string | null;
      cwd: string;
    }
  | {
      mode: "new";
      cwd?: string | null;
    };

export function loadPersistedLastSession(): PersistedStartupTarget | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(LAST_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStartupTarget> | null;
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.mode === "session") {
      if (typeof parsed.path !== "string" || !parsed.path.trim()) return null;
      return {
        mode: "session",
        path: parsed.path,
        id: typeof parsed.id === "string" && parsed.id.trim() ? parsed.id : null,
        cwd: typeof parsed.cwd === "string" ? parsed.cwd : "",
      };
    }
    if (parsed.mode === "new") {
      return {
        mode: "new",
        cwd: typeof parsed.cwd === "string" && parsed.cwd.trim() ? parsed.cwd : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePersistedLastSession(
  target: PersistedStartupTarget | null
): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (!target) {
      localStorage.removeItem(LAST_SESSION_STORAGE_KEY);
      return;
    }
    localStorage.setItem(LAST_SESSION_STORAGE_KEY, JSON.stringify(target));
  } catch {
    // Non-fatal
  }
}

/**
 * Determine which session and workspace to open on app startup:
 * 1. If the user explicitly left an unsent New Session draft as their last view, preserve it.
 * 2. If a last-opened persisted session is recorded and still exists on disk, reopen that exact session.
 * 3. Otherwise fall back to the most recently active saved session (if any), or a fresh New Session.
 */
export function resolveStartupSessionTarget(params: {
  savedTarget: PersistedStartupTarget | null;
  allSessions: SessionSummary[];
  hasNewSessionDraft: boolean;
  newSessionDraftCwd?: string | null;
  savedCwd?: string | null;
  visibleWorkspaces: string[];
  defaultCwd: string;
}): {
  cwd: string;
  session: SessionSummary | null;
} {
  const {
    savedTarget,
    allSessions,
    hasNewSessionDraft,
    newSessionDraftCwd,
    savedCwd,
    visibleWorkspaces,
    defaultCwd,
  } = params;

  const fallbackCwd = savedCwd || visibleWorkspaces[0] || defaultCwd;

  if (savedTarget?.mode === "new" && hasNewSessionDraft) {
    return {
      cwd: newSessionDraftCwd || savedTarget.cwd || fallbackCwd,
      session: null,
    };
  }

  if (savedTarget?.mode === "session") {
    const byPath = allSessions.find((s) => s.path === savedTarget.path);
    const matched =
      byPath ??
      (savedTarget.id
        ? allSessions.find((s) => s.id === savedTarget.id)
        : undefined);
    if (matched) {
      return {
        cwd: matched.cwd || savedTarget.cwd || fallbackCwd,
        session: matched,
      };
    }
  }

  if (allSessions.length > 0) {
    const latest = allSessions[0];
    return {
      cwd: latest.cwd || fallbackCwd,
      session: latest,
    };
  }

  return {
    cwd: (hasNewSessionDraft ? newSessionDraftCwd : null) || fallbackCwd,
    session: null,
  };
}

export function loadSavedThemeSetting(): ThemeSetting {
  if (typeof localStorage === "undefined") return "dark";
  const explicit = localStorage.getItem(THEME_SETTING_STORAGE_KEY);
  if (explicit === "dark" || explicit === "light" || explicit === "system") {
    return explicit;
  }
  const legacy = localStorage.getItem("pi_desktop_theme");
  if (legacy === "dark" || legacy === "light") return legacy;
  return "dark";
}

export function hasExplicitSavedThemeSetting(): boolean {
  if (typeof localStorage === "undefined") return false;
  const v = localStorage.getItem(THEME_SETTING_STORAGE_KEY);
  return v === "dark" || v === "light" || v === "system";
}

export function loadHiddenWorkspaces(): Set<string> {
  if (typeof localStorage === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(HIDDEN_WORKSPACES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((v): v is string => typeof v === "string" && v.length > 0)
    );
  } catch {
    return new Set();
  }
}

export function saveHiddenWorkspaces(hidden: ReadonlySet<string>): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      HIDDEN_WORKSPACES_STORAGE_KEY,
      JSON.stringify(Array.from(hidden))
    );
  } catch {
    // Non-fatal
  }
}

export function filterVisibleWorkspaces(
  workspaces: string[],
  hidden: ReadonlySet<string>,
  activeCwd?: string
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of workspaces) {
    if (!w || seen.has(w)) continue;
    if (hidden.has(w) && w !== activeCwd) continue;
    seen.add(w);
    out.push(w);
  }
  if (activeCwd && !seen.has(activeCwd)) {
    out.unshift(activeCwd);
  }
  return out;
}

export function loadSavedZoom(): number {
  if (typeof localStorage === "undefined") return 1;
  const raw = Number(localStorage.getItem(ZOOM_STORAGE_KEY));
  if (!Number.isFinite(raw) || raw < ZOOM_MIN || raw > ZOOM_MAX) return 1;
  return Math.round(raw * 100) / 100;
}

export function applyDocumentLang(locale: ResolvedLocale): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
}

export function resolveTheme(settingTheme: unknown): "dark" | "light" {
  const raw =
    typeof settingTheme === "string" ? settingTheme.toLowerCase() : "dark";
  if (raw === "light") return "light";
  if (raw === "dark") return "dark";
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }
  return "dark";
}

export function applyDocumentTheme(theme: "dark" | "light"): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", theme);
  }
  try {
    // Cached so index.html can paint the correct canvas color before JS boots (no theme flash)
    localStorage.setItem("pi_desktop_theme", theme);
  } catch {
    // Non-fatal
  }
}
