/**
 * Cross-platform helper for keyboard shortcut presentation and OS detection.
 * Safe in both browser/WebView and Node test environments.
 */
function rawPlatformString(): string {
  if (typeof navigator === "undefined") return "mac";
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData;
  return uaData?.platform || navigator.platform || navigator.userAgent || "";
}

export function isMacPlatform(): boolean {
  return /mac|iphone|ipad|ipod/i.test(rawPlatformString());
}

export function isWindowsPlatform(): boolean {
  return /win/i.test(rawPlatformString());
}

export function isLinuxPlatform(): boolean {
  return !isMacPlatform() && !isWindowsPlatform();
}

export function getModKeySymbol(): string {
  return isMacPlatform() ? "⌘" : "Ctrl+";
}

export function formatShortcut(key: string): string {
  return isMacPlatform() ? `⌘${key}` : `Ctrl+${key}`;
}

export function formatShiftShortcut(key: string): string {
  return isMacPlatform() ? `⌘⇧${key}` : `Ctrl+Shift+${key}`;
}
