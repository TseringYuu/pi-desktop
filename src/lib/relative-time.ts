import { translate, type ResolvedLocale } from "../i18n";

/**
 * Locale-aware relative time formatting for assistant responses.
 */
export function formatRelativeTime(
  timestampMs: number,
  nowMs = Date.now(),
  locale: ResolvedLocale = "zh-CN"
): string {
  if (!timestampMs || Number.isNaN(timestampMs)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));

  if (diffSec < 10) return translate(locale, "time.justNow");
  if (diffSec < 60) return translate(locale, "time.secondsAgo", { n: diffSec });

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return translate(locale, "time.minutesAgo", { n: diffMin });

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return translate(locale, "time.hoursAgo", { n: diffHour });

  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return translate(locale, "time.daysAgo", { n: diffDay });

  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return translate(locale, "time.monthsAgo", { n: diffMonth });

  const diffYear = Math.floor(diffDay / 365);
  return translate(locale, "time.yearsAgo", { n: diffYear });
}

export function formatShortTimestamp(timestampMs: number): string {
  if (!timestampMs) return "";
  const d = new Date(timestampMs);
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTokens(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function formatCost(cost: number | null | undefined): string {
  if (cost == null || cost === 0) return "$0.00";
  if (cost < 0.01) return `$${cost.toFixed(4)}`;
  return `$${cost.toFixed(2)}`;
}

export function shortenPath(fullPath: string): string {
  if (!fullPath) return "";
  return fullPath
    .replace(/^\/Users\/[^/]+/, "~")
    .replace(/^\/home\/[^/]+/, "~")
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, "~");
}

export function basename(fullPath: string): string {
  if (!fullPath) return "";
  const clean = fullPath.replace(/[\\/]+$/, "");
  if (!clean || /^[A-Za-z]:$/.test(clean)) {
    return fullPath;
  }
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || fullPath;
}
