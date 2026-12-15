import type { TranscriptItem } from "./transcript-turns";
import {
  extractUserPlainText,
  type BashExecutionMessage,
  type UserMessage,
} from "../protocol/pi-rpc";

export interface VirtualLayout {
  /** Prefix sums of item heights: offsets[i] is top of item i, offsets[n] is totalHeight */
  offsets: number[];
  /** Individual height used for each item (measured if available, otherwise estimated) */
  heights: number[];
  totalHeight: number;
}

/**
 * Fast O(1) height estimate for an unmounted transcript item so virtual scrolling
 * and minimap proportional sizing stay accurate before DOM measurement.
 */
export function estimateTranscriptItemHeight(item: TranscriptItem): number {
  if (item.kind === "assistantTurn") {
    let h = 48; // padding + footer
    for (const seg of item.segments) {
      if (seg.kind === "toolGroup") {
        h += 34; // collapsed tree header row
      } else if (seg.kind === "text") {
        const lines = seg.text.split("\n");
        let wrappedLines = 0;
        for (const ln of lines) {
          wrappedLines += Math.max(1, Math.ceil(ln.length / 66));
        }
        h += Math.min(2400, wrappedLines * 24 + 16);
      }
    }
    if (item.errorMessages.length > 0) {
      h += item.errorMessages.length * 28;
    }
    return Math.max(56, h);
  }

  const msg = item.message;
  if (msg.role === "user") {
    const text = extractUserPlainText(msg as UserMessage);
    const lines = text.split("\n");
    let wrapped = 0;
    for (const ln of lines) {
      wrapped += Math.max(1, Math.ceil(ln.length / 54));
    }
    // Long user prompts collapse to ~168px by default
    const contentH = Math.min(196, wrapped * 23);
    return Math.max(58, contentH + 46);
  }

  if (msg.role === "bashExecution") {
    const bm = msg as BashExecutionMessage;
    const outLines = Math.min(14, (bm.output || "").split("\n").length);
    return 68 + outLines * 19;
  }

  if (msg.role === "compactionSummary" || msg.role === "branchSummary") {
    return 36;
  }

  return 76;
}

/**
 * Build cumulative vertical offsets for all transcript items using measured heights
 * when available and falling back to fast estimates for unmounted items.
 */
export function computeVirtualLayout(
  items: TranscriptItem[],
  measuredHeights: ReadonlyMap<string, number>,
  itemGap = 4
): VirtualLayout {
  const n = items.length;
  const heights = new Array<number>(n);
  const offsets = new Array<number>(n + 1);
  offsets[0] = 0;

  for (let i = 0; i < n; i++) {
    const item = items[i];
    const measured = measuredHeights.get(item.key);
    const h =
      measured !== undefined && measured > 0
        ? measured
        : estimateTranscriptItemHeight(item);
    heights[i] = h;
    offsets[i + 1] = offsets[i] + h + (i < n - 1 ? itemGap : 0);
  }

  return {
    offsets,
    heights,
    totalHeight: offsets[n],
  };
}

/**
 * Binary-search the inclusive [startIndex, endIndex] range of items intersecting
 * [scrollTop - overscanPx, scrollTop + viewportHeight + overscanPx].
 */
export function findVisibleRange(
  offsets: number[],
  itemCount: number,
  scrollTop: number,
  viewportHeight: number,
  overscanPx = 650
): { startIndex: number; endIndex: number } {
  if (itemCount <= 0) return { startIndex: 0, endIndex: -1 };

  const minY = Math.max(0, scrollTop - overscanPx);
  const maxY = scrollTop + Math.max(200, viewportHeight) + overscanPx;

  // Find first item whose bottom (offsets[i + 1]) >= minY
  let lo = 0;
  let hi = itemCount - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1] < minY) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const startIndex = lo;

  // Find last item whose top (offsets[i]) <= maxY
  lo = startIndex;
  hi = itemCount - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (offsets[mid] <= maxY) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const endIndex = hi;

  return { startIndex, endIndex };
}

/**
 * Hysteresis check for virtualized scrolling: returns `false` (skip React re-render!)
 * as long as the viewport [scrollTop, scrollTop + viewportHeight] stays comfortably
 * inside the currently mounted range [offsets[startIndex], offsets[endIndex + 1]].
 */
export function shouldRewindowRange(
  offsets: number[],
  itemCount: number,
  currentStart: number,
  currentEnd: number,
  scrollTop: number,
  viewportHeight: number,
  marginPx = 280
): boolean {
  if (itemCount <= 0) return currentStart !== 0 || currentEnd !== -1;
  if (currentEnd < currentStart || currentStart < 0 || currentEnd >= itemCount) {
    return true;
  }
  const viewH = Math.max(200, viewportHeight);
  const mountedTop = offsets[currentStart] ?? 0;
  const mountedBottom = offsets[currentEnd + 1] ?? offsets[itemCount] ?? 0;

  if (currentStart > 0 && scrollTop < mountedTop + marginPx) {
    return true;
  }
  if (currentEnd < itemCount - 1 && scrollTop + viewH > mountedBottom - marginPx) {
    return true;
  }
  return false;
}
