import React from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronRight,
  FolderPlus,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import type { SessionSummary } from "../../lib/tauri";
import type { SessionOrgState } from "../../lib/session-org";
import { useI18n } from "../../i18n";
import { Collapsible } from "../ui/Collapsible";

export interface ActionMenuState {
  session: SessionSummary;
  x: number;
  y: number;
  openUp: boolean;
}

const SessionMenuItem: React.FC<{
  icon: React.ReactNode;
  label: string;
  trailing?: React.ReactNode;
  danger?: boolean;
  onClick: () => void;
}> = ({ icon, label, trailing, danger = false, onClick }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] border-none bg-transparent cursor-pointer transition-colors"
    style={{ color: danger ? "var(--status-err)" : "var(--text-primary)" }}
    onMouseEnter={(e) => {
      e.currentTarget.style.background = danger
        ? "rgba(224, 108, 117, 0.1)"
        : "var(--bg-surface-hover)";
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = "transparent";
    }}
  >
    <span className="inline-flex items-center gap-2 min-w-0">
      <span
        className="shrink-0 flex items-center"
        style={{ color: danger ? "var(--status-err)" : "var(--text-tertiary)" }}
      >
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </span>
    {trailing && <span className="shrink-0">{trailing}</span>}
  </button>
);

interface SessionActionMenuProps {
  menuRef: React.RefObject<HTMLDivElement | null>;
  actionMenu: ActionMenuState;
  org: SessionOrgState;
  activeMenuPinned: boolean;
  activeMenuArchived: boolean;
  activeMenuGroup: string | null;
  groupPickerOpen: boolean;
  newGroupDraft: string;
  onToggleGroupPicker: () => void;
  onNewGroupDraftChange: (val: string) => void;
  onRename: (session: SessionSummary) => void;
  onTogglePin: () => void;
  onAssignGroup: (group: string | null) => void;
  onToggleArchive: () => void;
  onDelete: (sessionPath: string) => void;
}

export const SessionActionMenu: React.FC<SessionActionMenuProps> = ({
  menuRef,
  actionMenu,
  org,
  activeMenuPinned,
  activeMenuArchived,
  activeMenuGroup,
  groupPickerOpen,
  newGroupDraft,
  onToggleGroupPicker,
  onNewGroupDraftChange,
  onRename,
  onTogglePin,
  onAssignGroup,
  onToggleArchive,
  onDelete,
}) => {
  const { t } = useI18n();

  return (
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[130] w-[196px] max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl py-1 select-none"
      style={{
        left: actionMenu.x,
        ...(actionMenu.openUp
          ? { bottom: window.innerHeight - actionMenu.y + 4 }
          : { top: actionMenu.y }),
        background: "var(--bg-elevated)",
        boxShadow: "var(--shadow-popover)",
      }}
    >
      <SessionMenuItem
        icon={<Pencil size={12.5} />}
        label={t("sidebar.rename")}
        onClick={() => onRename(actionMenu.session)}
      />

      <SessionMenuItem
        icon={activeMenuPinned ? <PinOff size={12.5} /> : <Pin size={12.5} />}
        label={activeMenuPinned ? t("sidebar.unpin") : t("sidebar.pin")}
        onClick={onTogglePin}
      />

      {/* Group sub-panel toggle */}
      <SessionMenuItem
        icon={<FolderPlus size={12.5} />}
        label={t("sidebar.setGroup")}
        trailing={
          <span className="inline-flex items-center gap-1 max-w-[78px]">
            {activeMenuGroup && (
              <span
                className="truncate text-[10.5px]"
                style={{ color: "var(--text-tertiary)" }}
              >
                {activeMenuGroup}
              </span>
            )}
            <ChevronRight
              size={11.5}
              className="shrink-0 transition-transform duration-150"
              style={{
                color: "var(--text-tertiary)",
                transform: groupPickerOpen ? "rotate(90deg)" : "rotate(0deg)",
              }}
            />
          </span>
        }
        onClick={onToggleGroupPicker}
      />

      <Collapsible open={groupPickerOpen}>
        <div
          className="mx-1.5 my-1 rounded-lg p-1.5 space-y-1"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {org.groups.map((grp) => {
            const selected = activeMenuGroup === grp;
            return (
              <button
                key={grp}
                type="button"
                onClick={() => onAssignGroup(selected ? null : grp)}
                className="w-full flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11.5px] text-left border-none cursor-pointer transition-colors"
                style={{
                  background: selected ? "var(--bg-surface-active)" : "transparent",
                  color: selected ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                onMouseEnter={(e) => {
                  if (!selected) {
                    e.currentTarget.style.background = "var(--bg-surface-hover)";
                  }
                }}
                onMouseLeave={(e) => {
                  if (!selected) e.currentTarget.style.background = "transparent";
                }}
              >
                <span className="truncate">{grp}</span>
                {selected && <Check size={11.5} className="shrink-0" />}
              </button>
            );
          })}

          {activeMenuGroup && (
            <button
              type="button"
              onClick={() => onAssignGroup(null)}
              className="w-full rounded-md px-2 py-1 text-[11px] text-left border-none bg-transparent cursor-pointer transition-colors"
              style={{ color: "var(--text-tertiary)" }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "var(--bg-surface-hover)";
                e.currentTarget.style.color = "var(--text-primary)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
                e.currentTarget.style.color = "var(--text-tertiary)";
              }}
            >
              {t("sidebar.groupNone")}
            </button>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = newGroupDraft.trim();
              if (!trimmed) return;
              onAssignGroup(trimmed);
            }}
            className="flex items-center gap-1 pt-0.5"
          >
            <input
              type="text"
              value={newGroupDraft}
              onChange={(e) => onNewGroupDraftChange(e.target.value)}
              placeholder={t("sidebar.groupNewPlaceholder")}
              className="pi-field-input flex-1 min-w-0 h-[24px] rounded px-1.5 text-[11.5px]"
            />
            <button
              type="submit"
              disabled={!newGroupDraft.trim()}
              className="h-[24px] rounded px-2 text-[11px] font-medium border-none cursor-pointer disabled:opacity-40"
              style={{
                background: "var(--accent-solid)",
                color: "var(--accent-solid-fg)",
              }}
            >
              {t("sidebar.groupCreate")}
            </button>
          </form>
        </div>
      </Collapsible>

      <SessionMenuItem
        icon={
          activeMenuArchived ? (
            <ArchiveRestore size={12.5} />
          ) : (
            <Archive size={12.5} />
          )
        }
        label={activeMenuArchived ? t("sidebar.unarchive") : t("sidebar.archive")}
        onClick={onToggleArchive}
      />

      <div
        className="my-1"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      />

      <SessionMenuItem
        icon={<Trash2 size={12.5} />}
        label={t("sidebar.moveToTrash")}
        danger
        onClick={() => onDelete(actionMenu.session.path)}
      />
    </div>
  );
};
