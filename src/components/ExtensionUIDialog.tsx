import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import { useI18n } from "../i18n";

/**
 * Full Pi RPC Extension UI Dialog & Toast host (`docs/rpc-extension-ui.md`).
 * Supports `select`, `confirm`, `input`, `editor`, and `notify`.
 */
export const ExtensionUIDialog: React.FC = () => {
  const { t } = useI18n();
  const dialogs = usePiStore((s) => s.extensionDialogs);
  const respond = usePiStore((s) => s.respondExtensionUI);
  const toasts = usePiStore((s) => s.toasts);
  const dismissToast = usePiStore((s) => s.dismissToast);

  const active = dialogs[0];
  const [textVal, setTextVal] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (!active) return;
    setSelectedIdx(0);
    if (active.method === "editor") {
      setTextVal(active.prefill ?? "");
    } else {
      setTextVal("");
    }
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void respond({ type: "extension_ui_response", id: active.id, cancelled: true });
      }
      if (active.method === "select") {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedIdx((i) => (i + 1) % active.options.length);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedIdx((i) => (i - 1 + active.options.length) % active.options.length);
        } else if (e.key === "Enter") {
          e.preventDefault();
          const val = active.options[selectedIdx];
          if (val !== undefined) {
            void respond({ type: "extension_ui_response", id: active.id, value: val });
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, respond, selectedIdx]);

  return (
    <>
      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed top-4 right-4 z-[80] flex flex-col gap-2 max-w-[360px] pointer-events-none">
          {toasts.map((t) => {
            const border =
              t.level === "error"
                ? "rgba(224,108,117,0.4)"
                : t.level === "warning"
                ? "rgba(222,176,86,0.4)"
                : t.level === "success"
                ? "rgba(89,185,132,0.4)"
                : "var(--border-medium)";
            return (
              <div
                key={t.id}
                className="pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-[12.5px]"
                style={{
                  background: "var(--bg-elevated)",
                  border: `1px solid ${border}`,
                  boxShadow: "var(--shadow-popover)",
                  color: "var(--text-primary)",
                }}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <span className="block leading-[1.45] break-words">{t.message}</span>
                  {t.action && (
                    <button
                      type="button"
                      onClick={() => {
                        dismissToast(t.id);
                        t.action?.onClick();
                      }}
                      className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium border-none cursor-pointer transition-opacity hover:opacity-90"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      {t.action.label}
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(t.id)}
                  className="shrink-0 p-0.5 border-none bg-transparent cursor-pointer"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  <X size={12.5} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Blocking Extension UI Dialog */}
      {active && (
        <div
          className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[64px] pb-6"
          style={{ background: "rgba(0, 0, 0, 0.55)", backdropFilter: "blur(2px)" }}
        >
          <div
            className="w-full max-w-[480px] max-h-[calc(100vh-88px)] flex flex-col rounded-2xl overflow-hidden"
            style={{
              background: "var(--bg-elevated)",
              boxShadow: "var(--shadow-modal)",
            }}
          >
            <div
              className="flex items-center justify-between px-4 py-3 shrink-0"
              style={{ borderBottom: "1px solid var(--border-subtle)" }}
            >
              <span className="text-[13.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                {"title" in active ? active.title : "Pi Extension"}
              </span>
              <button
                type="button"
                onClick={() =>
                  void respond({ type: "extension_ui_response", id: active.id, cancelled: true })
                }
                className="p-1 rounded border-none bg-transparent cursor-pointer"
                style={{ color: "var(--text-tertiary)" }}
              >
                <X size={14} />
              </button>
            </div>

            <div className="p-4 min-h-0 overflow-y-auto">
              {active.method === "select" && (
                <div className="space-y-1 max-h-[320px] overflow-y-auto">
                  {active.options.map((opt, idx) => (
                    <button
                      key={`${opt}-${idx}`}
                      type="button"
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() =>
                        void respond({ type: "extension_ui_response", id: active.id, value: opt })
                      }
                      className="w-full text-left rounded-lg px-3 py-2 text-[13px] border-none cursor-pointer transition-colors"
                      style={{
                        background:
                          idx === selectedIdx ? "var(--bg-surface-active)" : "transparent",
                        color: "var(--text-primary)",
                      }}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}

              {active.method === "confirm" && (
                <div>
                  <p
                    className="m-0 text-[13px] leading-[1.6] whitespace-pre-wrap"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {active.message}
                  </p>
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void respond({
                          type: "extension_ui_response",
                          id: active.id,
                          confirmed: false,
                        })
                      }
                      className="rounded-lg px-3.5 py-1.5 text-[12.5px] border-none cursor-pointer"
                      style={{
                        background: "var(--bg-surface)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void respond({
                          type: "extension_ui_response",
                          id: active.id,
                          confirmed: true,
                        })
                      }
                      className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      {t("common.confirm")}
                    </button>
                  </div>
                </div>
              )}

              {active.method === "input" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void respond({
                      type: "extension_ui_response",
                      id: active.id,
                      value: textVal,
                    });
                  }}
                >
                  <input
                    autoFocus
                    type="text"
                    value={textVal}
                    onChange={(e) => setTextVal(e.target.value)}
                    placeholder={active.placeholder || ""}
                    className="w-full rounded-lg px-3 py-2 text-[13px] outline-none"
                    style={{
                      background: "var(--bg-surface)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-medium)",
                    }}
                  />
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void respond({
                          type: "extension_ui_response",
                          id: active.id,
                          cancelled: true,
                        })
                      }
                      className="rounded-lg px-3.5 py-1.5 text-[12.5px] border-none cursor-pointer"
                      style={{ background: "var(--bg-surface)", color: "var(--text-secondary)" }}
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      {t("common.submit")}
                    </button>
                  </div>
                </form>
              )}

              {active.method === "editor" && (
                <div>
                  <textarea
                    autoFocus
                    rows={10}
                    value={textVal}
                    onChange={(e) => setTextVal(e.target.value)}
                    className="w-full rounded-lg p-3 text-[12.5px] font-mono outline-none resize-y"
                    style={{
                      background: "var(--bg-code)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-medium)",
                    }}
                  />
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void respond({
                          type: "extension_ui_response",
                          id: active.id,
                          cancelled: true,
                        })
                      }
                      className="rounded-lg px-3.5 py-1.5 text-[12.5px] border-none cursor-pointer"
                      style={{ background: "var(--bg-surface)", color: "var(--text-secondary)" }}
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void respond({
                          type: "extension_ui_response",
                          id: active.id,
                          value: textVal,
                        })
                      }
                      className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      {t("common.save")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
