import { useState } from "react";
import { usePiStore } from "../store/usePiStore";
import { AnimatedPiLogo } from "./Logo";
import { useI18n } from "../i18n";

/**
 * Branded startup splash & safe temporary scratchpad.
 * - While `!initialized`: displays the full-window animated `pi desktop` wordmark,
 *   live startup stage status, optional cold-scan bypass button, and an isolated
 *   scratchpad that never auto-sends or writes into an unverified session.
 * - Dissolves immediately once `initialized` with zero artificial minimum delay.
 * - If the user jotted a temporary note during startup (or background history is
 *   still hydrating), renders a compact themed bar directly above the Composer.
 */
export function BootSplash() {
  const { t } = useI18n();
  const initialized = usePiStore((s) => s.initialized);
  const ready = usePiStore(
    (s) => s.activeRuntimeId !== null && !s.connecting && !s.loadingSession
  );
  const stage = usePiStore((s) => s.startupStage);
  const history = usePiStore((s) => s.startupHistory);
  const skip = usePiStore((s) => s.skipStartupScan);
  const [scratch, setScratch] = useState("");

  if (initialized && !scratch && !history) return null;

  const insert = () => {
    const s = usePiStore.getState();
    if (
      !s.initialized ||
      s.activeRuntimeId === null ||
      s.loadingSession ||
      s.connecting
    ) {
      return;
    }
    s.setComposerText([s.composerText, scratch].filter(Boolean).join("\n"), {
      coalesce: false,
    });
    setScratch("");
  };

  if (!initialized) {
    return (
      <div className="pi-boot-splash" data-tauri-drag-region>
        <div
          className="pi-boot-splash-inner w-full max-w-[440px] px-6"
          data-tauri-drag-region
        >
          <AnimatedPiLogo size="xl" intro loading />
          <div
            role="status"
            className="mt-5 text-[12px] select-none"
            style={{ color: "var(--text-tertiary)" }}
          >
            <span className="pi-text-shimmer">
              {stage ? t(`startup.${stage}`) : t("chat.connecting")}
            </span>
          </div>

          {skip && (
            <button
              type="button"
              onClick={skip}
              className="mt-3 rounded-full px-3 py-1 text-[11.5px] font-medium cursor-pointer transition-colors"
              style={{
                background: "var(--bg-surface)",
                color: "var(--text-secondary)",
                border: "1px solid var(--border-medium)",
              }}
            >
              {t("startup.skip")}
            </button>
          )}

          <textarea
            rows={2}
            aria-label={t("startup.scratch")}
            placeholder={t("startup.scratch")}
            value={scratch}
            onChange={(e) => setScratch(e.target.value)}
            className="mt-6 w-full resize-none rounded-xl px-3.5 py-2.5 text-[12.5px] leading-relaxed outline-none transition-colors"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-subtle)",
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <section className="w-full max-w-[780px] mx-auto px-5 pb-2 flex flex-col gap-2">
      {history && (
        <div
          role="status"
          className="text-[11.5px] text-center"
          style={{
            color:
              history === "failed"
                ? "var(--status-warn)"
                : "var(--text-tertiary)",
          }}
        >
          {t(
            history === "loading" ? "startup.history" : "startup.historyFailed"
          )}
        </div>
      )}
      {scratch && (
        <div
          className="rounded-xl p-2.5 flex flex-col gap-2"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-medium)",
          }}
        >
          <textarea
            rows={2}
            aria-label={t("startup.scratch")}
            placeholder={t("startup.scratch")}
            value={scratch}
            onChange={(e) => setScratch(e.target.value)}
            className="w-full resize-none bg-transparent border-none outline-none text-[12.5px] leading-relaxed"
            style={{ color: "var(--text-primary)" }}
          />
          <div className="flex items-center justify-end">
            <button
              type="button"
              disabled={!ready}
              onClick={insert}
              className="rounded-lg px-2.5 py-1 text-[11.5px] font-medium cursor-pointer transition-opacity disabled:opacity-40"
              style={{
                background: "var(--bg-surface-hover)",
                color: "var(--text-primary)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {t("startup.insert")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
