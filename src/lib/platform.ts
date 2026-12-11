/**
 * Cross-platform helper for keyboard shortcut presentation and OS detection.
 * Safe in both browser/WebView and Node test environments.
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData;
  const raw = uaData?.platform || navigator.platform || navigator.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(raw);
}

export function getModKeySymbol(): string {
  return isMacPlatform() ? "⌘" : "Ctrl+";
}

export function formatShortcut(key: string): string {
  return isMacPlatform() ? `⌘${key}` : `Ctrl+${key}`;
}
