import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CornerDownLeft,
  FileCode2,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { SegmentedControl, Switch } from "../../ui/FormControls";
import {
  backend,
  type CapabilityScope,
  type PiPromptTemplateInfo,
  type PromptsSnapshot,
} from "../../../lib/tauri";
import { usePiStore } from "../../../store/usePiStore";
import { useI18n } from "../../../i18n";

interface PromptFormState {
  existingFilePath: string | null;
  scope: CapabilityScope;
  name: string;
  description: string;
  argumentHint: string;
  body: string;
}

function emptyPromptForm(scope: CapabilityScope): PromptFormState {
  return {
    existingFilePath: null,
    scope,
    name: "",
    description: "",
    argumentHint: "",
    body: "",
  };
}

export const PromptsTab: React.FC<{
  cwd: string;
  refreshKey: number;
  onConfigChanged: () => void;
  onClose: () => void;
}> = ({ cwd, refreshKey, onConfigChanged, onClose }) => {
  const { t } = useI18n();
  const pushToast = usePiStore((s) => s.pushToast);
  const setComposerText = usePiStore((s) => s.setComposerText);

  const [snapshot, setSnapshot] = useState<PromptsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<PromptFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(
    null
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await backend.listPiPrompts(cwd || null);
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

  const filtered = useMemo(() => {
    const list = snapshot?.prompts ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.body.toLowerCase().includes(q)
    );
  }, [snapshot, query]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setFormError(null);
    setSaving(true);
    try {
      const cleanName = form.name.trim().replace(/^\/+/, "");
      const next = await backend.savePiPrompt(form.scope, cwd || null, {
        name: cleanName,
        description: form.description.trim() || null,
        argumentHint: form.argumentHint.trim() || null,
        body: form.body,
        existingFilePath: form.existingFilePath,
      });
      setSnapshot(next);
      pushToast(t("prompts.saved", { name: cleanName }), "success");
      setForm(null);
      onConfigChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (
    prompt: PiPromptTemplateInfo,
    nextEnabled: boolean
  ) => {
    setBusyPath(prompt.filePath);
    try {
      const next = await backend.togglePiPrompt(
        prompt.scope,
        cwd || null,
        prompt.settingsRef,
        nextEnabled
      );
      setSnapshot(next);
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyPath(null);
    }
  };

  const handleDelete = async (prompt: PiPromptTemplateInfo) => {
    if (confirmDeletePath !== prompt.filePath) {
      setConfirmDeletePath(prompt.filePath);
      return;
    }
    setConfirmDeletePath(null);
    setBusyPath(prompt.filePath);
    try {
      const next = await backend.deletePiPrompt(prompt.filePath, cwd || null);
      setSnapshot(next);
      pushToast(t("prompts.deleted", { name: prompt.name }), "info");
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyPath(null);
    }
  };

  const handleInsertPrompt = (prompt: PiPromptTemplateInfo) => {
    setComposerText(`/${prompt.name} `);
    onClose();
  };

  const handleReveal = async (path: string) => {
    try {
      await backend.revealInFinder(path);
    } catch {
      const parent = path.replace(/[\\/][^\\/]+$/, "");
      if (parent && parent !== path) {
        await backend.revealInFinder(parent).catch(() => {});
      }
    }
  };

  // ==================== Editor View ====================
  if (form) {
    const isEditing = Boolean(form.existingFilePath);
    return (
      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-4 text-[12.5px]"
      >
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setForm(null);
              setFormError(null);
            }}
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
            {isEditing ? t("prompts.editPrompt") : t("prompts.newPrompt")}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("prompts.nameLabel")}
            </label>
            <div className="relative">
              <span
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[12.5px]"
                style={{ color: "var(--text-faint)" }}
              >
                /
              </span>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) =>
                  setForm({
                    ...form,
                    name: e.target.value.replace(/^\/+/, ""),
                  })
                }
                placeholder={t("prompts.namePlaceholder")}
                className="pi-field-input w-full h-[32px] rounded-lg pl-6 pr-2.5 text-[12.5px] font-mono"
              />
            </div>
          </div>

          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("mcp.scopeLabel")}
            </label>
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
              onChange={(val) => setForm({ ...form, scope: val })}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("prompts.descLabel")}
            </label>
            <input
              type="text"
              value={form.description}
              onChange={(e) =>
                setForm({ ...form, description: e.target.value })
              }
              placeholder={t("prompts.descPlaceholder")}
              className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12px]"
            />
          </div>

          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("prompts.argHintLabel")}
            </label>
            <input
              type="text"
              value={form.argumentHint}
              onChange={(e) =>
                setForm({ ...form, argumentHint: e.target.value })
              }
              placeholder={t("prompts.argHintPlaceholder")}
              className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12px] font-mono"
            />
          </div>
        </div>

        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("prompts.bodyLabel")}
          </label>
          <textarea
            rows={8}
            required
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            placeholder={t("prompts.bodyPlaceholder")}
            className="pi-field-input w-full rounded-lg px-3 py-2.5 text-[12px] font-mono leading-relaxed resize-y"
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
            onClick={() => {
              setForm(null);
              setFormError(null);
            }}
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
  }

  // ==================== List View ====================
  return (
    <div className="space-y-4 text-[13px]">
      {/* Search + Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
            style={{ color: "var(--text-tertiary)" }}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("prompts.searchPlaceholder")}
            className="pi-field-input w-full h-[32px] rounded-lg pl-8 pr-2.5 text-[12px]"
          />
        </div>

        <button
          type="button"
          onClick={() => setForm(emptyPromptForm("user"))}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 h-[32px] text-[12px] font-medium border-none cursor-pointer shrink-0"
          style={{
            background: "var(--accent-solid)",
            color: "var(--accent-solid-fg)",
          }}
        >
          <Plus size={13} />
          <span>{t("prompts.newPrompt")}</span>
        </button>

        {snapshot?.userDir && (
          <button
            type="button"
            onClick={() => void handleReveal(snapshot.userDir)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 h-[32px] text-[11.5px] cursor-pointer shrink-0"
            style={{
              background: "var(--bg-surface)",
              color: "var(--text-secondary)",
              border: "1px solid var(--border-subtle)",
            }}
            title={snapshot.userDir}
          >
            <FolderOpen size={12} />
            <span>{t("prompts.openDir")}</span>
          </button>
        )}
      </div>

      {/* Prompts Cards */}
      {loading && !snapshot ? (
        <div
          className="py-8 text-center text-[12px]"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("common.loading")}
        </div>
      ) : (snapshot?.prompts.length ?? 0) === 0 ? (
        <div
          className="rounded-xl px-4 py-8 text-center"
          style={{
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-medium)",
          }}
        >
          <FileCode2
            size={20}
            className="mx-auto mb-2"
            style={{ color: "var(--text-tertiary)" }}
          />
          <div
            className="text-[13px] font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {t("prompts.emptyTitle")}
          </div>
          <div
            className="mt-1 text-[12px] max-w-[460px] mx-auto leading-relaxed"
            style={{ color: "var(--text-tertiary)" }}
          >
            {t("prompts.emptyDesc")}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="py-8 text-center text-[12px]"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("prompts.noMatch")}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((prompt) => {
            const isBusy = busyPath === prompt.filePath;
            const isConfirmingDelete = confirmDeletePath === prompt.filePath;

            return (
              <div
                key={prompt.filePath}
                className="rounded-xl px-3.5 py-3"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  opacity: prompt.enabled ? 1 : 0.68,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-mono font-medium text-[12.5px] truncate"
                        style={{ color: "var(--text-primary)" }}
                      >
                        /{prompt.name}
                      </span>
                      {prompt.argumentHint && (
                        <span
                          className="font-mono text-[11px]"
                          style={{ color: "var(--text-faint)" }}
                        >
                          {prompt.argumentHint}
                        </span>
                      )}
                      <span
                        className="rounded px-1.5 py-0.5 text-[10.5px]"
                        style={{
                          background: "var(--bg-surface-active)",
                          color: "var(--text-tertiary)",
                        }}
                      >
                        {prompt.scope === "project"
                          ? t("ext.scopeProject")
                          : t("ext.scopeUser")}
                      </span>
                    </div>

                    {prompt.description && (
                      <div
                        className="mt-1 text-[12px] leading-relaxed line-clamp-2"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {prompt.description}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    {prompt.enabled && (
                      <button
                        type="button"
                        onClick={() => handleInsertPrompt(prompt)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
                        style={{
                          background: "var(--bg-elevated)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-subtle)",
                        }}
                        title={`/${prompt.name}`}
                      >
                        <CornerDownLeft size={11} />
                        <span>{t("prompts.usePrompt")}</span>
                      </button>
                    )}

                    <Switch
                      checked={prompt.enabled}
                      disabled={isBusy}
                      onChange={(val) => void handleToggle(prompt, val)}
                    />

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setForm({
                          existingFilePath: prompt.filePath,
                          scope: prompt.scope,
                          name: prompt.name,
                          description: prompt.description,
                          argumentHint: prompt.argumentHint ?? "",
                          body: prompt.body,
                        })
                      }
                      className="p-1.5 rounded-lg border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-tertiary)" }}
                      title={t("common.edit")}
                    >
                      <Pencil size={13} />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleReveal(prompt.filePath)}
                      className="p-1.5 rounded-lg border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-tertiary)" }}
                      title={t("plus.revealInFinder")}
                    >
                      <FolderOpen size={13} />
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(prompt)}
                      onBlur={() => {
                        if (isConfirmingDelete) setConfirmDeletePath(null);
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
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
