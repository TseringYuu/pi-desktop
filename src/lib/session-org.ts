/**
 * Desktop-only session organization metadata (pin, archive, custom groups).
 * Persisted cleanly in localStorage so ~/.pi/agent/settings.json and Pi JSONL
 * session files remain 100% pure Pi CLI schema-compatible.
 */

export const SESSION_ORG_STORAGE_KEY = "pi_desktop_session_org_v1";

export interface SessionOrgState {
  /** Ordered list of pinned session keys */
  pinned: string[];
  /** Archived session keys */
  archived: string[];
  /** User-defined group names in display order */
  groups: string[];
  /** Map from session key -> group name */
  sessionGroup: Record<string, string>;
}

export function emptySessionOrg(): SessionOrgState {
  return {
    pinned: [],
    archived: [],
    groups: [],
    sessionGroup: {},
  };
}

export function getSessionOrgKey(session: { id?: string; path: string }): string {
  return session.id || session.path;
}

export function loadSessionOrg(): SessionOrgState {
  if (typeof localStorage === "undefined") return emptySessionOrg();
  try {
    const raw = localStorage.getItem(SESSION_ORG_STORAGE_KEY);
    if (!raw) return emptySessionOrg();
    const parsed = JSON.parse(raw) as Partial<SessionOrgState>;
    const pinned = Array.isArray(parsed.pinned)
      ? parsed.pinned.filter((x): x is string => typeof x === "string")
      : [];
    const archived = Array.isArray(parsed.archived)
      ? parsed.archived.filter((x): x is string => typeof x === "string")
      : [];
    const groups = Array.isArray(parsed.groups)
      ? parsed.groups
          .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          .map((x) => x.trim())
      : [];
    const sessionGroup: Record<string, string> = {};
    if (parsed.sessionGroup && typeof parsed.sessionGroup === "object") {
      for (const [k, v] of Object.entries(parsed.sessionGroup)) {
        if (typeof v === "string" && v.trim().length > 0) {
          sessionGroup[k] = v.trim();
        }
      }
    }
    return { pinned, archived, groups, sessionGroup };
  } catch {
    return emptySessionOrg();
  }
}

export function saveSessionOrg(state: SessionOrgState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(SESSION_ORG_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function toggleSessionPinned(state: SessionOrgState, key: string): SessionOrgState {
  const isPinned = state.pinned.includes(key);
  if (isPinned) {
    return {
      ...state,
      pinned: state.pinned.filter((k) => k !== key),
    };
  }
  // Pinning automatically unarchives the session so it becomes immediately visible
  return {
    ...state,
    pinned: [key, ...state.pinned],
    archived: state.archived.filter((k) => k !== key),
  };
}

export function toggleSessionArchived(state: SessionOrgState, key: string): SessionOrgState {
  const isArchived = state.archived.includes(key);
  if (isArchived) {
    return {
      ...state,
      archived: state.archived.filter((k) => k !== key),
    };
  }
  // Archiving automatically unpins the session
  return {
    ...state,
    archived: [key, ...state.archived],
    pinned: state.pinned.filter((k) => k !== key),
  };
}

export function assignSessionGroup(
  state: SessionOrgState,
  key: string,
  groupName: string | null
): SessionOrgState {
  const trimmed = groupName?.trim() || null;
  const nextMap = { ...state.sessionGroup };
  let nextGroups = state.groups;

  if (!trimmed) {
    delete nextMap[key];
  } else {
    nextMap[key] = trimmed;
    if (!nextGroups.includes(trimmed)) {
      nextGroups = [...nextGroups, trimmed];
    }
  }

  return {
    ...state,
    groups: nextGroups,
    sessionGroup: nextMap,
    // Assigning to an active custom group moves it out of pinned/archived so it appears in the group
    pinned: trimmed ? state.pinned.filter((k) => k !== key) : state.pinned,
    archived: trimmed ? state.archived.filter((k) => k !== key) : state.archived,
  };
}

export function deleteSessionGroup(
  state: SessionOrgState,
  groupName: string
): SessionOrgState {
  const nextMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(state.sessionGroup)) {
    if (v !== groupName) nextMap[k] = v;
  }
  return {
    ...state,
    groups: state.groups.filter((g) => g !== groupName),
    sessionGroup: nextMap,
  };
}

export type SessionDropTarget =
  | { kind: "pinned" }
  | { kind: "custom"; groupName: string }
  | { kind: "recency" }
  | { kind: "archived" };

export function moveSessionToDropTarget(
  state: SessionOrgState,
  key: string,
  target: SessionDropTarget
): SessionOrgState {
  switch (target.kind) {
    case "pinned":
      return {
        ...state,
        pinned: state.pinned.includes(key) ? state.pinned : [key, ...state.pinned],
        archived: state.archived.filter((k) => k !== key),
      };
    case "custom":
      return assignSessionGroup(state, key, target.groupName);
    case "recency": {
      const nextMap = { ...state.sessionGroup };
      delete nextMap[key];
      return {
        ...state,
        sessionGroup: nextMap,
        pinned: state.pinned.filter((k) => k !== key),
        archived: state.archived.filter((k) => k !== key),
      };
    }
    case "archived":
      return {
        ...state,
        archived: state.archived.includes(key)
          ? state.archived
          : [key, ...state.archived],
        pinned: state.pinned.filter((k) => k !== key),
      };
  }
}
