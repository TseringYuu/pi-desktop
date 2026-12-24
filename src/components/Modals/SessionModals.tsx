import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, FolderOpen, RefreshCw, Search, Shield, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { usePiStore } from "../../store/usePiStore";
import { PI_DEFAULT_HOTKEYS } from "../../protocol/pi-cli-commands";
import { PI_COMPAT_VERSION } from "../../protocol/pi-rpc";
import { backend, type SessionSummary } from "../../lib/tauri";
import {
  isSessionRuntimeBusy,
  matchesSessionIdentity,
} from "../../lib/session-runtime";
import {
  formatKeyChordDisplay,
  hasCustomBinding,
  resolveActionBindings,
} from "../../lib/keybindings";
import {
  formatCost,
  formatRelativeTime,
  formatTokens,
  shortenPath,
} from "../../lib/relative-time";
import { renderMarkdown } from "../../lib/markdown";
import { rankAndFilterModels } from "../../lib/model-search";
import { ModalShell } from "./ModalShell";
import { ConfirmDialog } from "./ConfirmDialog";
import { useI18n, type MessageKey } from "../../i18n";
import { Checkbox } from "../ui/FormControls";

// =============================================================================
// /session — Session Information & Statistics
// =============================================================================
export const SessionInfoModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const sessionState = usePiStore((s) => s.sessionState);
  const stats = usePiStore((s) => s.sessionStats);
  const cwd = usePiStore((s) => s.cwd);
  const exportSession = usePiStore((s) => s.exportSession);
  const shareSession = usePiStore((s) => s.shareSession);
  const cloneSession = usePiStore((s) => s.cloneSession);

  return (
    <ModalShell
      title={t("session.title")}
      subtitle={sessionState?.sessionName || sessionState?.sessionId || ""}
      width="540px"
      onClose={onClose}
    >
      <div className="space-y-4 text-[12.5px]">
        <div
          className="rounded-xl p-3.5 space-y-2"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
        >
          <StatRow label={t("session.id")} value={sessionState?.sessionId || t("common.none")} mono />
          <StatRow label={t("session.workspace")} value={shortenPath(cwd) || t("common.none")} mono />
          <StatRow
            label={t("session.file")}
            value={shortenPath(sessionState?.sessionFile || "") || t("session.notPersisted")}
            mono
          />
          <StatRow
            label={t("session.model")}
            value={
              sessionState?.model
                ? `${sessionState.model.provider}/${sessionState.model.id}`
                : t("common.none")
            }
            mono
          />
          <StatRow
            label={t("session.thinking")}
            value={t(`thinking.${sessionState?.thinkingLevel || "off"}` as MessageKey)}
          />
        </div>

        {stats && (
          <div
            className="rounded-xl p-3.5 space-y-2"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
          >
            <StatRow
              label={t("session.messages")}
              value={t("session.messagesValue", {
                user: stats.userMessages,
                assistant: stats.assistantMessages,
                tools: stats.toolCalls,
              })}
            />
            <StatRow
              label={t("session.tokens")}
              value={t("session.tokensValue", {
                total: formatTokens(stats.tokens.total),
                input: formatTokens(stats.tokens.input),
                output: formatTokens(stats.tokens.output),
                cacheRead: formatTokens(stats.tokens.cacheRead),
              })}
              mono
            />
            <StatRow label={t("session.cost")} value={formatCost(stats.cost)} mono />
            {stats.contextUsage && (
              <StatRow
                label={t("session.contextWindow")}
                value={
                  stats.contextUsage.tokens != null
                    ? `${formatTokens(stats.contextUsage.tokens)} / ${formatTokens(
                        stats.contextUsage.contextWindow
                      )} (${stats.contextUsage.percent?.toFixed(1) ?? "0"}%)`
                    : `0 / ${formatTokens(stats.contextUsage.contextWindow)}`
                }
                mono
              />
            )}
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          <ActionButton
            onClick={() => {
              onClose();
              void cloneSession();
            }}
          >
            {t("session.clone")}
          </ActionButton>
          <ActionButton
            onClick={() => {
              onClose();
              void exportSession();
            }}
          >
            {t("session.exportHtml")}
          </ActionButton>
          <ActionButton
            onClick={() => {
              onClose();
              void shareSession();
            }}
          >
            {t("session.share")}
          </ActionButton>
        </div>
      </div>
    </ModalShell>
  );
};

// =============================================================================
// /fork — Fork From Previous User Message
// =============================================================================
export const ForkModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const candidates = usePiStore((s) => s.forkCandidates);
  const forkFromEntry = usePiStore((s) => s.forkFromEntry);

  return (
    <ModalShell title={t("fork.title")} subtitle={t("fork.subtitle")} width="560px" onClose={onClose}>
      {candidates.length === 0 ? (
        <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-tertiary)" }}>
          {t("fork.empty")}
        </div>
      ) : (
        <div className="space-y-1.5">
          {candidates.map((c, idx) => (
            <button
              key={c.entryId}
              type="button"
              onClick={() => void forkFromEntry(c.entryId)}
              className="w-full text-left rounded-xl px-3.5 py-2.5 border-none cursor-pointer transition-colors"
              style={{
                background: "var(--bg-surface)",
                color: "var(--text-primary)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-surface-hover)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "var(--bg-surface)";
              }}
            >
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <span className="text-[11px] font-mono" style={{ color: "var(--text-tertiary)" }}>
                  #{idx + 1} · {c.entryId}
                </span>
              </div>
              <div className="text-[13px] line-clamp-2">{c.text}</div>
            </button>
          ))}
        </div>
      )}
    </ModalShell>
  );
};

