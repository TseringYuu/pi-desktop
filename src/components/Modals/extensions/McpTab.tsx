import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  FolderOpen,
  KeyRound,
  LogOut,
  Pencil,
  Plus,
  Server,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { Select, Switch, type SelectOption } from "../../ui/FormControls";
import {
  backend,
  type CapabilityScope,
  type McpConfigSnapshot,
  type McpDiagnosticsResult,
  type McpExposure,
  type McpOAuthConfig,
  type McpServerView,
} from "../../../lib/tauri";
import { usePiStore } from "../../../store/usePiStore";
import { shortenPath } from "../../../lib/relative-time";
import { useI18n } from "../../../i18n";
import { Collapsible } from "../../ui/Collapsible";
import { BoundedScrollBox } from "../../ui/BoundedScrollBox";
import {
  createEmptyMcpForm,
  mcpFormFromServer,
  McpServerForm,
  type McpFormState,
} from "./McpServerForm";

function parseArgsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.includes("\n")) {
    return trimmed
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  }
  const tokens: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function parseKeyValueLines(
  raw: string,
  sep: "=" | ":"
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const idx = t.indexOf(sep);
    if (idx <= 0) continue;
    const k = t.slice(0, idx).trim();
    const v = t.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export const McpTab: React.FC<{
  cwd: string;
  refreshKey: number;
  onConfigChanged: () => void;
}> = ({ cwd, refreshKey, onConfigChanged }) => {
  const { t } = useI18n();
  const pushToast = usePiStore((s) => s.pushToast);

  const [snapshot, setSnapshot] = useState<McpConfigSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState<McpFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [busyName, setBusyName] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  const [checkingStatus, setCheckingStatus] = useState(false);
  const [diagResult, setDiagResult] = useState<McpDiagnosticsResult | null>(
    null
  );
  const [showDiagPanel, setShowDiagPanel] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await backend.loadMcpConfig(cwd || null);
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

  const exposureOptions: SelectOption[] = [
    { value: "codemode", label: t("mcp.exposure.codemode") },
    { value: "deferred", label: t("mcp.exposure.deferred") },
    { value: "direct", label: t("mcp.exposure.direct") },
    { value: "hidden", label: t("mcp.exposure.hidden") },
  ];

  const protocolOptions: SelectOption[] = [
    { value: "auto", label: t("mcp.protocol.auto") },
    { value: "2026-07-28", label: t("mcp.protocol.stateless") },
  ];

  const oauthRegOptions: SelectOption[] = [
    { value: "auto", label: t("mcp.oauthRegAuto") },
    { value: "dcr", label: t("mcp.oauthRegDcr") },
    { value: "static", label: t("mcp.oauthRegStatic") },
    { value: "cimd", label: t("mcp.oauthRegCimd") },
  ];

  const handleCheckStatus = async () => {
    setCheckingStatus(true);
    setShowDiagPanel(true);
    try {
      const res = await backend.checkMcpStatus(cwd || null);
      setDiagResult(res);
      setSnapshot((prev) => (prev ? { ...prev, logTail: res.logTail } : prev));
    } catch (err) {
      setDiagResult({
        success: false,
        output: err instanceof Error ? err.message : String(err),
        logTail: snapshot?.logTail ?? "",
      });
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setFormError(null);
    setSaving(true);
    try {
      const parsedTimeout = form.timeout.trim()
        ? Number(form.timeout.trim())
        : null;
      const oauthPort = form.oauthCallbackPort.trim()
        ? Number(form.oauthCallbackPort.trim())
        : null;

      const trimmedAuthProvider =
        form.transport === "http" && form.scope === "user"
          ? form.authProvider.trim()
          : "";

      let oauth: McpOAuthConfig | null = null;
      if (form.transport === "http" && !trimmedAuthProvider) {
        const candidate: McpOAuthConfig = {
          clientId: form.oauthClientId.trim() || null,
          clientSecret: form.oauthClientSecret.trim() || null,
          clientName: form.oauthClientName.trim() || null,
          scope: form.oauthScope.trim() || null,
          callbackPort:
            oauthPort && Number.isFinite(oauthPort) ? oauthPort : null,
          clientRegistration:
            form.oauthRegistration !== "auto" ? form.oauthRegistration : null,
        };
        if (Object.values(candidate).some((v) => v !== null && v !== "")) {
          oauth = candidate;
        }
      }

      const next = await backend.saveMcpServer(form.scope, cwd || null, {
        name: form.name.trim(),
        originalName: form.originalName,
        transport: form.transport,
        enabled: form.enabled,
        exposure: form.exposure,
        protocol: form.protocol,
        description: form.description.trim() || "",
        timeout:
          parsedTimeout && Number.isFinite(parsedTimeout)
            ? Math.max(1, Math.floor(parsedTimeout))
            : 0,
        command: form.transport === "stdio" ? form.command.trim() : null,
        args:
          form.transport === "stdio" ? parseArgsInput(form.argsText) : undefined,
        cwd: form.transport === "stdio" ? form.cwd.trim() || "" : null,
        env:
          form.transport === "stdio"
            ? parseKeyValueLines(form.envText, "=")
            : undefined,
        url: form.transport === "http" ? form.url.trim() : null,
        headers:
          form.transport === "http"
            ? parseKeyValueLines(form.headersText, ":")
            : undefined,
        oauth:
          form.transport === "http" && !trimmedAuthProvider
            ? oauth ?? {}
            : undefined,
        authProvider: form.transport === "http" ? trimmedAuthProvider : "",
      });
      setSnapshot(next);
      pushToast(t("mcp.saved", { name: form.name.trim() }), "success");
      setForm(null);
      onConfigChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleState = async (
    server: McpServerView,
    patch: { enabled?: boolean; exposure?: McpExposure },
    targetScope?: CapabilityScope
  ) => {
    const effectiveScope: CapabilityScope =
      targetScope ??
      (server.scope === "project" || server.hasProjectOverride
        ? "project"
        : "user");
    setBusyName(server.name);
    try {
      const next = await backend.setMcpServerState({
        scope: effectiveScope,
        cwd: cwd || null,
        name: server.name,
        enabled: patch.enabled ?? null,
        exposure: patch.exposure ?? null,
      });
      setSnapshot(next);
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyName(null);
    }
  };

  const handleClearOverride = async (server: McpServerView) => {
    setBusyName(server.name);
    try {
      const next = await backend.deleteMcpServer(
        "project",
        cwd || null,
        server.name
      );
      setSnapshot(next);
      pushToast(t("mcp.overrideCleared", { name: server.name }), "info");
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyName(null);
    }
  };

  const handleDelete = async (server: McpServerView) => {
    const key = `${server.scope}:${server.name}`;
    if (confirmDeleteKey !== key) {
      setConfirmDeleteKey(key);
      return;
    }
    setConfirmDeleteKey(null);
    setBusyName(server.name);
    try {
      const next = await backend.deleteMcpServer(
        server.scope,
        cwd || null,
        server.name
      );
      setSnapshot(next);
      pushToast(t("mcp.deleted", { name: server.name }), "info");
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyName(null);
    }
  };

  const handleAuthAction = async (
    server: McpServerView,
    action: "login" | "logout"
  ) => {
    setBusyName(`auth:${server.name}`);
    try {
      const res = await backend.runMcpAuthAction(
        action,
        server.name,
        cwd || null
      );
      const msg = [res.stdout.trim(), res.stderr.trim()]
        .filter(Boolean)
        .join("\n");
      pushToast(
        msg ||
          (action === "login"
            ? `${server.name}: OAuth OK`
            : `${server.name}: OAuth cleared`),
        res.success ? "success" : "error"
      );
      await load();
      if (res.success) onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyName(null);
    }
  };

  const handleRevealConfig = async (path: string) => {
    try {
      await backend.revealInFinder(path);
    } catch {
      const parent = path.replace(/[\\/][^\\/]+$/, "");
      if (parent && parent !== path) {
        await backend.revealInFinder(parent).catch(() => {});
      }
    }
  };

  // ==================== Add / Edit Form View ====================
  if (form) {
    return (
      <McpServerForm
        form={form}
        cwd={cwd}
        saving={saving}
        formError={formError}
        exposureOptions={exposureOptions}
        protocolOptions={protocolOptions}
        oauthRegOptions={oauthRegOptions}
        onChange={setForm}
        onCancel={() => {
          setForm(null);
          setFormError(null);
        }}
        onSubmit={(e) => void handleSaveForm(e)}
      />
    );
  }

  // ==================== List View ====================
  const servers = snapshot?.servers ?? [];

  return (
    <div className="space-y-4 text-[13px]">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setForm(createEmptyMcpForm("user"))}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer transition-colors"
            style={{
              background: "var(--accent-solid)",
              color: "var(--accent-solid-fg)",
            }}
          >
            <Plus size={13} />
            <span>{t("mcp.addServer")}</span>
          </button>

          <button
            type="button"
            disabled={checkingStatus}
            onClick={() => void handleCheckStatus()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] cursor-pointer transition-colors disabled:opacity-50"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-primary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <Activity
              size={12.5}
              className={checkingStatus ? "animate-pulse" : ""}
            />
            <span>
              {checkingStatus ? t("mcp.checking") : t("mcp.checkStatus")}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowDiagPanel((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] cursor-pointer transition-colors"
            style={{
              background: showDiagPanel
                ? "var(--bg-surface-active)"
                : "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <Terminal size={12.5} />
            <span>{t("mcp.toggleLog")}</span>
          </button>
        </div>

        {snapshot?.userPath && (
          <button
            type="button"
            onClick={() => void handleRevealConfig(snapshot.userPath)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] cursor-pointer transition-colors"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
            title={snapshot.userPath}
          >
            <FolderOpen size={12} />
            <span>{t("mcp.openConfig")}</span>
          </button>
        )}
      </div>

      {/* Collapsible Diagnostics / Log Panel */}
      <Collapsible open={showDiagPanel}>
        <div
          className="rounded-xl p-3 space-y-2.5 text-[11.5px]"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {diagResult && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span
                  className="font-medium"
                  style={{
                    color: diagResult.success
                      ? "var(--status-ok)"
                      : "var(--status-warn)",
                  }}
                >
                  {t("mcp.statusOutputTitle")}
                </span>
                <button
                  type="button"
                  onClick={() => setShowDiagPanel(false)}
                  className="p-0.5 border-none bg-transparent cursor-pointer"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  <X size={12} />
                </button>
              </div>
              <BoundedScrollBox
                maxHeight={160}
                className="rounded-lg overflow-hidden"
                style={{
                  background: "var(--bg-canvas)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <pre
                  className="m-0 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {diagResult.output || "(empty output)"}
                </pre>
              </BoundedScrollBox>
            </div>
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span
                className="font-medium"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("mcp.logTailTitle")}
              </span>
              {!diagResult && (
                <button
                  type="button"
                  onClick={() => setShowDiagPanel(false)}
                  className="p-0.5 border-none bg-transparent cursor-pointer"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <BoundedScrollBox
              maxHeight={140}
              className="rounded-lg overflow-hidden"
              style={{
                background: "var(--bg-canvas)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <pre
                className="m-0 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all"
                style={{ color: "var(--text-tertiary)" }}
              >
                {snapshot?.logTail?.trim() || t("mcp.logEmpty")}
              </pre>
            </BoundedScrollBox>
          </div>
        </div>
      </Collapsible>

      {/* Server List */}
      {loading && !snapshot ? (
        <div
          className="py-8 text-center text-[12px]"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("common.loading")}
        </div>
      ) : servers.length === 0 ? (
        <div
          className="rounded-xl px-4 py-8 text-center"
          style={{
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-medium)",
          }}
        >
          <Server
            size={20}
            className="mx-auto mb-2"
            style={{ color: "var(--text-tertiary)" }}
          />
          <div
            className="text-[13px] font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {t("mcp.emptyTitle")}
          </div>
          <div
            className="mt-1 text-[12px] max-w-[460px] mx-auto leading-relaxed"
            style={{ color: "var(--text-tertiary)" }}
          >
            {t("mcp.emptyDesc")}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {servers.map((s) => {
            const isBusy =
              busyName === s.name || busyName === `auth:${s.name}`;
            const deleteKey = `${s.scope}:${s.name}`;
            const isConfirmingDelete = confirmDeleteKey === deleteKey;
            const endpointSummary =
              s.transport === "http"
                ? s.url ?? ""
                : [s.command ?? "", ...s.args].filter(Boolean).join(" ");

            return (
              <div
                key={deleteKey}
                className="rounded-xl px-3.5 py-3 space-y-2"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  opacity: s.enabled ? 1 : 0.72,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-medium font-mono text-[12.5px] truncate"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {s.name}
                      </span>

                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase"
                        style={{
                          background: "var(--bg-elevated)",
                          color: "var(--text-secondary)",
                          border: "1px solid var(--border-subtle)",
                        }}
                      >
                        {s.transport}
                      </span>

                      {s.protocol === "2026-07-28" && (
                        <span
                          className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                          style={{
                            background: "var(--bg-elevated)",
                            color: "var(--text-tertiary)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          2026-07-28
                        </span>
                      )}

                      <span
                        className="rounded px-1.5 py-0.5 text-[10.5px]"
                        style={{
                          background: "var(--bg-surface-active)",
                          color: "var(--text-tertiary)",
                        }}
                      >
                        {s.scope === "project"
                          ? t("ext.scopeProject")
                          : t("ext.scopeUser")}
                      </span>

                      {s.authProvider && (
                        <span
                          className="rounded-full px-1.5 py-0.5 text-[10px] font-mono"
                          style={{
                            background: "rgba(99, 179, 130, 0.12)",
                            color: "var(--status-ok)",
                          }}
                        >
                          {t("mcp.authProviderBadge", { provider: s.authProvider })}
                        </span>
                      )}

                      {s.hasProjectOverride && (
                        <span
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px]"
                          style={{
                            background: "rgba(222, 176, 86, 0.12)",
                            color: "var(--status-warn)",
                          }}
                        >
                          <span>{t("ext.scopeProjectOverride")}</span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleClearOverride(s)}
                            className="p-0 border-none bg-transparent cursor-pointer inline-flex items-center"
                            style={{ color: "var(--status-warn)" }}
                            title={t("mcp.clearProjectOverride")}
                          >
                            <X size={10} />
                          </button>
                        </span>
                      )}

                      {s.transport === "http" &&
                        !s.hasAuthHeader &&
                        !s.authProvider &&
                        s.hasOauthCredentials && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              background: "rgba(99, 179, 130, 0.12)",
                              color: "var(--status-ok)",
                            }}
                          >
                            {t("mcp.oauthConnected")}
                          </span>
                        )}
                    </div>

                    {endpointSummary && (
                      <div
                        data-context-link={
                          s.transport === "http" && s.url ? s.url : undefined
                        }
                        className="mt-1 font-mono text-[11px] truncate"
                        style={{ color: "var(--text-tertiary)" }}
                        title={endpointSummary}
                      >
                        {endpointSummary}
                      </div>
                    )}

                    {s.description && (
                      <div
                        className="mt-1 text-[11.5px] leading-snug"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {s.description}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    <Switch
                      checked={s.enabled}
                      disabled={isBusy}
                      onChange={(val) =>
                        void handleToggleState(s, { enabled: val })
                      }
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setForm(mcpFormFromServer(s))}
                      className="p-1.5 rounded-lg border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-tertiary)" }}
                      title={t("common.edit")}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(s)}
                      onBlur={() => {
                        if (isConfirmingDelete) setConfirmDeleteKey(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] border-none cursor-pointer"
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

                {/* Bottom metadata/control row */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 pt-1.5"
                  style={{ borderTop: "1px solid var(--border-subtle)" }}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="text-[11px]"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {t("mcp.exposureLabel")}
                    </span>
                    <Select
                      value={s.exposure}
                      options={exposureOptions}
                      onChange={(val) =>
                        void handleToggleState(s, {
                          exposure: val as McpExposure,
                        })
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {s.scope === "user" && cwd && !s.hasProjectOverride && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleToggleState(
                            s,
                            { enabled: s.enabled, exposure: s.exposure },
                            "project"
                          )
                        }
                        className="rounded-md px-2 py-1 text-[11px] cursor-pointer"
                        style={{
                          background: "var(--bg-elevated)",
                          color: "var(--text-secondary)",
                          border: "1px solid var(--border-subtle)",
                        }}
                      >
                        {t("mcp.projectOverrideEnable")}
                      </button>
                    )}

                    {s.transport === "http" &&
                      !s.hasAuthHeader &&
                      !s.authProvider && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAuthAction(s, "login")}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                            style={{
                              background: "var(--bg-elevated)",
                              color: "var(--text-primary)",
                              border: "1px solid var(--border-subtle)",
                            }}
                          >
                            <KeyRound size={11} />
                            <span>
                              {busyName === `auth:${s.name}`
                                ? t("mcp.oauthRunning")
                                : t("mcp.oauthLogin")}
                            </span>
                          </button>
                          {s.hasOauthCredentials && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAuthAction(s, "logout")}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] cursor-pointer disabled:opacity-50"
                              style={{
                                background: "var(--bg-elevated)",
                                color: "var(--text-tertiary)",
                                border: "1px solid var(--border-subtle)",
                              }}
                            >
                              <LogOut size={11} />
                              <span>{t("mcp.oauthLogout")}</span>
                            </button>
                          )}
                        </>
                      )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Config Paths Footer */}
      {snapshot && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1"
          style={{ color: "var(--text-faint)" }}
        >
          <span
            data-context-file={snapshot.userPath}
            className="font-mono truncate"
            title={snapshot.userPath}
          >
            {shortenPath(snapshot.userPath)}
          </span>
          {snapshot.projectPath && (
            <button
              type="button"
              data-context-file={snapshot.projectPath}
              onClick={() => void handleRevealConfig(snapshot.projectPath!)}
              className="font-mono truncate border-none bg-transparent p-0 cursor-pointer hover:underline"
              style={{ color: "var(--text-tertiary)" }}
              title={snapshot.projectPath}
            >
              {shortenPath(snapshot.projectPath)}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
