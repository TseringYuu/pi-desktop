import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, CornerDownRight, File, Folder, ListPlus } from "lucide-react";
import { isMacPlatform } from "../lib/platform";
import { usePiStore, type ComposerAttachment } from "../store/usePiStore";
import { BUILTIN_SLASH_COMMANDS } from "../protocol/pi-cli-commands";
import { extractUserPlainText, type UserMessage } from "../protocol/pi-rpc";
import { backend, type WorkspaceFileEntry } from "../lib/tauri";
import { matchesPiAction } from "../lib/keybindings";
import { useImeCompositionGuard } from "../lib/ime";
import { formatPiFileMention } from "../lib/file-drop";
import {
  buildComposerFileAttachment,
  findAtomicFileMentionDeletion,
  findFileMentionsInText,
  removeMentionRange,
} from "../lib/file-mentions";
import { handleDroppedFilePaths } from "./FileDropOverlay";
import { ModelThinkingControl } from "./ModelThinkingControl";
import { PlusMenu } from "./PlusMenu";
import {
  FileAttachmentBlock,
  ImageAttachmentBlock,
} from "./ui/AttachmentBlocks";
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

/**
 * Precision-proportioned rounded squircle stop icon matched in optical weight
 * to UpChevronIcon inside the 32x32 circular composer action button.
 */
