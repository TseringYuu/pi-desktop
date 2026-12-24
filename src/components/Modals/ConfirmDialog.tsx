import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, X } from "lucide-react";
import { useI18n } from "../../i18n";

export interface ConfirmDialogProps {
  title: string;
  description: string;
  /** Optional highlighted subject (e.g. session title or workspace path) */
  detail?: string;
  /** Optional subtle monospace sub-detail (e.g. shortened workspace path) */
  detailMono?: string;
  /** Optional amber caution line (e.g. running session will be stopped) */
  warning?: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true"
  );
}

/**
 * Compact, fixed-top (`pt-[64px]`) confirmation dialog portaled above popovers
 * and existing modals (`z-[140]`). Intercepts Escape in capture phase so nested
 * dialogs (e.g. inside `/resume`) only dismiss the confirmation layer.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  title,
  description,
  detail,
  detailMono,
  warning,
  confirmLabel,
  cancelLabel,
  danger = true,
  onCancel,
  onConfirm,
}) => {
  const { t } = useI18n();
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);

  // Move initial focus to Cancel (safe default for destructive actions) & restore on unmount
  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const target = cancelBtnRef.current ?? dialogRef.current;
    target?.focus({ preventScroll: true });

    return () => {
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  // Capture-phase Escape + Tab focus trap so parent ModalShell does not also dismiss
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!pending) onCancel();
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
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onCancel, pending]);

  const handleConfirm = async () => {
    if (pending) return;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  };

  const content = (
    <div
      className="fixed inset-0 z-[140] flex items-start justify-center px-5 pt-[64px] pb-6"
      style={{ background: "rgba(0, 0, 0, 0.56)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !pending) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="w-full max-w-[412px] flex flex-col rounded-2xl overflow-hidden outline-none"
        style={{
          background: "var(--bg-elevated)",
          boxShadow: "var(--shadow-modal)",
        }}
      >
        <div
          className="flex items-center justify-between gap-3 px-4 py-3"
          style={{ borderBottom: "1px solid var(--border-subtle)" }}
        >
          <span
            id={titleId}
            className="text-[13.5px] font-medium truncate"
            style={{ color: "var(--text-primary)" }}
          >
            {title}
          </span>
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            aria-label={t("common.close")}
            className="p-1 rounded-md border-none bg-transparent cursor-pointer transition-colors disabled:opacity-40"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => {
              if (!pending) e.currentTarget.style.color = "var(--text-primary)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-tertiary)";
            }}
          >
            <X size={14} />
          </button>
        </div>

        <div className="px-4 py-3.5 space-y-2.5">
          <p
            id={descId}
            className="m-0 text-[12.5px] leading-[1.6]"
            style={{ color: "var(--text-secondary)" }}
          >
            {description}
          </p>

          {(detail || detailMono) && (
            <div
              className="rounded-lg px-2.5 py-2 space-y-0.5"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {detail && (
                <div
                  className="truncate text-[12px] font-medium"
                  style={{ color: "var(--text-primary)" }}
                  title={detail}
                >
                  {detail}
                </div>
              )}
              {detailMono && (
                <div
                  className="truncate text-[11px] font-mono"
                  style={{ color: "var(--text-tertiary)" }}
                  title={detailMono}
                >
                  {detailMono}
                </div>
              )}
            </div>
          )}

          {warning && (
            <div
              className="flex items-start gap-2 rounded-lg px-2.5 py-2 text-[11.5px] leading-[1.5]"
              style={{
                background: "rgba(229, 192, 123, 0.1)",
                border: "1px solid rgba(229, 192, 123, 0.24)",
                color: "var(--status-warn)",
              }}
            >
              <AlertTriangle size={13.5} className="shrink-0 mt-[2px]" />
              <span>{warning}</span>
            </div>
          )}

          <div className="pt-1.5 flex items-center justify-end gap-2">
            <button
              ref={cancelBtnRef}
              type="button"
              disabled={pending}
              onClick={onCancel}
              className="rounded-lg px-3.5 py-1.5 text-[12.5px] border-none cursor-pointer transition-colors disabled:opacity-40"
              style={{
                background: "var(--bg-surface)",
                color: "var(--text-secondary)",
              }}
              onMouseEnter={(e) => {
                if (!pending) e.currentTarget.style.background = "var(--bg-surface-hover)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "var(--bg-surface)";
              }}
            >
              {cancelLabel ?? t("common.cancel")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => void handleConfirm()}
              className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-50"
              style={
                danger
                  ? {
                      background: "var(--status-err)",
                      color: "#ffffff",
                    }
                  : {
                      background: "var(--accent-solid)",
                      color: "var(--accent-solid-fg)",
                    }
              }
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return content;
  return createPortal(content, document.body);
};
