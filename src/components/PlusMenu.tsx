import React, { useEffect, useRef, useState } from "react";
import {
  AtSign,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Paperclip,
  Plus,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Slash,
  Terminal,
  ExternalLink,
  Check,
  X,
} from "lucide-react";
import { usePiStore } from "../store/usePiStore";
import { backend } from "../lib/tauri";
import { basename, shortenPath } from "../lib/relative-time";
import { useI18n } from "../i18n";
import { Collapsible } from "./ui/Collapsible";
import { BoundedScrollBox } from "./ui/BoundedScrollBox";

interface PlusMenuProps {
  onAttachImage: () => void;
  onAttachFile: () => void;
  onTriggerFileMention: () => void;
  onTriggerSlash: () => void;
  onInsertShellPrefix: (exclude: boolean) => void;
}

/**
 * Requirement 12:
 * All bottom-left composer controls unified inside a single `+` popover menu,
 * with the `+` button matching the exact circular size of the Send button (32x32),
 * and including Workspace settings.
 */
export const PlusMenu: React.FC<PlusMenuProps> = ({
  onAttachImage,
  onAttachFile,
  onTriggerFileMention,
  onTriggerSlash,
  onInsertShellPrefix,
}) => {
  const { t } = useI18n();
  const cwd = usePiStore((s) => s.cwd);
  const knownWorkspaces = usePiStore((s) => s.knownWorkspaces);
  const trustStatus = usePiStore((s) => s.trustStatus);
  const sessionState = usePiStore((s) => s.sessionState);
  const switchWorkspace = usePiStore((s) => s.switchWorkspace);
  const removeKnownWorkspace = usePiStore((s) => s.removeKnownWorkspace);
  const setSteeringMode = usePiStore((s) => s.setSteeringMode);
  const setFollowUpMode = usePiStore((s) => s.setFollowUpMode);
  const setAutoCompaction = usePiStore((s) => s.setAutoCompaction);
  const runCompaction = usePiStore((s) => s.runCompaction);
  const setActiveModal = usePiStore((s) => s.setActiveModal);

  const [open, setOpen] = useState(false);
  const [showWorkspaces, setShowWorkspaces] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setShowWorkspaces(false);
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const handlePickWorkspace = async () => {
    setOpen(false);
    const picked = await backend.pickFolder(cwd || undefined);
    if (picked && picked !== cwd) {
      await switchWorkspace(picked, false);
    }
  };

  const trustLabel =
    trustStatus?.decision === true
      ? t("plus.trustTrusted")
      : trustStatus?.decision === false
      ? t("plus.trustUntrusted")
      : trustStatus?.defaultPolicy === "always"
      ? t("plus.trustDefault")
      : t("plus.trustAsk");

  const TrustIcon =
    trustStatus?.decision === true || trustStatus?.defaultPolicy === "always"
      ? ShieldCheck
      : trustStatus?.decision === false
      ? ShieldAlert
      : Shield;

  const steeringMode = sessionState?.steeringMode ?? "one-at-a-time";
  const followUpMode = sessionState?.followUpMode ?? "one-at-a-time";
  const autoCompact = sessionState?.autoCompactionEnabled ?? true;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="pi-circle-btn"
        style={{
          background: open ? "var(--bg-surface-active)" : "var(--bg-surface)",
          color: open ? "var(--text-primary)" : "var(--text-secondary)",
          borderColor: open ? "var(--border-medium)" : "var(--border-subtle)",
        }}
        title={t("composer.openMenu")}
        aria-label={t("composer.openMenu")}
        aria-expanded={open}
      >
        <Plus
          size={15}
          strokeWidth={1.9}
          className="transition-transform duration-150"
          style={{ transform: open ? "rotate(45deg)" : "rotate(0deg)" }}
        />
      </button>

      {open && (
        <div
          className="absolute bottom-[calc(100%+10px)] left-0 z-50 w-[292px] rounded-xl overflow-hidden py-1.5"
          style={{
            background: "var(--bg-elevated)",
            boxShadow: "var(--shadow-popover)",
          }}
        >
          {/* Workspace Settings Section */}
          <div className="px-3 pt-1.5 pb-2">
            <div className="flex items-center justify-between mb-1.5">
              <span
                className="text-[10.5px] font-medium uppercase tracking-wider"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("plus.workspace")}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    setActiveModal({ type: "trust" });
                  }}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] border-none cursor-pointer transition-colors"
                  style={{
                    background: "var(--bg-surface)",
                    color: "var(--text-secondary)",
                  }}
                  title={t("plus.trustSettings")}
                >
                  <TrustIcon size={11} />
                  <span>{trustLabel}</span>
                </button>
                {cwd && (
                  <button
                    type="button"
                    onClick={() => {
                      void backend.revealInFinder(cwd);
                      setOpen(false);
                    }}
                    className="inline-flex items-center justify-center rounded p-1 border-none bg-transparent cursor-pointer"
                    style={{ color: "var(--text-tertiary)" }}
                    title={t("plus.revealInFinder")}
                  >
                    <ExternalLink size={11} />
                  </button>
                )}
              </div>
            </div>

            <div
              className="rounded-lg p-2"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div
                  className="min-w-0 flex items-center gap-2"
                  data-context-file={cwd || undefined}
                >
                  <Folder size={13.5} style={{ color: "var(--text-secondary)" }} className="shrink-0" />
                  <div className="min-w-0">
                    <div
                      className="truncate text-[12.5px] font-medium"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {cwd ? basename(cwd) : t("plus.notSelected")}
                    </div>
                    <div
                      className="truncate text-[10.5px] font-mono"
                      style={{ color: "var(--text-tertiary)" }}
                      title={cwd}
                    >
                      {shortenPath(cwd)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePickWorkspace()}
                  className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium border-none cursor-pointer transition-colors"
                  style={{
                    background: "var(--bg-surface-active)",
                    color: "var(--text-primary)",
                  }}
                >
                  {t("common.switch")}
                </button>
              </div>

              {(knownWorkspaces.length > 1 ||
                knownWorkspaces.some((w) => w !== cwd)) && (
                <div className="mt-1.5 pt-1.5" style={{ borderTop: "1px solid var(--border-subtle)" }}>
                  <button
                    type="button"
                    onClick={() => setShowWorkspaces((v) => !v)}
                    className="w-full flex items-center justify-between text-[11px] bg-transparent border-none p-0 cursor-pointer"
                    style={{ color: "var(--text-tertiary)" }}
                  >
                    <span>{t("plus.recentWorkspaces", { count: knownWorkspaces.length })}</span>
                    <span>{showWorkspaces ? t("common.collapse") : t("common.expand")}</span>
                  </button>
                  <Collapsible open={showWorkspaces}>
                    <BoundedScrollBox maxHeight={140} className="mt-1.5" scrollClassName="pr-2">
                      <div className="space-y-0.5">
                        {knownWorkspaces.map((w) => {
                          const active = w === cwd;
                          return (
                            <div
                              key={w}
                              data-context-file={w}
                              className="group/ws flex items-center justify-between gap-1 rounded px-1.5 py-1 text-[11.5px] transition-colors"
                              style={{
                                background: active ? "var(--bg-surface-active)" : "transparent",
                                color: active ? "var(--text-primary)" : "var(--text-secondary)",
                              }}
                              onMouseEnter={(e) => {
                                if (!active) {
                                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                                }
                              }}
                              onMouseLeave={(e) => {
                                if (!active) {
                                  e.currentTarget.style.background = "transparent";
                                }
                              }}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setOpen(false);
                                  if (!active) void switchWorkspace(w, false);
                                }}
                                className="flex-1 min-w-0 text-left border-none bg-transparent p-0 cursor-pointer truncate font-mono"
                                style={{ color: "inherit" }}
                                title={w}
                              >
                                {shortenPath(w)}
                              </button>
                              {active ? (
                                <Check size={11} className="shrink-0" />
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeKnownWorkspace(w);
                                  }}
                                  className="opacity-0 group-hover/ws:opacity-100 focus:opacity-100 inline-flex items-center justify-center p-0.5 rounded border-none bg-transparent cursor-pointer shrink-0 transition-opacity"
                                  style={{ color: "var(--text-tertiary)" }}
                                  onMouseEnter={(e) => {
                                    e.currentTarget.style.color = "var(--text-primary)";
                                    e.currentTarget.style.background = "var(--bg-surface-active)";
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.style.color = "var(--text-tertiary)";
                                    e.currentTarget.style.background = "transparent";
                                  }}
                                  title={t("plus.removeWorkspace")}
                                  aria-label={t("plus.removeWorkspace")}
                                >
                                  <X size={11} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </BoundedScrollBox>
                  </Collapsible>
                </div>
              )}
            </div>
          </div>

          <div className="my-1" style={{ borderTop: "1px solid var(--border-subtle)" }} />

          {/* Composer Insert Actions */}
          <MenuRow
            icon={<ImageIcon size={13.5} />}
            label={t("plus.attachImage")}
            hint={t("plus.attachImageHint")}
            onClick={() => {
              setOpen(false);
              onAttachImage();
            }}
          />
          <MenuRow
            icon={<Paperclip size={13.5} />}
            label={t("plus.attachFile")}
            hint={t("plus.attachFileHint")}
            onClick={() => {
              setOpen(false);
              onAttachFile();
            }}
          />
          <MenuRow
            icon={<AtSign size={13.5} />}
            label={t("plus.mentionFile")}
            hint="@"
            onClick={() => {
              setOpen(false);
              onTriggerFileMention();
            }}
          />
          <MenuRow
            icon={<Slash size={13.5} />}
            label={t("plus.slashCommands")}
            hint="/"
            onClick={() => {
              setOpen(false);
              onTriggerSlash();
            }}
          />
          <MenuRow
            icon={<Terminal size={13.5} />}
            label={t("plus.runShellIncluded")}
            hint="!"
            onClick={() => {
              setOpen(false);
              onInsertShellPrefix(false);
            }}
          />
          <MenuRow
            icon={<Terminal size={13.5} />}
            label={t("plus.runShellExcluded")}
            hint="!!"
            onClick={() => {
              setOpen(false);
              onInsertShellPrefix(true);
            }}
          />

          <div className="my-1" style={{ borderTop: "1px solid var(--border-subtle)" }} />

          {/* Session Runtime Controls (Pi RPC direct) */}
          <MenuRow
            icon={<KeyRound size={13.5} />}
            label={t("plus.manageProviders")}
            onClick={() => {
              setOpen(false);
              setActiveModal({ type: "auth", mode: "overview" });
            }}
          />
          <MenuRow
            icon={<Layers size={13.5} />}
            label={t("plus.compactNow")}
            onClick={() => {
              setOpen(false);
              void runCompaction();
            }}
          />
          <MenuRow
            icon={<FolderOpen size={13.5} />}
            label={t("plus.autoCompact")}
            hint={autoCompact ? t("common.enabled") : t("common.disabled")}
            onClick={() => void setAutoCompaction(!autoCompact)}
          />
          <MenuRow
            icon={<span className="text-[11px] font-mono w-[13.5px] text-center">S</span>}
            label={t("plus.steeringMode")}
            hint={steeringMode === "all" ? t("plus.queueAllShort") : t("plus.queueOneShort")}
            onClick={() =>
              void setSteeringMode(steeringMode === "all" ? "one-at-a-time" : "all")
            }
          />
          <MenuRow
            icon={<span className="text-[11px] font-mono w-[13.5px] text-center">F</span>}
            label={t("plus.followUpMode")}
            hint={followUpMode === "all" ? t("plus.queueAllShort") : t("plus.queueOneShort")}
            onClick={() =>
              void setFollowUpMode(followUpMode === "all" ? "one-at-a-time" : "all")
            }
          />
        </div>
      )}
    </div>
  );
};

const MenuRow: React.FC<{
  icon: React.ReactNode;
  label: string;
  hint?: string;
  onClick: () => void;
}> = ({ icon, label, hint, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left border-none bg-transparent cursor-pointer transition-colors"
    style={{ color: "var(--text-primary)" }}
    onMouseEnter={(e) => {
      e.currentTarget.style.background = "var(--bg-surface-hover)";
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = "transparent";
    }}
  >
    <span className="flex items-center gap-2.5 text-[12.5px] min-w-0">
      <span style={{ color: "var(--text-secondary)" }} className="shrink-0 flex items-center">
        {icon}
      </span>
      <span className="truncate">{label}</span>
    </span>
    {hint && (
      <span
        className="text-[11px] font-mono shrink-0"
        style={{ color: "var(--text-tertiary)" }}
      >
        {hint}
      </span>
    )}
  </button>
);
