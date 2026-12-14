import React, {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowDown,
  RotateCcw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import type { ToolResultMessage } from "../protocol/pi-rpc";
import { AssistantTurnView, MessageItem } from "./MessageItem";
import { buildTranscriptItems } from "../lib/transcript-turns";
import {
  computeVirtualLayout,
  findVisibleRange,
  shouldRewindowRange,
} from "../lib/chat-virtualizer";
import { AnimatedPiLogo, prefersReducedMotion } from "./Logo";
import { ChatMinimap } from "./ChatMinimap";
import { basename, shortenPath } from "../lib/relative-time";
import { useI18n } from "../i18n";
import { OverlayScrollbarThumb, useOverlayScrollbar } from "./ui/OverlayScrollbar";
import { BoundedScrollBox } from "./ui/BoundedScrollBox";
import { Slot } from "../sdk";

const VIRTUALIZE_THRESHOLD = 36;
const VIRTUAL_GAP_PX = 4;
const VIRTUAL_OVERSCAN_PX = 950;
const REWINDOW_MARGIN_PX = 280;
const SCRUB_OVERSCAN_PX = 100;
const IDLE_MEASURE_DELAY_MS = 220;

interface VisibleRange {
  startIndex: number;
  endIndex: number;
}

/**
 * Minimalist row wrapper that registers its DOM element in a shared map
 * without creating per-row ResizeObservers or triggering layout reads on mount.
 */
const TranscriptRowShell: React.FC<{
  itemKey: string;
  registerRow: (key: string, el: HTMLDivElement | null) => void;
  children: React.ReactNode;
}> = React.memo(({ itemKey, registerRow, children }) => {
  const refCb = useCallback(
    (el: HTMLDivElement | null) => {
      registerRow(itemKey, el);
    },
    [itemKey, registerRow]
  );

  return (
    <div ref={refCb} data-transcript-key={itemKey}>
      {children}
    </div>
  );
});

export const ChatView: React.FC = () => {
  const { t } = useI18n();
  const messages = usePiStore((s) => s.messages);
  const streamingAssistant = usePiStore((s) => s.streamingAssistant);
  const sessionStreaming = usePiStore((s) => Boolean(s.sessionState?.isStreaming));
  const sessionKey = usePiStore(
    (s) => s.sessionState?.sessionId ?? s.sessionState?.sessionFile ?? ""
  );
  const scrollToBottomNonce = usePiStore((s) => s.scrollToBottomNonce);
  const activeTools = usePiStore((s) => s.activeTools);
  const liveBash = usePiStore((s) => s.liveBash);
  const toolsExpanded = usePiStore((s) => s.toolsExpanded);
  const thinkingVisible = usePiStore((s) => s.thinkingVisible);
  const retryNotice = usePiStore((s) => s.retryNotice);
  const compactionReason = usePiStore((s) => s.compactionReason);
  const abortRetry = usePiStore((s) => s.abortRetry);
  const transcriptSearchOpen = usePiStore((s) => s.transcriptSearchOpen);
  const transcriptSearchQuery = usePiStore((s) => s.transcriptSearchQuery);
  const setTranscriptSearchOpen = usePiStore((s) => s.setTranscriptSearchOpen);
  const setTranscriptSearchQuery = usePiStore((s) => s.setTranscriptSearchQuery);
  const connectionError = usePiStore((s) => s.connectionError);
  const connecting = usePiStore((s) => s.connecting);
  const cwd = usePiStore((s) => s.cwd);
  const loadForkCandidates = usePiStore((s) => s.loadForkCandidates);
  const setActiveModal = usePiStore((s) => s.setActiveModal);

  const chatRootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const { thumbRef: chatThumbRef, onScroll: onChatThumbScroll } = useOverlayScrollbar(scrollRef);
  const programmaticScrollUntilRef = useRef(0);
  const prevMsgCountRef = useRef(messages.length);
  const measuredHeightsRef = useRef<Map<string, number>>(new Map());
  const mountedRowsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const sharedRowObserverRef = useRef<ResizeObserver | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const smoothScrollRafRef = useRef<number | null>(null);
  const smoothScrollSettleRafRef = useRef<number | null>(null);
  const smoothScrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSmoothScrollingToBottomRef = useRef(false);
  const smoothScrollStartMsRef = useRef(0);
  const idleMeasureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScrollingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const scrubMaxScrollRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [autoFollow, setAutoFollow] = useState(true);
  const autoFollowRef = useRef(true);
  autoFollowRef.current = autoFollow;
  const [showMinimap, setShowMinimap] = useState(true);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [visibleRange, setVisibleRange] = useState<VisibleRange>({
    startIndex: 0,
    endIndex: -1,
  });
  const visibleRangeRef = useRef<VisibleRange>(visibleRange);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Stable callback so React.memo on AssistantTurnView / MessageItem is never defeated
  const handleForkRequest = useCallback(() => {
    void loadForkCandidates().then(() => setActiveModal({ type: "fork" }));
  }, [loadForkCandidates, setActiveModal]);

  // Show minimap in the left gutter only when the chat pane has comfortable horizontal room
  useEffect(() => {
    const el = chatRootRef.current;
    if (!el) return;
    const update = () => {
      setShowMinimap(el.clientWidth >= 860);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Live relative time ticker every 15s (skip firing mid-scroll/scrub)
  useEffect(() => {
    const id = setInterval(() => {
      if (!isScrollingRef.current && !isScrubbingRef.current) {
        setNowTick(Date.now());
      }
    }, 15_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (transcriptSearchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [transcriptSearchOpen]);

  const cancelSmoothScrollToBottom = useCallback(() => {
    if (smoothScrollRafRef.current !== null) {
      cancelAnimationFrame(smoothScrollRafRef.current);
      smoothScrollRafRef.current = null;
    }
    if (smoothScrollSettleRafRef.current !== null) {
      cancelAnimationFrame(smoothScrollSettleRafRef.current);
      smoothScrollSettleRafRef.current = null;
    }
    if (smoothScrollSettleTimerRef.current !== null) {
      clearTimeout(smoothScrollSettleTimerRef.current);
      smoothScrollSettleTimerRef.current = null;
    }
    isSmoothScrollingToBottomRef.current = false;
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      cancelSmoothScrollToBottom();
      if (idleMeasureTimerRef.current !== null) clearTimeout(idleMeasureTimerRef.current);
      sharedRowObserverRef.current?.disconnect();
    };
  }, [cancelSmoothScrollToBottom]);

  // Allow deliberate manual scrolling to cancel an in-flight smooth scroll-to-bottom immediately
  // without letting brief residual trackpad inertia from right before the click hijack it.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!isSmoothScrollingToBottomRef.current) return;
      const elapsed = performance.now() - smoothScrollStartMsRef.current;
      const strongUpward = e.deltaY <= -12 && elapsed > 80;
      const deliberateMove = Math.abs(e.deltaY) >= 4 && elapsed > 140;
      if (strongUpward || deliberateMove) {
        cancelSmoothScrollToBottom();
        programmaticScrollUntilRef.current = 0;
      }
    };
    const onTouchStart = () => {
      if (!isSmoothScrollingToBottomRef.current) return;
      cancelSmoothScrollToBottom();
      programmaticScrollUntilRef.current = 0;
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
    };
  }, [cancelSmoothScrollToBottom]);

  // Pair toolResult messages by toolCallId for inline rendering
  const toolResultMap = useMemo(() => {
    const map = new Map<string, ToolResultMessage>();
    for (const m of messages) {
      if (m.role === "toolResult") {
        const tr = m as ToolResultMessage;
        map.set(tr.toolCallId, tr);
      }
    }
    return map;
  }, [messages]);

  // Filter transcript when search is active
  const visibleMessages = useMemo(() => {
    const q = transcriptSearchQuery.trim().toLowerCase();
    if (!transcriptSearchOpen || !q) return messages;
    return messages.filter((m) => {
      if (m.role === "toolResult" || m.role === "system") return false;
      try {
        return JSON.stringify(m).toLowerCase().includes(q);
      } catch {
        return false;
      }
    });
  }, [messages, transcriptSearchOpen, transcriptSearchQuery]);

  const isAgentBusy =
    sessionStreaming ||
    Boolean(retryNotice) ||
    Boolean(compactionReason) ||
    Object.values(activeTools).some((tool) => tool.status === "running");

  const transcriptItems = useMemo(
    () => buildTranscriptItems(visibleMessages, streamingAssistant, isAgentBusy),
    [visibleMessages, streamingAssistant, isAgentBusy]
  );

  const isVirtualized = transcriptItems.length > VIRTUALIZE_THRESHOLD;
  const isVirtualizedRef = useRef(isVirtualized);
  isVirtualizedRef.current = isVirtualized;

  const transcriptItemsRef = useRef(transcriptItems);
  transcriptItemsRef.current = transcriptItems;

  // Clear stale measurements & reset range when switching sessions
  useEffect(() => {
    measuredHeightsRef.current.clear();
    setLayoutVersion((v) => v + 1);
    setVisibleRange({ startIndex: 0, endIndex: -1 });
  }, [sessionKey]);

  const virtualLayout = useMemo(() => {
    void layoutVersion;
    return computeVirtualLayout(
      transcriptItems,
      measuredHeightsRef.current,
      VIRTUAL_GAP_PX
    );
  }, [transcriptItems, layoutVersion]);
  const virtualLayoutRef = useRef(virtualLayout);
  virtualLayoutRef.current = virtualLayout;

  // Derive effective mounted range (unvirtualized for <= 36 items; bottom-seeded fallback for > 36)
  const effectiveRange = useMemo<VisibleRange>(() => {
    const count = transcriptItems.length;
    if (count === 0) return { startIndex: 0, endIndex: -1 };
    if (!isVirtualized) return { startIndex: 0, endIndex: count - 1 };

    const { startIndex, endIndex } = visibleRange;
    if (
      endIndex >= startIndex &&
      startIndex >= 0 &&
      endIndex < count
    ) {
      return visibleRange;
    }
    const clientH = scrollRef.current?.clientHeight || 820;
    const scrollTop = autoFollowRef.current
      ? Math.max(0, virtualLayout.totalHeight - clientH)
      : Math.min(scrollRef.current?.scrollTop ?? 0, virtualLayout.totalHeight);
    return findVisibleRange(
      virtualLayout.offsets,
      count,
      scrollTop,
      clientH,
      VIRTUAL_OVERSCAN_PX
    );
  }, [transcriptItems.length, isVirtualized, visibleRange, virtualLayout]);

  visibleRangeRef.current = effectiveRange;

  const visibleSlice = useMemo(() => {
    if (effectiveRange.endIndex < effectiveRange.startIndex) return [];
    return transcriptItems.slice(effectiveRange.startIndex, effectiveRange.endIndex + 1);
  }, [transcriptItems, effectiveRange.startIndex, effectiveRange.endIndex]);

  const topSpacerHeight =
    isVirtualized && effectiveRange.startIndex > 0
      ? virtualLayout.offsets[effectiveRange.startIndex]
      : 0;
  const bottomSpacerHeight =
    isVirtualized &&
    effectiveRange.endIndex >= 0 &&
    effectiveRange.endIndex < transcriptItems.length - 1
      ? Math.max(
          0,
          virtualLayout.totalHeight - virtualLayout.offsets[effectiveRange.endIndex + 1]
        )
      : 0;

  // Batch-measure currently mounted rows ONLY once scrolling/scrubbing goes idle.
  // Because only mounted rows (startIndex..endIndex) are measured, topSpacerHeight
  // (offsets[startIndex]) NEVER changes — so scrollTop must NOT be adjusted here.
  const flushIdleMeasurements = useCallback(() => {
    if (!isVirtualizedRef.current || isScrollingRef.current || isScrubbingRef.current) {
      return;
    }
    const items = transcriptItemsRef.current;
    const el = scrollRef.current;
    if (!el || items.length === 0) return;

    // Single read pass over mounted DOM rows (zero read/write interleaving)
    let changed = false;
    for (const [key, node] of mountedRowsRef.current.entries()) {
      const h = Math.round(node.offsetHeight);
      if (h > 0) {
        const prev = measuredHeightsRef.current.get(key);
        if (prev === undefined || Math.abs(prev - h) >= 2) {
          measuredHeightsRef.current.set(key, h);
          changed = true;
        }
      }
    }
    if (!changed) return;

    setLayoutVersion((v) => v + 1);
  }, []);

  const scheduleIdleMeasurement = useCallback(() => {
    if (!isVirtualizedRef.current) return;
    if (idleMeasureTimerRef.current !== null) {
      clearTimeout(idleMeasureTimerRef.current);
    }
    idleMeasureTimerRef.current = setTimeout(() => {
      idleMeasureTimerRef.current = null;
      isScrollingRef.current = false;
      flushIdleMeasurements();
    }, IDLE_MEASURE_DELAY_MS);
  }, [flushIdleMeasurements]);

  // Single shared ResizeObserver handles idle expansions (tool groups / long prompts / streaming)
  // without creating per-row observers or firing while scrolling/scrubbing.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!isVirtualizedRef.current || isScrollingRef.current || isScrubbingRef.current) {
        return;
      }
      scheduleIdleMeasurement();
    });
    sharedRowObserverRef.current = ro;
    if (isVirtualized) {
      for (const node of mountedRowsRef.current.values()) {
        ro.observe(node);
      }
    }
    return () => {
      ro.disconnect();
      if (sharedRowObserverRef.current === ro) {
        sharedRowObserverRef.current = null;
      }
    };
  }, [isVirtualized, scheduleIdleMeasurement]);

  const registerRow = useCallback((key: string, el: HTMLDivElement | null) => {
    const prev = mountedRowsRef.current.get(key);
    if (prev && prev !== el) {
      sharedRowObserverRef.current?.unobserve(prev);
      mountedRowsRef.current.delete(key);
    }
    if (el) {
      mountedRowsRef.current.set(key, el);
      if (isVirtualizedRef.current) {
        sharedRowObserverRef.current?.observe(el);
      }
    }
  }, []);

  const syncVisibleRangeNow = useCallback(
    (
      force = false,
      overscanPx = VIRTUAL_OVERSCAN_PX,
      overrideScrollTop?: number
    ) => {
      if (!isVirtualizedRef.current) return;
      const el = scrollRef.current;
      if (!el) return;
      const count = transcriptItemsRef.current.length;
      const offsets = virtualLayoutRef.current.offsets;
      const scrollTop = overrideScrollTop ?? el.scrollTop;
      const clientH = el.clientHeight || 820;
      const cur = visibleRangeRef.current;

      if (
        !force &&
        !shouldRewindowRange(
          offsets,
          count,
          cur.startIndex,
          cur.endIndex,
          scrollTop,
          clientH,
          REWINDOW_MARGIN_PX
        )
      ) {
        return;
      }

      const next = findVisibleRange(offsets, count, scrollTop, clientH, overscanPx);
      if (next.startIndex === cur.startIndex && next.endIndex === cur.endIndex) {
        return;
      }
      if (force) {
        setVisibleRange(next);
      } else {
        startTransition(() => {
          setVisibleRange((prev) =>
            prev.startIndex === next.startIndex && prev.endIndex === next.endIndex
              ? prev
              : next
          );
        });
      }
    },
    []
  );

  // If collapsing a very tall tool group pulled the bottom spacer edge within the re-window
  // margin, quietly fill in newly exposed rows once idle layout settles (never shifts scrollTop).
  useEffect(() => {
    if (layoutVersion === 0 || isScrollingRef.current || isScrubbingRef.current) {
      return;
    }
    syncVisibleRangeNow(false, VIRTUAL_OVERSCAN_PX);
  }, [layoutVersion, syncVisibleRangeNow]);

  const snapToBottom = useCallback(
    (behavior: ScrollBehavior = "auto") => {
      const el = scrollRef.current;
      if (!el) return;

      cancelSmoothScrollToBottom();
      isScrubbingRef.current = false;

      if (behavior !== "smooth" || prefersReducedMotion()) {
        programmaticScrollUntilRef.current = performance.now() + 140;
        el.scrollTop = el.scrollHeight;
        syncVisibleRangeNow(true);
        onChatThumbScroll();
        return;
      }

      // Deterministic rAF smooth scroll controller:
      // Unlike native `el.scrollTo({ behavior: "smooth" })`, directly driving `el.scrollTop`
      // never gets silently cancelled by macOS WKWebView trackpad inertia or virtualizer
      // DOM re-windowing, and tracks live `scrollHeight` growth as bottom rows mount.
      if (idleMeasureTimerRef.current !== null) {
        clearTimeout(idleMeasureTimerRef.current);
        idleMeasureTimerRef.current = null;
      }

      const initialMaxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const initialTop = el.scrollTop;
      const initialDistance = initialMaxScroll - initialTop;

      if (initialDistance <= 2) {
        programmaticScrollUntilRef.current = performance.now() + 120;
        el.scrollTop = el.scrollHeight;
        syncVisibleRangeNow(true);
        onChatThumbScroll();
        return;
      }

      isSmoothScrollingToBottomRef.current = true;
      smoothScrollStartMsRef.current = performance.now();
      programmaticScrollUntilRef.current = smoothScrollStartMsRef.current + 600;

      const finishScrollToBottom = () => {
        const node = scrollRef.current;
        if (!node) {
          isSmoothScrollingToBottomRef.current = false;
          return;
        }
        node.scrollTop = node.scrollHeight;
        syncVisibleRangeNow(true, VIRTUAL_OVERSCAN_PX);
        isScrollingRef.current = false;
        flushIdleMeasurements();
        onChatThumbScroll();

        // Final settle passes after newly mounted bottom rows commit & measure their real height
        const settleBottom = () => {
          const cur = scrollRef.current;
          if (!cur || !autoFollowRef.current || !isSmoothScrollingToBottomRef.current) return;
          programmaticScrollUntilRef.current = performance.now() + 120;
          cur.scrollTop = cur.scrollHeight;
          onChatThumbScroll();
        };

        smoothScrollSettleRafRef.current = requestAnimationFrame(() => {
          smoothScrollSettleRafRef.current = null;
          settleBottom();
          smoothScrollSettleTimerRef.current = setTimeout(() => {
            smoothScrollSettleTimerRef.current = null;
            settleBottom();
            isSmoothScrollingToBottomRef.current = false;
          }, 70);
        });
      };

      const runAnimation = (fromTop: number, durationMs: number) => {
        const animStart = performance.now();
        const step = (now: number) => {
          const node = scrollRef.current;
          if (!node || !isSmoothScrollingToBottomRef.current) {
            smoothScrollRafRef.current = null;
            return;
          }
          const progress = Math.min(1, (now - animStart) / durationMs);
          const eased = 1 - Math.pow(1 - progress, 3); // easeOutCubic
          const liveMaxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
          programmaticScrollUntilRef.current = now + 260;

          if (progress >= 1 || liveMaxScroll - fromTop <= 1) {
            smoothScrollRafRef.current = null;
            finishScrollToBottom();
            return;
          }

          node.scrollTop = Math.round(fromTop + (liveMaxScroll - fromTop) * eased);
          onChatThumbScroll();
          smoothScrollRafRef.current = requestAnimationFrame(step);
        };
        smoothScrollRafRef.current = requestAnimationFrame(step);
      };

      // For very long virtualized transcripts, mount the bottom window first and glide
      // cleanly across the bottom overscan runway (zero blank spacer flash or DOM thrash).
      const LONG_JUMP_THRESHOLD_PX = 2400;
      if (isVirtualizedRef.current && initialDistance > LONG_JUMP_THRESHOLD_PX) {
        const runway = Math.min(
          initialDistance,
          VIRTUAL_OVERSCAN_PX - 120,
          Math.max(el.clientHeight * 1.1, 680)
        );
        syncVisibleRangeNow(true, VIRTUAL_OVERSCAN_PX, initialMaxScroll);
        smoothScrollRafRef.current = requestAnimationFrame(() => {
          const node = scrollRef.current;
          if (!node || !isSmoothScrollingToBottomRef.current) {
            smoothScrollRafRef.current = null;
            return;
          }
          const committedMax = Math.max(0, node.scrollHeight - node.clientHeight);
          const runwayStart = Math.max(0, committedMax - runway);
          node.scrollTop = runwayStart;
          onChatThumbScroll();
          runAnimation(runwayStart, 240);
        });
        return;
      }

      const durationMs = Math.min(320, Math.max(180, Math.round(initialDistance * 0.14)));
      runAnimation(initialTop, durationMs);
    },
    [
      cancelSmoothScrollToBottom,
      flushIdleMeasurements,
      onChatThumbScroll,
      syncVisibleRangeNow,
    ]
  );

  // Always re-enable auto-follow & scroll to bottom immediately when user sends a message or runs !bash
  useEffect(() => {
    if (scrollToBottomNonce === 0) return;
    setAutoFollow(true);
    snapToBottom("auto");
    const rafId = requestAnimationFrame(() => snapToBottom("auto"));
    return () => cancelAnimationFrame(rafId);
  }, [scrollToBottomNonce, snapToBottom]);

  // Reset to bottom when switching to another session
  useEffect(() => {
    setAutoFollow(true);
    const rafId = requestAnimationFrame(() => snapToBottom("auto"));
    return () => cancelAnimationFrame(rafId);
  }, [sessionKey, snapToBottom]);

  // Also force-follow whenever a new user message is appended (e.g. echoed from RPC or extension)
  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (messages.length > prevCount) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg?.role === "user") {
        setAutoFollow(true);
        snapToBottom("auto");
        const rafId = requestAnimationFrame(() => snapToBottom("auto"));
        return () => cancelAnimationFrame(rafId);
      }
    }
  }, [messages, snapToBottom]);

  // Auto-scroll ONLY when new content arrives while already following bottom.
  // Deliberately excludes `autoFollow` and `layoutVersion` so scrolling near the bottom
  // or expanding/collapsing tool calls NEVER yanks the viewport to the bottom.
  useEffect(() => {
    if (!autoFollowRef.current || isSmoothScrollingToBottomRef.current) return;
    snapToBottom("auto");
    const rafId = requestAnimationFrame(() => {
      if (autoFollowRef.current && !isSmoothScrollingToBottomRef.current) {
        snapToBottom("auto");
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    messages.length,
    streamingAssistant,
    liveBash?.id,
    liveBash?.output,
    isAgentBusy,
    retryNotice,
    compactionReason,
    snapToBottom,
  ]);

  const handleScroll = () => {
    // During active minimap scrubbing, handleMinimapScrub drives scrollTop & virtual range directly.
    if (isScrubbingRef.current) return;
    isScrollingRef.current = true;
    onChatThumbScroll();

    // While our deterministic smooth scroll-to-bottom is driving scrollTop, skip idle
    // measurement and mid-flight re-windowing so we never thrash the virtualized DOM.
    if (isSmoothScrollingToBottomRef.current) return;

    scheduleIdleMeasurement();

    if (scrollRafRef.current === null) {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const el = scrollRef.current;
        if (!el || isScrubbingRef.current || isSmoothScrollingToBottomRef.current) return;

        if (performance.now() >= programmaticScrollUntilRef.current) {
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          const nearBottom = distFromBottom < 24;
          if (nearBottom !== autoFollowRef.current) {
            setAutoFollow(nearBottom);
          }
        }
        syncVisibleRangeNow(false, VIRTUAL_OVERSCAN_PX);
      });
    }
  };

  const scrollToBottom = useCallback(() => {
    autoFollowRef.current = true;
    setAutoFollow(true);
    snapToBottom("smooth");
  }, [snapToBottom]);

  const handleMinimapJump = useCallback(
    (index: number) => {
      cancelSmoothScrollToBottom();
      const el = scrollRef.current;
      const items = transcriptItemsRef.current;
      if (!el || index < 0 || index >= items.length) return;
      setAutoFollow(false);
      programmaticScrollUntilRef.current = performance.now() + 260;

      const mountedEl = mountedRowsRef.current.get(items[index].key);
      if (mountedEl) {
        el.scrollTop = Math.max(0, mountedEl.offsetTop - 16);
      } else {
        const targetTop = Math.max(0, (virtualLayoutRef.current.offsets[index] ?? 0) + 12);
        el.scrollTop = targetTop;
      }
      syncVisibleRangeNow(true, VIRTUAL_OVERSCAN_PX);
      scheduleIdleMeasurement();
    },
    [cancelSmoothScrollToBottom, syncVisibleRangeNow, scheduleIdleMeasurement]
  );

  const handleScrubStateChange = useCallback(
    (scrubbing: boolean) => {
      isScrubbingRef.current = scrubbing;
      const el = scrollRef.current;
      if (scrubbing) {
        cancelSmoothScrollToBottom();
        isScrollingRef.current = true;
        if (idleMeasureTimerRef.current !== null) {
          clearTimeout(idleMeasureTimerRef.current);
          idleMeasureTimerRef.current = null;
        }
        if (autoFollowRef.current) {
          setAutoFollow(false);
        }
        if (el) {
          scrubMaxScrollRef.current = Math.max(0, el.scrollHeight - el.clientHeight);
        }
      } else {
        isScrollingRef.current = false;
        if (el) {
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          setAutoFollow(distFromBottom < 24);
        }
        syncVisibleRangeNow(true, VIRTUAL_OVERSCAN_PX);
        scheduleIdleMeasurement();
      }
    },
    [cancelSmoothScrollToBottom, syncVisibleRangeNow, scheduleIdleMeasurement]
  );

  const handleMinimapScrub = useCallback(
    (ratio: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = isScrubbingRef.current
        ? scrubMaxScrollRef.current
        : Math.max(0, el.scrollHeight - el.clientHeight);
      const targetTop = Math.round(ratio * maxScroll);
      programmaticScrollUntilRef.current = performance.now() + 260;
      el.scrollTop = targetTop;

      // For <= 36 items, zero React work is needed at all during scrubbing!
      if (!isVirtualizedRef.current) return;

      const count = transcriptItemsRef.current.length;
      const offsets = virtualLayoutRef.current.offsets;
      const clientH = el.clientHeight || 820;
      const next = findVisibleRange(
        offsets,
        count,
        targetTop,
        clientH,
        SCRUB_OVERSCAN_PX
      );
      const cur = visibleRangeRef.current;
      if (next.startIndex === cur.startIndex && next.endIndex === cur.endIndex) {
        return;
      }
      startTransition(() => {
        setVisibleRange((prev) =>
          prev.startIndex === next.startIndex && prev.endIndex === next.endIndex
            ? prev
            : next
        );
      });
    },
    []
  );

  const isEmpty = transcriptItems.length === 0 && !liveBash && !isAgentBusy;
  const lastTranscriptItem =
    transcriptItems.length > 0 ? transcriptItems[transcriptItems.length - 1] : null;
  const hasStreamingTurn = Boolean(
    lastTranscriptItem &&
      lastTranscriptItem.kind === "assistantTurn" &&
      lastTranscriptItem.isStreaming
  );
  const activeLiveStatus =
    lastTranscriptItem &&
    lastTranscriptItem.kind === "assistantTurn" &&
    lastTranscriptItem.isStreaming
      ? lastTranscriptItem.liveStatus ?? null
      : null;

  return (
    <div
      ref={chatRootRef}
      data-pi-region="chat"
      className="relative flex-1 min-h-0 flex flex-col"
    >
      {/* Transcript Search Bar (Cmd/Ctrl+Shift+F) */}
      {transcriptSearchOpen && (
        <div
          className="flex items-center gap-2 px-5 py-2"
          style={{
            borderBottom: "1px solid var(--border-subtle)",
            background: "var(--bg-surface)",
          }}
        >
          <Search size={13.5} style={{ color: "var(--text-tertiary)" }} />
          <input
            ref={searchInputRef}
            type="text"
            value={transcriptSearchQuery}
            onChange={(e) => setTranscriptSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setTranscriptSearchOpen(false);
            }}
            placeholder={t("chat.searchPlaceholder")}
            className="flex-1 bg-transparent border-none outline-none text-[13px]"
            style={{ color: "var(--text-primary)" }}
          />
          <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-tertiary)" }}>
            {t("chat.matchCount", {
              count: visibleMessages.filter((m) => m.role !== "toolResult").length,
            })}
          </span>
          <button
            type="button"
            onClick={() => setTranscriptSearchOpen(false)}
            className="p-1 rounded border-none bg-transparent cursor-pointer"
            style={{ color: "var(--text-tertiary)" }}
          >
            <X size={13.5} />
          </button>
        </div>
      )}

      {/* Virtualized Scrollable Transcript Canvas — exact equal width to Composer (0px scrollbar layout shift) */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={scrollRef}
          data-pi-region="chat-scroll"
          onScroll={handleScroll}
          className="pi-scroll-auto flex-1 min-h-0"
        >
          <div className="w-full max-w-[780px] mx-auto px-5 py-6">
            <Slot
              name="chat.top"
              props={{
                isEmpty,
                isAgentBusy,
                messageCount: transcriptItems.length,
              }}
            />

            {connectionError && (
              <div
                className="mb-6 rounded-xl px-4 py-3 text-[13px]"
                style={{
                  background: "rgba(224, 108, 117, 0.08)",
                  border: "1px solid rgba(224, 108, 117, 0.25)",
                  color: "var(--status-err)",
                }}
              >
                {connectionError}
              </div>
            )}

            {isEmpty ? (
              <Slot
                name="chat.empty"
                props={{ cwd, connecting }}
                fallback={({ cwd: emptyCwd, connecting: isConnecting }) => (
                  <div className="flex flex-col items-center justify-center min-h-[54vh] text-center select-none">
                    <AnimatedPiLogo size="lg" intro={false} loading={isConnecting} />
                    <div
                      className="mt-3 h-[20px] text-[12.5px] font-mono"
                      style={{ color: "var(--text-tertiary)" }}
                      title={emptyCwd}
                    >
                      {isConnecting ? (
                        <span className="pi-text-shimmer font-sans text-[12px]">
                          {t("chat.connecting")}
                        </span>
                      ) : emptyCwd ? (
                        `${basename(emptyCwd)} · ${shortenPath(emptyCwd)}`
                      ) : (
                        ""
                      )}
                    </div>
                  </div>
                )}
              />
            ) : (
              <div>
                {topSpacerHeight > 0 && (
                  <div
                    aria-hidden="true"
                    style={{ height: `${topSpacerHeight}px` }}
                  />
                )}

                <div className="space-y-1">
                  {visibleSlice.map((item) => (
                    <TranscriptRowShell
                      key={item.key}
                      itemKey={item.key}
                      registerRow={registerRow}
                    >
                      {item.kind === "assistantTurn" ? (
                        <AssistantTurnView
                          turn={item}
                          toolResultMap={toolResultMap}
                          activeTools={activeTools}
                          toolsExpanded={toolsExpanded}
                          thinkingVisible={thinkingVisible}
                          nowTick={nowTick}
                          onForkRequest={handleForkRequest}
                        />
                      ) : (
                        <MessageItem
                          message={item.message}
                          toolResultMap={toolResultMap}
                          activeTools={activeTools}
                          toolsExpanded={toolsExpanded}
                          nowTick={nowTick}
                          onForkRequest={handleForkRequest}
                        />
                      )}
                    </TranscriptRowShell>
                  ))}
                </div>

                {bottomSpacerHeight > 0 && (
                  <div
                    aria-hidden="true"
                    style={{ height: `${bottomSpacerHeight}px` }}
                  />
                )}

                {/* Waiting for initial assistant response before first token arrives */}
                {isAgentBusy && !hasStreamingTurn && (
                  <Slot
                    name="chat.turnLoading"
                    props={{
                      isAgentBusy,
                      isStreaming: sessionStreaming,
                      liveStatus: activeLiveStatus,
                      isShowingToolStatus: false,
                    }}
                    fallback={() => (
                      <div className="py-2.5">
                        <div className="h-[24px] flex items-center text-[12px] select-none">
                          <span className="pi-text-shimmer">{t("msg.responding")}</span>
                        </div>
                      </div>
                    )}
                  />
                )}

                {/* Live streaming direct bash command */}
                {liveBash && (
                  <div
                    className="my-2.5 rounded-xl overflow-hidden"
                    style={{
                      background: "var(--bg-code)",
                      border: "1px solid rgba(217, 165, 87, 0.3)",
                    }}
                  >
                    <div
                      className="flex items-center justify-between px-3 py-1.5 text-[12px] font-mono"
                      style={{
                        borderBottom: "1px solid var(--border-subtle)",
                        background: "var(--bg-surface)",
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Terminal size={12.5} style={{ color: "var(--energy-mid)" }} />
                        <span className="truncate" style={{ color: "var(--text-primary)" }}>
                          {liveBash.excludeFromContext ? "!!" : "!"} {liveBash.command}
                        </span>
                      </div>
                      <span className="pi-text-shimmer font-sans text-[11px] shrink-0">
                        {t("chat.running")}
                      </span>
                    </div>
                    <BoundedScrollBox maxHeight={280}>
                      <pre
                        className="m-0 px-3 py-2.5 text-[12px] font-mono whitespace-pre-wrap break-words"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {liveBash.output || t("chat.running")}
                      </pre>
                    </BoundedScrollBox>
                  </div>
                )}

                {/* Compaction progress banner */}
                {compactionReason && (
                  <div
                    className="my-3 inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px]"
                    style={{
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <span className="pi-text-shimmer">
                      {t("chat.compacting", { reason: compactionReason })}
                    </span>
                  </div>
                )}

                {/* Auto-retry status banner */}
                {retryNotice && (
                  <div
                    className="my-3 flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-[12px]"
                    style={{
                      background: "rgba(222, 176, 86, 0.08)",
                      border: "1px solid rgba(222, 176, 86, 0.28)",
                      color: "var(--status-warn)",
                    }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <RotateCcw size={13} className="shrink-0" />
                      <span className="pi-text-shimmer truncate">
                        {t("chat.retrying", {
                          attempt: retryNotice.attempt,
                          max: retryNotice.maxAttempts,
                          sec: Math.round(retryNotice.delayMs / 1000),
                          error: retryNotice.errorMessage,
                        })}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void abortRetry()}
                      className="shrink-0 rounded px-2 py-0.5 text-[11px] border-none cursor-pointer"
                      style={{
                        background: "var(--bg-surface)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {t("chat.abortRetry")}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <OverlayScrollbarThumb thumbRef={chatThumbRef} />
        {showMinimap && !isEmpty && (
          <Slot
            name="chat.minimap"
            props={{
              items: transcriptItems,
              layout: virtualLayout,
              scrollRef,
              onJumpToIndex: handleMinimapJump,
              onScrubRatio: handleMinimapScrub,
              onScrubStateChange: handleScrubStateChange,
            }}
            fallback={(mmProps) => (
              <ChatMinimap
                items={mmProps.items}
                layout={mmProps.layout}
                scrollRef={mmProps.scrollRef}
                onJumpToIndex={mmProps.onJumpToIndex}
                onScrubRatio={mmProps.onScrubRatio}
                onScrubStateChange={mmProps.onScrubStateChange}
              />
            )}
          />
        )}
      </div>

      {/* Floating Scroll-to-Bottom Button (customizable via chat.scrollToBottom SDK slot) */}
      {!isEmpty && (
        <Slot
          name="chat.scrollToBottom"
          props={{
            visible: !autoFollow && !isEmpty,
            isAgentBusy,
            isStreaming: sessionStreaming,
            liveStatus: activeLiveStatus,
            onScrollToBottom: scrollToBottom,
          }}
          fallback={({ visible, onScrollToBottom }) =>
            visible ? (
              <button
                type="button"
                onClick={onScrollToBottom}
                className="pi-circle-btn absolute bottom-3 right-6 z-30"
                style={{
                  background: "var(--bg-elevated)",
                  color: "var(--text-secondary)",
                  boxShadow: "var(--shadow-popover)",
                }}
                title={t("chat.scrollToBottom")}
                aria-label={t("chat.scrollToBottom")}
              >
                <ArrowDown size={14} />
              </button>
            ) : null
          }
        />
      )}
    </div>
  );
};
