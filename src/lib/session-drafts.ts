import type { ThinkingLevel } from "../protocol/pi-rpc";
import type {
  ComposerAttachment,
  ComposerFileAttachment,
} from "../store/types";
import { formatRelativeToWorkspace } from "./context-targets";
import { splitPathDisplay } from "./file-mentions";

export const NEW_SESSION_DRAFT_KEY = "__new__";
export const SESSION_DRAFTS_STORAGE_KEY = "pi_desktop_session_drafts_v1";

const MAX_PERSISTED_DRAFTS = 40;
const MAX_PERSISTED_JSON_CHARS = 2_400_000;

export interface DraftModelRef {
  provider: string;
  id: string;
}

export interface SessionDraft {
  text: string;
  attachments: ComposerAttachment[];
  files: ComposerFileAttachment[];
  /** Selected workspace directory for this draft */
  cwd: string | null;
  /** Explicitly chosen model for this draft */
  model: DraftModelRef | null;
  /** Explicitly chosen thinking intensity for this draft */
  thinkingLevel: ThinkingLevel | null;
  updatedAt: number;
}

export function normalizeDraftPath(raw: string): string {
  return raw.trim().replace(/\\/g, "/");
}

export function getSessionDraftKeyForSummary(session: {
  id: string;
  path: string;
}): string {
  if (session.path && session.path.trim()) {
    return normalizeDraftPath(session.path);
  }
  return `id:${session.id}`;
}

export function getSessionDraftKeyForPath(sessionPath: string): string {
  return normalizeDraftPath(sessionPath);
}

/**
 * Determines whether the currently active foreground session is still an unsaved
 * "New Session" (zero messages and not yet backed by a known saved session on disk).
 */
export function isUnsavedNewSession(params: {
  messagesCount: number;
  hasStreaming: boolean;
  hasLiveBash: boolean;
  sessionFile?: string | null;
  sessionId?: string | null;
  knownSessions?: ReadonlyArray<{ id: string; path: string }>;
}): boolean {
  if (params.messagesCount > 0 || params.hasStreaming || params.hasLiveBash) {
    return false;
  }
  if (params.knownSessions && params.knownSessions.length > 0) {
    const normFile = params.sessionFile
      ? normalizeDraftPath(params.sessionFile)
      : null;
    for (const s of params.knownSessions) {
      if (normFile && s.path && normalizeDraftPath(s.path) === normFile) {
        return false;
      }
      if (params.sessionId && s.id && s.id === params.sessionId) {
        return false;
      }
    }
  }
  return true;
}

export function resolveActiveSessionDraftKey(params: {
  messagesCount: number;
  hasStreaming: boolean;
  hasLiveBash: boolean;
  sessionFile?: string | null;
  processSessionPath?: string | null;
  sessionId?: string | null;
  knownSessions?: ReadonlyArray<{ id: string; path: string }>;
}): string {
  if (
    isUnsavedNewSession({
      messagesCount: params.messagesCount,
      hasStreaming: params.hasStreaming,
      hasLiveBash: params.hasLiveBash,
      sessionFile: params.sessionFile ?? params.processSessionPath,
      sessionId: params.sessionId,
      knownSessions: params.knownSessions,
    })
  ) {
    return NEW_SESSION_DRAFT_KEY;
  }
  const path = params.sessionFile || params.processSessionPath;
  if (path && path.trim()) {
    return normalizeDraftPath(path);
  }
  if (params.sessionId && params.sessionId.trim()) {
    return `id:${params.sessionId.trim()}`;
  }
  return NEW_SESSION_DRAFT_KEY;
}

export function hasDraftComposerContent(
  draft?: SessionDraft | null
): boolean {
  if (!draft) return false;
  return (
    draft.text.trim().length > 0 ||
    draft.attachments.length > 0 ||
    draft.files.length > 0
  );
}

export function hasAnyDraftState(
  draft?: SessionDraft | null,
  key?: string
): boolean {
  if (!draft) return false;
  if (hasDraftComposerContent(draft)) return true;
  if (draft.model !== null || draft.thinkingLevel !== null) return true;
  if (key === NEW_SESSION_DRAFT_KEY && Boolean(draft.cwd)) return true;
  return false;
}

export function createEmptyDraft(): SessionDraft {
  return {
    text: "",
    attachments: [],
    files: [],
    cwd: null,
    model: null,
    thinkingLevel: null,
    updatedAt: Date.now(),
  };
}

/**
 * Recompute workspace-relative display paths when a draft switches to a different workspace.
 */
export function recomputeDraftFilesForWorkspace(
  files: ComposerFileAttachment[],
  newCwd: string | null
): ComposerFileAttachment[] {
  if (files.length === 0) return files;
  const normCwd = newCwd ? newCwd.replace(/\\/g, "/") : null;
  return files.map((file) => {
    const normPath = file.path.trim().replace(/\\/g, "/");
    const rel = formatRelativeToWorkspace(normPath, normCwd);
    let displayPath = rel ?? file.path.trim();
    if (
      file.isDir &&
      !displayPath.endsWith("/") &&
      !displayPath.endsWith("\\")
    ) {
      displayPath = `${displayPath}/`;
    }
    const info = splitPathDisplay(displayPath);
    return {
      ...file,
      displayPath,
      name: info.name,
      parentDir: info.parentDir,
    };
  });
}

