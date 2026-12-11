import { zhCN, type MessageKey } from "./locales/zh-CN";
import { en } from "./locales/en";

export type LocaleSetting = "auto" | "zh-CN" | "en";
export type ResolvedLocale = "zh-CN" | "en";

export const LOCALE_STORAGE_KEY = "pi_desktop_locale";

const DICTIONARIES: Record<ResolvedLocale, Record<MessageKey, string>> = {
  "zh-CN": zhCN,
  en,
};

export function resolveLocale(
  setting: LocaleSetting,
  navLang?: string
): ResolvedLocale {
  if (setting === "zh-CN" || setting === "en") return setting;
  const raw =
    navLang ??
    (typeof navigator !== "undefined" ? navigator.language || "en" : "zh-CN");
  return raw.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

export function loadSavedLocaleSetting(): LocaleSetting {
  if (typeof localStorage === "undefined") return "auto";
  const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
  if (saved === "zh-CN" || saved === "en" || saved === "auto") return saved;
  return "auto";
}

export function translate(
  locale: ResolvedLocale,
  key: MessageKey,
  params?: Record<string, string | number>
): string {
  const dict = DICTIONARIES[locale] ?? zhCN;
  let text = dict[key] ?? zhCN[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export type { MessageKey };
