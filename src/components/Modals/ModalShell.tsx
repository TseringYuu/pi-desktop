import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useI18n } from "../../i18n";
import { OverlayScrollbarThumb, useOverlayScrollbar } from "../ui/OverlayScrollbar";

interface ModalShellProps {
  title: string;
  subtitle?: string;
  width?: string;
  onClose: () => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true"
  );
}

export const ModalShell: React.FC<ModalShellProps> = ({
  title,
  subtitle,
  width = "580px",
  onClose,
  headerRight,
  children,
}) => {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const { thumbRef: bodyThumbRef, onScroll: onBodyScroll } =
    useOverlayScrollbar(bodyScrollRef);

  // Restore previously focused element when modal unmounts and move initial focus inside dialog
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      const focusables = getFocusableElements(dialog);
      const initialTarget = focusables[0] ?? dialog;
      initialTarget.focus({ preventScroll: true });
    }

    return () => {
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  // Escape to close + Tab/Shift+Tab focus trap inside dialog
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !dialogRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-5 pt-[64px] pb-6"
      style={{ background: "rgba(0, 0, 0, 0.52)", backdropFilter: "blur(2px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-h-[calc(100vh-88px)] flex flex-col rounded-2xl overflow-hidden outline-none"
        style={{
          maxWidth: width,
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-modal)",
        }}
      >
        <div
          className="flex items-center justify-between gap-3 px-5 py-3.5 shrink-0"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div className="min-w-0">
            <h2
              id={titleId}
              className="m-0 text-[14px] font-semibold tracking-tight"
              style={{ color: "var(--text-primary)" }}
            >
              {title}
            </h2>
            {subtitle && (
              <div
                className="mt-0.5 truncate text-[11.5px] font-mono"
                style={{ color: "var(--text-tertiary)" }}
              >
                {subtitle}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg border-none bg-transparent cursor-pointer transition-colors"
              style={{ color: "var(--text-tertiary)" }}
              aria-label={t("common.close")}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={bodyScrollRef}
            onScroll={onBodyScroll}
            className="flex-1 min-h-0 overflow-y-auto px-5 py-4"
          >
            {children}
          </div>
          <OverlayScrollbarThumb thumbRef={bodyThumbRef} />
        </div>
      </div>
    </div>
  );
};
