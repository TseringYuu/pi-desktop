import React from "react";
import { Pencil, Trash2 } from "lucide-react";
import type { SessionSummary } from "../../lib/tauri";
import { useI18n } from "../../i18n";

export interface ActionMenuState {
  session: SessionSummary;
  x: number;
  y: number;
  openUp: boolean;
}

const SessionMenuItem: React.FC<{
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  onClick: () => void;
}> = ({ icon, label, danger = false, onClick }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12px] border-none bg-transparent cursor-pointer transition-colors"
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
    <span
      className="shrink-0 flex items-center"
      style={{ color: danger ? "var(--status-err)" : "var(--text-tertiary)" }}
    >
      {icon}
    </span>
    <span className="truncate">{label}</span>
  </button>
);

interface SessionActionMenuProps {
  menuRef: React.RefObject<HTMLDivElement | null>;
  actionMenu: ActionMenuState;
  onRename: (session: SessionSummary) => void;
  onDelete: (sessionPath: string) => void;
}

export const SessionActionMenu: React.FC<SessionActionMenuProps> = ({
  menuRef,
  actionMenu,
  onRename,
  onDelete,
}) => {
  const { t } = useI18n();

  return (
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[130] w-[172px] max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl py-1 select-none"
      style={{
        left: actionMenu.x,
        ...(actionMenu.openUp
          ? {
              bottom: Math.max(8, window.innerHeight - actionMenu.y),
              maxHeight: Math.max(120, actionMenu.y - 8),
            }
          : {
              top: actionMenu.y,
              maxHeight: Math.max(120, window.innerHeight - actionMenu.y - 8),
            }),
        background: "var(--bg-elevated)",
        boxShadow: "var(--shadow-popover)",
      }}
    >
      <SessionMenuItem
        icon={<Pencil size={12.5} />}
        label={t("sidebar.rename")}
        onClick={() => onRename(actionMenu.session)}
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
