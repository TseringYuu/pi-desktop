import React from "react";
import { ArrowLeft, ChevronRight, FolderOpen, KeyRound } from "lucide-react";
import {
  SegmentedControl,
  Select,
  Switch,
  type SelectOption,
} from "../../ui/FormControls";
import {
  backend,
  type CapabilityScope,
  type McpExposure,
  type McpProtocol,
  type McpServerView,
} from "../../../lib/tauri";
import { useI18n } from "../../../i18n";
import { Collapsible } from "../../ui/Collapsible";

export interface McpFormState {
  originalName: string | null;
  scope: CapabilityScope;
  name: string;
  transport: "stdio" | "http";
  enabled: boolean;
  exposure: McpExposure;
  protocol: McpProtocol;
  description: string;
  timeout: string;
  command: string;
  argsText: string;
  cwd: string;
  envText: string;
  url: string;
  headersText: string;
  authProvider: string;
  oauthOpen: boolean;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthClientName: string;
  oauthScope: string;
  oauthCallbackPort: string;
  oauthRegistration: string;
}

export function formatKeyValueLines(
  map: Record<string, string>,
  sep: "=" | ":"
): string {
  const joiner = sep === ":" ? ": " : "=";
  return Object.entries(map)
    .map(([k, v]) => `${k}${joiner}${v}`)
    .join("\n");
}

export function createEmptyMcpForm(scope: CapabilityScope): McpFormState {
  return {
    originalName: null,
    scope,
    name: "",
    transport: "stdio",
    enabled: true,
    exposure: "codemode",
    protocol: "auto",
    description: "",
    timeout: "",
    command: "",
    argsText: "",
    cwd: "",
    envText: "",
    url: "",
    headersText: "",
    authProvider: "",
    oauthOpen: false,
    oauthClientId: "",
    oauthClientSecret: "",
    oauthClientName: "",
    oauthScope: "",
    oauthCallbackPort: "",
    oauthRegistration: "auto",
  };
}

export function mcpFormFromServer(s: McpServerView): McpFormState {
  return {
    originalName: s.name,
    scope: s.scope,
    name: s.name,
    transport: s.transport,
    enabled: s.enabled,
    exposure: s.exposure,
    protocol: s.protocol ?? "auto",
    description: s.description ?? "",
    timeout: s.timeout ? String(s.timeout) : "",
    command: s.command ?? "",
    argsText: s.args.join("\n"),
    cwd: s.cwd ?? "",
    envText: formatKeyValueLines(s.env, "="),
    url: s.url ?? "",
    headersText: formatKeyValueLines(s.headers, ":"),
    authProvider: s.authProvider ?? "",
    oauthOpen: Boolean(s.oauth),
    oauthClientId: s.oauth?.clientId ?? "",
    oauthClientSecret: s.oauth?.clientSecret ?? "",
    oauthClientName: s.oauth?.clientName ?? "",
    oauthScope: s.oauth?.scope ?? "",
    oauthCallbackPort: s.oauth?.callbackPort ? String(s.oauth.callbackPort) : "",
    oauthRegistration: s.oauth?.clientRegistration ?? "auto",
  };
}

