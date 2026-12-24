import React, { useEffect, useState } from "react";
import { Copy, Send, Trash2, X } from "lucide-react";
import { usePiStore } from "../../store/usePiStore";
import { PI_COMPAT_VERSION } from "../../protocol/pi-rpc";
import { backend, isTauriRuntime } from "../../lib/tauri";
import { formatShiftShortcut } from "../../lib/platform";
import { useI18n } from "../../i18n";

/**
 * Requirement 5: Built-in local development & debugging inspector (Cmd/Ctrl+Shift+D).
 * Displays live Pi RPC JSONL stdin/stdout/stderr traffic and lets developers test raw RPC commands.
 */
export const RpcInspectorDrawer: React.FC = () => {
  const { t } = useI18n();
  const open = usePiStore((s) => s.rpcInspectorOpen);
  const setOpen = usePiStore((s) => s.setRpcInspectorOpen);
  const rawLogs = usePiStore((s) => s.rawLogs);
  const clearRawLogs = usePiStore((s) => s.clearRawLogs);
  const activeRuntimeId = usePiStore((s) => s.activeRuntimeId);
  const backgroundCount = usePiStore((s) => Object.keys(s.backgroundSessions).length);
  const processInfo = usePiStore((s) => s.processInfo);
  const pushToast = usePiStore((s) => s.pushToast);

  const [filter, setFilter] = useState<"all" | "in" | "out" | "stderr">("all");
  const [rawCommand, setRawCommand] = useState('{"type":"get_state"}');

  // Hydrate raw wire logs on demand when opening the inspector and release JS heap when closed
  useEffect(() => {
    if (!open) {
      if (usePiStore.getState().rawLogs.length > 0) {
        usePiStore.setState({ rawLogs: [] });
      }
      return;
    }
    if (!isTauriRuntime()) return;
    let cancelled = false;
    void backend
      .rpcGetRawLogs()
      .then((logs) => {
        if (!cancelled) {
          usePiStore.setState({ rawLogs: logs });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const visible = rawLogs.filter((l) => (filter === "all" ? true : l.direction === filter));

  const handleSendRaw = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = rawCommand.trim();
    if (!trimmed) return;
    try {
      JSON.parse(trimmed);
      await backend.rpcSend(trimmed, activeRuntimeId);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  return (
    <div
      className="h-full w-[400px] shrink-0 flex flex-col"
      style={{
        background: "var(--bg-sidebar)",
        borderLeft: "1px solid var(--border-subtle)",
      }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3.5 py-2.5"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        <div>
          <div className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
            {t("inspector.title")}
          </div>
          <div className="text-[10.5px] font-mono" style={{ color: "var(--text-tertiary)" }}>
            pi {processInfo?.piVersion ?? "?"} · {processInfo?.compatVersion ?? PI_COMPAT_VERSION} ·{" "}
            {processInfo?.running ? t("inspector.running") : t("inspector.stopped")}
            {activeRuntimeId !== null ? ` · #${activeRuntimeId}` : ""}
            {backgroundCount > 0 ? ` (+${backgroundCount} bg)` : ""}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void clearRawLogs()}
            className="p-1.5 rounded border-none bg-transparent cursor-pointer"
            style={{ color: "var(--text-tertiary)" }}
            title={t("inspector.clear")}
          >
            <Trash2 size={13} />
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded border-none bg-transparent cursor-pointer"
            style={{ color: "var(--text-tertiary)" }}
            title={`${t("common.close")} (${formatShiftShortcut("D")})`}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Filter pills */}
      <div
        className="flex items-center gap-1 px-3 py-1.5 text-[11px]"
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
      >
        {(["all", "in", "out", "stderr"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className="rounded px-2 py-0.5 border-none cursor-pointer"
            style={{
              background: filter === f ? "var(--bg-surface-active)" : "transparent",
              color: filter === f ? "var(--text-primary)" : "var(--text-tertiary)",
            }}
          >
            {t(`inspector.filter.${f}` as const)}
          </button>
        ))}
        <span className="ml-auto text-[10.5px] font-mono tabular-nums" style={{ color: "var(--text-faint)" }}>
          {visible.length}
        </span>
      </div>

      {/* Log Stream */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1 font-mono text-[11px]">
        {visible.map((entry) => {
          const dirColor =
            entry.direction === "in"
              ? "var(--status-info)"
              : entry.direction === "stderr"
              ? "var(--status-err)"
              : entry.direction === "system"
              ? "var(--energy-mid)"
              : "var(--status-ok)";
          return (
            <div
              key={entry.seq}
              className="group rounded-lg p-2 break-all"
              style={{
                background: "var(--bg-code)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="uppercase text-[10px] font-semibold" style={{ color: dirColor }}>
                    {entry.direction === "in" ? "→ stdin" : entry.direction === "out" ? "← stdout" : entry.direction}
                  </span>
                  {entry.runtimeId > 0 && (
                    <span
                      className="text-[9.5px] font-mono px-1 rounded"
                      style={{
                        background: "var(--bg-surface)",
                        color: "var(--text-faint)",
                      }}
                    >
                      #{entry.runtimeId}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => void backend.copyText(entry.payload)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 border-none bg-transparent cursor-pointer"
                  style={{ color: "var(--text-tertiary)" }}
                  title={t("inspector.copyJson")}
                >
                  <Copy size={10.5} />
                </button>
              </div>
              <div className="line-clamp-4 text-[10.5px]" style={{ color: "var(--text-secondary)" }}>
                {entry.payload}
              </div>
            </div>
          );
        })}
      </div>

      {/* Raw JSON Command Sender */}
      <form
        onSubmit={(e) => void handleSendRaw(e)}
        className="flex items-center gap-1.5 p-2.5"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <input
          type="text"
          value={rawCommand}
          onChange={(e) => setRawCommand(e.target.value)}
          placeholder='{"type":"get_state"}'
          className="flex-1 rounded-lg px-2.5 py-1.5 text-[11.5px] font-mono outline-none"
          style={{
            background: "var(--bg-code)",
            color: "var(--text-primary)",
            border: "1px solid var(--border-medium)",
          }}
        />
        <button
          type="submit"
          className="p-1.5 rounded-lg border-none cursor-pointer"
          style={{ background: "var(--accent-solid)", color: "var(--accent-solid-fg)" }}
          title={t("inspector.sendRaw")}
        >
          <Send size={13} />
        </button>
      </form>
    </div>
  );
};
