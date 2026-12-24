import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUpCircle,
  Check,
  Copy,
  ExternalLink,
  Minus,
  Plus,
  RefreshCw,
  Terminal,
  Trash2,
} from "lucide-react";
import { usePiStore, type ThemeSetting } from "../../store/usePiStore";
import { backend } from "../../lib/tauri";
import { shortenPath } from "../../lib/relative-time";
import { compareSemver } from "../../lib/semver";
import { ModalShell } from "./ModalShell";
import {
  ALL_THINKING_LEVELS,
  PI_COMPAT_VERSION,
  type ThinkingLevel,
} from "../../protocol/pi-rpc";
import { useI18n, type LocaleSetting } from "../../i18n";
import {
  NumberField,
  SegmentedControl,
  Select,
  Switch,
} from "../ui/FormControls";
import { Collapsible } from "../ui/Collapsible";

export const SettingsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t, localeSetting, setLocale } = useI18n();
  const settings = usePiStore((s) => s.settings);
  const updateSettings = usePiStore((s) => s.updateSettings);
  const reloadRuntime = usePiStore((s) => s.reloadRuntime);
  const setActiveModal = usePiStore((s) => s.setActiveModal);
  const uiZoom = usePiStore((s) => s.uiZoom);
  const zoomIn = usePiStore((s) => s.zoomIn);
  const zoomOut = usePiStore((s) => s.zoomOut);
  const resetZoom = usePiStore((s) => s.resetZoom);
  const themeSetting = usePiStore((s) => s.themeSetting);
  const setThemeSetting = usePiStore((s) => s.setThemeSetting);
  const installation = usePiStore((s) => s.installation);
  const piUpdateStatus = usePiStore((s) => s.piUpdateStatus);
  const piUpdateChecking = usePiStore((s) => s.piUpdateChecking);
  const piUpdateLastCheckedAt = usePiStore((s) => s.piUpdateLastCheckedAt);
  const piUpgrading = usePiStore((s) => s.piUpgrading);
  const piUpgradeTarget = usePiStore((s) => s.piUpgradeTarget);
  const piUpgradeLogs = usePiStore((s) => s.piUpgradeLogs);
  const piUpgradeResult = usePiStore((s) => s.piUpgradeResult);
  const piUpgradeNeedsReload = usePiStore((s) => s.piUpgradeNeedsReload);
  const checkPiUpdate = usePiStore((s) => s.checkPiUpdate);
  const desktopUpdateStatus = usePiStore((s) => s.desktopUpdateStatus);
  const desktopUpdateChecking = usePiStore((s) => s.desktopUpdateChecking);
  const checkDesktopUpdate = usePiStore((s) => s.checkDesktopUpdate);
  const upgradePiCli = usePiStore((s) => s.upgradePiCli);
  const clearPiUpgradeLogs = usePiStore((s) => s.clearPiUpgradeLogs);
  const pushToast = usePiStore((s) => s.pushToast);

  const [scope, setScope] = useState<"user" | "project">("user");
  const [copiedLogs, setCopiedLogs] = useState(false);
  const logBoxRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [piUpgradeLogs.length]);

  // Re-check remote Pi CLI release when opening Settings if the cached check is stale (> 60s)
  useEffect(() => {
    const isStale =
      !piUpdateStatus ||
      Boolean(piUpdateStatus.checkError) ||
      Date.now() - piUpdateLastCheckedAt > 60_000;
    if (isStale && !piUpdateChecking && !piUpgrading) {
      void checkPiUpdate({ silent: true });
    }
    // Only run on modal open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentPiVersion =
    piUpdateStatus?.currentVersion ?? installation?.version ?? null;
  const targetPiVersion =
    piUpdateStatus?.latestVersion ??
    piUpdateStatus?.compatVersion ??
    PI_COMPAT_VERSION;
  const isOlderThanCompat = Boolean(
    piUpdateStatus?.isOlderThanCompat ||
      (!piUpdateStatus &&
        currentPiVersion &&
        compareSemver(currentPiVersion, PI_COMPAT_VERSION) === -1)
  );
  const canUpgradePi = Boolean(isOlderThanCompat || piUpdateStatus?.hasUpdate);
  const showUpgradeLogs =
    piUpgrading || piUpgradeLogs.length > 0 || piUpgradeResult !== null;

  const handleCopyUpgradeLogs = async () => {
    const text =
      piUpgradeLogs.map((l) => l.line).join("\n") ||
      piUpgradeResult?.output ||
      "";
    if (!text) return;
    await backend.copyText(text);
    setCopiedLogs(true);
    pushToast(t("piUpdate.logsCopied"), "info");
    setTimeout(() => setCopiedLogs(false), 1800);
  };

  const data = (scope === "project" ? settings?.project : settings?.user) ?? {};
  const compaction = (data.compaction as Record<string, unknown> | undefined) ?? {};
  const retry = (data.retry as Record<string, unknown> | undefined) ?? {};
  const images = (data.images as Record<string, unknown> | undefined) ?? {};
  const markdown = (data.markdown as Record<string, unknown> | undefined) ?? {};
  const codemode = (data.codemode as Record<string, unknown> | undefined) ?? {};

  const patch = (p: Record<string, unknown>) => {
    void updateSettings(scope, p);
  };

  return (
    <ModalShell
      title={t("settings.title")}
      width="620px"
      onClose={onClose}
      headerRight={
        <SegmentedControl
          value={scope}
          options={[
            { value: "user", label: t("settings.scopeGlobal") },
            { value: "project", label: t("settings.scopeProject") },
          ]}
          onChange={setScope}
        />
      }
    >
      <div className="space-y-6 text-[13px]">
        {/* Pi CLI Runtime & In-App Synchronized Upgrade */}
        {scope === "user" && (
          <Section title={t("piUpdate.sectionTitle")}>
            <div className="px-3.5 py-3 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-[12.5px] font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      Pi CLI {currentPiVersion ? `v${currentPiVersion}` : "—"}
                    </span>

                    {canUpgradePi ? (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          background: isOlderThanCompat
                            ? "rgba(222, 176, 86, 0.14)"
                            : "rgba(90, 152, 242, 0.14)",
                          color: isOlderThanCompat
                            ? "var(--status-warn)"
                            : "#7ab3f8",
                        }}
                      >
                        {isOlderThanCompat
                          ? t("piUpdate.badgeSyncAvailable", {
                              target: targetPiVersion,
                            })
                          : t("piUpdate.badgeUpdateAvailable", {
                              target: targetPiVersion,
                            })}
                      </span>
                    ) : piUpdateChecking && !piUpdateStatus ? (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          background: "var(--bg-surface-active)",
                          color: "var(--text-tertiary)",
                        }}
                      >
                        {t("piUpdate.checking")}
                      </span>
                    ) : piUpdateStatus?.checkError ? (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          background: "rgba(222, 176, 86, 0.12)",
                          color: "var(--status-warn)",
                        }}
                      >
                        {t("piUpdate.badgeCheckFailed")}
                      </span>
                    ) : piUpdateStatus?.latestVersion ? (
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          background: "rgba(99, 179, 130, 0.12)",
                          color: "var(--status-ok)",
                        }}
                      >
                        {t("piUpdate.badgeUpToDate")}
                      </span>
                    ) : null}
                  </div>

                  <div
                    className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    <span>
                      {t("piUpdate.compatTarget", { version: PI_COMPAT_VERSION })}
                    </span>
                    {piUpdateStatus?.latestVersion && (
                      <span>
                        {t("piUpdate.latestRemote", {
                          version: piUpdateStatus.latestVersion,
                        })}
                      </span>
                    )}
                  </div>

                  {(piUpdateStatus?.binaryPath ?? installation?.binaryPath) && (
                    <div
                      data-context-file={
                        piUpdateStatus?.binaryPath ??
                        installation?.binaryPath ??
                        undefined
                      }
                      className="text-[11px] font-mono truncate"
                      style={{ color: "var(--text-faint)" }}
                      title={
                        piUpdateStatus?.binaryPath ??
                        installation?.binaryPath ??
                        ""
                      }
                    >
                      {shortenPath(
                        piUpdateStatus?.binaryPath ??
                          installation?.binaryPath ??
                          ""
                      )}
                    </div>
                  )}

                  {piUpdateStatus?.checkError && (
                    <div
                      className="text-[11px]"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {piUpdateStatus.checkError}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canUpgradePi ? (
                    <button
                      type="button"
                      disabled={piUpgrading}
                      onClick={() => void upgradePiCli("self")}
                      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer disabled:opacity-50 transition-opacity hover:opacity-90"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      {piUpgrading && piUpgradeTarget === "self" ? (
                        <RefreshCw size={12.5} className="animate-spin" />
                      ) : (
                        <ArrowUpCircle size={12.5} />
                      )}
                      <span>
                        {piUpgrading && piUpgradeTarget === "self"
                          ? t("piUpdate.upgradingBtn")
                          : t("piUpdate.syncToBtn", { target: targetPiVersion })}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={piUpdateChecking || piUpgrading}
                      onClick={() => void checkPiUpdate({ silent: false })}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer disabled:opacity-50 transition-colors"
                      style={{
                        background: "var(--bg-elevated)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      <RefreshCw
                        size={12}
                        className={piUpdateChecking ? "animate-spin" : ""}
                      />
                      <span>
                        {piUpdateChecking
                          ? t("piUpdate.checking")
                          : t("piUpdate.checkBtn")}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {piUpdateStatus?.releaseNote && (
                <div
                  className="rounded-lg px-2.5 py-2 text-[11.5px] leading-relaxed whitespace-pre-wrap"
                  style={{
                    background: "var(--bg-elevated)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-secondary)",
                  }}
                >
                  {piUpdateStatus.releaseNote}
                </div>
              )}

              {/* Secondary native `pi update` actions */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {canUpgradePi && (
                  <button
                    type="button"
                    disabled={piUpdateChecking || piUpgrading}
                    onClick={() => void checkPiUpdate({ silent: false })}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                    style={{
                      background: "var(--bg-elevated)",
                      color: "var(--text-secondary)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <RefreshCw
                      size={11}
                      className={piUpdateChecking ? "animate-spin" : ""}
                    />
                    <span>{t("piUpdate.checkBtn")}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={piUpgrading}
                  onClick={() => void upgradePiCli("all")}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                  style={{
                    background: "var(--bg-elevated)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border-subtle)",
                  }}
                  title="pi update --all"
                >
                  <RefreshCw
                    size={11}
                    className={
                      piUpgrading && piUpgradeTarget === "all"
                        ? "animate-spin"
                        : ""
                    }
                  />
                  <span>{t("piUpdate.updateAllBtn")}</span>
                </button>

                <button
                  type="button"
                  disabled={piUpgrading}
                  onClick={() => void upgradePiCli("models")}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                  style={{
                    background: "var(--bg-elevated)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border-subtle)",
                  }}
                  title="pi update --models"
                >
                  <RefreshCw
                    size={11}
                    className={
                      piUpgrading && piUpgradeTarget === "models"
                        ? "animate-spin"
                        : ""
                    }
                  />
                  <span>{t("piUpdate.refreshModelsBtn")}</span>
                </button>

                {piUpgradeNeedsReload && (
                  <button
                    type="button"
                    onClick={() => {
                      void reloadRuntime();
                      onClose();
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium border-none cursor-pointer"
                    style={{
                      background: "rgba(99, 179, 130, 0.16)",
                      color: "var(--status-ok)",
                    }}
                  >
                    <RefreshCw size={11} />
                    <span>{t("piUpdate.reloadPill")}</span>
                  </button>
                )}
              </div>

              {/* Live Streaming Output Console for `pi update` */}
              <Collapsible open={showUpgradeLogs}>
                <div
                  className="rounded-lg overflow-hidden"
                  style={{
                    background: "var(--bg-canvas)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                    style={{
                      background: "var(--bg-elevated)",
                      borderBottom: "1px solid var(--border-subtle)",
                    }}
                  >
                    <span
                      className="inline-flex items-center gap-1.5 font-medium"
                      style={{
                        color: piUpgrading
                          ? "var(--text-secondary)"
                          : piUpgradeResult?.success
                          ? "var(--status-ok)"
                          : "var(--status-err)",
                      }}
                    >
                      <Terminal size={11.5} />
                      <span>
                        {piUpgrading
                          ? t("piUpdate.logRunning")
                          : piUpgradeResult?.success
                          ? t("piUpdate.logDone")
                          : t("piUpdate.logFailed", {
                              code: String(piUpgradeResult?.exitCode ?? "?"),
                            })}
                      </span>
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyUpgradeLogs()}
                        className="inline-flex items-center gap-1 border-none bg-transparent p-0.5 text-[10.5px] cursor-pointer"
                        style={{ color: "var(--text-tertiary)" }}
                        title={t("common.copy")}
                      >
                        {copiedLogs ? <Check size={11} /> : <Copy size={11} />}
                      </button>
                      {!piUpgrading && (
                        <button
                          type="button"
                          onClick={() => clearPiUpgradeLogs()}
                          className="inline-flex items-center border-none bg-transparent p-0.5 cursor-pointer"
                          style={{ color: "var(--text-tertiary)" }}
                          title={t("common.close")}
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                  <pre
                    ref={logBoxRef}
                    className="m-0 p-2.5 font-mono text-[11px] leading-relaxed max-h-[160px] overflow-y-auto whitespace-pre-wrap break-all"
                  >
                    {piUpgradeLogs.length > 0 ? (
                      piUpgradeLogs.map((entry, idx) => (
                        <div
                          key={idx}
                          style={{
                            color:
                              entry.stream === "stderr"
                                ? "var(--status-warn)"
                                : entry.stream === "system"
                                ? "var(--text-tertiary)"
                                : "var(--text-secondary)",
                          }}
                        >
                          {entry.line || "\u00A0"}
                        </div>
                      ))
                    ) : (
                      <span style={{ color: "var(--text-tertiary)" }}>
                        {piUpgradeResult?.output || t("piUpdate.logRunning")}
                      </span>
                    )}
                  </pre>
                </div>
              </Collapsible>
            </div>

            {/* pi desktop app version & GitHub Release update check */}
            <div
              className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            >
              <div className="min-w-0 flex items-center flex-wrap gap-2">
                <span
                  className="text-[12.5px] font-medium"
                  style={{ color: "var(--text-primary)" }}
                >
                  {t("desktopUpdate.label")} v
                  {desktopUpdateStatus?.currentVersion ?? PI_COMPAT_VERSION}
                </span>
                {desktopUpdateStatus?.hasUpdate &&
                desktopUpdateStatus.latestVersion ? (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                    style={{
                      background: "rgba(90, 152, 242, 0.14)",
                      color: "#7ab3f8",
                    }}
                  >
                    {t("desktopUpdate.updateAvailable", {
                      version: desktopUpdateStatus.latestVersion,
                    })}
                  </span>
                ) : desktopUpdateStatus && !desktopUpdateStatus.checkError ? (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                    style={{
                      background: "rgba(99, 179, 130, 0.12)",
                      color: "var(--status-ok)",
                    }}
                  >
                    {t("desktopUpdate.upToDate")}
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {desktopUpdateStatus?.hasUpdate &&
                  desktopUpdateStatus.latestVersion && (
                    <button
                      type="button"
                      onClick={() =>
                        void backend.openExternalUrl(
                          desktopUpdateStatus.releaseUrl
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium border-none cursor-pointer"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      <ExternalLink size={11.5} />
                      <span>
                        {t("desktopUpdate.downloadBtn", {
                          version: desktopUpdateStatus.latestVersion,
                        })}
                      </span>
                    </button>
                  )}
                <button
                  type="button"
                  disabled={desktopUpdateChecking}
                  onClick={() => void checkDesktopUpdate({ silent: false })}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-50 transition-colors"
                  style={{
                    background: "var(--bg-elevated)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <RefreshCw
                    size={11.5}
                    className={desktopUpdateChecking ? "animate-spin" : ""}
                  />
                  <span>
                    {desktopUpdateChecking
                      ? t("desktopUpdate.checking")
                      : t("desktopUpdate.checkBtn")}
                  </span>
                </button>
              </div>
            </div>
          </Section>
        )}

        {/* Display, Language & UI Zoom */}
        <Section title={t("settings.sectionDisplay")}>
          <SettingRow label={t("settings.language")} desc={t("settings.languageDesc")}>
            <Select
              value={localeSetting}
              options={[
                { value: "auto", label: t("settings.languageAuto") },
                { value: "zh-CN", label: "简体中文" },
                { value: "en", label: "English" },
              ]}
              onChange={(v) => setLocale(v as LocaleSetting)}
            />
          </SettingRow>

          <SettingRow label={t("settings.zoom")} desc={t("settings.zoomDesc")}>
            <div
              className="inline-flex items-center rounded-lg p-[2px]"
              style={{
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-medium)",
              }}
            >
              <button
                type="button"
                onClick={() => void zoomOut()}
                className="inline-flex items-center justify-center w-[26px] h-[24px] rounded-[6px] border-none bg-transparent cursor-pointer transition-colors"
                style={{ color: "var(--text-secondary)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                  e.currentTarget.style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--text-secondary)";
                }}
                aria-label={t("hotkeys.desc.zoomOut")}
              >
                <Minus size={12} />
              </button>
              <button
                type="button"
                onClick={() => void resetZoom()}
                className="min-w-[48px] h-[24px] rounded-[6px] px-1.5 text-[11.5px] font-mono tabular-nums border-none bg-transparent cursor-pointer transition-colors"
                style={{ color: "var(--text-primary)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                }}
                title={t("settings.zoomReset")}
              >
                {Math.round(uiZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => void zoomIn()}
                className="inline-flex items-center justify-center w-[26px] h-[24px] rounded-[6px] border-none bg-transparent cursor-pointer transition-colors"
                style={{ color: "var(--text-secondary)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                  e.currentTarget.style.color = "var(--text-primary)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.color = "var(--text-secondary)";
                }}
                aria-label={t("hotkeys.desc.zoomIn")}
              >
                <Plus size={12} />
              </button>
            </div>
          </SettingRow>

          <SettingRow label={t("settings.theme")} desc={t("settings.themeDesc")}>
            <Select
              value={themeSetting}
              options={[
                { value: "dark", label: t("settings.theme.dark") },
                { value: "light", label: t("settings.theme.light") },
                { value: "system", label: t("settings.theme.system") },
              ]}
              onChange={(v) => setThemeSetting(v as ThemeSetting)}
            />
          </SettingRow>

          <SettingRow label={t("settings.hideThinking")} desc={t("settings.hideThinkingDesc")}>
            <Switch
              checked={Boolean(data.hideThinkingBlock ?? false)}
              onChange={(v) => patch({ hideThinkingBlock: v })}
            />
          </SettingRow>

          <SettingRow label={t("settings.showLinkUrls")} desc={t("settings.showLinkUrlsDesc")}>
            <Switch
              checked={Boolean(markdown.showLinkUrls ?? false)}
              onChange={(v) => patch({ markdown: { showLinkUrls: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.autoResizeImages")} desc={t("settings.autoResizeImagesDesc")}>
            <Switch
              checked={images.autoResize !== false}
              onChange={(v) => patch({ images: { autoResize: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.blockImages")} desc={t("settings.blockImagesDesc")}>
            <Switch
              checked={Boolean(images.blockImages ?? false)}
              onChange={(v) => patch({ images: { blockImages: v } })}
            />
          </SettingRow>
        </Section>

        {/* Model & Thinking */}
        <Section title={t("settings.sectionModel")}>
          <SettingRow label={t("settings.defaultThinking")} desc={t("settings.defaultThinkingDesc")}>
            <Select
              value={String(data.defaultThinkingLevel ?? "medium")}
              options={ALL_THINKING_LEVELS.map((l: ThinkingLevel) => ({
                value: l,
                label: t(`thinking.${l}`),
              }))}
              onChange={(v) => patch({ defaultThinkingLevel: v })}
            />
          </SettingRow>

          <SettingRow label={t("settings.cacheWarming")} desc={t("settings.cacheWarmingDesc")}>
            <Select
              value={String(data.cacheWarming ?? "idle")}
              options={[
                { value: "idle", label: t("settings.cacheWarming.idle") },
                { value: "streaming", label: t("settings.cacheWarming.streaming") },
                { value: "off", label: t("settings.cacheWarming.off") },
              ]}
              onChange={(v) => patch({ cacheWarming: v })}
            />
          </SettingRow>

          <SettingRow label={t("settings.transport")} desc={t("settings.transportDesc")}>
            <Select
              value={String(data.transport ?? "auto")}
              options={[
                { value: "auto", label: t("settings.transport.auto") },
                { value: "sse", label: t("settings.transport.sse") },
                { value: "websocket", label: t("settings.transport.websocket") },
                { value: "websocket-cached", label: t("settings.transport.websocketCached") },
              ]}
              onChange={(v) => patch({ transport: v })}
            />
          </SettingRow>
        </Section>

        {/* Interaction & Queues */}
        <Section title={t("settings.sectionInteraction")}>
          <SettingRow label={t("settings.steeringMode")} desc={t("settings.steeringModeDesc")}>
            <Select
              value={String(data.steeringMode ?? "one-at-a-time")}
              options={[
                { value: "one-at-a-time", label: t("settings.queueMode.oneAtATime") },
                { value: "all", label: t("settings.queueMode.all") },
              ]}
              onChange={(v) => patch({ steeringMode: v })}
            />
          </SettingRow>

          <SettingRow label={t("settings.followUpMode")} desc={t("settings.followUpModeDesc")}>
            <Select
              value={String(data.followUpMode ?? "one-at-a-time")}
              options={[
                { value: "one-at-a-time", label: t("settings.queueMode.oneAtATime") },
                { value: "all", label: t("settings.queueMode.all") },
              ]}
              onChange={(v) => patch({ followUpMode: v })}
            />
          </SettingRow>

          <SettingRow label={t("settings.doubleEsc")} desc={t("settings.doubleEscDesc")}>
            <Select
              value={String(data.doubleEscapeAction ?? "tree")}
              options={[
                { value: "tree", label: t("settings.doubleEsc.tree") },
                { value: "fork", label: t("settings.doubleEsc.fork") },
                { value: "none", label: t("settings.doubleEsc.none") },
              ]}
              onChange={(v) => patch({ doubleEscapeAction: v })}
            />
          </SettingRow>

          {scope === "user" && (
            <SettingRow label={t("settings.defaultTrust")} desc={t("settings.defaultTrustDesc")}>
              <Select
                value={String(data.defaultProjectTrust ?? "ask")}
                options={[
                  { value: "ask", label: t("settings.trustPolicy.ask") },
                  { value: "always", label: t("settings.trustPolicy.always") },
                  { value: "never", label: t("settings.trustPolicy.never") },
                ]}
                onChange={(v) => patch({ defaultProjectTrust: v })}
              />
            </SettingRow>
          )}
        </Section>

        {/* Compaction & Retries */}
        <Section title={t("settings.sectionCompaction")}>
          <SettingRow label={t("settings.autoCompaction")} desc={t("settings.autoCompactionDesc")}>
            <Switch
              checked={compaction.enabled !== false}
              onChange={(v) => patch({ compaction: { enabled: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.reserveTokens")} desc={t("settings.reserveTokensDesc")}>
            <NumberField
              value={Number(compaction.reserveTokens ?? 16384)}
              onCommit={(v) => patch({ compaction: { reserveTokens: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.keepRecentTokens")} desc={t("settings.keepRecentTokensDesc")}>
            <NumberField
              value={Number(compaction.keepRecentTokens ?? 20000)}
              onCommit={(v) => patch({ compaction: { keepRecentTokens: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.autoRetry")} desc={t("settings.autoRetryDesc")}>
            <Switch
              checked={retry.enabled !== false}
              onChange={(v) => patch({ retry: { enabled: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.maxRetries")} desc={t("settings.maxRetriesDesc")}>
            <NumberField
              value={Number(retry.maxRetries ?? 3)}
              onCommit={(v) => patch({ retry: { maxRetries: v } })}
            />
          </SettingRow>
        </Section>

        {/* Share & Skills */}
        <Section title={t("settings.sectionResources")}>
          <SettingRow label={t("settings.enableSkillCmds")} desc={t("settings.enableSkillCmdsDesc")}>
            <Switch
              checked={data.enableSkillCommands !== false}
              onChange={(v) => patch({ enableSkillCommands: v })}
            />
          </SettingRow>

          <SettingRow label={t("settings.codemodeMode")} desc={t("settings.codemodeModeDesc")}>
            <Select
              value={String(codemode.mode ?? "on")}
              options={[
                { value: "on", label: t("settings.codemodeMode.on") },
                { value: "only", label: t("settings.codemodeMode.only") },
              ]}
              onChange={(v) => patch({ codemode: { mode: v } })}
            />
          </SettingRow>

          <SettingRow
            label={t("settings.codemodeInlineBudget")}
            desc={t("settings.codemodeInlineBudgetDesc")}
          >
            <NumberField
              value={Number(codemode.inlineBudget ?? 0)}
              onCommit={(v) => patch({ codemode: { inlineBudget: v } })}
            />
          </SettingRow>

          <SettingRow label={t("settings.shareDest")} desc={t("settings.shareDestDesc")}>
            <Select
              value={String(data.sessionShareDestination ?? "auto")}
              options={[
                { value: "auto", label: t("settings.shareDest.auto") },
                { value: "gist", label: t("settings.shareDest.gist") },
                { value: "radius", label: t("settings.shareDest.radius") },
              ]}
              onChange={(v) => patch({ sessionShareDestination: v })}
            />
          </SettingRow>
        </Section>

        <div
          className="pt-3 flex items-center justify-between gap-2"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          <button
            type="button"
            onClick={() => setActiveModal({ type: "auth", mode: "overview" })}
            className="rounded-lg px-3 py-1.5 text-[12px] cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {t("settings.manageProviders")}
          </button>
          <button
            type="button"
            onClick={() => {
              void reloadRuntime();
              onClose();
            }}
            className="rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface-active)",
              color: "var(--text-primary)",
            }}
          >
            {t("settings.reloadNow")}
          </button>
        </div>

        {/* Unofficial community client disclaimer & tribute to Pi Coding Agent */}
        <div
          className="rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-tertiary)",
          }}
        >
          <span className="leading-relaxed">{t("settings.tributePi")}</span>
          <div className="inline-flex items-center gap-3 shrink-0">
            <button
              type="button"
              data-context-link="https://pi.dev"
              onClick={() => void backend.openExternalUrl("https://pi.dev")}
              className="inline-flex items-center gap-1 border-none bg-transparent p-0 text-[11px] font-mono cursor-pointer hover:underline"
              style={{ color: "var(--text-secondary)" }}
            >
              <span>pi.dev</span>
              <ExternalLink size={10} />
            </button>
            <button
              type="button"
              data-context-link="https://github.com/earendil-works/pi"
              onClick={() =>
                void backend.openExternalUrl("https://github.com/earendil-works/pi")
              }
              className="inline-flex items-center gap-1 border-none bg-transparent p-0 text-[11px] font-mono cursor-pointer hover:underline"
              style={{ color: "var(--text-secondary)" }}
            >
              <span>earendil-works/pi</span>
              <ExternalLink size={10} />
            </button>
          </div>
        </div>
      </div>
    </ModalShell>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div>
    <div
      className="text-[11px] font-medium uppercase tracking-wider mb-2.5"
      style={{ color: "var(--text-tertiary)" }}
    >
      {title}
    </div>
    <div
      className="rounded-xl divide-y"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {children}
    </div>
  </div>
);

const SettingRow: React.FC<{
  label: string;
  desc?: string;
  children: React.ReactNode;
}> = ({ label, desc, children }) => (
  <div
    className="flex items-center justify-between gap-4 px-3.5 py-2.5"
    style={{ borderColor: "var(--border-subtle)" }}
  >
    <div className="min-w-0">
      <div className="text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
        {label}
      </div>
      {desc && (
        <div className="text-[11px] mt-0.5" style={{ color: "var(--text-tertiary)" }}>
          {desc}
        </div>
      )}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
);
