import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Image as ImageIcon, Upload } from "lucide-react";
import { backend, isTauriRuntime, type DragDropEvent } from "../lib/tauri";
import {
  formatPiFileMention,
  insertMentionsIntoComposerText,
  isSupportedImagePath,
  summarizeDroppedPaths,
} from "../lib/file-drop";
import { basename } from "../lib/relative-time";
import { usePiStore, type ComposerAttachment } from "../store/usePiStore";
import { translate, useI18n } from "../i18n";

function readActiveComposerSelection(): { start: number; end: number } | null {
  if (typeof document === "undefined") return null;
  const el = document.activeElement;
  if (
    el instanceof HTMLTextAreaElement &&
    el.classList.contains("pi-composer-textarea")
  ) {
    return {
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  }
  return null;
}

function focusComposerAt(cursor?: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("pi-desktop:focus-composer", {
      detail: typeof cursor === "number" ? { cursor } : undefined,
    })
  );
}

/**
 * Processes native OS file paths dropped onto the Tauri window:
 * - Supported image files (.png/.jpg/.jpeg/.webp/.gif) attach as ImageContent thumbnails.
 * - All other files and folders insert cleanly as Pi CLI `@path` mentions into the Composer.
 * - Dropping a single folder outside the current workspace also offers a 1-click toast action
 *   to switch workspace without ever hijacking the user's active conversation unprompted.
 */
export async function handleDroppedFilePaths(rawPaths: string[]): Promise<void> {
  const uniquePaths = Array.from(
    new Set(rawPaths.map((p) => p.trim()).filter(Boolean))
  );
  if (uniquePaths.length === 0) return;

  const store = usePiStore.getState();
  const cwd = store.cwd || null;
  const tr = (
    key: Parameters<typeof translate>[1],
    params?: Record<string, string | number>
  ) => translate(usePiStore.getState().locale, key, params);

  const imageAttachments: ComposerAttachment[] = [];
  const mentions: string[] = [];
  const droppedDirs: string[] = [];

  for (const rawPath of uniquePaths) {
    let resolvedPath = rawPath;
    let isDir = false;
    let isFile = true;

    if (isTauriRuntime()) {
      try {
        const res = await backend.resolveLocalPath(rawPath, cwd);
        if (res.path) resolvedPath = res.path;
        isDir = res.isDir;
        isFile = res.isFile;
      } catch {
        // Fall back to raw path
      }
    }

    if (isFile && !isDir && isSupportedImagePath(resolvedPath)) {
      try {
        const img = await backend.readImageFile(resolvedPath);
        imageAttachments.push({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: img.name,
          mimeType: img.mimeType,
          data: img.data,
        });
        continue;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        usePiStore.getState().pushToast(
          tr("drop.readFailed", {
            name: basename(resolvedPath) || resolvedPath,
            error: msg,
          }),
          "error"
        );
        // Fall through to @path mention so the user still gets a usable reference
      }
    }

    if (isDir) {
      droppedDirs.push(resolvedPath);
    }

    const mention = formatPiFileMention(resolvedPath, { cwd, isDir });
    if (mention) {
      mentions.push(mention);
    }
  }

  if (imageAttachments.length > 0) {
    usePiStore.getState().addComposerAttachments(imageAttachments);
  }

  let nextCursor: number | undefined;
  if (mentions.length > 0) {
    const curState = usePiStore.getState();
    const sel = readActiveComposerSelection();
    const { text, cursor } = insertMentionsIntoComposerText(
      curState.composerText,
      mentions,
      sel
    );
    curState.setComposerText(text);
    nextCursor = cursor;
  }

  if (imageAttachments.length > 0 || mentions.length > 0) {
    // Dismiss blocking non-essential modal only if no modal is open; always focus composer
    if (!usePiStore.getState().activeModal) {
      focusComposerAt(nextCursor);
    }
  }

  // Subtle confirmation toast (with 1-click Switch Workspace action when a single folder is dropped)
  if (
    uniquePaths.length === 1 &&
    droppedDirs.length === 1 &&
    imageAttachments.length === 0
  ) {
    const dirPath = droppedDirs[0];
    const normDir = dirPath.replace(/[\\/]+$/, "");
    const normCwd = (cwd ?? "").replace(/[\\/]+$/, "");
    const folderLabel = basename(dirPath) || dirPath;
    const canSwitch = Boolean(normDir && normDir !== normCwd);

    usePiStore.getState().pushToast(
      tr("drop.folderInserted", { name: folderLabel }),
      "info",
      canSwitch
        ? {
            label: tr("drop.switchWorkspaceAction"),
            onClick: () => {
              void usePiStore.getState().switchWorkspace(dirPath, true);
            },
          }
        : undefined
    );
  } else if (imageAttachments.length > 0 && mentions.length > 0) {
    usePiStore.getState().pushToast(
      tr("drop.attachedSummary", {
        images: imageAttachments.length,
        files: mentions.length,
      }),
      "info"
    );
  } else if (imageAttachments.length > 0) {
    usePiStore.getState().pushToast(
      tr("drop.imagesAttached", { count: imageAttachments.length }),
      "info"
    );
  } else if (mentions.length > 0) {
    usePiStore.getState().pushToast(
      tr("drop.filesInserted", { count: mentions.length }),
      "info"
    );
  }
}

