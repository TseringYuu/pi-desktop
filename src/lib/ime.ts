import { useCallback, useRef } from "react";
import type React from "react";

/**
 * On Safari / macOS WKWebView, confirming a Chinese/Japanese/Korean IME candidate
 * with Enter fires `compositionend` BEFORE the corresponding `keydown(Enter)` event,
 * leaving `event.isComposing === false`. A brief post-compositionend grace window
 * prevents that confirming Enter from accidentally submitting the message.
 */
export const WEBKIT_COMPOSITION_GRACE_MS = 60;

export function isImeKeyEvent(
  event: { key: string; isComposing?: boolean; keyCode?: number },
  composingActive: boolean,
  lastCompositionEndMs: number,
  nowMs: number = performance.now()
): boolean {
  if (event.isComposing || composingActive) return true;
  if (event.key === "Process" || event.keyCode === 229) return true;
  if (
    (event.key === "Enter" || event.key === "Escape") &&
    lastCompositionEndMs > 0 &&
    nowMs - lastCompositionEndMs < WEBKIT_COMPOSITION_GRACE_MS
  ) {
    return true;
  }
  return false;
}

export function useImeCompositionGuard() {
  const composingRef = useRef(false);
  const lastEndRef = useRef(0);

  const onCompositionStart = useCallback(() => {
    composingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(() => {
    composingRef.current = false;
    lastEndRef.current = performance.now();
  }, []);

  const isImeEvent = useCallback((e: React.KeyboardEvent) => {
    return isImeKeyEvent(
      {
        key: e.key,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.nativeEvent.keyCode,
      },
      composingRef.current,
      lastEndRef.current
    );
  }, []);

  return { onCompositionStart, onCompositionEnd, isImeEvent };
}
