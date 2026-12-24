import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CornerDownLeft,
  FolderOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { Checkbox, SegmentedControl, Switch } from "../../ui/FormControls";
import {
  backend,
  type CapabilityScope,
  type PiSkillInfo,
  type SkillsSnapshot,
} from "../../../lib/tauri";
import { usePiStore } from "../../../store/usePiStore";
import { useI18n, type MessageKey } from "../../../i18n";

interface SkillFormState {
  existingFilePath: string | null;
  scope: CapabilityScope;
  name: string;
  description: string;
  body: string;
  disableModelInvocation: boolean;
}

function emptySkillForm(scope: CapabilityScope): SkillFormState {
  return {
    existingFilePath: null,
    scope,
    name: "",
    description: "",
    body: "",
    disableModelInvocation: false,
  };
}

export const SkillsTab: React.FC<{
  cwd: string;
  refreshKey: number;
  onConfigChanged: () => void;
  onClose: () => void;
}> = ({ cwd, refreshKey, onConfigChanged, onClose }) => {
  const { t } = useI18n();
  const pushToast = usePiStore((s) => s.pushToast);
  const setComposerText = usePiStore((s) => s.setComposerText);

  const [snapshot, setSnapshot] = useState<SkillsSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<SkillFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(
    null
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const snap = await backend.listPiSkills(cwd || null);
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
    const list = snapshot?.skills ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
    );
  }, [snapshot, query]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setFormError(null);
    setSaving(true);
    try {
      const next = await backend.savePiSkill(form.scope, cwd || null, {
        name: form.name.trim(),
        description: form.description.trim(),
        body: form.body,
        disableModelInvocation: form.disableModelInvocation,
        existingFilePath: form.existingFilePath,
      });
      setSnapshot(next);
      pushToast(t("skills.saved", { name: form.name.trim() }), "success");
      setForm(null);
      onConfigChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (skill: PiSkillInfo, nextEnabled: boolean) => {
    setBusyPath(skill.filePath);
    try {
      const next = await backend.togglePiSkill(
        skill.scope,
        cwd || null,
        skill.settingsRef,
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

  const handleDelete = async (skill: PiSkillInfo) => {
    if (confirmDeletePath !== skill.dirPath) {
      setConfirmDeletePath(skill.dirPath);
      return;
    }
    setConfirmDeletePath(null);
    setBusyPath(skill.filePath);
    try {
      const next = await backend.deletePiSkill(skill.dirPath, cwd || null);
      setSnapshot(next);
      pushToast(t("skills.deleted", { name: skill.name }), "info");
      onConfigChanged();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setBusyPath(null);
    }
  };

  const handleUseSkill = (skill: PiSkillInfo) => {
    setComposerText(`/skill:${skill.name} `);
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
            {isEditing ? t("skills.editSkill") : t("skills.newSkill")}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              className="block mb-1 text-[11.5px]"
              style={{ color: "var(--text-secondary)" }}
            >
              {t("skills.nameLabel")}
            </label>
            <input
              type="text"
              required
              disabled={isEditing}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={t("skills.namePlaceholder")}
              className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12.5px] font-mono disabled:opacity-60"
            />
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

        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("skills.descLabel")}
          </label>
          <input
            type="text"
            required
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder={t("skills.descPlaceholder")}
            className="pi-field-input w-full h-[32px] rounded-lg px-2.5 text-[12.5px]"
          />
        </div>

        <div>
          <Checkbox
            checked={form.disableModelInvocation}
            onChange={(val) =>
              setForm({ ...form, disableModelInvocation: val })
            }
            label={
              <span className="text-[12px]">
                {t("skills.disableModelInvocation", {
                  name: form.name.trim() || "name",
                })}
              </span>
            }
          />
        </div>

        <div>
          <label
            className="block mb-1 text-[11.5px]"
            style={{ color: "var(--text-secondary)" }}
          >
            {t("skills.bodyLabel")}
          </label>
          <textarea
            rows={9}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            placeholder={t("skills.bodyPlaceholder")}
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
            placeholder={t("skills.searchPlaceholder")}
            className="pi-field-input w-full h-[32px] rounded-lg pl-8 pr-2.5 text-[12px]"
          />
        </div>

        <button
          type="button"
          onClick={() => setForm(emptySkillForm("user"))}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 h-[32px] text-[12px] font-medium border-none cursor-pointer shrink-0"
          style={{
            background: "var(--accent-solid)",
            color: "var(--accent-solid-fg)",
          }}
        >
          <Plus size={13} />
          <span>{t("skills.newSkill")}</span>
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
            <span>{t("skills.openDir")}</span>
          </button>
        )}
      </div>

      {/* Skills Cards */}
      {loading && !snapshot ? (
        <div
          className="py-8 text-center text-[12px]"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("common.loading")}
        </div>
      ) : (snapshot?.skills.length ?? 0) === 0 ? (
        <div
          className="rounded-xl px-4 py-8 text-center"
          style={{
            background: "var(--bg-surface)",
            border: "1px dashed var(--border-medium)",
          }}
        >
          <BookOpen
            size={20}
            className="mx-auto mb-2"
            style={{ color: "var(--text-tertiary)" }}
          />
          <div
            className="text-[13px] font-medium"
            style={{ color: "var(--text-primary)" }}
          >
            {t("skills.emptyTitle")}
          </div>
          <div
            className="mt-1 text-[12px] max-w-[460px] mx-auto leading-relaxed"
            style={{ color: "var(--text-tertiary)" }}
          >
            {t("skills.emptyDesc")}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="py-8 text-center text-[12px]"
          style={{ color: "var(--text-tertiary)" }}
        >
          {t("skills.noMatch")}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((skill) => {
            const isBusy = busyPath === skill.filePath;
            const isConfirmingDelete = confirmDeletePath === skill.dirPath;
            const sourceKey = `skills.source.${skill.source}` as MessageKey;

            return (
              <div
                key={skill.filePath}
                className="rounded-xl px-3.5 py-3"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                  opacity: skill.enabled ? 1 : 0.68,
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="font-medium text-[13px] truncate"
                        style={{ color: "var(--text-primary)" }}
                      >
                        {skill.name}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 font-mono text-[10.5px]"
                        style={{
                          background: "var(--bg-elevated)",
                          color: "var(--text-secondary)",
                          border: "1px solid var(--border-subtle)",
                        }}
                      >
                        /skill:{skill.name}
                      </span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10.5px] font-mono"
                        style={{
                          background: "var(--bg-surface-active)",
                          color: "var(--text-tertiary)",
                        }}
                      >
                        {t(sourceKey)}
                      </span>
                      {skill.disableModelInvocation && (
                        <span
                          className="rounded px-1.5 py-0.5 text-[10.5px]"
                          style={{
                            background: "rgba(222, 176, 86, 0.12)",
                            color: "var(--status-warn)",
                          }}
                        >
                          {t("skills.manualOnly")}
                        </span>
                      )}
                    </div>

                    {skill.description && (
                      <div
                        className="mt-1 text-[12px] leading-relaxed line-clamp-2"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {skill.description}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                    {skill.enabled && (
                      <button
                        type="button"
                        onClick={() => handleUseSkill(skill)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer"
                        style={{
                          background: "var(--bg-elevated)",
                          color: "var(--text-primary)",
                          border: "1px solid var(--border-subtle)",
                        }}
                        title={`/skill:${skill.name}`}
                      >
                        <CornerDownLeft size={11} />
                        <span>{t("skills.useSkill")}</span>
                      </button>
                    )}

                    <Switch
                      checked={skill.enabled}
                      disabled={isBusy}
                      onChange={(val) => void handleToggle(skill, val)}
                    />

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setForm({
                          existingFilePath: skill.filePath,
                          scope: skill.scope,
                          name: skill.name,
                          description: skill.description,
                          body: skill.body,
                          disableModelInvocation: skill.disableModelInvocation,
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
                      onClick={() => void handleReveal(skill.filePath)}
                      className="p-1.5 rounded-lg border-none bg-transparent cursor-pointer"
                      style={{ color: "var(--text-tertiary)" }}
                      title={t("plus.revealInFinder")}
                    >
                      <FolderOpen size={13} />
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDelete(skill)}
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
