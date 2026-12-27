import React, { useEffect, useMemo, useState } from "react";
import {
  ExternalLink,
  Key,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { usePiStore } from "../../store/usePiStore";
import { PROVIDER_CATALOG } from "../../protocol/pi-cli-commands";
import {
  backend,
  type CustomModelSpec,
  type CustomModelType,
  type CustomProviderConfig,
} from "../../lib/tauri";
import { ModalShell } from "./ModalShell";
import { useI18n, type MessageKey } from "../../i18n";
import {
  localizeOAuthText,
  localizeProviderName,
  localizeQuotaText,
} from "../../i18n/runtime-text";
import { Checkbox, SegmentedControl, Select } from "../ui/FormControls";

type ProviderTab = "overview" | "login" | "custom";

const API_PROTOCOLS = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
] as const;

interface OAuthSelectOption {
  id: string;
  label: string;
}

function trustedHttpUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}

interface OAuthState {
  running: boolean;
  provider: string;
  authUrl: string | null;
  instructions: string;
  deviceCode: {
    verificationUri: string;
    verificationUriComplete?: string;
    userCode: string;
  } | null;
  selectPrompt: { id: string; message: string; options: OAuthSelectOption[] } | null;
  progress: string;
  promptId: string | null;
  promptMessage: string;
  promptPlaceholder: string;
  error: string | null;
}

interface CustomDraft {
  originalId: string | null;
  id: string;
  name: string;
  baseUrl: string;
  api: string;
  apiKey: string;
  hasExistingKey: boolean;
  apiKeyHint: string | null;
  authHeader: boolean;
  models: CustomModelSpec[];
}

function emptyCustomDraft(): CustomDraft {
  return {
    originalId: null,
    id: "",
    name: "",
    baseUrl: "https://api.openai.com/v1",
    api: "openai-completions",
    apiKey: "",
    hasExistingKey: false,
    apiKeyHint: null,
    authHeader: false,
    models: [
      {
        id: "",
        name: "",
        modelType: "chat",
        api: null,
        reasoning: false,
        supportsImage: true,
        contextWindow: 128000,
        maxTokens: 16384,
      },
    ],
  };
}

function draftFromConfig(cfg: CustomProviderConfig): CustomDraft {
  return {
    originalId: cfg.id,
    id: cfg.id,
    name: cfg.name ?? "",
    baseUrl: cfg.baseUrl ?? "",
    api: cfg.api ?? "openai-completions",
    apiKey: "",
    hasExistingKey: cfg.hasApiKey,
    apiKeyHint: cfg.apiKeyHint ?? null,
    authHeader: cfg.authHeader,
    models:
      cfg.models.length > 0
        ? cfg.models.map((m) => ({ ...m, modelType: m.modelType ?? "chat" }))
        : [
            {
              id: "",
              name: "",
              modelType: "chat",
              api: null,
              reasoning: false,
              supportsImage: true,
              contextWindow: 128000,
              maxTokens: 16384,
            },
          ],
  };
}

