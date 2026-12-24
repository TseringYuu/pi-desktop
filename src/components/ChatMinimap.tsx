import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TranscriptItem } from "../lib/transcript-turns";
import { summarizeToolGroupNames } from "../lib/transcript-turns";
import {
  estimateTranscriptItemHeight,
  type VirtualLayout,
} from "../lib/chat-virtualizer";
import {
  extractUserPlainText,
  type BashExecutionMessage,
  type BranchSummaryMessage,
  type CompactionSummaryMessage,
  type UserMessage,
} from "../protocol/pi-rpc";
import { useI18n } from "../i18n";

const MINIMAP_BAR_GAP_PX = 1;
const MINIMAP_BAR_MIN_HEIGHT_PX = 2;
const MINIMAP_BAR_RADIUS_PX = 2;
const MINIMAP_PX_PER_CHAT_PX = 0.022;
const MINIMAP_TRACK_PAD_Y = 3;
const MINIMAP_MAX_TRACK_HEIGHT_PX = 440;
const MINIMAP_FRAME_MIN_HEIGHT_PX = 6;
const SCRUB_COMMIT_INTERVAL_MS = 48;

interface MinimapEntry {
  index: number;
  key: string;
  role: "user" | "assistant" | "compaction" | "other";
  widthPct: number;
  preview: string;
  toolCount: number;
}

interface HoverPreviewState {
  entry: MinimapEntry;
  left: number;
  top: number;
}

export interface MinimapBarMetrics {
  barHeights: number[];
  barTops: number[];
  contentHeight: number;
}

export interface MinimapViewportFrameMetrics {
  frameHeight: number;
  frameTop: number;
  panOffset: number;
}

/**
 * Pure calculation mapping the real chat viewport (`clientHeight`) and real total
 * transcript height (`scrollHeight`) onto the minimap frame height, top offset,
 * and inner bar pan offset. Uses a small minimum visual clamp (`6px`) so resizing
 * the window, growing the composer, or expanding/collapsing tool outputs produces
 * immediate, proportional frame height changes across normal window heights.
 */
export function computeMinimapViewportFrame(params: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  trackHeight: number;
  paddedContentHeight: number;
  minFrameHeight?: number;
}): MinimapViewportFrameMetrics {
  const {
    scrollTop,
    scrollHeight,
    clientHeight,
    trackHeight,
    paddedContentHeight,
    minFrameHeight = MINIMAP_FRAME_MIN_HEIGHT_PX,
  } = params;

  if (trackHeight <= 0 || scrollHeight <= 0 || clientHeight <= 0) {
    return { frameHeight: 0, frameTop: 0, panOffset: 0 };
  }

  const visibleFrac = Math.min(1, clientHeight / scrollHeight);
  const idealFrameH = Math.round(visibleFrac * paddedContentHeight);
  const effectiveMin = Math.min(minFrameHeight, trackHeight);
  const frameHeight = Math.max(effectiveMin, Math.min(trackHeight, idealFrameH));

  const maxScroll = scrollHeight - clientHeight;
  const progress =
    maxScroll > 0 ? Math.max(0, Math.min(1, scrollTop / maxScroll)) : 0;
  const frameTop = Math.round(progress * Math.max(0, trackHeight - frameHeight));
  const overflow = Math.max(0, paddedContentHeight - trackHeight);
  const panOffset = overflow > 0 ? Math.round(progress * overflow) : 0;

  return { frameHeight, frameTop, panOffset };
}

interface ChatMinimapProps {
  items: TranscriptItem[];
  layout: VirtualLayout;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onJumpToIndex: (index: number) => void;
  onScrubRatio: (ratio: number) => void;
  onScrubStateChange?: (scrubbing: boolean) => void;
}

function extractFirstLines(raw: string, maxLines = 4, maxChars = 220): string {
  const cleaned = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l, i, arr) => l.trim().length > 0 || (i > 0 && arr[i - 1].trim().length > 0))
    .slice(0, maxLines)
    .join("\n")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

function computeWidthPct(charLen: number, minPct: number, maxPct: number): number {
  if (charLen <= 0) return minPct;
  // Smooth proportional mapping: very short messages stay compact,
  // longer messages scale proportionally up to maxPct
  const score = Math.log10(Math.max(4, charLen)); // 0.6 (~4 chars) to ~3.5 (~3000 chars)
  const norm = Math.max(0, Math.min(1, (score - 0.5) / 2.6));
  return Math.round(minPct + norm * (maxPct - minPct));
}

