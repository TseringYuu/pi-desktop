import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  FolderOpen,
  Puzzle,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { Switch } from "../../ui/FormControls";
import { useExtensionHostStore } from "../../../sdk";
import { usePiStore } from "../../../store/usePiStore";
import { backend } from "../../../lib/tauri";
import { shortenPath } from "../../../lib/relative-time";
import { useI18n } from "../../../i18n";

export const DesktopSdkTab: React.FC<{
  refreshKey: number;
  onClose: () => void;
}> = ({ refreshKey, onClose }) => {
  const { t } = useI18n();
  const sdkVersion = useExtensionHostStore((s) => s.sdkVersion);
  const dirPath = useExtensionHostStore((s) => s.dirPath);
  const sdkDocPath = useExtensionHostStore((s) => s.sdkDocPath);
  const skillPath = useExtensionHostStore((s) => s.skillPath);
  const safeMode = useExtensionHostStore((s) => s.safeMode);
  const extensions = useExtensionHostStore((s) => s.extensions);
  const reload = useExtensionHostStore((s) => s.reload);
  const setEnabled = useExtensionHostStore((s) => s.setEnabled);
  const setSafeMode = useExtensionHostStore((s) => s.setSafeMode);
  const remove = useExtensionHostStore((s) => s.remove);
  const installSample = useExtensionHostStore((s) => s.installSample);

  const pushToast = usePiStore((s) => s.pushToast);
  const setComposerText = usePiStore((s) => s.setComposerText);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  const hasSample = extensions.some(
    (e) => e.bundle.id === "centered-scroll-loader"
  );

  const handleInstallSample = async () => {
    setBusyId("__sample__");
    try {
      await installSample();
      pushToast(t("ext.sampleInstalled"), "success");
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (id: string, next: boolean) => {
    setBusyId(id);
    try {
      await setEnabled(id, next);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setBusyId(id);
    setConfirmDeleteId(null);
    try {
      await remove(id);
      pushToast(t("ext.deleted", { name }), "info");
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyPath = async (key: string, value: string) => {
    if (!value) return;
    await backend.copyText(value);
    setCopiedKey(key);
    setTimeout(
      () => setCopiedKey((prev) => (prev === key ? null : prev)),
      1500
    );
  };

  const handleTryWithPi = () => {
    setComposerText(t("ext.samplePrompt"));
    onClose();
  };

  return (
    <div className="space-y-4 text-[13px]">
      {/* Safe Mode Card — core functionality guarantee */}
      <div
        className="flex items-center justify-between gap-4 rounded-xl px-3.5 py-3 transition-colors"
        style={{
          background: safeMode
            ? "rgba(222, 176, 86, 0.08)"
            : "var(--bg-surface)",
          border: `1px solid ${
            safeMode ? "rgba(222, 176, 86, 0.35)" : "var(--border-subtle)"
          }`,
        }}
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <ShieldAlert
            size={15}
            className="shrink-0 mt-0.5"
            style={{
              color: safeMode ? "var(--status-warn)" : "var(--text-tertiary)",
            }}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="font-medium text-[12.5px]"
                style={{ color: "var(--text-primary)" }}
              >
                {t("ext.safeMode")}
              </span>
              <span
                className="font-mono text-[10.5px]"
                style={{ color: "var(--text-faint)" }}
              >
                SDK v{sdkVersion}
              </span>
            </div>
            <div
              className="mt-0.5 text-[11.5px] leading-relaxed"
              style={{ color: "var(--text-tertiary)" }}
            >
              {t("ext.safeModeDesc")}
            </div>
          </div>
        </div>
        <Switch checked={safeMode} onChange={(val) => void setSafeMode(val)} />
      </div>

      {/* Action Row */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleInstallSample()}
          disabled={busyId === "__sample__"}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer transition-colors disabled:opacity-50"
          style={{
            background: "var(--accent-solid)",
            color: "var(--accent-solid-fg)",
          }}
        >
          <Sparkles size={12.5} />
          <span>
            {hasSample ? t("ext.reinstallSample") : t("ext.installSample")}
          </span>
        </button>

        <button
          type="button"
          onClick={handleTryWithPi}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] cursor-pointer transition-colors"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-primary)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <Wand2 size={12.5} style={{ color: "var(--text-secondary)" }} />
          <span>{t("ext.tryWithPi")}</span>
        </button>

        {dirPath && (
          <button
            type="button"
            onClick={() => void backend.revealInFinder(dirPath)}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <FolderOpen size={12.5} />
            <span>{t("ext.openDir")}</span>
          </button>
        )}
      </div>

      {/* Extensions List */}
      {extensions.length === 0 ? (
        <div
          className="rounded-xl px-4 py-7 text-center"
          style={{
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-medium)",
          }}
        >
          <Puzzle
            size={20}
            className="mx-auto mb-2"
            style={{ color: "var(--text-tertiary)" }}
          />
          <div
            className="text-[13px] font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {t("ext.emptyTitle")}
          </div>
          <div
            className="mt-1 text-[12px] max-w-[460px] mx-auto leading-relaxed"
            style={{ color: "var(--text-tertiary)" }}
          >
            {t("ext.emptyDesc")}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {extensions.map((rec) => {
            const displayName =
              rec.meta.name || rec.bundle.name || rec.bundle.id;
            const version = rec.meta.version || rec.bundle.version || "1.0.0";
            const desc = rec.meta.description || rec.bundle.description;
            const isBusy = busyId === rec.bundle.id;
            const isConfirmingDelete = confirmDeleteId === rec.bundle.id;

            const statusMeta =
              rec.status === "active"
                ? {
                    label: t("ext.statusActive"),
                    color: "var(--status-ok)",
                    bg: "rgba(99, 179, 130, 0.12)",
                  }
                : rec.status === "pending"
                ? {
                    label: t("ext.statusPending"),
                    color: "var(--status-warn)",
                    bg: "rgba(222, 176, 86, 0.12)",
                  }
                : rec.status === "error"
                ? {
                    label: t("ext.statusError"),
                    color: "var(--status-err)",
                    bg: "rgba(224, 108, 117, 0.12)",
                  }
                : rec.status === "safe-mode"
                ? {
                    label: t("ext.statusSafeMode"),
                    color: "var(--status-warn)",
                    bg: "rgba(222, 176, 86, 0.12)",
                  }
                : {
                    label: t("ext.statusDisabled"),
                    color: "var(--text-tertiary)",
                    bg: "var(--bg-surface-active)",
                  };

            return (
              <div
                key={rec.bundle.id}
                className="rounded-xl px-3.5 py-3"
                style={{
                  background: "var(--bg-surface)",
                  border: `1px solid ${
                    rec.status === "error"
                      ? "rgba(224, 108, 117, 0.35)"
                      : "var(--border-subtle)"
                  }`,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="font-medium text-[13px] truncate"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {displayName}
                      </span>
                      <span
                        className="font-mono text-[11px]"
                        style={{ color: "var(--text-faint)" }}
                      >
                        v{version}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                        style={{
                          color: statusMeta.color,
                          background: statusMeta.bg,
                        }}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    {desc && (
                      <div
                        className="mt-1 text-[12px] leading-relaxed"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {desc}
                      </div>
                    )}

                    {(rec.slots.length > 0 || rec.commands.length > 0) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {rec.slots.map((slot) => (
                          <span
                            key={slot}
                            className="rounded-md px-1.5 py-0.5 font-mono text-[10.5px]"
                            style={{
                              background: "var(--bg-elevated)",
                              color: "var(--text-tertiary)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            {slot}
                          </span>
                        ))}
                        {rec.commands.map((cmd) => (
                          <span
                            key={cmd}
                            className="rounded-md px-1.5 py-0.5 font-mono text-[10.5px]"
                            style={{
                              background: "var(--bg-elevated)",
                              color: "var(--text-secondary)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            /{cmd}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 pt-0.5">
                    <Switch
                      checked={rec.status !== "pending" && rec.bundle.enabled}
                      disabled={isBusy}
                      onChange={(val) => void handleToggle(rec.bundle.id, val)}
                    />

                    <button
                      type="button"
                      onClick={() =>
                        void backend.revealInFinder(rec.bundle.entryPath)
                      }
                      className="p-1.5 rounded-lg border-none bg-transparent cursor-pointer transition-colors"
                      style={{ color: "var(--text-tertiary)" }}
                      title={t("ext.revealFile")}
                      aria-label={t("ext.revealFile")}
                    >
                      <FolderOpen size={13} />
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleDelete(rec.bundle.id, displayName)
                      }
                      onBlur={() => {
                        if (isConfirmingDelete) setConfirmDeleteId(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] border-none cursor-pointer transition-colors"
                      style={{
                        background: isConfirmingDelete
                          ? "rgba(224, 108, 117, 0.16)"
                          : "transparent",
                        color: isConfirmingDelete
                          ? "var(--status-err)"
                          : "var(--text-tertiary)",
                      }}
                      title={t("common.delete")}
                    >
                      <Trash2 size={13} />
                      {isConfirmingDelete && (
                        <span>{t("ext.confirmDelete")}</span>
                      )}
                    </button>
                  </div>
                </div>

                {rec.error && (
                  <div
                    className="mt-2.5 flex items-start gap-2 rounded-lg px-2.5 py-2 text-[11.5px] font-mono break-words"
                    style={{
                      background: "rgba(224, 108, 117, 0.08)",
                      border: "1px solid rgba(224, 108, 117, 0.25)",
                      color: "var(--status-err)",
                    }}
                  >
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span className="min-w-0 flex-1">{rec.error}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* SDK Discovery Paths */}
      <div
        className="rounded-xl px-3.5 py-3 space-y-2"
        style={{
          background: "var(--bg-surface)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div
          className="text-[11px] font-medium uppercase tracking-wider"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("ext.pathsTitle")}
        </div>

        {[
          { key: "dir", label: t("ext.pathDir"), path: dirPath },
          { key: "doc", label: t("ext.pathDocs"), path: sdkDocPath },
          { key: "skill", label: t("ext.pathSkill"), path: skillPath },
        ]
          .filter((item) => Boolean(item.path))
          .map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-3 text-[11.5px]"
            >
              <span
                className="shrink-0"
                style={{ color: "var(--text-secondary)" }}
              >
                {item.label}
              </span>
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="truncate font-mono text-[11px]"
                  style={{ color: "var(--text-tertiary)" }}
                  title={item.path}
                >
                  {shortenPath(item.path)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyPath(item.key, item.path)}
                  className="p-1 rounded border-none bg-transparent cursor-pointer shrink-0"
                  style={{ color: "var(--text-tertiary)" }}
                  title={t("common.copy")}
                >
                  {copiedKey === item.key ? (
                    <Check size={11.5} style={{ color: "var(--status-ok)" }} />
                  ) : (
                    <Copy size={11.5} />
                  )}
                </button>
              </div>
            </div>
          ))}

        <div
          className="pt-1 text-[11.5px] leading-relaxed"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("ext.footerNote")}
        </div>
      </div>
    </div>
  );
};
