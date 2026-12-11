import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, File, Folder, Square, X } from "lucide-react";
import { usePiStore, type ComposerAttachment } from "../store/usePiStore";
import { BUILTIN_SLASH_COMMANDS } from "../protocol/pi-cli-commands";
import { extractUserPlainText, type UserMessage } from "../protocol/pi-rpc";
import { backend, type WorkspaceFileEntry } from "../lib/tauri";
import { matchesPiAction } from "../lib/keybindings";
import { useImeCompositionGuard } from "../lib/ime";
import { ModelThinkingControl } from "./ModelThinkingControl";
import { PlusMenu } from "./PlusMenu";
import { useI18n } from "../i18n";
import { Slot, useExtensionHostStore } from "../sdk";

const LINE_HEIGHT_PX = 22;
const MAX_LINES = 8;
const MAX_TEXTAREA_HEIGHT_PX = LINE_HEIGHT_PX * MAX_LINES;

interface SlashCandidate {
  name: string;
  description: string;
  badge: string;
  argumentHint?: string;
}

/**
 * Stemless upward arrow icon — Requirement 8 ("发送按钮设计为圆形，icon应为无竖线的向上箭头")
 */
const UpChevronIcon: React.FC = () => (
  <svg
    width="15"
    height="15"
    viewBox="0 0 16 16"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M3.5 10.25L8 5.5L12.5 10.25"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const Composer: React.FC = () => {
  const { t } = useI18n();
  const composerText = usePiStore((s) => s.composerText);
  const setComposerText = usePiStore((s) => s.setComposerText);
  const attachments = usePiStore((s) => s.composerAttachments);
  const addAttachments = usePiStore((s) => s.addComposerAttachments);
  const removeAttachment = usePiStore((s) => s.removeComposerAttachment);
  const submitInput = usePiStore((s) => s.submitInput);
  const abortActive = usePiStore((s) => s.abortActive);
  const dequeueToEditor = usePiStore((s) => s.dequeueToEditor);
  const sessionState = usePiStore((s) => s.sessionState);
  const dynamicCommands = usePiStore((s) => s.dynamicCommands);
  const steeringQueue = usePiStore((s) => s.steeringQueue);
  const followUpQueue = usePiStore((s) => s.followUpQueue);
  const liveBash = usePiStore((s) => s.liveBash);
  const extensionWidgets = usePiStore((s) => s.extensionWidgets);
  const promptHistory = usePiStore((s) => s.promptHistory);
  const messages = usePiStore((s) => s.messages);
  const cwd = usePiStore((s) => s.cwd);
  const uiZoom = usePiStore((s) => s.uiZoom);
  const keybindings = usePiStore((s) => s.keybindings);
  const pushToast = usePiStore((s) => s.pushToast);
  const sdkSafeMode = useExtensionHostStore((s) => s.safeMode);
  const sdkCommands = useExtensionHostStore((s) => s.commands);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const ime = useImeCompositionGuard();
  const [overflowsMaxLines, setOverflowsMaxLines] = useState(false);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [draftBeforeHistory, setDraftBeforeHistory] = useState<string>("");

  // Merge prompts sent during this launch with past user messages in the active session
  // (newest first, deduplicated) so ArrowUp history recall works immediately on reopened sessions too.
  const effectiveHistory = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const pushUnique = (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      out.push(trimmed);
    };
    for (const h of promptHistory) {
      pushUnique(h);
    }
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "user") {
        pushUnique(extractUserPlainText(m as UserMessage));
      }
    }
    return out;
  }, [promptHistory, messages]);

  useEffect(() => {
    setHistoryIdx(-1);
    setDraftBeforeHistory("");
  }, [sessionState?.sessionId]);

  // Allow global shortcuts & FileDropOverlay to focus the composer at a specific cursor offset
  useEffect(() => {
    const onFocusComposer = (e: Event) => {
      const detail = (e as CustomEvent<{ cursor?: number }>).detail;
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const pos =
          typeof detail?.cursor === "number"
            ? Math.max(0, Math.min(el.value.length, detail.cursor))
            : el.value.length;
        el.setSelectionRange(pos, pos);
      });
    };
    window.addEventListener("pi-desktop:focus-composer", onFocusComposer);
    return () =>
      window.removeEventListener("pi-desktop:focus-composer", onFocusComposer);
  }, []);

  // Autocomplete state for `/` commands and `@file` mentions
  const [slashIndex, setSlashIndex] = useState(0);
  const [fileResults, setFileResults] = useState<WorkspaceFileEntry[]>([]);
  const [fileIndex, setFileIndex] = useState(0);
  const [mentionQuery, setMentionQuery] = useState<{ start: number; end: number; query: string } | null>(null);

  const isStreaming = Boolean(sessionState?.isStreaming);
  const isBusy = isStreaming || Boolean(liveBash?.running);
  const canSend = composerText.trim().length > 0 || attachments.length > 0;

  const isShellMode = composerText.startsWith("!");
  const isExcludedShell = composerText.startsWith("!!");

  // Auto-size textarea strictly from 1 line to 8 lines; show vertical scroll beyond 8 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = `${LINE_HEIGHT_PX}px`;
    const scrollH = el.scrollHeight;
    if (scrollH > MAX_TEXTAREA_HEIGHT_PX + 1) {
      el.style.height = `${MAX_TEXTAREA_HEIGHT_PX}px`;
      setOverflowsMaxLines(true);
    } else {
      el.style.height = `${Math.max(LINE_HEIGHT_PX, scrollH)}px`;
      setOverflowsMaxLines(false);
    }
  }, [composerText, uiZoom]);

  // Slash command candidates when text starts with `/` and has no newline
  const slashCandidates: SlashCandidate[] = useMemo(() => {
    if (!composerText.startsWith("/") || composerText.includes("\n") || composerText.includes(" ")) {
      return [];
    }
    const q = composerText.slice(1).toLowerCase();
    const dynamicBadge = (source: string) => {
      if (source === "extension") return t("cmd.cat.extension");
      if (source === "prompt") return t("cmd.cat.prompt");
      if (source === "skill") return t("cmd.cat.skill");
      return source;
    };
    const all: SlashCandidate[] = [
      ...BUILTIN_SLASH_COMMANDS.map((c) => ({
        name: c.name,
        description: t(c.descriptionKey),
        badge: t(`cmd.cat.${c.category}` as const),
        argumentHint: c.argumentHint,
      })),
      ...dynamicCommands.map((c) => ({
        name: c.name,
        description: c.description || "",
        badge: dynamicBadge(c.source),
      })),
      ...(sdkSafeMode
        ? []
        : sdkCommands.map((c) => ({
            name: c.name,
            description: c.description || "",
            badge: t("cmd.cat.sdk"),
            argumentHint: c.argumentHint,
          }))),
    ];

    const filtered = all.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
    );
    // Prioritize prefix matches
    filtered.sort((a, b) => {
      const ap = a.name.toLowerCase().startsWith(q) ? 0 : 1;
      const bp = b.name.toLowerCase().startsWith(q) ? 0 : 1;
      return ap - bp || a.name.localeCompare(b.name);
    });
    return filtered.slice(0, 12);
  }, [composerText, dynamicCommands, sdkSafeMode, sdkCommands, t]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashCandidates.length, composerText]);

  // Detect `@query` at cursor position for workspace file autocomplete
  const detectFileMention = useCallback((value: string, cursor: number) => {
    const before = value.slice(0, cursor);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (!match) {
      setMentionQuery(null);
      setFileResults([]);
      return;
    }
    const query = match[1] ?? "";
    const start = cursor - query.length - 1;
    setMentionQuery({ start, end: cursor, query });
  }, []);

  useEffect(() => {
    if (!mentionQuery || !cwd) {
      setFileResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      backend
        .searchWorkspaceFiles(cwd, mentionQuery.query, 15)
        .then((items) => {
          if (!cancelled) {
            setFileResults(items);
            setFileIndex(0);
          }
        })
        .catch(() => {});
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mentionQuery, cwd]);

  const applySlashCandidate = (
    item: SlashCandidate,
    mode: "default" | "followUp" = "default"
  ) => {
    const needsArg = Boolean(item.argumentHint);
    const next = needsArg ? `/${item.name} ` : `/${item.name}`;
    setComposerText(next);
    if (!needsArg) {
      void submitInput(next, mode);
    } else {
      textareaRef.current?.focus();
    }
  };

  const applyFileCandidate = (entry: WorkspaceFileEntry) => {
    if (!mentionQuery) return;
    const insertion = entry.isDir ? `@${entry.path}/` : `@${entry.path} `;
    const next =
      composerText.slice(0, mentionQuery.start) +
      insertion +
      composerText.slice(mentionQuery.end);
    setComposerText(next);
    setMentionQuery(null);
    setFileResults([]);
    requestAnimationFrame(() => {
      const pos = mentionQuery.start + insertion.length;
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(pos, pos);
    });
  };

  const handleAttachImages = async () => {
    try {
      const files = await backend.pickImageFiles();
      if (files.length === 0) return;
      const loaded: ComposerAttachment[] = [];
      for (const fp of files) {
        const res = await backend.readImageFile(fp);
        loaded.push({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: res.name,
          mimeType: res.mimeType,
          data: res.data,
        });
      }
      addAttachments(loaded);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const readBrowserImageFiles = (files: FileList | File[]) => {
    const arr = Array.from(files).filter((f) => f.type.startsWith("image/"));
    for (const file of arr) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const comma = result.indexOf(",");
        if (comma === -1) return;
        addAttachments([
          {
            id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name || "pasted-image.png",
            mimeType: file.type || "image/png",
            data: result.slice(comma + 1),
          },
        ]);
      };
      reader.readAsDataURL(file);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      const hasImage = Array.from(items).some((f) => f.type.startsWith("image/"));
      if (hasImage) {
        e.preventDefault();
        readBrowserImageFiles(items);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Never hijack Enter/Escape/Arrow keys while an IME (e.g. Chinese Pinyin) is composing
    // or right after macOS WKWebView dispatches compositionend before the confirming Enter.
    if (ime.isImeEvent(e)) {
      return;
    }

    const isFollowUpKey = matchesPiAction(e, "app.message.followUp", keybindings);

    // 1. File mention autocomplete navigation
    if (mentionQuery && fileResults.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setFileIndex((i) => (i + 1) % fileResults.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setFileIndex((i) => (i - 1 + fileResults.length) % fileResults.length);
        return;
      }
      if (
        e.key === "Tab" ||
        (e.key === "Enter" && !e.shiftKey && !e.altKey) ||
        isFollowUpKey
      ) {
        e.preventDefault();
        const chosen = fileResults[fileIndex];
        if (chosen) applyFileCandidate(chosen);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionQuery(null);
        setFileResults([]);
        return;
      }
    }

    // 2. Slash command autocomplete navigation
    if (slashCandidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashIndex((i) => (i + 1) % slashCandidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashIndex((i) => (i - 1 + slashCandidates.length) % slashCandidates.length);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const chosen = slashCandidates[slashIndex];
        if (chosen) {
          setComposerText(`/${chosen.name}${chosen.argumentHint ? " " : ""}`);
        }
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey && !e.altKey) || isFollowUpKey) {
        // If user typed exact command or picks highlighted command
        const exact = slashCandidates.find((c) => `/${c.name}` === composerText.trim());
        if (!exact && slashCandidates[slashIndex]) {
          e.preventDefault();
          applySlashCandidate(
            slashCandidates[slashIndex],
            isFollowUpKey ? "followUp" : "default"
          );
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setComposerText("");
        return;
      }
    }

    // 3. Dequeue pending steering/followUp messages to editor (`app.message.dequeue`, default Alt+Up)
    if (matchesPiAction(e, "app.message.dequeue", keybindings)) {
      if (steeringQueue.length > 0 || followUpQueue.length > 0) {
        e.preventDefault();
        void dequeueToEditor();
      }
      return;
    }

    // 4. Prompt history browsing: dedicated actions (`tui.editor.historyPrevious`/`Next`) OR ArrowUp/Down at boundary
    const triggerHistoryPrev = matchesPiAction(e, "tui.editor.historyPrevious", keybindings);
    const triggerHistoryNext =
      !triggerHistoryPrev && matchesPiAction(e, "tui.editor.historyNext", keybindings);

    if (
      triggerHistoryPrev ||
      (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey)
    ) {
      const el = textareaRef.current;
      const selStart = el?.selectionStart ?? 0;
      const selEnd = el?.selectionEnd ?? 0;
      const onFirstLine =
        triggerHistoryPrev ||
        (selStart === selEnd && !composerText.slice(0, selStart).includes("\n"));
      if (el && onFirstLine && effectiveHistory.length > 0) {
        e.preventDefault();
        if (historyIdx === -1) setDraftBeforeHistory(composerText);
        const nextIdx = Math.min(historyIdx + 1, effectiveHistory.length - 1);
        const nextText = effectiveHistory[nextIdx] ?? "";
        setHistoryIdx(nextIdx);
        setComposerText(nextText);
        requestAnimationFrame(() => {
          const nl = nextText.indexOf("\n");
          const pos = nl === -1 ? nextText.length : nl;
          textareaRef.current?.setSelectionRange(pos, pos);
        });
        return;
      }
    }
    if (
      triggerHistoryNext ||
      (e.key === "ArrowDown" && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey)
    ) {
      const el = textareaRef.current;
      const selStart = el?.selectionStart ?? composerText.length;
      const selEnd = el?.selectionEnd ?? composerText.length;
      const onLastLine =
        triggerHistoryNext ||
        (selStart === selEnd && !composerText.slice(selEnd).includes("\n"));
      if (historyIdx >= 0 && el && onLastLine) {
        e.preventDefault();
        const nextIdx = historyIdx - 1;
        const nextText =
          nextIdx === -1 ? draftBeforeHistory : effectiveHistory[nextIdx] ?? "";
        setHistoryIdx(nextIdx);
        setComposerText(nextText);
        requestAnimationFrame(() => {
          const pos = nextText.length;
          textareaRef.current?.setSelectionRange(pos, pos);
        });
        return;
      }
    }

    // 5. Queue followUp while streaming (`app.message.followUp`, default Alt+Enter)
    if (matchesPiAction(e, "app.message.followUp", keybindings)) {
      e.preventDefault();
      if (canSend) {
        setHistoryIdx(-1);
        void submitInput(undefined, isStreaming ? "followUp" : "default");
      }
      return;
    }

    // 6. Insert newline (`tui.input.newLine`, default Shift+Enter / Ctrl+J)
    if (matchesPiAction(e, "tui.input.newLine", keybindings)) {
      if (e.key !== "Enter") {
        e.preventDefault();
        const el = textareaRef.current;
        if (el) {
          const start = el.selectionStart ?? composerText.length;
          const end = el.selectionEnd ?? composerText.length;
          const next = `${composerText.slice(0, start)}\n${composerText.slice(end)}`;
          setComposerText(next);
          requestAnimationFrame(() => {
            el.setSelectionRange(start + 1, start + 1);
          });
        }
      }
      return;
    }

    // 7. Submit prompt (`tui.input.submit`, default Enter)
    if (matchesPiAction(e, "tui.input.submit", keybindings)) {
      e.preventDefault();
      if (canSend) {
        setHistoryIdx(-1);
        void submitInput(undefined, "default");
      }
    }
  };

  const aboveWidgets = Object.values(extensionWidgets).filter(
    (w) => w.placement === "aboveEditor"
  );
  const belowWidgets = Object.values(extensionWidgets).filter(
    (w) => w.placement === "belowEditor"
  );
  const composerSlotProps = { isStreaming, isBusy, composerText };

  return (
    <div
      data-pi-region="composer"
      className="w-full max-w-[780px] mx-auto px-5 pb-4 pt-2"
    >
      <Slot name="composer.above" props={composerSlotProps} />
      {/* Extension widgets placed above editor (Pi RPC Extension UI parity) */}
      {aboveWidgets.length > 0 && (
        <div className="mb-2 space-y-1.5">
          {aboveWidgets.map((w) => (
            <div
              key={w.key}
              className="rounded-lg px-3 py-2 text-[12px] font-mono whitespace-pre-wrap"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              {w.lines.join("\n")}
            </div>
          ))}
        </div>
      )}

      {/* Pending steering / follow-up queue strip */}
      {(steeringQueue.length > 0 || followUpQueue.length > 0) && (
        <div
          className="mb-2 rounded-lg px-3 py-2 flex items-center justify-between gap-3 text-[12px]"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="min-w-0 space-y-1">
            {steeringQueue.map((msg, i) => (
              <div key={`steer-${i}`} className="flex items-center gap-2 truncate">
                <span
                  className="text-[10.5px] font-medium px-1.5 py-0.5 rounded shrink-0"
                  style={{ background: "var(--bg-surface-active)", color: "var(--energy-mid)" }}
                >
                  {t("composer.queueSteer")}
                </span>
                <span className="truncate" style={{ color: "var(--text-secondary)" }}>
                  {msg}
                </span>
              </div>
            ))}
            {followUpQueue.map((msg, i) => (
              <div key={`fu-${i}`} className="flex items-center gap-2 truncate">
                <span
                  className="text-[10.5px] font-medium px-1.5 py-0.5 rounded shrink-0"
                  style={{ background: "var(--bg-surface-active)", color: "var(--status-info)" }}
                >
                  {t("composer.queueFollowUp")}
                </span>
                <span className="truncate" style={{ color: "var(--text-secondary)" }}>
                  {msg}
                </span>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void dequeueToEditor()}
            className="shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] border-none cursor-pointer"
            style={{
              background: "var(--bg-surface-hover)",
              color: "var(--text-secondary)",
            }}
            title={t("composer.editQueueTip")}
          >
            <CornerDownLeft size={11} />
            <span>{t("composer.editQueue")}</span>
          </button>
        </div>
      )}

      {/* Main Composer Card — calm hairline border, ZERO focus border jump */}
      <div
        data-pi-part="composer-card"
        className="pi-part-composer-card relative rounded-2xl transition-colors"
        style={
          isShellMode
            ? { border: "1px solid rgba(217, 165, 87, 0.32)" }
            : undefined
        }
      >
        {/* Slash Command Autocomplete Popup */}
        {slashCandidates.length > 0 && (
          <div
            className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-40 rounded-xl overflow-hidden py-1"
            style={{
              background: "var(--bg-elevated)",
              boxShadow: "var(--shadow-popover)",
            }}
          >
            <div className="max-h-[260px] overflow-y-auto">
              {slashCandidates.map((item, idx) => {
                const active = idx === slashIndex;
                return (
                  <button
                    key={`${item.badge}-${item.name}`}
                    type="button"
                    onMouseEnter={() => setSlashIndex(idx)}
                    onClick={() => applySlashCandidate(item)}
                    className="w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left border-none cursor-pointer"
                    style={{
                      background: active ? "var(--bg-surface-active)" : "transparent",
                    }}
                  >
                    <div className="min-w-0 flex items-baseline gap-2">
                      <span
                        className="font-mono text-[12.5px] font-medium shrink-0"
                        style={{ color: "var(--text-primary)" }}
                      >
                        /{item.name}
                      </span>
                      {item.argumentHint && (
                        <span
                          className="font-mono text-[11px] shrink-0"
                          style={{ color: "var(--text-tertiary)" }}
                        >
                          {item.argumentHint}
                        </span>
                      )}
                      <span
                        className="truncate text-[12px]"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        {item.description}
                      </span>
                    </div>
                    <span
                      className="text-[10.5px] shrink-0"
                      style={{ color: "var(--text-tertiary)" }}
                    >
                      {item.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* @file Autocomplete Popup */}
        {mentionQuery && fileResults.length > 0 && (
          <div
            className="absolute bottom-[calc(100%+8px)] left-0 right-0 z-40 rounded-xl overflow-hidden py-1"
            style={{
              background: "var(--bg-elevated)",
              boxShadow: "var(--shadow-popover)",
            }}
          >
            <div className="max-h-[240px] overflow-y-auto">
              {fileResults.map((entry, idx) => {
                const active = idx === fileIndex;
                return (
                  <button
                    key={entry.path}
                    type="button"
                    data-context-file={entry.path}
                    onMouseEnter={() => setFileIndex(idx)}
                    onClick={() => applyFileCandidate(entry)}
                    className="w-full flex items-center gap-2.5 px-3.5 py-1.5 text-left border-none cursor-pointer"
                    style={{
                      background: active ? "var(--bg-surface-active)" : "transparent",
                    }}
                  >
                    {entry.isDir ? (
                      <Folder size={13} style={{ color: "var(--text-tertiary)" }} className="shrink-0" />
                    ) : (
                      <File size={13} style={{ color: "var(--text-tertiary)" }} className="shrink-0" />
                    )}
                    <span
                      className="truncate font-mono text-[12px]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {entry.path}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Image Attachment Thumbnails */}
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3.5 pt-3 pb-1">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="group relative flex items-center gap-2 rounded-lg p-1 pr-2"
                style={{
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <img
                  src={`data:${att.mimeType};base64,${att.data}`}
                  alt={att.name}
                  className="h-9 w-9 rounded object-cover"
                />
                <span
                  className="max-w-[120px] truncate text-[11.5px]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {att.name}
                </span>
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  className="ml-0.5 rounded-full p-0.5 border-none bg-transparent cursor-pointer"
                  style={{ color: "var(--text-tertiary)" }}
                  aria-label={`${t("common.remove")} ${att.name}`}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Subtle shell mode badge when typing ! or !! */}
        {isShellMode && (
          <div className="px-4 pt-2.5 -mb-1 flex items-center gap-1.5">
            <span
              className="text-[10.5px] font-mono px-1.5 py-0.5 rounded"
              style={{
                background: "rgba(217, 165, 87, 0.14)",
                color: "var(--energy-mid)",
              }}
            >
              {isExcludedShell ? t("composer.shellExcluded") : t("composer.shellIncluded")}
            </span>
          </div>
        )}

        {/* Textarea Area — no focus border, guaranteed 1-line truncated placeholder with zero horizontal scroll */}
        <div className="px-4 pt-3.5 pb-2">
          <div className="relative min-w-0">
            {!composerText && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 truncate select-none text-[14px]"
                style={{
                  lineHeight: "var(--composer-line-height)",
                  color: "var(--text-tertiary)",
                }}
              >
                {isStreaming
                  ? t("composer.placeholderStreaming")
                  : t("composer.placeholderIdle")}
              </div>
            )}
            <textarea
              ref={textareaRef}
              rows={1}
              value={composerText}
              onChange={(e) => {
                const v = e.target.value;
                setComposerText(v);
                setHistoryIdx(-1);
                detectFileMention(v, e.target.selectionStart ?? v.length);
              }}
              onClick={(e) => {
                const el = e.currentTarget;
                detectFileMention(el.value, el.selectionStart ?? el.value.length);
              }}
              onKeyUp={(e) => {
                const el = e.currentTarget;
                detectFileMention(el.value, el.selectionStart ?? el.value.length);
              }}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              aria-label={
                isStreaming
                  ? t("composer.placeholderStreaming")
                  : t("composer.placeholderIdle")
              }
              className="pi-composer-textarea"
              style={{
                overflowY: overflowsMaxLines ? "auto" : "hidden",
                overflowX: "hidden",
              }}
              spellCheck={false}
            />
          </div>
        </div>

        {/* Composer Bottom Bar */}
        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-0.5 min-w-0">
          <div className="flex items-center gap-1.5">
            <PlusMenu
              onAttachImage={() => void handleAttachImages()}
              onTriggerFileMention={() => {
                const prefix = composerText && !composerText.endsWith(" ") ? `${composerText} @` : `${composerText}@`;
                setComposerText(prefix);
                requestAnimationFrame(() => {
                  textareaRef.current?.focus();
                  detectFileMention(prefix, prefix.length);
                });
              }}
              onTriggerSlash={() => {
                setComposerText("/");
                requestAnimationFrame(() => textareaRef.current?.focus());
              }}
              onInsertShellPrefix={(exclude) => {
                const pfx = exclude ? "!! " : "! ";
                setComposerText(pfx);
                requestAnimationFrame(() => textareaRef.current?.focus());
              }}
            />
            <Slot name="composer.toolbarLeft" props={composerSlotProps} />
          </div>

          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <Slot name="composer.toolbarRight" props={composerSlotProps} />
            <ModelThinkingControl />

            {/* When busy AND user typed text, show subtle stop button alongside circular send (steer) */}
            {isBusy && canSend && (
              <button
                type="button"
                onClick={() => void abortActive()}
                className="pi-circle-btn"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-secondary)",
                  borderColor: "var(--border-subtle)",
                }}
                title={t("composer.abort")}
                aria-label={t("composer.abort")}
              >
                <Square size={11} fill="currentColor" strokeWidth={0} />
              </button>
            )}

            {/* Primary Circular Action Button (32x32 — exact same size as `+`) */}
            {isBusy && !canSend ? (
              <button
                type="button"
                onClick={() => void abortActive()}
                className="pi-circle-btn"
                style={{
                  background: "var(--accent-solid)",
                  color: "var(--accent-solid-fg)",
                }}
                title={t("composer.abort")}
                aria-label={t("composer.abort")}
              >
                <Square size={11} fill="currentColor" strokeWidth={0} />
              </button>
            ) : (
              <button
                type="button"
                disabled={!canSend}
                onClick={() => {
                  setHistoryIdx(-1);
                  void submitInput(undefined, "default");
                }}
                className="pi-circle-btn"
                style={{
                  background: canSend ? "var(--accent-solid)" : "var(--bg-surface)",
                  color: canSend ? "var(--accent-solid-fg)" : "var(--text-tertiary)",
                  borderColor: canSend ? "transparent" : "var(--border-subtle)",
                }}
                title={isStreaming ? t("composer.steerTip") : t("composer.send")}
                aria-label={t("composer.send")}
              >
                <UpChevronIcon />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Extension widgets placed below editor */}
      <Slot name="composer.below" props={composerSlotProps} />
      {belowWidgets.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {belowWidgets.map((w) => (
            <div
              key={w.key}
              className="rounded-lg px-3 py-2 text-[12px] font-mono whitespace-pre-wrap"
              style={{
                background: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              {w.lines.join("\n")}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