// =============================================================================
// /scoped-models — Configure enabledModels for Ctrl+P Cycling
// =============================================================================
export const ScopedModelsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const availableModels = usePiStore((s) => s.availableModels);
  const modelsRefreshing = usePiStore((s) => s.modelsRefreshing);
  const refreshAvailableModels = usePiStore((s) => s.refreshAvailableModels);
  const settings = usePiStore((s) => s.settings);
  const updateSettings = usePiStore((s) => s.updateSettings);
  const reloadRuntime = usePiStore((s) => s.reloadRuntime);

  useEffect(() => {
    void refreshAvailableModels({ force: false, silent: true });
  }, [refreshAvailableModels]);

  const initialEnabled = useMemo(() => {
    const arr = settings?.user?.enabledModels;
    return Array.isArray(arr) ? arr.map(String) : [];
  }, [settings]);

  const [selected, setSelected] = useState<string[]>(initialEnabled);
  const [query, setQuery] = useState("");

  const toggle = (key: string) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const move = (key: string, dir: -1 | 1) => {
    setSelected((prev) => {
      const idx = prev.indexOf(key);
      if (idx === -1) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = prev.slice();
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const save = async () => {
    await updateSettings("user", {
      enabledModels: selected.length > 0 ? selected : null,
    });
    await reloadRuntime();
    onClose();
  };

  const filtered = useMemo(
    () => rankAndFilterModels(availableModels, query),
    [availableModels, query]
  );

  return (
    <ModalShell
      title={t("scoped.title")}
      subtitle={t("scoped.subtitle")}
      width="580px"
      onClose={onClose}
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <div
            className="flex-1 flex items-center gap-2 rounded-lg px-2.5 py-1.5"
            style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
          >
            <Search size={13} style={{ color: "var(--text-tertiary)" }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("scoped.searchPlaceholder")}
              className="w-full bg-transparent border-none outline-none text-[12.5px]"
              style={{ color: "var(--text-primary)" }}
            />
          </div>
          <button
            type="button"
            disabled={modelsRefreshing}
            onClick={() => void refreshAvailableModels({ force: true, silent: false })}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11.5px] cursor-pointer disabled:opacity-50 shrink-0"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
            title={t("model.refreshCatalog")}
          >
            <RefreshCw size={12} className={modelsRefreshing ? "animate-spin" : ""} />
            <span>{t("model.refreshCatalog")}</span>
          </button>
          <ActionButton onClick={() => setSelected([])}>{t("scoped.clearAll")}</ActionButton>
        </div>

        <div className="max-h-[340px] overflow-y-auto space-y-1">
          {filtered.map((m) => {
            const key = `${m.provider}/${m.id}`;
            const idx = selected.indexOf(key);
            const active = idx !== -1;
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-lg px-3 py-1.5"
                style={{
                  background: active ? "var(--bg-surface-active)" : "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <button
                  type="button"
                  onClick={() => toggle(key)}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-left bg-transparent border-none p-0 cursor-pointer"
                >
                  <span
                    className="w-4 h-4 rounded flex items-center justify-center shrink-0"
                    style={{
                      background: active ? "var(--accent-solid)" : "transparent",
                      border: `1px solid ${active ? "transparent" : "var(--border-strong)"}`,
                      color: "var(--accent-solid-fg)",
                    }}
                  >
                    {active && <Check size={11} />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate text-[12.5px]" style={{ color: "var(--text-primary)" }}>
                        {m.name || m.id}
                      </span>
                      {m.label && (
                        <span
                          className="shrink-0 max-w-[140px] truncate rounded px-1.5 py-0.5 text-[10px] font-mono leading-none"
                          style={{
                            background: "var(--bg-surface-active)",
                            color: "var(--text-tertiary)",
                          }}
                          title={m.label}
                        >
                          {m.label}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-[11px] font-mono" style={{ color: "var(--text-tertiary)" }}>
                      {key}
                    </div>
                  </div>
                </button>

                {active && (
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[10.5px] font-mono mr-1" style={{ color: "var(--text-tertiary)" }}>
                      #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => move(key, -1)}
                      className="p-1 rounded border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(key, 1)}
                      className="p-1 rounded border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      <ArrowDown size={12} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <ActionButton onClick={onClose}>{t("common.cancel")}</ActionButton>
          <button
            type="button"
            onClick={() => void save()}
            className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer"
            style={{ background: "var(--accent-solid)", color: "var(--accent-solid-fg)" }}
          >
            {t("providers.saveAndReload")}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

// =============================================================================
// /resume — Full Session Picker
// =============================================================================
export const ResumeModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t, locale } = useI18n();
  const sessions = usePiStore((s) => s.sessions);
  const sessionState = usePiStore((s) => s.sessionState);
  const processInfo = usePiStore((s) => s.processInfo);
  const streamingAssistant = usePiStore((s) => s.streamingAssistant);
  const activeTools = usePiStore((s) => s.activeTools);
  const liveBash = usePiStore((s) => s.liveBash);
  const retryNotice = usePiStore((s) => s.retryNotice);
  const compactionReason = usePiStore((s) => s.compactionReason);
  const backgroundSessions = usePiStore((s) => s.backgroundSessions);
  const openSession = usePiStore((s) => s.openSession);
  const deleteSession = usePiStore((s) => s.deleteSession);
  const [query, setQuery] = useState("");
  const [namedOnly, setNamedOnly] = useState(false);
  const [showPaths, setShowPaths] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<SessionSummary | null>(null);
  const [renderedAt] = useState(() => Date.now());

  const isActiveBusy = isSessionRuntimeBusy({
    sessionState,
    messages: [],
    streamingAssistant,
    activeTools,
    liveBash,
    steeringQueue: [],
    followUpQueue: [],
    retryNotice,
    compactionReason,
  });

  const isSessionRunning = (session: SessionSummary): boolean => {
    const isActive = matchesSessionIdentity(
      {
        sessionId: sessionState?.sessionId,
        sessionFile: sessionState?.sessionFile,
        processSessionPath: processInfo?.sessionPath,
      },
      session
    );
    if (isActive && isActiveBusy) return true;
    return Object.values(backgroundSessions).some(
      (bg) =>
        isSessionRuntimeBusy(bg) &&
        matchesSessionIdentity(
          {
            sessionId: bg.sessionState?.sessionId,
            sessionFile: bg.sessionState?.sessionFile,
            processSessionPath: bg.processInfo.sessionPath,
          },
          session
        )
    );
  };

  const list = sessions.filter((s) => {
    if (namedOnly && !s.name) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      (s.name ?? "").toLowerCase().includes(q) ||
      s.firstMessage.toLowerCase().includes(q) ||
      s.cwd.toLowerCase().includes(q)
    );
  });

  return (
    <ModalShell
      title={t("resume.title")}
      subtitle={t("resume.subtitle", { count: list.length })}
      width="660px"
      onClose={onClose}
      headerRight={
        <div className="flex items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setNamedOnly((v) => !v)}
            className="rounded px-2 py-1 border-none cursor-pointer"
            style={{
              background: namedOnly ? "var(--bg-surface-active)" : "var(--bg-surface)",
              color: namedOnly ? "var(--text-primary)" : "var(--text-tertiary)",
            }}
          >
            {t("resume.namedOnly")}
          </button>
          <button
            type="button"
            onClick={() => setShowPaths((v) => !v)}
            className="rounded px-2 py-1 border-none cursor-pointer"
            style={{
              background: showPaths ? "var(--bg-surface-active)" : "var(--bg-surface)",
              color: showPaths ? "var(--text-primary)" : "var(--text-tertiary)",
            }}
          >
            {t("resume.showPaths")}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div
          className="flex items-center gap-2 rounded-lg px-3 py-2"
          style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
        >
          <Search size={13.5} style={{ color: "var(--text-tertiary)" }} />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("resume.searchPlaceholder")}
            className="w-full bg-transparent border-none outline-none text-[13px]"
            style={{ color: "var(--text-primary)" }}
          />
        </div>

        <div className="max-h-[400px] overflow-y-auto space-y-1">
          {list.map((s) => (
            <div
              key={s.path}
              onClick={() => {
                onClose();
                void openSession(s);
              }}
              className="group flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 cursor-pointer transition-colors"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-surface-hover)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "var(--bg-surface)";
              }}
            >
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
                  {s.name || s.firstMessage || t("sidebar.untitledSession")}
                </div>
                {showPaths && (
                  <div className="mt-0.5 truncate text-[11px] font-mono" style={{ color: "var(--text-tertiary)" }}>
                    {shortenPath(s.cwd)} · {t("resume.messageCount", { count: s.messageCount })} ·{" "}
                    {formatRelativeTime(s.updatedAt, renderedAt, locale)}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setPendingDelete(s);
                }}
                className="opacity-0 group-hover:opacity-100 p-1.5 rounded border-none bg-transparent cursor-pointer shrink-0"
                style={{ color: "var(--text-tertiary)" }}
                aria-label={t("sidebar.moveToTrash")}
                title={t("sidebar.moveToTrash")}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title={t("sidebar.deleteSessionTitle")}
          description={t("sidebar.deleteSessionDesc")}
          detail={
            pendingDelete.name ||
            pendingDelete.firstMessage ||
            t("sidebar.untitledSession")
          }
          detailMono={pendingDelete.cwd ? shortenPath(pendingDelete.cwd) : undefined}
          warning={
            isSessionRunning(pendingDelete)
              ? t("sidebar.deleteSessionRunningWarn")
              : undefined
          }
          confirmLabel={t("sidebar.moveToTrash")}
          danger
          onCancel={() => setPendingDelete(null)}
          onConfirm={async () => {
            await deleteSession(pendingDelete.path);
            setPendingDelete(null);
          }}
        />
      )}
    </ModalShell>
  );
};

// =============================================================================
// /trust — Workspace Project Trust
// =============================================================================
export const TrustModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const trust = usePiStore((s) => s.trustStatus);
  const updateProjectTrust = usePiStore((s) => s.updateProjectTrust);
  const cwd = usePiStore((s) => s.cwd);

  return (
    <ModalShell
      title={t("trust.title")}
      subtitle={shortenPath(cwd)}
      width="480px"
      onClose={onClose}
    >
      <div className="space-y-4 text-[13px]">
        <p className="m-0 leading-[1.6]" style={{ color: "var(--text-secondary)" }}>
          {t("trust.desc")}
        </p>

        <div className="grid grid-cols-3 gap-2">
          <TrustOption
            icon={<ShieldCheck size={16} />}
            label={t("trust.allow")}
            active={trust?.decision === true}
            onClick={() => {
              void updateProjectTrust(true);
              onClose();
            }}
          />
          <TrustOption
            icon={<ShieldAlert size={16} />}
            label={t("trust.deny")}
            active={trust?.decision === false}
            onClick={() => {
              void updateProjectTrust(false);
              onClose();
            }}
          />
          <TrustOption
            icon={<Shield size={16} />}
            label={t("trust.reset")}
            active={trust?.decision === null}
            onClick={() => {
              void updateProjectTrust(null);
              onClose();
            }}
          />
        </div>
      </div>
    </ModalShell>
  );
};

const TrustOption: React.FC<{
  icon: React.ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ icon, label, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex flex-col items-center gap-2 rounded-xl p-3.5 border-none cursor-pointer transition-colors"
    style={{
      background: active ? "var(--bg-surface-active)" : "var(--bg-surface)",
      border: `1px solid ${active ? "var(--border-strong)" : "var(--border-subtle)"}`,
      color: active ? "var(--text-primary)" : "var(--text-secondary)",
    }}
  >
    {icon}
    <span className="text-[12px] font-medium">{label}</span>
  </button>
);

// =============================================================================
// /hotkeys — Keyboard Shortcuts Reference
// =============================================================================
export const HotkeysModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const overrides = usePiStore((s) => s.keybindings);
  const refreshKeybindings = usePiStore((s) => s.refreshKeybindings);
  const installation = usePiStore((s) => s.installation);

  useEffect(() => {
    void refreshKeybindings();
  }, [refreshKeybindings]);

  const sections = useMemo(() => {
    const map = new Map<MessageKey, typeof PI_DEFAULT_HOTKEYS>();
    for (const h of PI_DEFAULT_HOTKEYS) {
      const list = map.get(h.sectionKey) ?? [];
      list.push(h);
      map.set(h.sectionKey, list);
    }
    return Array.from(map.entries());
  }, []);

  const handleRevealKeybindings = async () => {
    const agentDir = installation?.agentDir;
    if (!agentDir) return;
    const sep = agentDir.includes("\\") ? "\\" : "/";
    const kbPath = `${agentDir.replace(/[\\/]+$/, "")}${sep}keybindings.json`;
    try {
      await backend.revealInFinder(kbPath);
    } catch {
      await backend.revealInFinder(agentDir).catch(() => {});
    }
  };

  return (
    <ModalShell
      title={t("hotkeys.title")}
      subtitle={t("hotkeys.subtitle")}
      width="580px"
      onClose={onClose}
      headerRight={
        installation?.agentDir ? (
          <button
            type="button"
            onClick={() => void handleRevealKeybindings()}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] border-none cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
            }}
            title={t("hotkeys.openFile")}
          >
            <FolderOpen size={12} />
            <span>{t("hotkeys.openFile")}</span>
          </button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {sections.map(([sectionKey, items]) => (
          <div key={sectionKey}>
            <div
              className="text-[11px] font-medium uppercase tracking-wider mb-1.5"
              style={{ color: "var(--text-tertiary)" }}
            >
              {t(sectionKey)}
            </div>
            <div
              className="rounded-xl divide-y"
              style={{ background: "var(--bg-surface)", border: "1px solid var(--border-subtle)" }}
            >
              {items.map((h) => {
                const isCustom = hasCustomBinding(h.id, overrides);
                const resolvedChords = isCustom
                  ? resolveActionBindings(h.id, overrides)
                  : [];
                const keyStr = isCustom
                  ? resolvedChords.length > 0
                    ? resolvedChords.map(formatKeyChordDisplay).join(", ")
                    : t("common.disabled")
                  : h.defaultKeys;
                return (
                  <div
                    key={h.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 text-[12.5px]"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span style={{ color: "var(--text-secondary)" }}>{t(h.descriptionKey)}</span>
                      {isCustom && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            background: "var(--accent-soft)",
                            color: "var(--text-primary)",
                          }}
                        >
                          {t("hotkeys.customized")}
                        </span>
                      )}
                    </div>
                    <kbd
                      className="shrink-0 rounded px-2 py-0.5 text-[11px] font-mono"
                      style={{
                        background: "var(--bg-elevated)",
                        border: "1px solid var(--border-medium)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {keyStr}
                    </kbd>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
};

// =============================================================================
// /changelog — Pi CLI & Pi Desktop Changelog
// =============================================================================
export const ChangelogModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t } = useI18n();
  const installation = usePiStore((s) => s.installation);
  const [content, setContent] = useState<string>("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    backend
      .loadChangelog()
      .then((md) => setContent(md.slice(0, 35_000)))
      .catch((err) => setContent(`CHANGELOG.md error: ${String(err)}`))
      .finally(() => setLoading(false));
  }, []);

  const html = useMemo(() => renderMarkdown(content), [content]);

  return (
    <ModalShell
      title={t("changelog.title")}
      subtitle={`pi desktop ${PI_COMPAT_VERSION} · Pi CLI ${installation?.version ?? "unknown"}`}
      width="680px"
      onClose={onClose}
    >
      {loading ? (
        <div className="py-10 text-center text-[12.5px]" style={{ color: "var(--text-tertiary)" }}>
          {t("changelog.loading")}
        </div>
      ) : (
        <div className="pi-markdown text-[13px]" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </ModalShell>
  );
};

// =============================================================================
// /bug — Sanitized Diagnostics & Bug Report Zip
// =============================================================================
export const BugReportModal: React.FC<{
  initialDescription?: string;
  onClose: () => void;
}> = ({ initialDescription = "", onClose }) => {
  const { t } = useI18n();
  const sessionState = usePiStore((s) => s.sessionState);
  const pushToast = usePiStore((s) => s.pushToast);

  const [description, setDescription] = useState(initialDescription);
  const [includeSession, setIncludeSession] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      const path = await backend.exportBugReport({
        description,
        sessionPath: includeSession ? sessionState?.sessionFile ?? null : null,
      });
      pushToast(t("toast.bugExported", { path }), "success");
      void backend.revealInFinder(path);
      onClose();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setExporting(false);
    }
  };

  return (
    <ModalShell
      title={t("bug.title")}
      subtitle={t("bug.subtitle")}
      width="520px"
      onClose={onClose}
    >
      <div className="space-y-3.5 text-[13px]">
        <textarea
          rows={4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t("bug.placeholder")}
          className="w-full rounded-xl p-3 text-[13px] outline-none resize-y"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-primary)",
            border: "1px solid var(--border-medium)",
          }}
        />

        <Checkbox
          checked={includeSession}
          onChange={setIncludeSession}
          disabled={!sessionState?.sessionFile}
          label={t("bug.includeSession")}
        />

        <div className="flex justify-end gap-2 pt-1">
          <ActionButton onClick={onClose}>{t("common.cancel")}</ActionButton>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer"
            style={{ background: "var(--accent-solid)", color: "var(--accent-solid-fg)" }}
          >
            {exporting ? t("bug.exporting") : t("bug.export")}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

const StatRow: React.FC<{ label: string; value: string; mono?: boolean }> = ({
  label,
  value,
  mono,
}) => (
  <div className="flex items-start justify-between gap-4">
    <span className="shrink-0" style={{ color: "var(--text-tertiary)" }}>
      {label}
    </span>
    <span
      className={`text-right break-all ${mono ? "font-mono text-[12px]" : ""}`}
      style={{ color: "var(--text-primary)" }}
    >
      {value}
    </span>
  </div>
);

const ActionButton: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
  onClick,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="rounded-lg px-3 py-1.5 text-[12px] border-none cursor-pointer transition-colors"
    style={{
      background: "var(--bg-surface)",
      color: "var(--text-secondary)",
      border: "1px solid var(--border-subtle)",
    }}
  >
    {children}
  </button>
);