interface McpServerFormProps {
  form: McpFormState;
  cwd: string;
  saving: boolean;
  formError: string | null;
  exposureOptions: SelectOption[];
  protocolOptions: SelectOption[];
  oauthRegOptions: SelectOption[];
  onChange: React.Dispatch<React.SetStateAction<McpFormState | null>>;
  onCancel: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export const McpServerForm: React.FC<McpServerFormProps> = ({
  form,
  cwd,
  saving,
  formError,
  exposureOptions,
  protocolOptions,
  oauthRegOptions,
  onChange,
  onCancel,
  onSubmit,
}) => {
  const { t } = useI18n();
  const isEditing = Boolean(form.originalName);

  const patch = (next: Partial<McpFormState>) => {
    onChange((prev) => (prev ? { ...prev, ...next } : prev));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-4 text-[12.5px]">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 text-[12px] border-none bg-transparent p-0 cursor-pointer"
          style={{ color: "var(--text-secondary)" }}
        >
          <ArrowLeft size={13} />
          <span>{t("common.back")}</span>
        </button>
        <span
          className="text-[12.5px] font-medium"
          style={{ color: "var(--text-primary)" }}
        >
          {isEditing ? t("mcp.editServer") : t("mcp.newServer")}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("mcp.nameLabel")}
          </label>
          <input
            type="text"
            required
            value={form.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder={t("mcp.namePlaceholder")}
            className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12.5px] font-mono"
          />
        </div>

        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("mcp.scopeLabel")}
          </label>
          <div className="flex items-center gap-2">
            <SegmentedControl<CapabilityScope>
              value={form.scope}
              options={
                cwd && !isEditing
                  ? [
                      { value: "user", label: t("ext.scopeUser") },
                      { value: "project", label: t("ext.scopeProject") },
                    ]
                  : [
                      {
                        value: form.scope,
                        label:
                          form.scope === "project"
                            ? t("ext.scopeProject")
                            : t("ext.scopeUser"),
                      },
                    ]
              }
              onChange={(val) => patch({ scope: val })}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("mcp.transportLabel")}
          </label>
          <SegmentedControl<"stdio" | "http">
            value={form.transport}
            options={[
              { value: "stdio", label: t("mcp.transportStdio") },
              { value: "http", label: t("mcp.transportHttp") },
            ]}
            onChange={(val) => patch({ transport: val })}
          />
        </div>

        <div className="flex items-center gap-2.5 pt-4">
          <span
            className="text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("common.enabled")}
          </span>
          <Switch
            checked={form.enabled}
            onChange={(val) => patch({ enabled: val })}
          />
        </div>
      </div>

      {form.transport === "stdio" ? (
        <div className="space-y-3">
          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("mcp.commandLabel")}
            </label>
            <input
              type="text"
              required
              value={form.command}
              onChange={(e) => patch({ command: e.target.value })}
              placeholder={t("mcp.commandPlaceholder")}
              className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12.5px] font-mono"
            />
          </div>

          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("mcp.argsLabel")}
            </label>
            <textarea
              rows={3}
              value={form.argsText}
              onChange={(e) => patch({ argsText: e.target.value })}
              placeholder={t("mcp.argsPlaceholder")}
              className="pi-field-input w-full rounded-lg px-2.5 py-2 text-[12px] font-mono resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                className="block mb-1 text-[11.5px]"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("mcp.cwdLabel")}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={form.cwd}
                  onChange={(e) => patch({ cwd: e.target.value })}
                  placeholder={t("mcp.cwdPlaceholder")}
                  className="pi-field-input flex-1 h-[32px] rounded-lg px-2.5 text-[12px] font-mono"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await backend.pickFolder(
                      form.cwd || cwd || undefined
                    );
                    if (picked) patch({ cwd: picked });
                  }}
                  className="h-[32px] px-2.5 rounded-lg cursor-pointer shrink-0"
                  style={{
                    background: "var(--bg-surface)",
                    color: "var(--text-secondary)",
                    border: "1px solid var(--border-subtle)",
                  }}
                  title={t("mcp.cwdLabel")}
                >
                  <FolderOpen size={13} />
                </button>
              </div>
            </div>

            <div>
              <label
                className="block mb-1 text-[11.5px]"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("mcp.timeoutLabel")}
              </label>
              <input
                type="number"
                min={1}
                value={form.timeout}
                onChange={(e) => patch({ timeout: e.target.value })}
                placeholder="60"
                className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12px] font-mono"
              />
            </div>
          </div>

          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("mcp.envLabel")}
            </label>
            <textarea
              rows={2}
              value={form.envText}
              onChange={(e) => patch({ envText: e.target.value })}
              placeholder={t("mcp.envPlaceholder")}
              className="pi-field-input w-full rounded-lg px-2.5 py-2 text-[12px] font-mono resize-y"
            />
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label
                className="block mb-1 text-[11.5px]"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("mcp.urlLabel")}
              </label>
              <input
                type="url"
                required
                value={form.url}
                onChange={(e) => patch({ url: e.target.value })}
                placeholder={t("mcp.urlPlaceholder")}
                className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12.5px] font-mono"
              />
            </div>

            <div>
              <label
                className="block mb-1 text-[11.5px]"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("mcp.timeoutLabel")}
              </label>
              <input
                type="number"
                min={1}
                value={form.timeout}
                onChange={(e) => patch({ timeout: e.target.value })}
                placeholder="60"
                className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12px] font-mono"
              />
            </div>
          </div>

          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("mcp.headersLabel")}
            </label>
            <textarea
              rows={2}
              value={form.headersText}
              onChange={(e) => patch({ headersText: e.target.value })}
              placeholder={t("mcp.headersPlaceholder")}
              className="pi-field-input w-full rounded-lg px-2.5 py-2 text-[12px] font-mono resize-y"
            />
          </div>

          {/* Pi 1.9.0 Provider Token Auth (`auth: { provider }`) */}
          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("mcp.authProviderLabel")}
            </label>
            <input
              type="text"
              disabled={form.scope === "project"}
              value={form.scope === "project" ? "" : form.authProvider}
              onChange={(e) => patch({ authProvider: e.target.value })}
              placeholder={t("mcp.authProviderPlaceholder")}
              className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12px] font-mono disabled:opacity-50"
            />
            <div
              className="mt-1 text-[11px]"
              style={{ color: "var(--text-tertiary)" }}
            >
              {form.scope === "project"
                ? t("mcp.authProviderProjectDisabled")
                : t("mcp.authProviderHint")}
            </div>
          </div>

          {/* Collapsible OAuth Advanced Section */}
          <div
            className="rounded-xl px-3 py-2.5"
            style={{
              background: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              opacity:
                form.scope === "user" && form.authProvider.trim() ? 0.55 : 1,
            }}
          >
            <button
              type="button"
              disabled={Boolean(
                form.scope === "user" && form.authProvider.trim()
              )}
              onClick={() => patch({ oauthOpen: !form.oauthOpen })}
              className="w-full flex items-center justify-between bg-transparent border-none p-0 text-[12px] font-medium cursor-pointer disabled:cursor-default"
              style={{ color: "var(--text-secondary)" }}
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound size={12.5} />
                {form.scope === "user" && form.authProvider.trim()
                  ? t("mcp.oauthOverriddenByProvider")
                  : t("mcp.oauthSection")}
              </span>
              <ChevronRight
                size={13}
                className="shrink-0 transition-transform duration-150"
                style={{
                  transform:
                    form.oauthOpen &&
                    !(form.scope === "user" && form.authProvider.trim())
                      ? "rotate(90deg)"
                      : "rotate(0deg)",
                }}
              />
            </button>

            <Collapsible
              open={
                form.oauthOpen &&
                !(form.scope === "user" && form.authProvider.trim())
              }
            >
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    className="block mb-1 text-[11px]"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {t("mcp.oauthClientId")}
                  </label>
                  <input
                    type="text"
                    value={form.oauthClientId}
                    onChange={(e) => patch({ oauthClientId: e.target.value })}
                    className="pi-field-input w-full h-[30px] rounded-lg px-2 text-[12px] font-mono"
                  />
                </div>
                <div>
                  <label
                    className="block mb-1 text-[11px]"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {t("mcp.oauthClientName")}
                  </label>
                  <input
                    type="text"
                    value={form.oauthClientName}
                    onChange={(e) => patch({ oauthClientName: e.target.value })}
                    className="pi-field-input w-full h-[30px] rounded-lg px-2 text-[12px] font-mono"
                  />
                </div>
                <div>
                  <label
                    className="block mb-1 text-[11px]"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {t("mcp.oauthScope")}
                  </label>
                  <input
                    type="text"
                    value={form.oauthScope}
                    onChange={(e) => patch({ oauthScope: e.target.value })}
                    placeholder="read write"
                    className="pi-field-input w-full h-[30px] rounded-lg px-2 text-[12px] font-mono"
                  />
                </div>
                <div>
                  <label
                    className="block mb-1 text-[11px]"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {t("mcp.oauthCallbackPort")}
                  </label>
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={form.oauthCallbackPort}
                    onChange={(e) =>
                      patch({ oauthCallbackPort: e.target.value })
                    }
                    placeholder="auto"
                    className="pi-field-input w-full h-[30px] rounded-lg px-2 text-[12px] font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    className="block mb-1 text-[11px]"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    {t("mcp.oauthRegistration")}
                  </label>
                  <Select
                    value={form.oauthRegistration}
                    options={oauthRegOptions}
                    onChange={(val) => patch({ oauthRegistration: val })}
                    fullWidth
                  />
                </div>
              </div>
            </Collapsible>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("mcp.exposureLabel")}
          </label>
          <Select
            value={form.exposure}
            options={exposureOptions}
            onChange={(val) => patch({ exposure: val as McpExposure })}
            fullWidth
          />
        </div>

        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("mcp.protocolLabel")}
          </label>
          <Select
            value={form.protocol}
            options={protocolOptions}
            onChange={(val) => patch({ protocol: val as McpProtocol })}
            fullWidth
          />
        </div>
      </div>

      <div>
        <label
          className="block mb-1 text-[11.5px]"
          style={{ color: "var(--text-secondary)" }}
        >
          {t("mcp.descriptionLabel")}
        </label>
        <input
          type="text"
          value={form.description}
          onChange={(e) => patch({ description: e.target.value })}
          placeholder={t("mcp.descriptionPlaceholder")}
          className="pi-field-input w-full h-[30px] rounded-lg px-2.5 text-[12px]"
        />
      </div>

      {formError && (
        <div
          className="rounded-lg px-3 py-2 text-[12px]"
          style={{
            background: "rgba(224, 108, 117, 0.1)",
            border: "1px solid rgba(224, 108, 117, 0.3)",
            color: "var(--status-err)",
          }}
        >
          {formError}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-[12px] cursor-pointer"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-secondary)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg px-3.5 py-1.5 text-[12px] font-medium border-none cursor-pointer disabled:opacity-50"
          style={{
            background: "var(--accent-solid)",
            color: "var(--accent-solid-fg)",
          }}
        >
          {saving ? t("common.saving") : t("common.save")}
        </button>
      </div>
    </form>
  );
};