const StopIcon: React.FC<{ size?: number }> = ({ size = 14 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 14 14"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <rect x="2" y="2" width="10" height="10" rx="2.6" fill="currentColor" />
  </svg>
);

export const Composer: React.FC = () => {
  const { t } = useI18n();
  const composerText = usePiStore((s) => s.composerText);
  const setComposerText = usePiStore((s) => s.setComposerText);
  const attachments = usePiStore((s) => s.composerAttachments);
  const addAttachments = usePiStore((s) => s.addComposerAttachments);
  const removeAttachment = usePiStore((s) => s.removeComposerAttachment);
  const composerFiles = usePiStore((s) => s.composerFiles);
  const addComposerFiles = usePiStore((s) => s.addComposerFiles);
  const removeComposerFile = usePiStore((s) => s.removeComposerFile);
  const removeLastComposerBlock = usePiStore((s) => s.removeLastComposerBlock);
  const undoComposer = usePiStore((s) => s.undoComposer);
  const redoComposer = usePiStore((s) => s.redoComposer);
  const submitInput = usePiStore((s) => s.submitInput);
  const abortActive = usePiStore((s) => s.abortActive);
  const dequeueToEditor = usePiStore((s) => s.dequeueToEditor);
  const sessionState = usePiStore((s) => s.sessionState);
  const isLoadingSession = usePiStore((s) => Boolean(s.loadingSession));
  const streamingAssistant = usePiStore((s) => s.streamingAssistant);
  const activeTools = usePiStore((s) => s.activeTools);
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
  const prevCursorRef = useRef<number>(0);
  const lastEditKindRef = useRef<"insert" | "delete" | "other">("other");
  const nextEditNoCoalesceRef = useRef<boolean>(false);
  const ime = useImeCompositionGuard();
  const [overflowsMaxLines, setOverflowsMaxLines] = useState(false);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [draftBeforeHistory, setDraftBeforeHistory] = useState<string>("");
  const [busyMenuOpen, setBusyMenuOpen] = useState(false);
  const busyMenuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearBusyMenuTimer = useCallback(() => {
    if (busyMenuCloseTimerRef.current !== null) {
      clearTimeout(busyMenuCloseTimerRef.current);
      busyMenuCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearBusyMenuTimer(), [clearBusyMenuTimer]);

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

  useEffect(() => {
    setHistoryIdx(-1);
    setDraftBeforeHistory("");
    setMentionQuery(null);
    setFileResults([]);
  }, [sessionState?.sessionId, cwd]);

  const restoreCursor = useCallback((cursor: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const clamped = Math.max(0, Math.min(el.value.length, cursor));
      el.setSelectionRange(clamped, clamped);
      prevCursorRef.current = clamped;
    });
  }, []);

  const performUndo = useCallback(() => {
    const curPos = textareaRef.current?.selectionStart ?? composerText.length;
    const restoredCursor = undoComposer(curPos);
    if (restoredCursor !== null) {
      setHistoryIdx(-1);
      setMentionQuery(null);
      setFileResults([]);
      lastEditKindRef.current = "other";
      restoreCursor(restoredCursor);
    }
  }, [composerText.length, undoComposer, restoreCursor]);

  const performRedo = useCallback(() => {
    const curPos = textareaRef.current?.selectionStart ?? composerText.length;
    const restoredCursor = redoComposer(curPos);
    if (restoredCursor !== null) {
      setHistoryIdx(-1);
      setMentionQuery(null);
      setFileResults([]);
      lastEditKindRef.current = "other";
      restoreCursor(restoredCursor);
    }
  }, [composerText.length, redoComposer, restoreCursor]);

  // Listen for macOS native Edit -> Undo / Redo menu events forwarded from App.tsx
  useEffect(() => {
    const onUndoEvent = () => performUndo();
    const onRedoEvent = () => performRedo();
    window.addEventListener("pi-desktop:composer-undo", onUndoEvent);
    window.addEventListener("pi-desktop:composer-redo", onRedoEvent);
    return () => {
      window.removeEventListener("pi-desktop:composer-undo", onUndoEvent);
      window.removeEventListener("pi-desktop:composer-redo", onRedoEvent);
    };
  }, [performUndo, performRedo]);

  const isStreaming = Boolean(sessionState?.isStreaming || streamingAssistant);
  const isBusy =
    isStreaming ||
    Boolean(liveBash?.running) ||
    Object.keys(activeTools ?? {}).length > 0;
  const canSend =
    !isLoadingSession &&
    (composerText.trim().length > 0 ||
      attachments.length > 0 ||
      composerFiles.length > 0);
  const showBusyActionMenu = isBusy && canSend;
  const isBusyMenuVisible = showBusyActionMenu && busyMenuOpen;

  const openBusyMenu = () => {
    if (!showBusyActionMenu) return;
    clearBusyMenuTimer();
    setBusyMenuOpen(true);
  };

  const closeBusyMenuNow = () => {
    clearBusyMenuTimer();
    setBusyMenuOpen(false);
  };

  const scheduleCloseBusyMenu = () => {
    clearBusyMenuTimer();
    busyMenuCloseTimerRef.current = setTimeout(() => {
      busyMenuCloseTimerRef.current = null;
      setBusyMenuOpen(false);
    }, 140);
  };

  const inlineMentions = useMemo(
    () => findFileMentionsInText(composerText, { skipCode: true }),
    [composerText]
  );
  const hasAttachmentBlocks =
    attachments.length > 0 ||
    composerFiles.length > 0 ||
    inlineMentions.length > 0;

  const isShellMode = composerText.startsWith("!") && composerFiles.length === 0;
  const isExcludedShell = composerText.startsWith("!!") && composerFiles.length === 0;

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
    const before = composerText.slice(0, mentionQuery.start);
    const after = composerText.slice(mentionQuery.end);
    setMentionQuery(null);
    setFileResults([]);
    lastEditKindRef.current = "other";

    // When picking a file at an empty composer, attach it directly as a clean File Block
    if (!before.trim() && !after.trim()) {
      setComposerText("", { recordHistory: false });
      addComposerFiles([
        buildComposerFileAttachment(entry.path, {
          cwd: cwd || null,
          isDir: entry.isDir,
        }),
      ]);
      restoreCursor(0);
      return;
    }

    // Mid-sentence `@` mention: keep inline order and properly quote paths with spaces
    const formatted = formatPiFileMention(entry.path, { isDir: entry.isDir });
    const insertion = `${formatted} `;
    const next = before + insertion + after;
    setComposerText(next, {
      coalesce: false,
      prevCursor: mentionQuery.start,
    });
    restoreCursor(mentionQuery.start + insertion.length);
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
          path: fp,
        });
      }
      addAttachments(loaded);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), "error");
    }
  };

  const handleAttachFiles = async () => {
    try {
      const files = await backend.pickFiles();
      if (files.length === 0) return;
      await handleDroppedFilePaths(files);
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
        return;
      }
    }
    // Text paste should always create a distinct undo checkpoint
    nextEditNoCoalesceRef.current = true;
    prevCursorRef.current = e.currentTarget.selectionStart ?? composerText.length;
  };

  const handleBeforeInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const native = e.nativeEvent as InputEvent | undefined;
    const inputType = native?.inputType;
    if (inputType === "historyUndo") {
      e.preventDefault();
      performUndo();
      return;
    }
    if (inputType === "historyRedo") {
      e.preventDefault();
      performRedo();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Never hijack Enter/Escape/Arrow keys while an IME (e.g. Chinese Pinyin) is composing
    // or right after macOS WKWebView dispatches compositionend before the confirming Enter.
    if (ime.isImeEvent(e)) {
      return;
    }

    const el = textareaRef.current;
    if (el) {
      prevCursorRef.current = el.selectionStart ?? composerText.length;
    }

    // 0. Unified Composer Undo / Redo (Cmd+Z / Ctrl+Z / Cmd+Shift+Z / Ctrl+Shift+Z / Ctrl+Y)
    const mod = e.metaKey || e.ctrlKey;
    const keyLower = e.key.toLowerCase();
    if (mod && !e.altKey && !e.shiftKey && keyLower === "z") {
      e.preventDefault();
      performUndo();
      return;
    }
    if (
      (mod && !e.altKey && e.shiftKey && keyLower === "z") ||
      (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && keyLower === "y")
    ) {
      e.preventDefault();
      performRedo();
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

    // 1b. Atomic deletion of file/image blocks and inline `@file` tokens
    if (
      (e.key === "Backspace" || e.key === "Delete") &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      !(mentionQuery && fileResults.length > 0)
    ) {
      const selStart = el?.selectionStart ?? composerText.length;
      const selEnd = el?.selectionEnd ?? composerText.length;
      const direction = e.key === "Backspace" ? "backward" : "forward";
      const atomic = findAtomicFileMentionDeletion(
        composerText,
        selStart,
        selEnd,
        direction
      );
      if (atomic) {
        e.preventDefault();
        lastEditKindRef.current = "other";
        setHistoryIdx(-1);
        setComposerText(atomic.text, {
          coalesce: false,
          prevCursor: selStart,
        });
        restoreCursor(atomic.cursor);
        return;
      }
      // Pressing Backspace at the very start of the textarea atomically deletes the last file/image block
      if (
        e.key === "Backspace" &&
        !e.repeat &&
        selStart === 0 &&
        selEnd === 0 &&
        (composerFiles.length > 0 || attachments.length > 0)
      ) {
        e.preventDefault();
        lastEditKindRef.current = "other";
        removeLastComposerBlock();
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

        {/* Special Image & File Attachment Blocks Strip */}
        {hasAttachmentBlocks && (
          <div
            data-composer-blocks="true"
            className="flex flex-wrap items-center gap-1.5 px-3.5 pt-3 pb-0.5"
          >
            {attachments.map((att) => (
              <ImageAttachmentBlock
                key={att.id}
                src={`data:${att.mimeType};base64,${att.data}`}
                name={att.name}
                mimeType={att.mimeType}
                path={att.path}
                variant="composer"
                onRemove={() => removeAttachment(att.id)}
              />
            ))}
            {composerFiles.map((file) => (
              <FileAttachmentBlock
                key={file.id}
                path={file.path}
                name={file.name}
                parentDir={file.parentDir}
                isDir={file.isDir}
                variant="composer"
                onRemove={() => removeComposerFile(file.id)}
              />
            ))}
            {inlineMentions.map((m) => (
              <FileAttachmentBlock
                key={`inline-${m.start}-${m.path}`}
                path={m.path}
                name={m.name}
                parentDir={m.parentDir}
                isDir={m.isDir}
                variant="composer"
                inlineRef
                onRemove={() => {
                  const res = removeMentionRange(composerText, m.start, m.end);
                  lastEditKindRef.current = "other";
                  setComposerText(res.text, {
                    coalesce: false,
                    prevCursor: m.end,
                  });
                  restoreCursor(res.cursor);
                }}
              />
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
              onBeforeInput={handleBeforeInput}
              onChange={(e) => {
                const v = e.target.value;
                const delta = v.length - composerText.length;
                const editKind: "insert" | "delete" | "other" =
                  delta > 0 ? "insert" : delta < 0 ? "delete" : "other";
                const isNewlineJump =
                  (v.endsWith("\n") && !composerText.endsWith("\n")) ||
                  (!v.endsWith("\n") && composerText.endsWith("\n"));
                const shouldCoalesce =
                  !nextEditNoCoalesceRef.current &&
                  !isNewlineJump &&
                  Math.abs(delta) <= 2 &&
                  editKind !== "other" &&
                  editKind === lastEditKindRef.current;

                nextEditNoCoalesceRef.current = false;
                lastEditKindRef.current = editKind;

                setComposerText(v, {
                  coalesce: shouldCoalesce,
                  prevCursor: prevCursorRef.current,
                });
                const nextPos = e.target.selectionStart ?? v.length;
                prevCursorRef.current = nextPos;
                setHistoryIdx(-1);
                detectFileMention(v, nextPos);
              }}
              onCut={() => {
                nextEditNoCoalesceRef.current = true;
                prevCursorRef.current =
                  textareaRef.current?.selectionStart ?? composerText.length;
              }}
              onSelect={(e) => {
                prevCursorRef.current =
                  e.currentTarget.selectionStart ?? e.currentTarget.value.length;
              }}
              onClick={(e) => {
                const el = e.currentTarget;
                const pos = el.selectionStart ?? el.value.length;
                prevCursorRef.current = pos;
                detectFileMention(el.value, pos);
              }}
              onKeyUp={(e) => {
                const el = e.currentTarget;
                const pos = el.selectionStart ?? el.value.length;
                prevCursorRef.current = pos;
                detectFileMention(el.value, pos);
              }}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={() => {
                nextEditNoCoalesceRef.current = true;
                ime.onCompositionEnd();
              }}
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
              onAttachFile={() => void handleAttachFiles()}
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

            {/* Single Primary Circular Action Button (32x32 — switches Stop -> Send when typing during a run, with hover menu) */}
            <div
              className="relative"
              onMouseEnter={openBusyMenu}
              onMouseLeave={scheduleCloseBusyMenu}
            >
              {isBusyMenuVisible && (
                <div
                  role="menu"
                  data-testid="busy-send-menu"
                  className="absolute bottom-full right-0 z-50 pb-2"
                  onMouseEnter={openBusyMenu}
                  onMouseLeave={scheduleCloseBusyMenu}
                >
                  <div
                    className="min-w-[184px] rounded-xl overflow-hidden py-1"
                    style={{
                      background: "var(--bg-elevated)",
                      boxShadow: "var(--shadow-popover)",
                    }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeBusyMenuNow();
                        setHistoryIdx(-1);
                        void submitInput(undefined, "default");
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-[12.5px] border-none bg-transparent cursor-pointer transition-colors"
                      style={{ color: "var(--text-primary)" }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "var(--bg-surface-hover)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <CornerDownRight
                          size={13}
                          style={{ color: "var(--text-secondary)" }}
                          className="shrink-0"
                        />
                        <span>{t("composer.busyActionSteer")}</span>
                      </span>
                      <span
                        className="text-[10.5px] font-mono shrink-0"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        Enter
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeBusyMenuNow();
                        setHistoryIdx(-1);
                        void submitInput(undefined, "followUp");
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-[12.5px] border-none bg-transparent cursor-pointer transition-colors"
                      style={{ color: "var(--text-primary)" }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "var(--bg-surface-hover)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <ListPlus
                          size={13}
                          style={{ color: "var(--text-secondary)" }}
                          className="shrink-0"
                        />
                        <span>{t("composer.busyActionQueue")}</span>
                      </span>
                      <span
                        className="text-[10.5px] font-mono shrink-0"
                        style={{ color: "var(--text-tertiary)" }}
                      >
                        {isMacPlatform() ? "⌥Enter" : "Alt+Enter"}
                      </span>
                    </button>

                    <div
                      className="my-1 mx-2 h-px"
                      style={{ background: "var(--border-subtle)" }}
                    />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeBusyMenuNow();
                        void abortActive();
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3 py-1.5 text-[12.5px] border-none bg-transparent cursor-pointer transition-colors"
                      style={{ color: "var(--status-err)" }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = "rgba(224, 108, 117, 0.1)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <span className="inline-flex items-center gap-2 whitespace-nowrap">
                        <span className="inline-flex items-center justify-center w-[13px] h-[13px] shrink-0">
                          <StopIcon size={11.5} />
                        </span>
                        <span>{t("composer.busyActionStop")}</span>
                      </span>
                      <span className="text-[10.5px] font-mono shrink-0 opacity-75">
                        Esc
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {isBusy && !canSend ? (
                <button
                  type="button"
                  onClick={() => void abortActive()}
                  className="pi-circle-btn pi-circle-btn-primary"
                  style={{
                    background: "var(--accent-solid)",
                    color: "var(--accent-solid-fg)",
                    borderColor: "transparent",
                  }}
                  title={t("composer.abort")}
                  aria-label={t("composer.abort")}
                >
                  <StopIcon size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canSend}
                  aria-haspopup={showBusyActionMenu ? "menu" : undefined}
                  aria-expanded={showBusyActionMenu ? isBusyMenuVisible : undefined}
                  onClick={() => {
                    closeBusyMenuNow();
                    setHistoryIdx(-1);
                    void submitInput(undefined, "default");
                  }}
                  className={
                    canSend ? "pi-circle-btn pi-circle-btn-primary" : "pi-circle-btn"
                  }
                  style={{
                    background: canSend ? "var(--accent-solid)" : "var(--bg-surface)",
                    color: canSend ? "var(--accent-solid-fg)" : "var(--text-tertiary)",
                    borderColor: canSend ? "transparent" : "var(--border-subtle)",
                  }}
                  title={showBusyActionMenu ? undefined : t("composer.send")}
                  aria-label={showBusyActionMenu ? t("composer.busyActionSteer") : t("composer.send")}
                >
                  <UpChevronIcon />
                </button>
              )}
            </div>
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
