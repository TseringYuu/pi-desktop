import React, { useEffect, useState } from "react";
import { usePiStore } from "../store/usePiStore";
import { AnimatedPiLogo, LOGO_INTRO_MS, prefersReducedMotion } from "./Logo";
import { useI18n } from "../i18n";

const EXIT_MS = 420;

/**
 * Full-window boot splash shown while pi desktop locates Pi, spawns the RPC runtime,
 * and syncs the first session. Plays the wordmark construction intro, then a calm
 * light-sweep loop until ready, and finally dissolves into the app.
 */
export const BootSplash: React.FC = () => {
  const { t } = useI18n();
  const initialized = usePiStore((s) => s.initialized);
  const stage = usePiStore((s) => s.startupStage);
  const skip = usePiStore((s) => s.skipStartupScan);
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  const [phase, setPhase] = useState<"visible" | "exiting" | "gone">("visible");

  useEffect(() => {
    const timer = setTimeout(
      () => setMinTimeElapsed(true),
      prefersReducedMotion() ? 0 : LOGO_INTRO_MS + 120
    );
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!initialized && phase !== "visible") setPhase("visible");
    if (phase === "visible" && initialized && minTimeElapsed) {
      setPhase("exiting");
    }
  }, [initialized, minTimeElapsed, phase]);

  useEffect(() => {
    if (phase !== "exiting") return;
    const timer = setTimeout(() => setPhase("gone"), EXIT_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  if (phase === "gone") return null;

  return (
    <div
      className="pi-boot-splash select-none"
      data-tauri-drag-region
      data-exiting={phase === "exiting" ? "true" : undefined}
      aria-busy={phase === "visible"}
      role="status"
    >
      <div className="pi-boot-splash-inner" data-tauri-drag-region>
        <AnimatedPiLogo size="xl" intro loading={!initialized} />
        <div className="pi-boot-splash-status">
          <span className="pi-text-shimmer">{stage && minTimeElapsed ? t(`startup.${stage}`) : t("chat.connecting")}</span>
        </div>
        {skip && minTimeElapsed && (
          <button type="button" className="mt-4 text-xs underline" onClick={skip}>
            {t("startup.skip")}
          </button>
        )}
      </div>
    </div>
  );
};