// Reuse computed minimap entries across streaming ticks whenever historical
// TranscriptItem references are preserved (O(1) work per streaming frame).
const minimapEntryCache = new WeakMap<
  TranscriptItem,
  Omit<MinimapEntry, "index">
>();

function computeMinimapEntryBase(
  item: TranscriptItem
): Omit<MinimapEntry, "index"> {
  const cached = minimapEntryCache.get(item);
  if (cached) return cached;

  let computed: Omit<MinimapEntry, "index">;
  if (item.kind === "assistantTurn") {
    let toolCount = 0;
    const allCalls = [];
    for (const seg of item.segments) {
      if (seg.kind === "toolGroup") {
        toolCount += seg.calls.length;
        allCalls.push(...seg.calls);
      }
    }
    const rawText =
      item.plainText ||
      (allCalls.length > 0 ? summarizeToolGroupNames(allCalls) : item.liveStatus ?? "");
    const charLen = item.plainText.length + toolCount * 40;
    computed = {
      key: item.key,
      role: "assistant",
      widthPct: computeWidthPct(charLen, 22, 86),
      preview: extractFirstLines(rawText),
      toolCount,
    };
  } else {
    const msg = item.message;
    if (msg.role === "user") {
      const text = extractUserPlainText(msg as UserMessage).trim();
      computed = {
        key: item.key,
        role: "user",
        widthPct: computeWidthPct(text.length, 16, 62),
        preview: extractFirstLines(text),
        toolCount: 0,
      };
    } else if (msg.role === "bashExecution") {
      const bm = msg as BashExecutionMessage;
      const text = `! ${bm.command}`;
      computed = {
        key: item.key,
        role: "other",
        widthPct: computeWidthPct(text.length, 28, 72),
        preview: extractFirstLines(text),
        toolCount: 0,
      };
    } else {
      const isCompaction = msg.role === "compactionSummary";
      const summaryText = isCompaction
        ? (msg as CompactionSummaryMessage).summary
        : msg.role === "branchSummary"
        ? (msg as BranchSummaryMessage).summary
        : "";
      computed = {
        key: item.key,
        role: isCompaction ? "compaction" : "other",
        widthPct: isCompaction ? 46 : 40,
        preview: extractFirstLines(summaryText || msg.role),
        toolCount: 0,
      };
    }
  }

  minimapEntryCache.set(item, computed);
  return computed;
}

function buildMinimapEntries(items: TranscriptItem[]): MinimapEntry[] {
  return items.map((item, index) => ({
    index,
    ...computeMinimapEntryBase(item),
  }));
}

/**
 * Computes fixed-scale, integer-pixel per-item bar heights proportional strictly
 * to each message's real estimated length (NEVER stretched to fill a track height),
 * with an exact `gapPx` (default 1px) between every adjacent item.
 */
export function computeMinimapBars(
  heights: number[],
  scale = MINIMAP_PX_PER_CHAT_PX,
  gapPx = MINIMAP_BAR_GAP_PX,
  minBarPx = MINIMAP_BAR_MIN_HEIGHT_PX
): MinimapBarMetrics {
  const count = heights.length;
  if (count === 0) {
    return { barHeights: [], barTops: [], contentHeight: 0 };
  }

  const barHeights: number[] = new Array(count);
  const barTops: number[] = new Array(count);
  let cursor = 0;
  for (let i = 0; i < count; i++) {
    const rawH = Math.max(1, heights[i] ?? 1);
    const h = Math.max(minBarPx, Math.round(rawH * scale));
    barHeights[i] = h;
    barTops[i] = cursor;
    cursor += h + gapPx;
  }

  const contentHeight = Math.max(1, cursor - gapPx);
  return { barHeights, barTops, contentHeight };
}