function sanitizeDraft(raw: unknown): SessionDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const text = typeof obj.text === "string" ? obj.text : "";
  const cwd =
    typeof obj.cwd === "string" && obj.cwd.trim() ? obj.cwd.trim() : null;

  let model: DraftModelRef | null = null;
  if (obj.model && typeof obj.model === "object") {
    const m = obj.model as Record<string, unknown>;
    if (
      typeof m.provider === "string" &&
      m.provider.trim() &&
      typeof m.id === "string" &&
      m.id.trim()
    ) {
      model = { provider: m.provider.trim(), id: m.id.trim() };
    }
  }

  const validLevels = new Set<ThinkingLevel>([
    "off",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  const thinkingLevel: ThinkingLevel | null =
    typeof obj.thinkingLevel === "string" &&
    validLevels.has(obj.thinkingLevel as ThinkingLevel)
      ? (obj.thinkingLevel as ThinkingLevel)
      : null;

  const attachments: ComposerAttachment[] = Array.isArray(obj.attachments)
    ? obj.attachments
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
        .map((a) => ({
          id: typeof a.id === "string" ? a.id : `att-${Math.random().toString(36).slice(2, 8)}`,
          name: typeof a.name === "string" ? a.name : "image",
          mimeType: typeof a.mimeType === "string" ? a.mimeType : "image/png",
          data: typeof a.data === "string" ? a.data : "",
          path: typeof a.path === "string" && a.path.trim() ? a.path : undefined,
        }))
        .filter((a) => Boolean(a.data || a.path))
    : [];

  const files: ComposerFileAttachment[] = Array.isArray(obj.files)
    ? obj.files
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
        .filter((f) => typeof f.path === "string" && f.path.trim().length > 0)
        .map((f) => {
          const path = (f.path as string).trim();
          const displayPath =
            typeof f.displayPath === "string" && f.displayPath.trim()
              ? f.displayPath.trim()
              : path;
          const isDir = Boolean(f.isDir);
          const info = splitPathDisplay(displayPath);
          return {
            id: typeof f.id === "string" ? f.id : `file-${Math.random().toString(36).slice(2, 8)}`,
            path,
            displayPath,
            name: typeof f.name === "string" && f.name ? f.name : info.name,
            parentDir:
              typeof f.parentDir === "string" || f.parentDir === null
                ? f.parentDir
                : info.parentDir,
            isDir,
          };
        })
    : [];

  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : Date.now();

  return {
    text,
    attachments,
    files,
    cwd,
    model,
    thinkingLevel,
    updatedAt,
  };
}

export function loadPersistedSessionDrafts(): Record<string, SessionDraft> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(SESSION_DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, SessionDraft> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!key) continue;
      const clean = sanitizeDraft(val);
      if (clean && hasAnyDraftState(clean, key)) {
        out[key] = clean;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePersistedSessionDrafts(
  drafts: Record<string, SessionDraft>
): void {
  if (typeof localStorage === "undefined") return;
  try {
    const entries = Object.entries(drafts)
      .filter(([key, d]) => hasAnyDraftState(d, key))
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_PERSISTED_DRAFTS);

    if (entries.length === 0) {
      localStorage.removeItem(SESSION_DRAFTS_STORAGE_KEY);
      return;
    }

    const toObj = (list: Array<[string, SessionDraft]>) => {
      const obj: Record<string, SessionDraft> = {};
      for (const [k, v] of list) obj[k] = v;
      return obj;
    };

    let serialized = JSON.stringify(toObj(entries));
    if (serialized.length > MAX_PERSISTED_JSON_CHARS) {
      // Strip inline base64 payloads exceeding localStorage budget while keeping path refs & metadata
      const compact = entries.map(([k, d]): [string, SessionDraft] => [
        k,
        {
          ...d,
          attachments: d.attachments
            .map((a) => (a.path ? { ...a, data: "" } : a))
            .filter((a) => Boolean(a.path || a.data.length < 200_000)),
        },
      ]);
      serialized = JSON.stringify(toObj(compact));
      if (serialized.length > MAX_PERSISTED_JSON_CHARS) {
        const textOnly = compact.map(([k, d]): [string, SessionDraft] => [
          k,
          { ...d, attachments: [] },
        ]);
        serialized = JSON.stringify(toObj(textOnly));
      }
    }

    localStorage.setItem(SESSION_DRAFTS_STORAGE_KEY, serialized);
  } catch {
    // Fallback on QuotaExceededError: persist without image data so text/files/model/workspace never fail
    try {
      const lite: Record<string, SessionDraft> = {};
      for (const [key, d] of Object.entries(drafts)) {
        if (!hasAnyDraftState(d, key)) continue;
        lite[key] = {
          ...d,
          attachments: d.attachments
            .filter((a) => Boolean(a.path))
            .map((a) => ({ ...a, data: "" })),
        };
      }
      localStorage.setItem(SESSION_DRAFTS_STORAGE_KEY, JSON.stringify(lite));
    } catch {
      // Ignore storage failures in restricted environments
    }
  }
}
