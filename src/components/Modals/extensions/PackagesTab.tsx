import React, { useCallback, useEffect, useState } from "react";
import {
  Download,
  FolderOpen,
  Package,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { SegmentedControl, Switch } from "../../ui/FormControls";
import {
  backend,
  type CapabilityScope,
  type PackagesSnapshot,
  type PiExtensionResourceItem,
  type PiPackageItem,
} from "../../../lib/tauri";
import { usePiStore } from "../../../store/usePiStore";
import { shortenPath } from "../../../lib/relative-time";
import { useI18n, type MessageKey } from "../../../i18n";

const BUILTIN_DESC_KEY: Record<string, MessageKey> = {
  "builtin:mcp": "pkg.builtin.mcp.desc",
  "builtin:codemode": "pkg.builtin.codemode.desc",
  "builtin:tool-search": "pkg.builtin.tool-search.desc",
  "builtin:llama.cpp": "pkg.builtin.llama.cpp.desc",
};

export const PackagesTab: React.FC<{
  cwd: string;
  refreshKey: number;
  onConfigChanged: () => void;
}> = ({ cwd, refreshKey, onConfigChanged }) => {
  const { t } = useI18n();
  const pushToast = usePiStore((s) => s.pushToast);

  const [snapshot, setSnapshot] = useState<PackagesSnapshot | null>(null);
  const [loading, setLoading] = useState(false);

  const [sourceInput, setSourceInput] = useState("");
  const [installScope, setInstallScope] = useState<CapabilityScope>("user");
  const [installing, setInstalling] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);

  const [builtinScope, setBuiltinScope] = useState<CapabilityScope>("user");
  const [cliOutput, setCliOutput] = useState<{
    success: boolean;
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await backend.listPiPackages(cwd || null);
      setSnapshot(snap);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setLoading(false);
    }
  }, [cwd, pushToast]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleInstall = async (e: React.FormEvent) => {
    e.preventDefault();
    const src = sourceInput.trim();
    if (!src) return;
    setInstalling(true);
    try {
      const res = await backend.installPiPackage(
        src,
        cwd ? installScope : "user",
        cwd || null
      );
      setSnapshot(res.snapshot);
      if (res.output) {
        setCliOutput({ success: res.success, text: res.output });
      }
      if (res.success) {
        setSourceInput("");
        pushToast(t("pkg.installed", { source: src }), "success");
        onConfigChanged();
      } else {
        pushToast(res.output || "pi install failed", "error");
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setInstalling(false);
    }
  };

  const handleRemove = async (pkg: PiPackageItem) => {
    const key = `${pkg.scope}:${pkg.source}`;
    if (confirmRemoveKey !== key) {
      setConfirmRemoveKey(key);
      return;
    }
    setConfirmRemoveKey(null);
    setBusyKey(key);
    try {
      const res = await backend.removePiPackage(
        pkg.source,
        pkg.scope,
        cwd || null
      );
      setSnapshot(res.snapshot);
      if (res.output) {
        setCliOutput({ success: res.success, text: res.output });
      }
      if (res.success) {
        pushToast(t("pkg.removed", { source: pkg.source }), "info");
        onConfigChanged();
      } else {
        pushToast(res.output || "pi remove failed", "error");
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateAll = async () => {
    setUpdating(true);
    try {
      const res = await backend.updatePiPackages(cwd || null);
      setSnapshot(res.snapshot);
      setCliOutput({
        success: res.success,
        text: res.output || t("pkg.updated"),
      });
      pushToast(t("pkg.updated"), res.success ? "success" : "warning");
      if (res.success) onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setUpdating(false);
    }
  };

  const handleToggleExtension = async (
    ext: PiExtensionResourceItem,
    nextEnabled: boolean
  ) => {
    const targetScope: CapabilityScope =
      ext.kind === "builtin"
        ? cwd
          ? builtinScope
          : "user"
        : ext.scope;
    setBusyKey(ext.id);
    try {
      const next = await backend.togglePiExtensionResource(
        targetScope,
        cwd || null,
        ext.settingsRef,
        nextEnabled
      );
      setSnapshot(next);
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const packages = snapshot?.packages ?? [];
  const extensions = snapshot?.extensions ?? [];

  return (
    <div className="space-y-5 text-[13px]">
      {/* Install Bar */}
      <form onSubmit={(e) => void handleInstall(e)} className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={sourceInput}
            onChange={(e) => setSourceInput(e.target.value)}
            placeholder={t("pkg.installPlaceholder")}
            className="pi-field-input flex-1 min-w-[200px] h-[32px] rounded-lg px-2.5 text-[12px] font-mono"
          />

          <button
            type="button"
            onClick={async () => {
              const picked = await backend.pickFolder(cwd || undefined);
              if (picked) setSourceInput(picked);
            }}
            className="h-[32px] px-2.5 rounded-lg cursor-pointer shrink-0"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
            title={t("pkg.pickFolder")}
          >
            <FolderOpen size={13} />
          </button>

          {cwd && (
            <SegmentedControl<CapabilityScope>
              value={installScope}
              options={[
                { value: "user", label: t("ext.scopeUser") },
                { value: "project", label: t("ext.scopeProject") },
              ]}
              onChange={setInstallScope}
            />
          )}

          <button
            type="submit"
            disabled={installing || !sourceInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 h-[32px] text-[12px] font-medium border-none cursor-pointer disabled:opacity-45 shrink-0"
            style={{
              background: "var(--accent-solid)",
              color: "var(--accent-solid-fg)",
            }}
          >
            <Download size={12.5} />
            <span>{installing ? t("pkg.installing") : t("pkg.install")}</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span
            className="text-[11.5px] font-medium"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("pkg.installedTitle")}
          </span>
          <button
            type="button"
            disabled={updating}
            onClick={() => void handleUpdateAll()}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] cursor-pointer disabled:opacity-50"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <RefreshCw
              size={11.5}
              className={updating ? "animate-spin" : ""}
            />
            <span>{updating ? t("pkg.updating") : t("pkg.updateAll")}</span>
          </button>
        </div>
      </form>

      {/* CLI Output Panel */}
      {cliOutput && (
        <div
          className="rounded-xl p-3 space-y-1.5 text-[11.5px]"
          style={{
            background: "var(--bg-surface)",
            border: `1px solid ${
              cliOutput.success
                ? "var(--border-subtle)"
                : "rgba(224, 108, 117, 0.35)"
            }`,
          }}
        >
          <div className="flex items-center justify-between">
            <span
              className="font-medium"
              style={{
                color: cliOutput.success
                  ? "var(--status-ok)"
                  : "var(--status-err)",
              }}
            >
              {t("pkg.cliOutput")}
            </span>
            <button
              type="button"
              onClick={() => setCliOutput(null)}
              className="p-0.5 border-none bg-transparent cursor-pointer"
              style={{ color: "var(--text-tertiary)" }}
            >
              <X size={12} />
            </button>
          </div>
          <pre
            className="m-0 rounded-lg p-2.5 font-mono text-[11px] leading-relaxed overflow-x-auto max-h-[140px] overflow-y-auto whitespace-pre-wrap break-all"
            style={{
              background: "var(--bg-canvas)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {cliOutput.text}
          </pre>
        </div>
      )}

      {/* Installed Packages List */}
      {loading && !snapshot ? (
        <div
          className="py-6 text-center text-[12px]"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("common.loading")}
        </div>
      ) : packages.length === 0 ? (
        <div
          className="rounded-xl px-4 py-6 text-center"
          style={{
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-medium)",
          }}
        >
          <Package
            size={18}
            className="mx-auto mb-1.5"
            style={{ color: "var(--text-tertiary)" }}
          />
          <div
            className="text-[12.5px] font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {t("pkg.emptyTitle")}
          </div>
          <div
            className="mt-1 text-[11.5px] max-w-[460px] mx-auto leading-relaxed"
            style={{ color: "var(--text-tertiary)" }}
          >
            {t("pkg.emptyDesc")}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {packages.map((pkg) => {
            const key = `${pkg.scope}:${pkg.source}`;
            const isBusy = busyKey === key;
            const isConfirming = confirmRemoveKey === key;
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="font-mono text-[12px] font-medium truncate"
                      style={{ color: "var(--text-primary)" }}
                      title={pkg.source}
                    >
                      {pkg.source}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase"
                      style={{
                        background: "var(--bg-elevated)",
                        color: "var(--text-secondary)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      {pkg.kind}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10.5px]"
                      style={{
                        background: "var(--bg-surface-active)",
                        color: "var(--text-tertiary)",
                      }}
                    >
                      {pkg.scope === "project"
                        ? t("ext.scopeProject")
                        : t("ext.scopeUser")}
                    </span>
                  </div>
                  {pkg.filterSummary && (
                    <div
                      className="mt-0.5 text-[11px] font-mono"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {pkg.filterSummary}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRemove(pkg)}
                  onBlur={() => {
                    if (isConfirming) setConfirmRemoveKey(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] border-none cursor-pointer shrink-0"
                  style={{
                    background: isConfirming
                      ? "rgba(224, 108, 117, 0.16)"
                      : "transparent",
                    color: isConfirming
                      ? "var(--status-err)"
                      : "var(--text-tertiary)",
                  }}
                  title={t("common.remove")}
                >
                  <Trash2 size={13} />
                  {isConfirming && <span>{t("ext.confirmDelete")}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Built-in & Local Extensions (pi config parity) */}
      <div className="space-y-2.5 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div
              className="text-[12px] font-medium"
              style={{ color: "var(--text-primary)" }}
            >
              {t("pkg.resourcesTitle")}
            </div>
            <div
              className="text-[11px]"
              style={{ color: "var(--text-tertiary)" }}
            >
              {t("pkg.resourcesSubtitle")}
            </div>
          </div>

          {cwd && (
            <div className="flex items-center gap-1.5">
              <span
                className="text-[11px]"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("pkg.resourceScopeToggle")}
              </span>
              <SegmentedControl<CapabilityScope>
                value={builtinScope}
                options={[
                  { value: "user", label: t("ext.scopeUser") },
                  { value: "project", label: t("ext.scopeProject") },
                ]}
                onChange={setBuiltinScope}
              />
            </div>
          )}
        </div>

        <div
          className="rounded-xl overflow-hidden divide-y"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {extensions.map((ext) => {
            const isBusy = busyKey === ext.id;
            const builtinDescKey = BUILTIN_DESC_KEY[ext.id];
            const descText = builtinDescKey
              ? t(builtinDescKey)
              : shortenPath(ext.description);
            return (
              <div
                key={ext.id}
                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="text-[12.5px] font-medium truncate"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {ext.name}
                    </span>
                    <span
                      className="rounded px-1.5 py-0.5 text-[10px]"
                      style={{
                        background: "var(--bg-elevated)",
                        color: "var(--text-tertiary)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      {ext.kind === "builtin"
                        ? t("pkg.kindBuiltin")
                        : t("pkg.kindLocal")}
                    </span>
                    {ext.kind === "local" && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px]"
                        style={{
                          background: "var(--bg-surface-active)",
                          color: "var(--text-tertiary)",
                        }}
                      >
                        {ext.scope === "project"
                          ? t("ext.scopeProject")
                          : t("ext.scopeUser")}
                      </span>
                    )}
                  </div>
                  <div
                    className="mt-0.5 text-[11.5px] truncate"
                    style={{ color: "var(--text-tertiary)" }}
                    title={ext.description}
                  >
                    {descText}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {ext.path && (
                    <button
                      type="button"
                      onClick={() =>
                        void backend.revealInFinder(ext.path!).catch(() => {})
                      }
                      className="p-1.5 rounded-lg border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-tertiary)" }}
                      title={t("plus.revealInFinder")}
                    >
                      <FolderOpen size={13} />
                    </button>
                  )}
                  <Switch
                    checked={ext.enabled}
                    disabled={isBusy}
                    onChange={(val) => void handleToggleExtension(ext, val)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
