import type { SessionSummary } from "./tauri";
import { basename } from "./relative-time";

export interface WorkspaceSessionGroup {
  /** Normalized workspace path key (empty string when session has no cwd) */
  id: string;
  /** Original/normalized workspace directory path */
  cwd: string;
  /** Display name (basename, disambiguated with parent segments if collisions exist) */
  label: string;
  /** Latest updatedAt timestamp across all sessions in this workspace */
  latestUpdatedAt: number;
  /** Sessions in this workspace, sorted by updatedAt descending */
  sessions: SessionSummary[];
}

export function normalizeWorkspacePath(rawCwd: string | null | undefined): string {
  const trimmed = (rawCwd ?? "").trim();
  if (!trimmed) return "";
  // Preserve POSIX root "/" and Windows drive roots like "C:\"
  if (trimmed === "/" || /^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/[\\/]+$/, "");
}

function splitPathSegments(cwd: string): string[] {
  return cwd.split(/[\\/]+/).filter(Boolean);
}

/**
 * Compute concise workspace labels: defaults to folder basename, and adds the
 * shortest distinguishing parent suffix whenever two distinct paths share a basename.
 */
function buildWorkspaceLabels(
  cwds: string[],
  unknownLabel: string
): Map<string, string> {
  const labels = new Map<string, string>();
  const byBase = new Map<string, string[]>();

  for (const cwd of cwds) {
    if (!cwd) {
      labels.set("", unknownLabel);
      continue;
    }
    const base = basename(cwd) || cwd;
    const list = byBase.get(base) ?? [];
    list.push(cwd);
    byBase.set(base, list);
  }

  for (const [base, group] of byBase.entries()) {
    if (group.length === 1) {
      labels.set(group[0], base);
      continue;
    }

    const segMap = new Map(group.map((cwd) => [cwd, splitPathSegments(cwd)]));
    const maxDepth = Math.max(...Array.from(segMap.values(), (s) => s.length));

    for (const cwd of group) {
      const segs = segMap.get(cwd) ?? [base];
      let chosen = cwd;
      for (let depth = 2; depth <= maxDepth; depth++) {
        const candidate = segs.slice(-depth).join("/");
        const collision = group.some((other) => {
          if (other === cwd) return false;
          const otherSegs = segMap.get(other) ?? [];
          return otherSegs.slice(-depth).join("/") === candidate;
        });
        if (!collision) {
          chosen = candidate;
          break;
        }
      }
      labels.set(cwd, chosen);
    }
  }

  return labels;
}

/**
 * Automatically group sessions by workspace (`cwd`), sorting both workspace groups
 * and sessions inside each group by `updatedAt` descending (newest first).
 */
export function groupSessionsByWorkspace(
  sessions: SessionSummary[],
  unknownWorkspaceLabel: string = "No workspace"
): WorkspaceSessionGroup[] {
  const buckets = new Map<string, SessionSummary[]>();

  for (const session of sessions) {
    const key = normalizeWorkspacePath(session.cwd);
    const list = buckets.get(key);
    if (list) {
      list.push(session);
    } else {
      buckets.set(key, [session]);
    }
  }

  const labels = buildWorkspaceLabels(
    Array.from(buckets.keys()),
    unknownWorkspaceLabel
  );

  const groups: WorkspaceSessionGroup[] = [];

  for (const [cwd, list] of buckets.entries()) {
    const sortedSessions = [...list].sort((a, b) => {
      const diff = (b.updatedAt || 0) - (a.updatedAt || 0);
      if (diff !== 0) return diff;
      return a.path.localeCompare(b.path);
    });
    const latestUpdatedAt = sortedSessions[0]?.updatedAt || 0;
    groups.push({
      id: cwd || "__unknown__",
      cwd,
      label: labels.get(cwd) ?? (cwd || unknownWorkspaceLabel),
      latestUpdatedAt,
      sessions: sortedSessions,
    });
  }

  groups.sort((a, b) => {
    const diff = b.latestUpdatedAt - a.latestUpdatedAt;
    if (diff !== 0) return diff;
    return a.cwd.localeCompare(b.cwd);
  });

  return groups;
}