export const AuthModal: React.FC<{
  initialProvider?: string;
  mode?: "overview" | "login" | "logout" | "custom";
  onClose: () => void;
}> = ({ initialProvider, mode = "overview", onClose }) => {
  const { t, locale } = useI18n();
  const providers = usePiStore((s) => s.providers);
  const providersLoading = usePiStore((s) => s.providersLoading);
  const refreshProviders = usePiStore((s) => s.refreshProviders);
  const reloadRuntime = usePiStore((s) => s.reloadRuntime);
  const pushToast = usePiStore((s) => s.pushToast);

  const initialTab: ProviderTab =
    mode === "custom" ? "custom" : mode === "login" ? "login" : "overview";

  const [tab, setTab] = useState<ProviderTab>(initialTab);
  const [providerSearch, setProviderSearch] = useState("");
  const [selectedId, setSelectedId] = useState(initialProvider || "anthropic");
  const [apiKey, setApiKey] = useState("");
  const [extraEnv, setExtraEnv] = useState<Record<string, string>>({});
  const [oauthCode, setOauthCode] = useState("");
  const [oauth, setOAuth] = useState<OAuthState>({
    running: false,
    provider: "",
    authUrl: null,
    instructions: "",
    deviceCode: null,
    selectPrompt: null,
    progress: "",
    promptId: null,
    promptMessage: "",
    promptPlaceholder: "",
    error: null,
  });

  const [customProviders, setCustomProviders] = useState<CustomProviderConfig[]>([]);
  const [editingDraft, setEditingDraft] = useState<CustomDraft | null>(null);
  const [savingCustom, setSavingCustom] = useState(false);

  useEffect(() => {
    backend
      .loadCustomProviders()
      .then((list) => {
        setCustomProviders(list);
        if (mode === "custom" && initialProvider) {
          const found = list.find((p) => p.id === initialProvider);
          if (found) setEditingDraft(draftFromConfig(found));
        }
      })
      .catch(() => {});
  }, [initialProvider, mode]);

  const filteredCatalog = useMemo(() => {
    const q = providerSearch.trim().toLowerCase();
    if (!q) return PROVIDER_CATALOG;
    return PROVIDER_CATALOG.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.envVar ?? "").toLowerCase().includes(q)
    );
  }, [providerSearch]);

  const selectedCatalog =
    PROVIDER_CATALOG.find((p) => p.id === selectedId) ?? {
      id: selectedId,
      name: selectedId,
      supportsApiKey: true,
      supportsOAuth: false,
    };

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    backend
      .onOAuthEvent((rawLine) => {
        try {
          const ev = JSON.parse(rawLine) as Record<string, unknown>;
          if (ev.type === "starting") {
            const pname = localizeProviderName(
              locale,
              String(ev.providerName ?? selectedCatalog.name)
            );
            setOAuth((s) => ({
              ...s,
              progress: t("providers.oauthStartingProvider", { name: pname }),
            }));
          } else if (ev.type === "auth_url") {
            const url = String(ev.url ?? "");
            setOAuth((s) => ({
              ...s,
              authUrl: url,
              instructions: String(ev.instructions ?? ""),
            }));
            if (url) void backend.openExternalUrl(url);
          } else if (ev.type === "device_code") {
            const verificationUri = String(ev.verificationUri ?? "");
            const verificationUriComplete = trustedHttpUrl(ev.verificationUriComplete);
            const userCode = String(ev.userCode ?? "");
            const openUrl = verificationUriComplete ?? verificationUri;
            setOAuth((s) => ({
              ...s,
              deviceCode: { verificationUri, verificationUriComplete, userCode },
              progress: t("providers.oauthDevicePrompt"),
            }));
            if (userCode) void backend.copyText(userCode);
            if (openUrl) void backend.openExternalUrl(openUrl);
          } else if (ev.type === "select") {
            const opts = Array.isArray(ev.options)
              ? ev.options.map((o: Record<string, unknown>) => ({
                  id: String(o.id ?? ""),
                  label: String(o.label ?? ""),
                }))
              : [];
            setOAuth((s) => ({
              ...s,
              selectPrompt: {
                id: String(ev.id ?? ""),
                message: String(ev.message ?? ""),
                options: opts,
              },
            }));
          } else if (ev.type === "prompt") {
            setOAuth((s) => ({
              ...s,
              selectPrompt: null,
              promptId: String(ev.id ?? ""),
              promptMessage: String(ev.message ?? ""),
              promptPlaceholder: String(ev.placeholder ?? ""),
            }));
          } else if (ev.type === "progress") {
            setOAuth((s) => ({ ...s, progress: String(ev.message ?? "") }));
          } else if (ev.type === "success") {
            setOAuth((s) => ({
              ...s,
              running: false,
              selectPrompt: null,
              promptId: null,
              deviceCode: null,
              progress: "",
            }));
            pushToast(
              t("toast.oauthDone", { provider: String(ev.provider ?? selectedId) }),
              "success"
            );
            void refreshProviders(true);
            void reloadRuntime();
            setTab("overview");
          } else if (ev.type === "error") {
            setOAuth((s) => ({
              ...s,
              running: false,
              selectPrompt: null,
              promptId: null,
              error: String(ev.message ?? ""),
            }));
          }
        } catch {
          // Ignore malformed line
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    return () => {
      unlisten?.();
      void backend.cancelOAuthLogin().catch(() => {});
    };
  }, [locale, pushToast, refreshProviders, reloadRuntime, selectedCatalog.name, selectedId, t]);

  const handleSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;
    try {
      await backend.saveProviderApiKey(selectedId, apiKey.trim(), extraEnv);
      setApiKey("");
      pushToast(t("toast.credSaved", { name: selectedCatalog.name }), "success");
      await refreshProviders(true);
      await reloadRuntime();
      setTab("overview");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleStartOAuth = async () => {
    setOAuth({
      running: true,
      provider: selectedId,
      authUrl: null,
      instructions: "",
      deviceCode: null,
      selectPrompt: null,
      progress: t("providers.oauthStarting"),
      promptId: null,
      promptMessage: "",
      promptPlaceholder: "",
      error: null,
    });
    try {
      await backend.startOAuthLogin(selectedId);
    } catch (err) {
      setOAuth((s) => ({
        ...s,
        running: false,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  };

  const handleSelectOAuthOption = async (optionId: string) => {
    if (!oauth.selectPrompt) return;
    const pid = oauth.selectPrompt.id;
    setOAuth((s) => ({ ...s, selectPrompt: null, progress: t("providers.oauthContinuing") }));
    await backend.sendOAuthResponse(
      JSON.stringify({
        type: "prompt_response",
        id: pid,
        value: optionId,
      })
    );
  };

  const handleCancelOAuth = async () => {
    await backend.cancelOAuthLogin().catch(() => {});
    setOAuth({
      running: false,
      provider: "",
      authUrl: null,
      instructions: "",
      deviceCode: null,
      selectPrompt: null,
      progress: "",
      promptId: null,
      promptMessage: "",
      promptPlaceholder: "",
      error: null,
    });
  };

  const handleSubmitOAuthCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oauth.promptId) return;
    await backend.sendOAuthResponse(
      JSON.stringify({
        type: "prompt_response",
        id: oauth.promptId,
        value: oauthCode.trim(),
      })
    );
    setOauthCode("");
    setOAuth((s) => ({ ...s, promptId: null, progress: t("providers.oauthVerifying") }));
  };

  const handleRemoveAuth = async (providerId: string) => {
    try {
      const removed = await backend.removeProviderAuth(providerId);
      if (removed) {
        pushToast(t("toast.credRemoved", { provider: providerId }), "success");
        await refreshProviders(true);
        await reloadRuntime();
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDraft) return;
    if (!editingDraft.id.trim()) {
      pushToast(t("providers.idRequired"), "warning");
      return;
    }
    setSavingCustom(true);
    try {
      const cleanedModels = editingDraft.models
        .filter((m) => m.id.trim().length > 0)
        .map((m) => ({
          ...m,
          id: m.id.trim(),
          name: m.name?.trim() || null,
          api: m.api?.trim() || null,
        }));

      const nextList = await backend.saveCustomProvider({
        id: editingDraft.id.trim(),
        originalId: editingDraft.originalId,
        name: editingDraft.name.trim() || null,
        baseUrl: editingDraft.baseUrl.trim() || null,
        api: editingDraft.api.trim() || null,
        apiKey: editingDraft.apiKey.trim() || null,
        authHeader: editingDraft.authHeader,
        models: cleanedModels,
      });
      setCustomProviders(nextList);
      setEditingDraft(null);
      pushToast(t("toast.customSaved", { id: editingDraft.id.trim() }), "success");
      await refreshProviders(true);
      await reloadRuntime();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setSavingCustom(false);
    }
  };

  const handleDeleteCustom = async (providerId: string) => {
    try {
      const nextList = await backend.deleteCustomProvider(providerId);
      setCustomProviders(nextList);
      if (editingDraft?.originalId === providerId) {
        setEditingDraft(null);
      }
      pushToast(t("toast.customDeleted", { id: providerId }), "success");
      await refreshProviders(true);
      await reloadRuntime();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const openCustomEditorById = (pid: string) => {
    const found = customProviders.find((c) => c.id === pid);
    setEditingDraft(found ? draftFromConfig(found) : emptyCustomDraft());
    setTab("custom");
  };

  return (
    <ModalShell
      title={t("providers.title")}
      subtitle={t("providers.subtitle")}
      width="680px"
      onClose={onClose}
      headerRight={
        <SegmentedControl
          value={tab}
          options={[
            { value: "overview" as const, label: t("providers.tabOverview", { count: providers.length }) },
            { value: "login" as const, label: t("providers.tabLogin") },
            { value: "custom" as const, label: t("providers.tabCustom") },
          ]}
          onChange={setTab}
        />
      }
    >
      {tab === "overview" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTab("login")}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer"
                style={{
                  background: "var(--accent-solid)",
                  color: "var(--accent-solid-fg)",
                }}
              >
                <Plus size={13} />
                <span>{t("providers.addBuiltin")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingDraft(emptyCustomDraft());
                  setTab("custom");
                }}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] border-none cursor-pointer"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-primary)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <Server size={12.5} />
                <span>{t("providers.newCustom")}</span>
              </button>
            </div>

            <button
              type="button"
              disabled={providersLoading}
              onClick={() => void refreshProviders(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] border-none cursor-pointer"
              style={{
                background: "var(--bg-surface)",
                color: "var(--text-secondary)",
              }}
            >
              <RefreshCw size={12} className={providersLoading ? "animate-spin" : ""} />
              <span>{t("providers.refreshQuota")}</span>
            </button>
          </div>

          {providers.length === 0 ? (
            <div
              className="rounded-xl py-10 text-center text-[13px]"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-tertiary)",
              }}
            >
              {t("providers.empty")}
            </div>
          ) : (
            <div className="space-y-1.5">
              {providers.map((p) => {
                const isCustom = p.source === "models.json";
                const isAuthJson = p.source === "auth.json";
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                    style={{
                      background: "var(--bg-surface)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="truncate text-[13px] font-medium"
                          style={{ color: "var(--text-primary)" }}
                        >
                          {localizeProviderName(locale, p.displayName)}
                        </span>
                        <span
                          className="text-[10.5px] px-1.5 py-0.5 rounded"
                          style={{
                            background: "var(--bg-elevated)",
                            color: "var(--text-tertiary)",
                          }}
                        >
                          {p.authType === "oauth"
                            ? t("providers.authType.oauth")
                            : p.authType === "api_key"
                            ? t("providers.authType.api_key")
                            : p.authType === "env"
                            ? t("providers.authType.env")
                            : p.authType === "custom"
                            ? t("providers.authType.custom")
                            : p.authType}
                        </span>
                        {p.source !== "env" && (
                          <span
                            className="text-[10.5px] font-mono"
                            style={{ color: "var(--text-faint)" }}
                          >
                            {p.source}
                          </span>
                        )}
                      </div>

                      {p.quota && (
                        <div className="mt-1 flex items-center gap-2 text-[11.5px] font-mono tabular-nums">
                          <span style={{ color: "var(--text-primary)" }}>
                            {t("providers.remainingQuota", {
                              summary: localizeQuotaText(locale, p.quota.summary),
                            })}
                          </span>
                          {p.quota.detail && (
                            <span
                              className="truncate"
                              style={{ color: "var(--text-tertiary)" }}
                            >
                              · {localizeQuotaText(locale, p.quota.detail)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {isCustom && (
                        <>
                          <button
                            type="button"
                            onClick={() => openCustomEditorById(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] border-none cursor-pointer"
                            style={{
                              background: "var(--bg-elevated)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            <Pencil size={11.5} />
                            <span>{t("common.edit")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCustom(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] border-none cursor-pointer"
                            style={{
                              background: "rgba(224,108,117,0.12)",
                              color: "var(--status-err)",
                            }}
                            title={t("common.delete")}
                          >
                            <Trash2 size={11.5} />
                          </button>
                        </>
                      )}

                      {isAuthJson && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedId(p.id);
                              setTab("login");
                            }}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] border-none cursor-pointer"
                            style={{
                              background: "var(--bg-elevated)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            <Key size={11.5} />
                            <span>{t("providers.update")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemoveAuth(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11.5px] border-none cursor-pointer"
                            style={{
                              background: "rgba(224,108,117,0.12)",
                              color: "var(--status-err)",
                            }}
                            title={t("common.remove")}
                          >
                            <LogOut size={11.5} />
                          </button>
                        </>
                      )}

                      {p.source === "env" && (
                        <span
                          className="text-[11px] font-mono px-2"
                          style={{ color: "var(--text-tertiary)" }}
                        >
                          {t("providers.envSource")}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === "login" && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div
              className="flex items-center gap-2 rounded-lg px-3 py-1.5"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <Search size={13} style={{ color: "var(--text-tertiary)" }} />
              <input
                type="text"
                value={providerSearch}
                onChange={(e) => setProviderSearch(e.target.value)}
                placeholder={t("providers.filterBuiltin")}
                className="w-full bg-transparent border-none outline-none text-[12.5px]"
                style={{ color: "var(--text-primary)" }}
              />
            </div>

            <div className="grid grid-cols-3 gap-1.5 max-h-[150px] overflow-y-auto pr-0.5">
              {filteredCatalog.map((item) => {
                const active = item.id === selectedId;
                const configured = providers.some((p) => p.id === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      setExtraEnv({});
                    }}
                    className="flex items-center justify-between gap-1.5 rounded-lg px-2.5 py-1.5 text-left border-none cursor-pointer transition-colors"
                    style={{
                      background: active ? "var(--bg-surface-active)" : "var(--bg-surface)",
                      border: `1px solid ${active ? "var(--border-strong)" : "var(--border-subtle)"}`,
                      color: active ? "var(--text-primary)" : "var(--text-secondary)",
                    }}
                  >
                    <span className="truncate text-[12px]">
                      {localizeProviderName(locale, item.name)}
                    </span>
                    {configured && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ background: "var(--status-ok)" }}
                        title={t("providers.configuredBadge")}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedCatalog.supportsOAuth && (
            <div
              className="rounded-xl p-3.5 space-y-2.5"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                    {t("providers.oauthTitle", {
                      name: localizeProviderName(locale, selectedCatalog.name),
                    })}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
                    {t("providers.oauthSubtitle")}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {oauth.running && (
                    <button
                      type="button"
                      onClick={() => void handleCancelOAuth()}
                      className="rounded-lg px-2.5 py-1.5 text-[12px] border-none cursor-pointer"
                      style={{
                        background: "var(--bg-elevated)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {t("common.cancel")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={oauth.running}
                    onClick={() => void handleStartOAuth()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer disabled:opacity-50"
                    style={{
                      background: "var(--accent-solid)",
                      color: "var(--accent-solid-fg)",
                    }}
                  >
                    <ShieldCheck size={13} />
                    <span>{oauth.running ? t("providers.oauthRunning") : t("providers.oauthStart")}</span>
                  </button>
                </div>
              </div>

              {oauth.progress && (
                <div className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                  {localizeOAuthText(locale, oauth.progress)}
                </div>
              )}

              {oauth.selectPrompt && (
                <div className="space-y-2 pt-1">
                  <div className="text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                    {oauth.selectPrompt.message
                      ? localizeOAuthText(locale, oauth.selectPrompt.message)
                      : t("providers.oauthSelectDefault")}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {oauth.selectPrompt.options.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => void handleSelectOAuthOption(opt.id)}
                        className="w-full text-left rounded-lg px-3 py-2 text-[12.5px] border-none cursor-pointer transition-colors"
                        style={{
                          background: "var(--bg-elevated)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-medium)",
                        }}
                      >
                        {localizeOAuthText(locale, opt.label)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {oauth.deviceCode && (
                <div
                  className="rounded-lg p-3 space-y-2"
                  style={{
                    background: "var(--bg-canvas)",
                    border: "1px solid var(--border-medium)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px]" style={{ color: "var(--text-tertiary)" }}>
                      {t("providers.oauthDeviceCodeLabel")}
                    </span>
                    <span
                      className="font-mono text-[15px] font-semibold tracking-widest"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {oauth.deviceCode.userCode}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11.5px]">
                    <button
                      type="button"
                      data-context-link={
                        oauth.deviceCode!.verificationUriComplete ??
                        oauth.deviceCode!.verificationUri
                      }
                      onClick={() =>
                        void backend.openExternalUrl(
                          oauth.deviceCode!.verificationUriComplete ??
                            oauth.deviceCode!.verificationUri
                        )
                      }
                      className="inline-flex items-center gap-1 rounded px-2 py-1 border-none cursor-pointer"
                      style={{ background: "var(--bg-elevated)", color: "var(--text-primary)" }}
                    >
                      <ExternalLink size={11.5} />
                      <span>{t("providers.oauthOpenVerify")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void backend.copyText(oauth.deviceCode!.userCode);
                        pushToast(t("common.copied"), "info");
                      }}
                      className="rounded px-2 py-1 border-none cursor-pointer"
                      style={{ background: "var(--bg-elevated)", color: "var(--text-secondary)" }}
                    >
                      {t("providers.oauthCopyCode")}
                    </button>
                  </div>
                </div>
              )}

              {oauth.instructions && (
                <div className="text-[11.5px]" style={{ color: "var(--status-warn)" }}>
                  {localizeOAuthText(locale, oauth.instructions)}
                </div>
              )}

              {oauth.authUrl && (
                <div className="flex items-center gap-2 text-[11.5px]">
                  <button
                    type="button"
                    data-context-link={oauth.authUrl!}
                    onClick={() => void backend.openExternalUrl(oauth.authUrl!)}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 border-none cursor-pointer"
                    style={{ background: "var(--bg-elevated)", color: "var(--text-primary)" }}
                  >
                    <ExternalLink size={11.5} />
                    <span>{t("providers.oauthOpenAuth")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void backend.copyText(oauth.authUrl!);
                      pushToast(t("common.copied"), "info");
                    }}
                    className="rounded px-2 py-1 border-none cursor-pointer"
                    style={{ background: "var(--bg-elevated)", color: "var(--text-secondary)" }}
                  >
                    {t("providers.oauthCopyUrl")}
                  </button>
                </div>
              )}

              {oauth.promptId && (
                <form onSubmit={(e) => void handleSubmitOAuthCode(e)} className="space-y-2 pt-1">
                  <div className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                    {oauth.promptMessage
                      ? localizeOAuthText(locale, oauth.promptMessage)
                      : t("providers.oauthCodePlaceholder")}
                  </div>
                  <div className="flex gap-2">
                    <input
                      autoFocus
                      type="text"
                      value={oauthCode}
                      onChange={(e) => setOauthCode(e.target.value)}
                      placeholder={
                        oauth.promptPlaceholder
                          ? localizeOAuthText(locale, oauth.promptPlaceholder)
                          : t("providers.oauthCodePlaceholder")
                      }
                      className="flex-1 rounded-lg px-2.5 py-1.5 text-[12px] font-mono outline-none"
                      style={{
                        background: "var(--bg-canvas)",
                        color: "var(--text-primary)",
                        border: "1px solid var(--border-medium)",
                      }}
                    />
                    <button
                      type="submit"
                      className="rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer"
                      style={{
                        background: "var(--accent-solid)",
                        color: "var(--accent-solid-fg)",
                      }}
                    >
                      {t("common.submit")}
                    </button>
                  </div>
                </form>
              )}

              {oauth.error !== null && (
                <div className="text-[12px]" style={{ color: "var(--status-err)" }}>
                  {oauth.error ? localizeOAuthText(locale, oauth.error) : t("providers.oauthFailed")}
                </div>
              )}
            </div>
          )}

          {selectedCatalog.supportsApiKey && (
            <form
              onSubmit={(e) => void handleSaveApiKey(e)}
              className="rounded-xl p-3.5 space-y-3"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center gap-2 text-[12.5px] font-medium">
                <Key size={13} style={{ color: "var(--text-secondary)" }} />
                <span>
                  {t("providers.apiKeyTitle", {
                    name: localizeProviderName(locale, selectedCatalog.name),
                  })}
                </span>
              </div>

              <div>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={t("providers.apiKeyPlaceholder")}
                  className="w-full rounded-lg px-3 py-2 text-[12.5px] font-mono outline-none"
                  style={{
                    background: "var(--bg-canvas)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-medium)",
                  }}
                />
                {selectedCatalog.envVar && (
                  <div className="mt-1 text-[11px] font-mono" style={{ color: "var(--text-tertiary)" }}>
                    {t("providers.apiKeyEnvHint", { env: selectedCatalog.envVar })}
                  </div>
                )}
              </div>

              {selectedCatalog.extraEnvKeys?.map((ek) => (
                <div key={ek}>
                  <label className="block text-[11px] font-mono mb-1" style={{ color: "var(--text-tertiary)" }}>
                    {ek}
                  </label>
                  <input
                    type="text"
                    value={extraEnv[ek] ?? ""}
                    onChange={(e) => setExtraEnv((prev) => ({ ...prev, [ek]: e.target.value }))}
                    className="w-full rounded-lg px-3 py-1.5 text-[12px] font-mono outline-none"
                    style={{
                      background: "var(--bg-canvas)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-medium)",
                    }}
                  />
                </div>
              ))}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!apiKey.trim()}
                  className="rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium border-none cursor-pointer disabled:opacity-40"
                  style={{
                    background: "var(--accent-solid)",
                    color: "var(--accent-solid-fg)",
                  }}
                >
                  {t("providers.saveAndReload")}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === "custom" && (
        <div className="space-y-4">
          {!editingDraft ? (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[12px]" style={{ color: "var(--text-secondary)" }}>
                  {t("providers.customDesc")}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingDraft(emptyCustomDraft())}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium border-none cursor-pointer"
                  style={{
                    background: "var(--accent-solid)",
                    color: "var(--accent-solid-fg)",
                  }}
                >
                  <Plus size={13} />
                  <span>{t("providers.newEndpoint")}</span>
                </button>
              </div>

              {customProviders.length === 0 ? (
                <div
                  className="rounded-xl py-10 text-center text-[12.5px]"
                  style={{
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-tertiary)",
                  }}
                >
                  {t("providers.customEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  {customProviders.map((cp) => (
                    <div
                      key={cp.id}
                      className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                      style={{
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium" style={{ color: "var(--text-primary)" }}>
                            {cp.name || cp.id}
                          </span>
                          <span
                            className="text-[10.5px] px-1.5 py-0.5 rounded"
                            style={{ background: "var(--bg-elevated)", color: "var(--text-tertiary)" }}
                          >
                            {cp.api && (API_PROTOCOLS as readonly string[]).includes(cp.api)
                              ? t(`providers.protocol.${cp.api}` as MessageKey)
                              : cp.api || t("settings.transport.auto")}
                          </span>
                          <span className="text-[11px] font-mono" style={{ color: "var(--text-tertiary)" }}>
                            {t("providers.modelCount", { count: cp.models.length })}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] font-mono" style={{ color: "var(--text-tertiary)" }}>
                          {cp.baseUrl || t("providers.defaultEndpoint")}
                          {cp.apiKeyHint ? ` · ${t("providers.keyLabel", { hint: cp.apiKeyHint })}` : ""}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingDraft(draftFromConfig(cp))}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] border-none cursor-pointer"
                          style={{ background: "var(--bg-elevated)", color: "var(--text-primary)" }}
                        >
                          <Pencil size={11.5} />
                          <span>{t("common.edit")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCustom(cp.id)}
                          className="p-1.5 rounded-lg border-none cursor-pointer"
                          style={{
                            background: "rgba(224,108,117,0.12)",
                            color: "var(--status-err)",
                          }}
                          title={t("common.delete")}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <form onSubmit={(e) => void handleSaveCustom(e)} className="space-y-3.5 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className="font-medium" style={{ color: "var(--text-primary)" }}>
                  {editingDraft.originalId
                    ? t("providers.editCustomTitle", { id: editingDraft.originalId })
                    : t("providers.newCustomTitle")}
                </span>
                <button
                  type="button"
                  onClick={() => setEditingDraft(null)}
                  className="text-[11.5px] bg-transparent border-none cursor-pointer"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {t("common.back")}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <Field label={t("providers.providerId")}>
                  <input
                    required
                    type="text"
                    value={editingDraft.id}
                    onChange={(e) => setEditingDraft({ ...editingDraft, id: e.target.value })}
                    placeholder={t("providers.providerIdPlaceholder")}
                    className="w-full rounded-lg px-2.5 py-1.5 text-[12px] font-mono outline-none"
                    style={{
                      background: "var(--bg-canvas)",
                      color: "var(--text-primary)",
                      border: "1px solid var(--border-medium)",
                    }}
                  />
                </Field>

                <Field label={t("providers.apiProtocol")}>
                  <Select
                    fullWidth
                    value={editingDraft.api}
                    options={API_PROTOCOLS.map((proto) => ({
                      value: proto,
                      label: t(`providers.protocol.${proto}` as MessageKey),
                    }))}
                    onChange={(v) => setEditingDraft({ ...editingDraft, api: v })}
                  />
                </Field>
              </div>

              <Field label={t("providers.baseUrl")}>
                <input
                  required
                  type="text"
                  value={editingDraft.baseUrl}
                  onChange={(e) => setEditingDraft({ ...editingDraft, baseUrl: e.target.value })}
                  placeholder="https://api.example.com/v1"
                  className="w-full rounded-lg px-2.5 py-1.5 text-[12px] font-mono outline-none"
                  style={{
                    background: "var(--bg-canvas)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-medium)",
                  }}
                />
              </Field>

              <Field
                label={
                  editingDraft.hasExistingKey
                    ? t("providers.apiKeyKeepHint", {
                        hint: editingDraft.apiKeyHint ?? "••••••••",
                      })
                    : t("providers.apiKeyNewHint")
                }
              >
                <input
                  type="password"
                  value={editingDraft.apiKey}
                  onChange={(e) => setEditingDraft({ ...editingDraft, apiKey: e.target.value })}
                  placeholder={
                    editingDraft.hasExistingKey
                      ? t("providers.apiKeyKeepPlaceholder")
                      : "sk-... / $MY_API_KEY / !cmd"
                  }
                  className="w-full rounded-lg px-2.5 py-1.5 text-[12px] font-mono outline-none"
                  style={{
                    background: "var(--bg-canvas)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-medium)",
                  }}
                />
              </Field>

              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium" style={{ color: "var(--text-secondary)" }}>
                    {t("providers.modelsList")}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingDraft({
                        ...editingDraft,
                        models: [
                          ...editingDraft.models,
                          {
                            id: "",
                            name: "",
                            modelType: "chat",
                            api: null,
                            reasoning: false,
                            supportsImage: true,
                            contextWindow: 128000,
                            maxTokens: 16384,
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] border-none cursor-pointer"
                    style={{ background: "var(--bg-surface-active)", color: "var(--text-primary)" }}
                  >
                    <Plus size={11} />
                    <span>{t("providers.addModel")}</span>
                  </button>
                </div>

                <div className="space-y-2 max-h-[210px] overflow-y-auto pr-0.5">
                  {editingDraft.models.map((m, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg p-2.5 space-y-2"
                      style={{
                        background: "var(--bg-surface)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={m.id}
                          onChange={(e) => {
                            const next = editingDraft.models.slice();
                            next[idx] = { ...m, id: e.target.value };
                            setEditingDraft({ ...editingDraft, models: next });
                          }}
                          placeholder={t("providers.modelIdPlaceholder")}
                          className="flex-1 rounded px-2 py-1 text-[12px] font-mono outline-none"
                          style={{
                            background: "var(--bg-canvas)",
                            color: "var(--text-primary)",
                            border: "1px solid var(--border-medium)",
                          }}
                        />
                        <input
                          type="text"
                          value={m.name ?? ""}
                          onChange={(e) => {
                            const next = editingDraft.models.slice();
                            next[idx] = { ...m, name: e.target.value };
                            setEditingDraft({ ...editingDraft, models: next });
                          }}
                          placeholder={t("providers.modelNamePlaceholder")}
                          className="flex-1 rounded px-2 py-1 text-[12px] outline-none"
                          style={{
                            background: "var(--bg-canvas)",
                            color: "var(--text-primary)",
                            border: "1px solid var(--border-medium)",
                          }}
                        />
                        {editingDraft.models.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = editingDraft.models.filter((_, i) => i !== idx);
                              setEditingDraft({ ...editingDraft, models: next });
                            }}
                            className="p-1 border-none bg-transparent cursor-pointer"
                            style={{ color: "var(--text-tertiary)" }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>

                      {(() => {
                        const modelType: CustomModelType =
                          m.modelType === "classifier" || m.modelType === "image"
                            ? m.modelType
                            : "chat";
                        return (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2.5 text-[11.5px]">
                              <div className="flex items-center gap-3">
                                <Select
                                  value={modelType}
                                  options={[
                                    { value: "chat", label: t("providers.modelType.chat") },
                                    { value: "classifier", label: t("providers.modelType.classifier") },
                                    { value: "image", label: t("providers.modelType.image") },
                                  ]}
                                  onChange={(v) => {
                                    const nextType = v as CustomModelType;
                                    const next = editingDraft.models.slice();
                                    next[idx] = {
                                      ...m,
                                      modelType: nextType,
                                      reasoning: nextType === "chat" ? m.reasoning : false,
                                      contextWindow:
                                        nextType === "image"
                                          ? null
                                          : m.contextWindow ?? (nextType === "classifier" ? 32768 : 128000),
                                    };
                                    setEditingDraft({ ...editingDraft, models: next });
                                  }}
                                />
                                {modelType === "chat" && (
                                  <Checkbox
                                    checked={m.reasoning}
                                    onChange={(checked) => {
                                      const next = editingDraft.models.slice();
                                      next[idx] = { ...m, reasoning: checked };
                                      setEditingDraft({ ...editingDraft, models: next });
                                    }}
                                    label={t("providers.supportsReasoning")}
                                  />
                                )}
                                <Checkbox
                                  checked={m.supportsImage}
                                  onChange={(checked) => {
                                    const next = editingDraft.models.slice();
                                    next[idx] = { ...m, supportsImage: checked };
                                    setEditingDraft({ ...editingDraft, models: next });
                                  }}
                                  label={t("providers.supportsImage")}
                                />
                              </div>

                              {modelType !== "image" && (
                                <div className="flex items-center gap-1.5">
                                  <span style={{ color: "var(--text-tertiary)" }}>
                                    {t("providers.ctxLabel")}
                                  </span>
                                  <input
                                    type="number"
                                    value={m.contextWindow ?? (modelType === "classifier" ? 32768 : 128000)}
                                    onChange={(e) => {
                                      const next = editingDraft.models.slice();
                                      next[idx] = {
                                        ...m,
                                        contextWindow:
                                          Number(e.target.value) ||
                                          (modelType === "classifier" ? 32768 : 128000),
                                      };
                                      setEditingDraft({ ...editingDraft, models: next });
                                    }}
                                    className="w-20 rounded px-1.5 py-0.5 text-right text-[11px] font-mono outline-none"
                                    style={{
                                      background: "var(--bg-canvas)",
                                      color: "var(--text-primary)",
                                      border: "1px solid var(--border-subtle)",
                                    }}
                                  />
                                </div>
                              )}
                            </div>

                            {modelType !== "chat" && (
                              <input
                                type="text"
                                value={m.api ?? ""}
                                onChange={(e) => {
                                  const next = editingDraft.models.slice();
                                  next[idx] = { ...m, api: e.target.value || null };
                                  setEditingDraft({ ...editingDraft, models: next });
                                }}
                                placeholder={
                                  modelType === "classifier"
                                    ? t("providers.classifierApiPlaceholder")
                                    : t("providers.imageApiPlaceholder")
                                }
                                className="w-full rounded px-2 py-1 text-[11.5px] font-mono outline-none"
                                style={{
                                  background: "var(--bg-canvas)",
                                  color: "var(--text-primary)",
                                  border: "1px solid var(--border-subtle)",
                                }}
                              />
                            )}
                          </>
                        );
                      })()}
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingDraft(null)}
                  className="rounded-lg px-3 py-1.5 text-[12px] border-none cursor-pointer"
                  style={{ background: "var(--bg-surface)", color: "var(--text-secondary)" }}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={savingCustom}
                  className="rounded-lg px-3.5 py-1.5 text-[12px] font-medium border-none cursor-pointer"
                  style={{ background: "var(--accent-solid)", color: "var(--accent-solid-fg)" }}
                >
                  {savingCustom ? t("common.saving") : t("providers.saveAndReload")}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </ModalShell>
  );
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <label className="block text-[11px] mb-1" style={{ color: "var(--text-tertiary)" }}>
      {label}
    </label>
    {children}
  </div>
);
