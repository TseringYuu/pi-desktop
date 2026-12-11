import React from "react";
import { Puzzle, RefreshCw, Settings, SlidersHorizontal } from "lucide-react";
import type { ConfiguredProviderInfo } from "../../lib/tauri";
import type { ActiveModal } from "../../store/usePiStore";
import { useI18n } from "../../i18n";
import { localizeProviderName, localizeQuotaText } from "../../i18n/runtime-text";

interface ProviderQuotaFooterProps {
  providers: ConfiguredProviderInfo[];
  providersLoading: boolean;
  activeExtCount: number;
  errorExtCount: number;
  sdkSafeMode: boolean;
  onRefreshProviders: () => void;
  onOpenModal: (modal: ActiveModal) => void;
}

export const ProviderQuotaFooter: React.FC<ProviderQuotaFooterProps> = ({
  providers,
  providersLoading,
  activeExtCount,
  errorExtCount,
  sdkSafeMode,
  onRefreshProviders,
  onOpenModal,
}) => {
  const { t, locale } = useI18n();

  return (
    <div
      className="relative z-[1] shrink-0 px-3 py-2.5"
      style={{
        background: "var(--bg-sidebar)",
        borderTop: "1px solid var(--border-subtle)",
      }}
    >
      <div className="flex items-center justify-between mb-1.5 px-0.5">
        <button
          type="button"
          onClick={() => onOpenModal({ type: "auth", mode: "overview" })}
          className="text-[10.5px] font-medium uppercase tracking-wider bg-transparent border-none p-0 cursor-pointer transition-colors"
          style={{ color: "var(--text-tertiary)" }}
          title={t("sidebar.manageProviders")}
        >
          {t("sidebar.providers")}
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onOpenModal({ type: "auth", mode: "overview" })}
            className="p-1 rounded border-none bg-transparent cursor-pointer transition-colors"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--text-primary)";
              e.currentTarget.style.background = "var(--bg-surface-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-tertiary)";
              e.currentTarget.style.background = "transparent";
            }}
            title={t("sidebar.manageProviders")}
            aria-label={t("sidebar.manageProviders")}
          >
            <SlidersHorizontal size={11} />
          </button>
          <button
            type="button"
            onClick={onRefreshProviders}
            disabled={providersLoading}
            className="p-1 rounded border-none bg-transparent cursor-pointer transition-colors"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--text-primary)";
              e.currentTarget.style.background = "var(--bg-surface-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-tertiary)";
              e.currentTarget.style.background = "transparent";
            }}
            title={t("sidebar.refreshQuota")}
            aria-label={t("sidebar.refreshQuota")}
          >
            <RefreshCw
              size={11}
              className={providersLoading ? "animate-spin" : ""}
            />
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: "extensions" })}
            className="relative p-1 rounded border-none bg-transparent cursor-pointer transition-colors"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--text-primary)";
              e.currentTarget.style.background = "var(--bg-surface-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-tertiary)";
              e.currentTarget.style.background = "transparent";
            }}
            title={t("sidebar.extensions")}
            aria-label={t("sidebar.extensions")}
          >
            <Puzzle size={11.5} />
            {(errorExtCount > 0 || (activeExtCount > 0 && !sdkSafeMode)) && (
              <span
                aria-hidden="true"
                className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full"
                style={{
                  background:
                    errorExtCount > 0
                      ? "var(--status-warn)"
                      : "var(--session-running-dot)",
                }}
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => onOpenModal({ type: "settings" })}
            className="p-1 rounded border-none bg-transparent cursor-pointer transition-colors"
            style={{ color: "var(--text-tertiary)" }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--text-primary)";
              e.currentTarget.style.background = "var(--bg-surface-hover)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--text-tertiary)";
              e.currentTarget.style.background = "transparent";
            }}
            title={t("sidebar.settings")}
            aria-label={t("sidebar.settings")}
          >
            <Settings size={11.5} />
          </button>
        </div>
      </div>

      {providers.length === 0 ? (
        <button
          type="button"
          onClick={() => onOpenModal({ type: "auth", mode: "overview" })}
          className="w-full rounded-lg px-2.5 py-2 text-left text-[11.5px] border-none cursor-pointer"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-tertiary)",
          }}
        >
          {t("sidebar.clickToManageProviders")}
        </button>
      ) : (
        <div className="pi-scroll-auto space-y-1 max-h-[144px]">
          {providers.map((p) => {
            const quota = p.quota;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  onOpenModal({
                    type: "auth",
                    mode: p.source === "models.json" ? "custom" : "login",
                    initialProvider: p.id,
                  })
                }
                className="w-full rounded-md px-2 py-1 text-left border-none bg-transparent cursor-pointer transition-colors"
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "transparent";
                }}
                title={(() => {
                  const authLabel =
                    p.authType === "oauth"
                      ? t("providers.authType.oauth")
                      : p.authType === "api_key"
                      ? t("providers.authType.api_key")
                      : p.authType === "env"
                      ? t("providers.authType.env")
                      : p.authType === "custom"
                      ? t("providers.authType.custom")
                      : p.authType;
                  const displayName = localizeProviderName(locale, p.displayName);
                  return quota?.detail
                    ? `${displayName} (${authLabel}) · ${localizeQuotaText(
                        locale,
                        quota.detail
                      )}`
                    : `${displayName} (${authLabel})`;
                })()}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate text-[12px]"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {localizeProviderName(locale, p.displayName)}
                  </span>

                  {/* Strictly ONLY render remaining quota when queryable */}
                  {quota && (
                    <span
                      className="shrink-0 text-[11px] font-mono tabular-nums"
                      style={{
                        color:
                          quota.remainingPercent != null &&
                          quota.remainingPercent <= 15
                            ? "var(--status-warn)"
                            : "var(--text-primary)",
                      }}
                    >
                      {localizeQuotaText(locale, quota.summary)}
                    </span>
                  )}
                </div>

                {/* Subtle 2px progress bar when remaining percentage is reported */}
                {quota?.remainingPercent != null && (
                  <div
                    className="mt-1 h-[2px] w-full rounded-full overflow-hidden"
                    style={{ background: "var(--border-subtle)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(
                          0,
                          Math.min(100, quota.remainingPercent)
                        )}%`,
                        background:
                          quota.remainingPercent <= 15
                            ? "var(--status-warn)"
                            : "var(--text-secondary)",
                      }}
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
