import type { SessionSummary } from "./tauri";

export type SessionGroupKey =
  | "today"
  | "yesterday"
  | "last7Days"
  | "last30Days"
  | "earlier";

export interface SessionGroup {
  key: SessionGroupKey;
  sessions: SessionSummary[];
  /** Older buckets default to collapsed unless expanded by user, search, or active item */
  defaultCollapsed: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Group sessions into natural local calendar buckets ordered newest -> oldest.
 * Buckets older than 7 days (`last30Days`, `earlier`) default to collapsed.
 * If no recent sessions (<= 7 days) exist at all, the first non-empty bucket
 * stays expanded so the sidebar is never visually empty when sessions exist.
 */
export function groupSessionsByRecency(
  sessions: SessionSummary[],
  nowMs: number = Date.now()
): SessionGroup[] {
  const now = new Date(nowMs);
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfYesterday = startOfToday - DAY_MS;
  const startOfLast7Days = startOfToday - 6 * DAY_MS;
  const startOfLast30Days = startOfToday - 29 * DAY_MS;

  const buckets: Record<SessionGroupKey, SessionSummary[]> = {
    today: [],
    yesterday: [],
    last7Days: [],
    last30Days: [],
    earlier: [],
  };

  for (const s of sessions) {
    const ts = s.updatedAt || 0;
    if (ts >= startOfToday) {
      buckets.today.push(s);
    } else if (ts >= startOfYesterday) {
      buckets.yesterday.push(s);
    } else if (ts >= startOfLast7Days) {
      buckets.last7Days.push(s);
    } else if (ts >= startOfLast30Days) {
      buckets.last30Days.push(s);
    } else {
      buckets.earlier.push(s);
    }
  }

  const order: Array<{ key: SessionGroupKey; defaultCollapsed: boolean }> = [
    { key: "today", defaultCollapsed: false },
    { key: "yesterday", defaultCollapsed: false },
    { key: "last7Days", defaultCollapsed: false },
    { key: "last30Days", defaultCollapsed: true },
    { key: "earlier", defaultCollapsed: true },
  ];

  const nonEmpty: SessionGroup[] = order
    .filter(({ key }) => buckets[key].length > 0)
    .map(({ key, defaultCollapsed }) => ({
      key,
      sessions: buckets[key],
      defaultCollapsed,
    }));

  // If every existing session is older than 7 days, keep the newest non-empty group open
  if (nonEmpty.length > 0 && nonEmpty.every((g) => g.defaultCollapsed)) {
    nonEmpty[0] = { ...nonEmpty[0], defaultCollapsed: false };
  }

  return nonEmpty;
}
