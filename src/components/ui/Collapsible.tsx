import React, { useEffect, useRef, useState } from "react";

export const COLLAPSE_DURATION_MS = 150;

interface CollapsibleProps {
  open: boolean;
  className?: string;
  innerClassName?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

/**
 * Unified 150ms smooth height + opacity collapse/expand transition.
 *
 * Uses CSS Grid `grid-template-rows: 0fr <-> 1fr` so every collapsible animates
 * across its exact intrinsic height in 150ms without max-height timing distortion.
 * Lazy-mounts when closed and unmounts cleanly right after the 150ms closing animation.
 */
export const Collapsible: React.FC<CollapsibleProps> = ({
  open,
  className = "",
  innerClassName = "",
  style,
  children,
}) => {
  const [mounted, setMounted] = useState(open);
  const [visualOpen, setVisualOpen] = useState(open);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (open) {
      setMounted(true);
      // Wait two animation frames so the newly mounted `0fr` state commits before transitioning to `1fr`
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          setVisualOpen(true);
        });
      });
    } else {
      setVisualOpen(false);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setMounted(false);
      }, COLLAPSE_DURATION_MS + 20);
    }

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [open]);

  if (!mounted) return null;

  return (
    <div
      className={`pi-collapsible ${className}`}
      data-open={visualOpen ? "true" : "false"}
      aria-hidden={!visualOpen}
      style={style}
    >
      <div className={`pi-collapsible-inner ${innerClassName}`}>{children}</div>
    </div>
  );
};
