import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, RefreshCw, RotateCw, Terminal } from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import { AnimatedPiLogo } from "./Logo";
import { backend } from "../lib/tauri";
import { isWindowsPlatform } from "../lib/platform";
import { useI18n } from "../i18n";

const UNIX_MANUAL_INSTALL_CMD = "curl -fsSL https://pi.dev/install.sh | sh";
const WINDOWS_MANUAL_INSTALL_CMD = 'powershell -c "irm https://pi.dev/install.ps1 | iex"';

/**
 * Full-window zero-friction onboarding overlay shown only when `pi` CLI is missing on
 * the host machine. Automatically downloads & installs the official Pi CLI (plus Node.js
 * v22 LTS if needed) with live streaming logs, then launches directly into the workspace.
 */
export const PiInstallOverlay: React.FC = () => {
  const { t } = useI18n();
  const piMissing = usePiStore((s) => s.piMissing);
  const piInstalling = usePiStore((s) => s.piInstalling);
  const piInstallLogs = usePiStore((s) => s.piInstallLogs);
  const piInstallError = usePiStore((s) => s.piInstallError);
  const installPiCli = usePiStore((s) => s.installPiCli);
  const recheckPiCli = usePiStore((s) => s.recheckPiCli);
  const pushToast = usePiStore((s) => s.pushToast);

  const logBoxRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const el = logBoxRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [piInstallLogs.length]);

  if (!piMissing && !piInstalling) return null;

  const isFailed = !piInstalling && Boolean(piInstallError);

  const isWindows = isWindowsPlatform();
  const manualInstallCmd = isWindows
    ? WINDOWS_MANUAL_INSTALL_CMD
    : UNIX_MANUAL_INSTALL_CMD;
  const installerScriptLabel = isWindows
    ? "pi.dev/install.ps1"
    : "pi.dev/install.sh";

  const handleCopyManual = async () => {
    await backend.copyText(manualInstallCmd);
    setCopied(true);
    pushToast(t("piInstall.copiedCmd"), "info");
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div
      data-tauri-drag-region
      data-testid="pi-install-overlay"
      className="fixed inset-0 z-[180] flex items-start justify-center px-6 pt-[96px] pb-8 select-none"
      style={{ background: "var(--bg-canvas)" }}
    >
      <div
        className="w-full max-w-[520px] rounded-2xl p-6 space-y-5"
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          boxShadow: "var(--shadow-modal)",
        }}
      >
        {/* Brand & Title */}
        <div className="flex flex-col items-center text-center space-y-3">
          <AnimatedPiLogo size="lg" intro={false} loading={piInstalling} />
          <div className="space-y-1.5">
            <h2
              className="m-0 text-[15px] font-semibold tracking-tight"
              style={{ color: "var(--text-primary)" }}
            >
              {isFailed
                ? t("piInstall.failedTitle")
                : t("piInstall.installingTitle")}
            </h2>
            <p
              className="m-0 text-[12.5px] leading-relaxed"
              style={{ color: "var(--text-secondary)" }}
            >
              {isFailed
                ? t("piInstall.failedDesc")
                : t("piInstall.installingDesc")}
            </p>
          </div>
        </div>

        {/* Live streaming installer log */}
        <div
          className="rounded-xl overflow-hidden"
          style={{
            background: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div
            className="flex items-center justify-between px-3 py-1.5 text-[11px] font-mono"
            style={{
              borderBottom: "1px solid var(--border-subtle)",
              color: "var(--text-tertiary)",
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <Terminal size={11.5} />
              <span>{installerScriptLabel}</span>
            </span>
            {piInstalling && (
              <span className="pi-text-shimmer font-sans">
                {t("common.loading")}
              </span>
            )}
          </div>
          <div
            ref={logBoxRef}
            className="max-h-[190px] overflow-y-auto px-3 py-2.5 text-[11.5px] leading-[1.6] font-mono select-text space-y-0.5"
          >
            {piInstallLogs.length === 0 ? (
              <div style={{ color: "var(--text-tertiary)" }}>
                {t("piInstall.logPlaceholder")}
              </div>
            ) : (
              piInstallLogs.map((entry, idx) => (
                <div
                  key={idx}
                  className="whitespace-pre-wrap break-all"
                  style={{
                    color:
                      entry.stream === "stderr"
                        ? "var(--status-warn)"
                        : entry.stream === "system"
                        ? "var(--status-info)"
                        : "var(--text-secondary)",
                  }}
                >
                  {entry.line || "\u00a0"}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Failure recovery controls & manual command fallback */}
        {isFailed && (
          <div className="space-y-3">
            {piInstallError && (
              <div
                className="rounded-lg px-3 py-2 text-[12px] font-mono break-words select-text"
                style={{
                  background: "rgba(224, 108, 117, 0.08)",
                  border: "1px solid rgba(224, 108, 117, 0.28)",
                  color: "var(--status-err)",
                }}
              >
                {piInstallError}
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void installPiCli()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium border-none cursor-pointer transition-opacity hover:opacity-90"
                style={{
                  background: "var(--accent-solid)",
                  color: "var(--accent-solid-fg)",
                }}
              >
                <RotateCw size={13} />
                <span>{t("piInstall.retryBtn")}</span>
              </button>
              <button
                type="button"
                onClick={() => void recheckPiCli()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium cursor-pointer transition-colors"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-medium)",
                }}
              >
                <RefreshCw size={13} />
                <span>{t("piInstall.recheckBtn")}</span>
              </button>
            </div>

            <div
              className="rounded-lg px-3 py-2 flex items-center justify-between gap-2"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="min-w-0">
                <div
                  className="text-[10.5px] mb-0.5"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {t("piInstall.manualHint")}
                </div>
                <code
                  className="block truncate text-[11.5px] font-mono select-text"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {manualInstallCmd}
                </code>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyManual()}
                className="shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] border-none cursor-pointer"
                style={{
                  background: "var(--bg-surface-hover)",
                  color: "var(--text-primary)",
                }}
              >
                {copied ? <Check size={11.5} /> : <Copy size={11.5} />}
                <span>{copied ? t("common.copied") : t("piInstall.copyCmdBtn")}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
