import { useCallback } from "react";
import { usePiStore } from "../store/usePiStore";
import { translate, type MessageKey } from "./core";

export {
  LOCALE_STORAGE_KEY,
  adaptPlatformText,
  loadSavedLocaleSetting,
  resolveLocale,
  translate,
  type LocaleSetting,
  type MessageKey,
  type ResolvedLocale,
} from "./core";

export function useI18n() {
  const localeSetting = usePiStore((s) => s.localeSetting);
  const locale = usePiStore((s) => s.locale);
  const setLocale = usePiStore((s) => s.setLocale);

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) =>
      translate(locale, key, params),
    [locale]
  );

  return { t, locale, localeSetting, setLocale };
}
