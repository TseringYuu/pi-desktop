import { useState } from "react";
import { usePiStore } from "../store/usePiStore";
import { useI18n } from "../i18n";

// Inline startup surface. Never assign text typed before identity verification
// to a session automatically (including a fallback session after a retry).
export function BootSplash() {
  const { t } = useI18n();
  const initialized = usePiStore((s) => s.initialized);
  const ready = usePiStore((s) => s.activeRuntimeId !== null && !s.connecting && !s.loadingSession);
  const stage = usePiStore((s) => s.startupStage);
  const history = usePiStore((s) => s.startupHistory);
  const skip = usePiStore((s) => s.skipStartupScan);
  const [scratch, setScratch] = useState("");
  if (initialized && !scratch && !history) return null;
  const insert = () => {
    const s = usePiStore.getState();
    if (!s.initialized || s.activeRuntimeId === null || s.loadingSession || s.connecting) return;
    s.setComposerText([s.composerText, scratch].filter(Boolean).join("\n"), { coalesce: false });
    setScratch("");
  };
  return (
    <section className="mx-4 mb-3 flex flex-col gap-2 text-sm">
      {!initialized && <div role="status">{stage ? t(`startup.${stage}`) : t("chat.connecting")}</div>}
      {history && <div role="status">{t(history === "loading" ? "startup.history" : "startup.historyFailed")}</div>}
      {skip && <button type="button" className="self-start underline" onClick={skip}>{t("startup.skip")}</button>}
      {(!initialized || scratch) && (
        <textarea className="rounded-lg border p-3" rows={3} aria-label={t("startup.scratch")}
          placeholder={t("startup.scratch")} value={scratch} onChange={(e) => setScratch(e.target.value)} />
      )}
      {initialized && scratch && <button type="button" disabled={!ready} onClick={insert} className="self-start underline">{t("startup.insert")}</button>}
    </section>
  );
}
