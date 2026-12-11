import React, { useEffect, useState } from "react";
import { RefreshCw, RotateCcw } from "lucide-react";
import { ModalShell } from "./ModalShell";
import { SegmentedControl } from "../ui/FormControls";
import { usePiStore, type ExtensionsTab } from "../../store/usePiStore";
import { useI18n } from "../../i18n";
import { McpTab } from "./extensions/McpTab";
import { SkillsTab } from "./extensions/SkillsTab";
import { PackagesTab } from "./extensions/PackagesTab";
import { PromptsTab } from "./extensions/PromptsTab";
import { DesktopSdkTab } from "./extensions/DesktopSdkTab";

export const ExtensionsModal: React.FC<{
  initialTab?: ExtensionsTab;
  onClose: () => void;
}> = ({ initialTab, onClose }) => {
  const { t } = useI18n();
  const cwd = usePiStore((s) => s.cwd);
  const reloadRuntime = usePiStore((s) => s.reloadRuntime);

  const [tab, setTab] = useState<ExtensionsTab>(initialTab ?? "mcp");
  const [refreshKey, setRefreshKey] = useState(0);
  const [needsPiReload, setNeedsPiReload] = useState(false);
  const [reloadingPi, setReloadingPi] = useState(false);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  const handleReloadPi = async () => {
    setReloadingPi(true);
    try {
      await reloadRuntime();
      setNeedsPiReload(false);
    } finally {
      setReloadingPi(false);
    }
  };

  return (
    <ModalShell
      title={t("ext.hubTitle")}
      subtitle={t("ext.hubSubtitle")}
      width="740px"
      onClose={onClose}
      headerRight={
        <button
          type="button"
          onClick={() => setRefreshKey((k) => k + 1)}
          className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] border-none cursor-pointer transition-colors"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-secondary)",
          }}
          title={t("ext.reload")}
        >
          <RefreshCw size={12} />
          <span>{t("ext.reload")}</span>
        </button>
      }
    >
      <div className="space-y-4">
        {/* 5-Tab Hub Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedControl<ExtensionsTab>
            value={tab}
            options={[
              { value: "mcp", label: t("ext.tab.mcp") },
              { value: "skills", label: t("ext.tab.skills") },
              { value: "packages", label: t("ext.tab.packages") },
              { value: "prompts", label: t("ext.tab.prompts") },
              { value: "desktop", label: t("ext.tab.desktop") },
            ]}
            onChange={setTab}
          />
          {!cwd && tab !== "desktop" && (
            <span
              className="text-[11px]"
              style={{ color: "var(--text-faint)" }}
            >
              {t("ext.noWorkspaceHint")}
            </span>
          )}
        </div>

        {/* Non-intrusive Pi Runtime Reload Banner */}
        {needsPiReload && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-[12px]"
            style={{
              background: "rgba(99, 179, 130, 0.09)",
              border: "1px solid rgba(99, 179, 130, 0.28)",
            }}
          >
            <span style={{ color: "var(--text-primary)" }}>
              {t("ext.reloadPiBanner")}
            </span>
            <button
              type="button"
              disabled={reloadingPi}
              onClick={() => void handleReloadPi()}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11.5px] font-medium border-none cursor-pointer disabled:opacity-50 shrink-0"
              style={{
                background: "var(--accent-solid)",
                color: "var(--accent-solid-fg)",
              }}
            >
              <RotateCcw
                size={11.5}
                className={reloadingPi ? "animate-spin" : ""}
              />
              <span>
                {reloadingPi ? t("ext.reloadingPi") : t("ext.reloadPiBtn")}
              </span>
            </button>
          </div>
        )}

        {/* Active Tab Content */}
        {tab === "mcp" && (
          <McpTab
            cwd={cwd}
            refreshKey={refreshKey}
            onConfigChanged={() => setNeedsPiReload(true)}
          />
        )}
        {tab === "skills" && (
          <SkillsTab
            cwd={cwd}
            refreshKey={refreshKey}
            onConfigChanged={() => setNeedsPiReload(true)}
            onClose={onClose}
          />
        )}
        {tab === "packages" && (
          <PackagesTab
            cwd={cwd}
            refreshKey={refreshKey}
            onConfigChanged={() => setNeedsPiReload(true)}
          />
        )}
        {tab === "prompts" && (
          <PromptsTab
            cwd={cwd}
            refreshKey={refreshKey}
            onConfigChanged={() => setNeedsPiReload(true)}
            onClose={onClose}
          />
        )}
        {tab === "desktop" && (
          <DesktopSdkTab refreshKey={refreshKey} onClose={onClose} />
        )}
      </div>
    </ModalShell>
  );
};