function handleHtml5DroppedFiles(files: FileList | File[]): void {
  const arr = Array.from(files);
  if (arr.length === 0) return;

  const images = arr.filter((f) => f.type.startsWith("image/"));
  const others = arr.filter((f) => !f.type.startsWith("image/"));

  for (const file of images) {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      if (comma === -1) return;
      usePiStore.getState().addComposerAttachments([
        {
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name || "dropped-image.png",
          mimeType: file.type || "image/png",
          data: result.slice(comma + 1),
        },
      ]);
      focusComposerAt();
    };
    reader.readAsDataURL(file);
  }

  if (others.length > 0) {
    const mentions = others
      .map((f) => formatPiFileMention(f.name))
      .filter(Boolean);
    if (mentions.length > 0) {
      const st = usePiStore.getState();
      const { text, cursor } = insertMentionsIntoComposerText(
        st.composerText,
        mentions,
        readActiveComposerSelection()
      );
      st.setComposerText(text);
      focusComposerAt(cursor);
    }
  }
}

export const FileDropOverlay: React.FC = () => {
  const { t } = useI18n();
  const [active, setActive] = useState(false);
  const [previewPaths, setPreviewPaths] = useState<string[]>([]);
  const htmlDragDepthRef = useRef(0);
  const lastNativeDropRef = useRef(0);

  const resetOverlay = useCallback(() => {
    htmlDragDepthRef.current = 0;
    setActive(false);
    setPreviewPaths([]);
  }, []);

  // 1. Native Tauri v2 OS file drag-and-drop (Finder / Explorer / File Manager)
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    const handleNativeEvent = (ev: DragDropEvent) => {
      if (disposed) return;
      if (ev.type === "enter") {
        setActive(true);
        setPreviewPaths(ev.paths ?? []);
      } else if (ev.type === "over") {
        setActive(true);
      } else if (ev.type === "leave") {
        resetOverlay();
      } else if (ev.type === "drop") {
        const dropped = ev.paths ?? [];
        lastNativeDropRef.current = Date.now();
        resetOverlay();
        if (dropped.length > 0) {
          void handleDroppedFilePaths(dropped);
        }
      }
    };

    void backend
      .onDragDropEvent(handleNativeEvent)
      .then((fn) => {
        if (disposed) {
          Promise.resolve(fn()).catch(() => {});
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (unlisten) {
        Promise.resolve(unlisten()).catch(() => {});
      }
    };
  }, [resetOverlay]);

  // 2. HTML5 DataTransfer fallback (browser preview / web image drag) & stuck-state guards
  useEffect(() => {
    const hasFilePayload = (e: DragEvent): boolean => {
      const types = e.dataTransfer?.types;
      if (!types) return false;
      return Array.from(types).includes("Files");
    };

    const onDragEnter = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      e.preventDefault();
      htmlDragDepthRef.current += 1;
      setActive(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      htmlDragDepthRef.current = Math.max(0, htmlDragDepthRef.current - 1);
      if (htmlDragDepthRef.current === 0) {
        resetOverlay();
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFilePayload(e)) return;
      e.preventDefault();
      resetOverlay();
      // Guard against duplicate handling if Tauri's native OS drop already processed this drop
      if (Date.now() - lastNativeDropRef.current < 300) return;
      if (e.dataTransfer?.files?.length) {
        handleHtml5DroppedFiles(e.dataTransfer.files);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") resetOverlay();
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("blur", resetOverlay);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("blur", resetOverlay);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [resetOverlay]);

  const summary = useMemo(
    () => summarizeDroppedPaths(previewPaths),
    [previewPaths]
  );

  if (!active) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="file-drop-overlay"
      className="pointer-events-none fixed inset-0 z-[120] flex items-center justify-center p-5"
      style={{
        background: "rgba(0, 0, 0, 0.36)",
        backdropFilter: "blur(3px)",
      }}
    >
      <div
        className="absolute inset-3.5 rounded-2xl"
        style={{
          border: "1.5px dashed var(--border-strong)",
        }}
      />

      <div
        className="relative max-w-[420px] w-full rounded-2xl px-6 py-5 text-center space-y-2.5"
        style={{
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-subtle)",
          boxShadow: "var(--shadow-modal)",
        }}
      >
        <div
          className="mx-auto w-10 h-10 rounded-xl flex items-center justify-center"
          style={{
            background: "var(--bg-surface)",
            color: "var(--text-primary)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <Upload size={18} />
        </div>

        <div
          className="text-[14px] font-semibold tracking-tight"
          style={{ color: "var(--text-primary)" }}
        >
          {t("drop.title")}
        </div>

        <div
          className="text-[12px] leading-relaxed"
          style={{ color: "var(--text-secondary)" }}
        >
          {t("drop.subtitle")}
        </div>

        {summary.total > 0 && (
          <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
            {summary.previewNames.map((name, idx) => {
              const isImg = isSupportedImagePath(previewPaths[idx] ?? name);
              return (
                <span
                  key={`${name}-${idx}`}
                  className="inline-flex items-center gap-1 max-w-[180px] rounded-md px-2 py-0.5 text-[11px] font-mono"
                  style={{
                    background: "var(--bg-surface)",
                    color: "var(--text-primary)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {isImg ? (
                    <ImageIcon
                      size={11}
                      className="shrink-0"
                      style={{ color: "var(--text-tertiary)" }}
                    />
                  ) : (
                    <FileText
                      size={11}
                      className="shrink-0"
                      style={{ color: "var(--text-tertiary)" }}
                    />
                  )}
                  <span className="truncate">{name}</span>
                </span>
              );
            })}
            {summary.overflowCount > 0 && (
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-mono"
                style={{
                  background: "var(--bg-surface-active)",
                  color: "var(--text-secondary)",
                }}
              >
                {t("drop.moreCount", { count: summary.overflowCount })}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
