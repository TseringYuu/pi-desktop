import React, { useCallback, useEffect, useRef } from "react";

interface BoundedScrollBoxProps {
  maxHeight: number | string;
  className?: string;
  scrollClassName?: string;
  style?: React.CSSProperties;
  scrollStyle?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Max-height bounded scroll container with a 0px-layout-shift floating scrollbar.
 *
 * - Never pushes or squeezes sibling layout (uses an absolute overlay thumb).
 * - Automatically displays a subtle resting scrollbar thumb whenever content exceeds `maxHeight`
 *   so overflowing content is immediately recognizable, brightening on hover/scroll/drag.
 * - Supports smooth pointer-drag scrubbing directly on the thumb.
 */
export const BoundedScrollBox: React.FC<BoundedScrollBoxProps> = ({
  maxHeight,
  className = "",
  scrollClassName = "",
  style,
  scrollStyle,
  children,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const hoveredRef = useRef(false);
  const activeScrollRef = useRef(false);
  const draggingRef = useRef(false);
  const dragStartYRef = useRef(0);
  const dragStartScrollTopRef = useRef(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);

  const syncThumb = useCallback((boost = false) => {
    const el = scrollRef.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!el || !track || !thumb) return;

    const { scrollTop, scrollHeight, clientHeight } = el;
    const maxScroll = scrollHeight - clientHeight;
    const overflowing = maxScroll > 2 && clientHeight > 0;

    if (!overflowing) {
      track.style.opacity = "0";
      track.style.pointerEvents = "none";
      return;
    }

    const pad = 4;
    const trackHeight = Math.max(0, clientHeight - pad * 2);
    const thumbHeight = Math.max(
      24,
      Math.round((clientHeight / scrollHeight) * trackHeight)
    );
    const maxThumbTop = Math.max(0, trackHeight - thumbHeight);
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0;
    const thumbTop = pad + Math.round(ratio * maxThumbTop);

    thumb.style.height = `${thumbHeight}px`;
    thumb.style.transform = `translate3d(0, ${thumbTop}px, 0)`;

    const updateVisualState = () => {
      const elevated =
        hoveredRef.current || activeScrollRef.current || draggingRef.current;
      track.style.opacity = elevated ? "0.95" : "0.48";
      track.style.pointerEvents = "auto";
      thumb.style.background = elevated
        ? "var(--scrollbar-thumb-hover)"
        : "var(--scrollbar-thumb)";
    };

    if (boost) {
      activeScrollRef.current = true;
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        activeScrollRef.current = false;
        updateVisualState();
      }, 750);
    }

    updateVisualState();
  }, []);

  const scheduleSync = useCallback(
    (boost = false) => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        syncThumb(boost);
      });
    },
    [syncThumb]
  );

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el) return;

    syncThumb(false);
    const r = requestAnimationFrame(() => syncThumb(false));

    if (typeof ResizeObserver === "undefined") {
      return () => cancelAnimationFrame(r);
    }
    const ro = new ResizeObserver(() => scheduleSync(false));
    ro.observe(el);
    if (content) ro.observe(content);

    return () => {
      cancelAnimationFrame(r);
      ro.disconnect();
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [syncThumb, scheduleSync, maxHeight]);

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    draggingRef.current = true;
    dragStartYRef.current = e.clientY;
    dragStartScrollTopRef.current = el.scrollTop;
    e.currentTarget.setPointerCapture(e.pointerId);
    syncThumb(false);
  };

  const handleThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;
    const pad = 4;
    const trackHeight = Math.max(1, el.clientHeight - pad * 2);
    const thumbHeight = Math.max(
      24,
      Math.round((el.clientHeight / el.scrollHeight) * trackHeight)
    );
    const maxThumbTop = Math.max(1, trackHeight - thumbHeight);
    const dy = e.clientY - dragStartYRef.current;
    el.scrollTop = dragStartScrollTopRef.current + (dy / maxThumbTop) * maxScroll;
    scheduleSync(true);
  };

  const handleThumbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    syncThumb(false);
  };

  const maxHValue = typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight;

  return (
    <div
      className={`relative min-w-0 ${className}`}
      style={style}
      onMouseEnter={() => {
        hoveredRef.current = true;
        syncThumb(false);
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
        syncThumb(false);
      }}
    >
      <div
        ref={scrollRef}
        onScroll={() => scheduleSync(true)}
        className={`min-w-0 overflow-y-auto overflow-x-hidden ${scrollClassName}`}
        style={{
          maxHeight: maxHValue,
          ...scrollStyle,
        }}
      >
        <div ref={contentRef} className="min-w-0">
          {children}
        </div>
      </div>

      {/* Zero-layout-shift floating overlay scrollbar */}
      <div
        ref={trackRef}
        aria-hidden="true"
        className="absolute top-0 bottom-0 right-[2px] z-20 w-[8px] transition-opacity duration-150"
        style={{ opacity: 0, pointerEvents: "none" }}
      >
        <div
          ref={thumbRef}
          onPointerDown={handleThumbPointerDown}
          onPointerMove={handleThumbPointerMove}
          onPointerUp={handleThumbPointerUp}
          onPointerCancel={handleThumbPointerUp}
          className="absolute top-0 right-[1px] w-[4.5px] rounded-full cursor-pointer transition-colors duration-150"
          style={{
            background: "var(--scrollbar-thumb)",
            willChange: "transform",
          }}
        />
      </div>
    </div>
  );
};