function findBarIndexAtY(
  barTops: number[],
  barHeights: number[],
  targetY: number
): number {
  const count = barTops.length;
  if (count <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const midBottom = barTops[mid] + barHeights[mid];
    if (midBottom < targetY) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Memoized static bar stack: completely decoupled from scroll & measurement ticks
 * so scrolling chat or dragging the minimap triggers ZERO bar reflows or re-renders.
 */
const MinimapBarList = React.memo(
  ({
    entries,
    barHeights,
    hoveredKey,
  }: {
    entries: MinimapEntry[];
    barHeights: number[];
    hoveredKey: string | null;
  }) => (
    <div
      className="pointer-events-none flex flex-col px-1"
      style={{
        gap: `${MINIMAP_BAR_GAP_PX}px`,
        paddingTop: `${MINIMAP_TRACK_PAD_Y}px`,
        paddingBottom: `${MINIMAP_TRACK_PAD_Y}px`,
      }}
    >
      {entries.map((entry, idx) => {
        const isHovered = hoveredKey === entry.key;
        const isUser = entry.role === "user";
        const barColor = isHovered
          ? "var(--text-primary)"
          : isUser
          ? "var(--text-secondary)"
          : "var(--text-tertiary)";
        const barOpacity = isHovered ? 0.85 : isUser ? 0.36 : 0.22;

        return (
          <div
            key={entry.key}
            className={`w-full shrink-0 flex items-center ${
              isUser ? "justify-end" : "justify-start"
            }`}
            style={{ height: `${barHeights[idx] ?? MINIMAP_BAR_MIN_HEIGHT_PX}px` }}
          >
            <span
              className="block h-full"
              style={{
                width: `${entry.widthPct}%`,
                borderRadius: `${MINIMAP_BAR_RADIUS_PX}px`,
                background: barColor,
                opacity: barOpacity,
              }}
            />
          </div>
        );
      })}
    </div>
  )
);

const ChatMinimapInner: React.FC<ChatMinimapProps> = ({
  items,
  scrollRef,
  onJumpToIndex,
  onScrubRatio,
  onScrubStateChange,
}) => {
  const { t } = useI18n();
  const outerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const barsInnerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const panOffsetRef = useRef(0);
  const lastFrameHRef = useRef(-1);
  const syncRafRef = useRef<number | null>(null);
  const scrubRafRef = useRef<number | null>(null);
  const scrubTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommitTimeRef = useRef(0);
  const latestRatioRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState<HoverPreviewState | null>(null);
  const [maxContainerH, setMaxContainerH] = useState(MINIMAP_MAX_TRACK_HEIGHT_PX);

  // Derive minimap entries & natural fixed-scale bar metrics strictly from immutable item content
  // (NEVER stretched to fill a minimum track height and NEVER mutated by scroll measurements).
  const { entries, barMetrics } = useMemo(() => {
    const builtEntries = buildMinimapEntries(items);
    const estH = items.map((item) => estimateTranscriptItemHeight(item));
    return {
      entries: builtEntries,
      barMetrics: computeMinimapBars(
        estH,
        MINIMAP_PX_PER_CHAT_PX,
        MINIMAP_BAR_GAP_PX,
        MINIMAP_BAR_MIN_HEIGHT_PX
      ),
    };
  }, [items]);

  const totalCount = entries.length;
  const isVisible = totalCount >= 4;

  // Measure available gutter height whenever the minimap mounts or the chat viewport resizes
  useEffect(() => {
    if (!isVisible) return;
    const el = outerRef.current;
    if (!el) return;
    const update = () => {
      const h = Math.floor(el.clientHeight);
      if (h > 40) {
        setMaxContainerH((prev) => (Math.abs(prev - h) < 2 ? prev : h));
      }
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isVisible]);

  const paddedContentH = barMetrics.contentHeight + MINIMAP_TRACK_PAD_Y * 2;
  const trackHeightPx = Math.min(
    MINIMAP_MAX_TRACK_HEIGHT_PX,
    maxContainerH,
    Math.max(16, paddedContentH)
  );

  const barOverflowPx = Math.max(0, paddedContentH - trackHeightPx);
  const paddedContentHRef = useRef(paddedContentH);
  paddedContentHRef.current = paddedContentH;

  const applyBarPan = useCallback((progress: number, liveTrackH?: number) => {
    const trackH = liveTrackH ?? trackRef.current?.clientHeight ?? 0;
    const overflow = Math.max(0, paddedContentHRef.current - trackH);
    const nextPan = overflow > 0 ? Math.round(progress * overflow) : 0;
    if (nextPan === panOffsetRef.current) return;
    panOffsetRef.current = nextPan;
    const inner = barsInnerRef.current;
    if (inner) {
      inner.style.transform =
        nextPan > 0 ? `translate3d(0, -${nextPan}px, 0)` : "translate3d(0, 0, 0)";
    }
  }, []);

  const syncViewportFrame = useCallback(() => {
    if (draggingRef.current) return;
    const scrollEl = scrollRef.current;
    const trackEl = trackRef.current;
    const frameEl = frameRef.current;
    if (!scrollEl || !trackEl || !frameEl || !isVisible) return;

    const trackH = trackEl.clientHeight;
    if (trackH <= 0) return;

    const { scrollTop, scrollHeight, clientHeight } = scrollEl;
    const metrics = computeMinimapViewportFrame({
      scrollTop,
      scrollHeight,
      clientHeight,
      trackHeight: trackH,
      paddedContentHeight: paddedContentHRef.current,
    });
    if (metrics.frameHeight <= 0) return;

    if (lastFrameHRef.current !== metrics.frameHeight || !frameEl.style.height) {
      lastFrameHRef.current = metrics.frameHeight;
      frameEl.style.height = `${metrics.frameHeight}px`;
    }
    frameEl.style.transform = `translate3d(0, ${metrics.frameTop}px, 0)`;

    const maxScroll = scrollHeight - clientHeight;
    const progress =
      maxScroll > 0 ? Math.max(0, Math.min(1, scrollTop / maxScroll)) : 0;
    applyBarPan(progress, trackH);
  }, [scrollRef, isVisible, applyBarPan]);

  const scheduleSyncViewportFrame = useCallback(() => {
    if (draggingRef.current || syncRafRef.current !== null) return;
    syncRafRef.current = requestAnimationFrame(() => {
      syncRafRef.current = null;
      syncViewportFrame();
    });
  }, [syncViewportFrame]);

  // Attach passive scroll + viewport & content resize listeners whenever minimap is visible
  useEffect(() => {
    if (!isVisible) {
      lastFrameHRef.current = -1;
      panOffsetRef.current = -1;
      return;
    }
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    // Reset cached frame height on mount/visibility transition so freshly mounted DOM syncs immediately
    lastFrameHRef.current = -1;
    panOffsetRef.current = -1;

    scrollEl.addEventListener("scroll", scheduleSyncViewportFrame, { passive: true });
    window.addEventListener("resize", scheduleSyncViewportFrame, { passive: true });

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => scheduleSyncViewportFrame())
        : null;
    ro?.observe(scrollEl);
    // Observe the inner transcript wrapper too so scrollHeight changes (tool expand/collapse,
    // streaming text growth, sidebar/window width re-wrapping) update the frame immediately.
    if (scrollEl.firstElementChild) {
      ro?.observe(scrollEl.firstElementChild);
    }
    if (trackRef.current) ro?.observe(trackRef.current);

    syncViewportFrame();
    scheduleSyncViewportFrame();
    return () => {
      if (syncRafRef.current !== null) {
        cancelAnimationFrame(syncRafRef.current);
        syncRafRef.current = null;
      }
      scrollEl.removeEventListener("scroll", scheduleSyncViewportFrame);
      window.removeEventListener("resize", scheduleSyncViewportFrame);
      ro?.disconnect();
    };
  }, [isVisible, scrollRef, syncViewportFrame, scheduleSyncViewportFrame]);

  // Sync frame whenever items count, content height, or track height changes
  useEffect(() => {
    if (!isVisible) return;
    scheduleSyncViewportFrame();
  }, [isVisible, totalCount, paddedContentH, trackHeightPx, scheduleSyncViewportFrame]);

  useEffect(() => {
    return () => {
      if (scrubRafRef.current !== null) cancelAnimationFrame(scrubRafRef.current);
      if (scrubTimerRef.current !== null) clearTimeout(scrubTimerRef.current);
      if (syncRafRef.current !== null) cancelAnimationFrame(syncRafRef.current);
    };
  }, []);

  const cancelPendingScrub = useCallback(() => {
    if (scrubRafRef.current !== null) {
      cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }
    if (scrubTimerRef.current !== null) {
      clearTimeout(scrubTimerRef.current);
      scrubTimerRef.current = null;
    }
  }, []);

  const scheduleScrub = useCallback(
    (ratio: number) => {
      latestRatioRef.current = ratio;
      const now = performance.now();
      const elapsed = now - lastCommitTimeRef.current;

      const commitNow = () => {
        scrubTimerRef.current = null;
        if (scrubRafRef.current !== null) return;
        scrubRafRef.current = requestAnimationFrame(() => {
          scrubRafRef.current = null;
          lastCommitTimeRef.current = performance.now();
          onScrubRatio(latestRatioRef.current);
        });
      };

      if (elapsed >= SCRUB_COMMIT_INTERVAL_MS) {
        if (scrubTimerRef.current !== null) {
          clearTimeout(scrubTimerRef.current);
          scrubTimerRef.current = null;
        }
        commitNow();
      } else if (scrubTimerRef.current === null) {
        scrubTimerRef.current = setTimeout(
          commitNow,
          SCRUB_COMMIT_INTERVAL_MS - elapsed
        );
      }
    },
    [onScrubRatio]
  );

  const resolveIndexFromClientY = useCallback(
    (clientY: number): number => {
      const trackEl = trackRef.current;
      if (!trackEl || totalCount === 0) return 0;
      const rect = trackEl.getBoundingClientRect();
      if (rect.height <= 0) return 0;
      const localY =
        Math.max(0, Math.min(rect.height, clientY - rect.top)) +
        panOffsetRef.current -
        MINIMAP_TRACK_PAD_Y;
      return findBarIndexAtY(barMetrics.barTops, barMetrics.barHeights, localY);
    },
    [barMetrics.barTops, barMetrics.barHeights, totalCount]
  );

  const beginScrub = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, grabbedFrame: boolean) => {
      if (e.button !== 0) return;
      const trackEl = trackRef.current;
      const frameEl = frameRef.current;
      if (!trackEl || !frameEl) return;

      e.preventDefault();
      e.stopPropagation();

      const trackRect = trackEl.getBoundingClientRect();
      const frameRect = frameEl.getBoundingClientRect();
      const frameH = frameRect.height;
      const maxTravel = Math.max(1, trackRect.height - frameH);
      const grabOffset = grabbedFrame
        ? Math.max(0, Math.min(frameH, e.clientY - frameRect.top))
        : frameH / 2;
      const startY = e.clientY;
      let moved = false;
      latestRatioRef.current = Math.max(
        0,
        Math.min(1, (frameRect.top - trackRect.top) / maxTravel)
      );

      const applyClientY = (clientY: number) => {
        const desiredTop = clientY - trackRect.top - grabOffset;
        const ratio = Math.max(0, Math.min(1, desiredTop / maxTravel));
        frameEl.style.transform = `translate3d(0, ${Math.round(ratio * maxTravel)}px, 0)`;
        applyBarPan(ratio, trackRect.height);
        scheduleScrub(ratio);
      };

      draggingRef.current = true;
      setDragging(true);
      setHover(null);
      onScrubStateChange?.(true);

      if (!grabbedFrame) {
        applyClientY(e.clientY);
      }

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "grabbing";
      document.body.style.userSelect = "none";

      const onMove = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientY - startY) >= 2) {
          moved = true;
        }
        applyClientY(ev.clientY);
      };

      const onEnd = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onEnd, true);
        window.removeEventListener("pointercancel", onEnd, true);
        window.removeEventListener("blur", onEnd);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;

        cancelPendingScrub();
        if (!grabbedFrame && !moved) {
          const idx = resolveIndexFromClientY(startY);
          onJumpToIndex(idx);
        } else if (moved) {
          onScrubRatio(latestRatioRef.current);
        }

        draggingRef.current = false;
        setDragging(false);
        onScrubStateChange?.(false);
        scheduleSyncViewportFrame();
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onEnd, true);
      window.addEventListener("pointercancel", onEnd, true);
      window.addEventListener("blur", onEnd);
    },
    [
      applyBarPan,
      cancelPendingScrub,
      onJumpToIndex,
      onScrubRatio,
      onScrubStateChange,
      resolveIndexFromClientY,
      scheduleScrub,
      scheduleSyncViewportFrame,
    ]
  );

  const handleTrackMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (draggingRef.current || totalCount === 0) return;
      const trackEl = trackRef.current;
      if (!trackEl) return;
      const rect = trackEl.getBoundingClientRect();
      const idx = resolveIndexFromClientY(e.clientY);
      const entry = entries[idx];
      if (!entry) return;

      const cardMaxH = 140;
      const top = Math.max(
        12,
        Math.min(e.clientY - 22, window.innerHeight - cardMaxH - 12)
      );
      const left = rect.right + 10;

      setHover((prev) =>
        prev && prev.entry.key === entry.key && Math.abs(prev.top - top) < 4
          ? prev
          : { entry, left, top }
      );
    },
    [entries, resolveIndexFromClientY, totalCount]
  );

  if (!isVisible) return null;

  return (
    <div
      ref={outerRef}
      className="pointer-events-none absolute left-2.5 top-4 bottom-4 z-20 flex items-center select-none"
      aria-label="Conversation minimap"
    >
      <div
        ref={trackRef}
        data-dragging={dragging ? "true" : undefined}
        onMouseMove={handleTrackMouseMove}
        onMouseLeave={() => setHover(null)}
        onPointerDown={(e) => {
          if (e.target === frameRef.current) return;
          beginScrub(e, false);
        }}
        className="pi-minimap-track pointer-events-auto relative w-[34px] rounded-md cursor-pointer"
        style={{
          height: `${trackHeightPx}px`,
          maxHeight: "100%",
          contain: "layout paint",
        }}
      >
        {/* Clipped bar viewport with exact 1px gaps & fixed 2px border radius */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-md">
          <div
            ref={barsInnerRef}
            style={{
              willChange: barOverflowPx > 0 ? "transform" : undefined,
            }}
          >
            <MinimapBarList
              entries={entries}
              barHeights={barMetrics.barHeights}
              hoveredKey={dragging ? null : hover?.entry.key ?? null}
            />
          </div>
        </div>

        {/* Draggable bordered viewport indicator frame */}
        <div
          ref={frameRef}
          onPointerDown={(e) => beginScrub(e, true)}
          className="pi-minimap-frame absolute left-0 right-0 top-0 rounded-[5px]"
          style={{
            border: `1px solid ${
              dragging ? "var(--text-tertiary)" : "var(--border-medium)"
            }`,
            background: dragging ? "var(--accent-soft)" : "transparent",
            cursor: dragging ? "grabbing" : "grab",
            willChange: "transform",
          }}
        />
      </div>

      {/* Portaled hover preview card showing the first few lines of the hovered turn */}
      {hover &&
        !dragging &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="pointer-events-none fixed z-[115] w-[264px] rounded-xl px-3 py-2.5 select-none"
            style={{
              left: hover.left,
              top: hover.top,
              background: "var(--bg-elevated)",
              boxShadow: "var(--shadow-popover)",
            }}
          >
            <div className="flex items-center justify-between gap-2 mb-1 text-[10.5px]">
              <span
                className="font-medium"
                style={{
                  color:
                    hover.entry.role === "user"
                      ? "var(--text-primary)"
                      : "var(--text-secondary)",
                }}
              >
                {hover.entry.role === "user"
                  ? t("minimap.you")
                  : hover.entry.role === "compaction"
                  ? t("msg.compactionSummary")
                  : t("minimap.assistant")}
                <span
                  className="ml-1.5 font-mono tabular-nums"
                  style={{ color: "var(--text-faint)" }}
                >
                  #{hover.entry.index + 1}
                </span>
              </span>
              {hover.entry.toolCount > 0 && (
                <span
                  className="font-mono text-[10px] tabular-nums"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {t("minimap.tools", { count: hover.entry.toolCount })}
                </span>
              )}
            </div>
            <div
              className="text-[11.5px] leading-[1.5] line-clamp-4 whitespace-pre-wrap break-words"
              style={{ color: "var(--text-secondary)" }}
            >
              {hover.entry.preview || "…"}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

// Custom comparator ignores `layout` (which changes on virtual height measurements) so
// scrolling the transcript NEVER triggers a React re-render or reflow of the minimap.
export const ChatMinimap = React.memo(
  ChatMinimapInner,
  (prev, next) =>
    prev.items === next.items &&
    prev.scrollRef === next.scrollRef &&
    prev.onJumpToIndex === next.onJumpToIndex &&
    prev.onScrubRatio === next.onScrubRatio &&
    prev.onScrubStateChange === next.onScrubStateChange
);
