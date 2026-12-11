import React, { useCallback, useEffect, useRef } from "react";

/**
 * Zero-layout-shift floating overlay scrollbar hook.
 * Mutates only the thumb DOM node's transform/height/opacity on scroll
 * (zero React re-renders, 0px layout width consumed).
 */
export function useOverlayScrollbar(
  scrollRef: React.RefObject<HTMLElement | null>
) {
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);

  const syncThumb = useCallback(
    (reveal: boolean) => {
      const el = scrollRef.current;
      const thumb = thumbRef.current;
      if (!el || !thumb) return;

      const { scrollTop, scrollHeight, clientHeight } = el;
      const maxScroll = scrollHeight - clientHeight;
      if (maxScroll <= 2 || clientHeight <= 0) {
        thumb.style.opacity = "0";
        return;
      }

      const trackPad = 4;
      const trackHeight = Math.max(0, clientHeight - trackPad * 2);
      const thumbHeight = Math.max(
        28,
        Math.round((clientHeight / scrollHeight) * trackHeight)
      );
      const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
      const thumbTop =
        trackPad + Math.round((scrollTop / maxScroll) * maxThumbTop);

      thumb.style.height = `${thumbHeight}px`;
      thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`;

      if (reveal) {
        thumb.style.opacity = "1";
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
        hideTimerRef.current = setTimeout(() => {
          if (thumbRef.current) {
            thumbRef.current.style.opacity = "0";
          }
        }, 850);
      }
    },
    [scrollRef]
  );

  useEffect(() => {
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      syncThumb(true);
    });
  }, [syncThumb]);

  return { thumbRef, onScroll, syncThumb };
}

export const OverlayScrollbarThumb: React.FC<{
  thumbRef: React.RefObject<HTMLDivElement | null>;
}> = ({ thumbRef }) => (
  <div
    ref={thumbRef}
    aria-hidden="true"
    className="pointer-events-none absolute top-0 right-[2px] z-30 w-[4px] rounded-full transition-opacity duration-200"
    style={{
      opacity: 0,
      background: "var(--scrollbar-thumb)",
      willChange: "transform, opacity",
    }}
  />
);
