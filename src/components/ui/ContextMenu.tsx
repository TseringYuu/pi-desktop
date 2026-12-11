import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AtSign,
  Copy,
  ExternalLink,
  File,
  FileText,
  FolderOpen,
  Link2,
} from "lucide-react";
import { backend, isTauriRuntime } from "../../lib/tauri";
import {
  formatRelativeToWorkspace,
  parseFileTarget,
  parseLinkTarget,
} from "../../lib/context-targets";
import { buildComposerFileAttachment } from "../../lib/file-mentions";
import { usePiStore } from "../../store/usePiStore";
import { translate, type MessageKey } from "../../i18n";

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export interface ContextMenuRequest {
  x: number;
  y: number;
  header?: string;
  items: ContextMenuItem[];
}

type Listener = (req: ContextMenuRequest | null) => void;
const listeners = new Set<Listener>();

export function openContextMenu(req: ContextMenuRequest): void {
  if (req.items.length === 0) return;
  for (const fn of listeners) fn(req);
}

export function closeContextMenu(): void {
  for (const fn of listeners) fn(null);
}

function tr(key: MessageKey, params?: Record<string, string | number>): string {
  return translate(usePiStore.getState().locale, key, params);
}

function toastCopied(key: MessageKey): void {
  usePiStore.getState().pushToast(tr(key), "info");
}

function insertFileMentionToComposer(
  rawOrResolvedPath: string,
  options?: { isDir?: boolean; displayLabel?: string }
): void {
  const store = usePiStore.getState();
  const attachment = buildComposerFileAttachment(rawOrResolvedPath, {
    cwd: store.cwd || null,
    isDir: options?.isDir,
  });
  store.addComposerFiles([attachment]);
  store.pushToast(
    tr("ctx.insertedMention", {
      path: options?.displayLabel ?? attachment.displayPath,
    }),
    "info"
  );
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("pi-desktop:focus-composer"));
  }
}

export function openLinkContextMenu(
  x: number,
  y: number,
  url: string,
  linkText?: string
): void {
  const cleanUrl = url.trim();
  if (!cleanUrl) return;
  const cleanText = linkText?.trim() ?? "";

  const items: ContextMenuItem[] = [
    {
      id: "open-url",
      label: /^mailto:/i.test(cleanUrl)
        ? tr("ctx.openMailto")
        : tr("ctx.openInBrowser"),
      icon: <ExternalLink size={12.5} />,
      onSelect: () => {
        void backend.openExternalUrl(cleanUrl).catch((err) => {
          usePiStore
            .getState()
            .pushToast(err instanceof Error ? err.message : String(err), "error");
        });
      },
    },
    {
      id: "copy-url",
      label: tr("ctx.copyLink"),
      icon: <Link2 size={12.5} />,
      onSelect: () => {
        void backend.copyText(cleanUrl).then(() => toastCopied("ctx.linkCopied"));
      },
    },
  ];

  if (cleanText && cleanText !== cleanUrl) {
    items.push({
      id: "copy-link-text",
      label: tr("ctx.copyLinkText"),
      icon: <Copy size={12.5} />,
      onSelect: () => {
        void backend.copyText(cleanText).then(() => toastCopied("ctx.textCopied"));
      },
    });
  }

  openContextMenu({
    x,
    y,
    header: cleanUrl,
    items,
  });
}

export async function openFileContextMenu(
  x: number,
  y: number,
  rawPath: string,
  options?: { lineSpec?: string; requireExists?: boolean }
): Promise<boolean> {
  const cwd = usePiStore.getState().cwd || null;
  let resolvedPath = rawPath;
  let exists = true;
  let isDir = false;
  let isFile = true;
  let existingParent: string | null = null;

  if (isTauriRuntime()) {
    try {
      const res = await backend.resolveLocalPath(rawPath, cwd);
      resolvedPath = res.path || rawPath;
      exists = res.exists;
      isDir = res.isDir;
      isFile = res.isFile;
      existingParent = res.existingParent;
    } catch {
      // Fallback to raw path
    }
  }

  if (options?.requireExists && !exists) {
    return false;
  }

  const relPath = formatRelativeToWorkspace(resolvedPath, cwd);
  const pathWithLine = options?.lineSpec
    ? `${resolvedPath}:${options.lineSpec}`
    : resolvedPath;
  const relWithLine =
    relPath && options?.lineSpec ? `${relPath}:${options.lineSpec}` : relPath;
  const revealTarget = exists ? resolvedPath : existingParent;

  const items: ContextMenuItem[] = [];

  if (revealTarget) {
    items.push({
      id: "reveal-finder",
      label: exists ? tr("ctx.revealInFinder") : tr("ctx.revealParentInFinder"),
      icon: <FolderOpen size={12.5} />,
      onSelect: () => {
        void backend.revealInFinder(revealTarget).catch((err) => {
          usePiStore
            .getState()
            .pushToast(err instanceof Error ? err.message : String(err), "error");
        });
      },
    });
  }

  if (exists && (isFile || isDir)) {
    items.push({
      id: "open-default",
      label: isDir ? tr("ctx.openFolder") : tr("ctx.openFile"),
      icon: <ExternalLink size={12.5} />,
      onSelect: () => {
        void backend.openLocalPath(resolvedPath).catch((err) => {
          usePiStore
            .getState()
            .pushToast(err instanceof Error ? err.message : String(err), "error");
        });
      },
    });

    items.push({
      id: "copy-file",
      label: tr("ctx.copyFile"),
      icon: <File size={12.5} />,
      onSelect: () => {
        void backend
          .copyFileToClipboard(resolvedPath)
          .then(() => toastCopied("ctx.fileCopied"))
          .catch((err) => {
            usePiStore
              .getState()
              .pushToast(
                err instanceof Error ? err.message : String(err),
                "error"
              );
          });
      },
    });
  }

  items.push({
    id: "copy-abs-path",
    label: tr("ctx.copyPath"),
    icon: <Copy size={12.5} />,
    dividerBefore: items.length > 0,
    onSelect: () => {
      void backend.copyText(pathWithLine).then(() => toastCopied("ctx.pathCopied"));
    },
  });

  if (relWithLine && relWithLine !== pathWithLine) {
    items.push({
      id: "copy-rel-path",
      label: tr("ctx.copyRelativePath"),
      icon: <FileText size={12.5} />,
      onSelect: () => {
        void backend
          .copyText(relWithLine)
          .then(() => toastCopied("ctx.pathCopied"));
      },
    });
  }

  if (relPath || exists) {
    items.push({
      id: "mention-file",
      label: tr("ctx.mentionInComposer"),
      icon: <AtSign size={12.5} />,
      dividerBefore: true,
      onSelect: () => {
        insertFileMentionToComposer(resolvedPath, {
          isDir,
          displayLabel: relPath ?? resolvedPath,
        });
      },
    });
  }

  openContextMenu({
    x,
    y,
    header: relWithLine ?? pathWithLine,
    items,
  });
  return true;
}

/**
 * Global minimalist desktop context menu host.
 *
 * - Suppresses WebView's raw browser context menu across the app.
 * - Automatically detects right-clicks on external links, `file://` links,
 *   explicit `[data-context-link]` / `[data-context-file]` targets, Markdown inline
 *   code file paths/URLs, and active text selections.
 * - Never interferes with component-local menus that already call `e.preventDefault()`.
 */
export const ContextMenuHost: React.FC = () => {
  const [menu, setMenu] = useState<ContextMenuRequest | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onReq: Listener = (req) => {
      setMenu(req);
      setFocusedIndex(-1);
      if (req) {
        setCoords({ left: req.x, top: req.y });
      }
    };
    listeners.add(onReq);
    return () => {
      listeners.delete(onReq);
    };
  }, []);

  // Clamp menu strictly inside viewport after paint
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(
      pad,
      Math.min(menu.x, window.innerWidth - rect.width - pad)
    );
    const top = Math.max(
      pad,
      Math.min(menu.y, window.innerHeight - rect.height - pad)
    );
    setCoords({ left, top });
  }, [menu]);

  // Dismiss on outside click, Escape, scroll, or window blur; support keyboard navigation
  useEffect(() => {
    if (!menu) return;
    const enabledIndices = menu.items
      .map((item, idx) => (!item.disabled ? idx : -1))
      .filter((idx) => idx >= 0);

    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMenu(null);
        return;
      }
      if (enabledIndices.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev) => {
          const pos = enabledIndices.indexOf(prev);
          return enabledIndices[(pos + 1) % enabledIndices.length];
        });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex((prev) => {
          const pos = enabledIndices.indexOf(prev);
          return enabledIndices[
            pos <= 0 ? enabledIndices.length - 1 : pos - 1
          ];
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex(enabledIndices[0]);
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        setFocusedIndex(enabledIndices[enabledIndices.length - 1]);
      } else if (e.key === "Enter" || e.key === " ") {
        if (focusedIndex >= 0 && focusedIndex < menu.items.length) {
          const item = menu.items[focusedIndex];
          if (item && !item.disabled) {
            e.preventDefault();
            e.stopPropagation();
            setMenu(null);
            item.onSelect();
          }
        }
      }
    };
    const onDismiss = () => setMenu(null);

    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onDismiss);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("scroll", onDismiss, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onDismiss);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("scroll", onDismiss, true);
    };
  }, [menu, focusedIndex]);

  // Global contextmenu delegation for links, files, inline code paths, and selected text
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      // Respect component-specific context menus (e.g., Sidebar session row menu)
      if (e.defaultPrevented) {
        setMenu(null);
        return;
      }

      e.preventDefault();
      const target = e.target as HTMLElement | null;
      if (!target) {
        setMenu(null);
        return;
      }

      const x = e.clientX;
      const y = e.clientY;

      // 1. Explicit Markdown external link (`<a data-external-link="...">`) or `[data-context-link]`
      const linkEl = target.closest<HTMLElement>(
        "a[data-external-link], [data-context-link], a[href^='http://'], a[href^='https://'], a[href^='mailto:']"
      );
      if (linkEl) {
        const rawUrl =
          linkEl.dataset.externalLink ||
          linkEl.dataset.contextLink ||
          linkEl.getAttribute("href") ||
          "";
        const parsed = parseLinkTarget(rawUrl);
        if (parsed) {
          openLinkContextMenu(x, y, parsed.url, linkEl.textContent ?? undefined);
          return;
        }
      }

      // 2. Explicit Markdown file link (`<a data-file-link="...">`) or `[data-context-file]`
      const fileEl = target.closest<HTMLElement>(
        "a[data-file-link], [data-context-file]"
      );
      if (fileEl) {
        const rawPath = fileEl.dataset.fileLink || fileEl.dataset.contextFile || "";
        const lineSpec =
          fileEl.dataset.fileLine || fileEl.dataset.contextLine || undefined;
        if (rawPath.trim()) {
          void openFileContextMenu(x, y, rawPath, { lineSpec });
          return;
        }
      }

      // 3. Inline `<code>` inside Markdown that contains a URL or local file path
      const codeEl = target.closest<HTMLElement>(".pi-markdown code:not(pre code)");
      if (codeEl) {
        const codeText = (codeEl.textContent ?? "").trim();
        const codeLink = parseLinkTarget(codeText);
        if (codeLink) {
          openLinkContextMenu(x, y, codeLink.url);
          return;
        }
        const codeFile = parseFileTarget(codeText, { allowBareFilename: true });
        if (codeFile) {
          void openFileContextMenu(x, y, codeFile.path, {
            lineSpec: codeFile.lineSpec,
            requireExists: !codeFile.path.includes("/"),
          }).then((opened) => {
            if (!opened && codeText) {
              openContextMenu({
                x,
                y,
                items: [
                  {
                    id: "copy-code",
                    label: tr("common.copy"),
                    icon: <Copy size={12.5} />,
                    onSelect: () => {
                      void backend
                        .copyText(codeText)
                        .then(() => toastCopied("ctx.textCopied"));
                    },
                  },
                ],
              });
            }
          });
          return;
        }
      }

      // 4. Selected text anywhere (supports input/textarea selections on WKWebView too)
      let selectedText = window.getSelection()?.toString().trim() ?? "";
      if (
        !selectedText &&
        (target instanceof HTMLTextAreaElement ||
          target instanceof HTMLInputElement)
      ) {
        const start = target.selectionStart ?? 0;
        const end = target.selectionEnd ?? 0;
        if (end > start) {
          selectedText = target.value.slice(start, end).trim();
        }
      }
      if (selectedText) {
        const selLink = parseLinkTarget(selectedText);
        if (selLink) {
          openLinkContextMenu(x, y, selLink.url);
          return;
        }
        const selFile = parseFileTarget(selectedText, {
          allowBareFilename: true,
        });
        if (selFile) {
          void openFileContextMenu(x, y, selFile.path, {
            lineSpec: selFile.lineSpec,
            requireExists: true,
          }).then((opened) => {
            if (!opened) {
              openContextMenu({
                x,
                y,
                items: [
                  {
                    id: "copy-sel",
                    label: tr("common.copy"),
                    icon: <Copy size={12.5} />,
                    onSelect: () => {
                      void backend
                        .copyText(selectedText)
                        .then(() => toastCopied("ctx.textCopied"));
                    },
                  },
                ],
              });
            }
          });
          return;
        }
        openContextMenu({
          x,
          y,
          items: [
            {
              id: "copy-sel",
              label: tr("common.copy"),
              icon: <Copy size={12.5} />,
              onSelect: () => {
                void backend
                  .copyText(selectedText)
                  .then(() => toastCopied("ctx.textCopied"));
              },
            },
          ],
        });
        return;
      }

      setMenu(null);
    };

    document.addEventListener("contextmenu", handleContextMenu);
    return () => document.removeEventListener("contextmenu", handleContextMenu);
  }, []);

  if (!menu || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="pi-context-menu fixed z-[150] min-w-[188px] max-w-[280px] rounded-xl py-1 select-none"
      style={{
        left: coords.left,
        top: coords.top,
        background: "var(--bg-elevated)",
        boxShadow: "var(--shadow-popover)",
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {menu.header && (
        <div
          className="px-2.5 py-1.5 mb-0.5 text-[10.5px] font-mono truncate"
          style={{
            color: "var(--text-tertiary)",
            borderBottom: "1px solid var(--border-subtle)",
          }}
          title={menu.header}
        >
          {menu.header}
        </div>
      )}

      {menu.items.map((item, idx) => {
        const isFocused = focusedIndex === idx && !item.disabled;
        return (
          <React.Fragment key={item.id}>
            {item.dividerBefore && (
              <div
                className="my-1 mx-2"
                style={{ borderTop: "1px solid var(--border-subtle)" }}
              />
            )}
            <button
              type="button"
              role="menuitem"
              data-focused={isFocused ? "true" : undefined}
              disabled={item.disabled}
              onClick={() => {
                setMenu(null);
                item.onSelect();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12px] text-left border-none cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-default"
              style={{
                color: "var(--text-primary)",
                background: isFocused ? "var(--bg-surface-hover)" : "transparent",
              }}
              onMouseEnter={() => {
                if (!item.disabled) setFocusedIndex(idx);
              }}
              onMouseLeave={() => {
                setFocusedIndex((prev) => (prev === idx ? -1 : prev));
              }}
            >
              {item.icon && (
                <span
                  className="shrink-0 inline-flex items-center"
                  style={{ color: "var(--text-tertiary)" }}
                >
                  {item.icon}
                </span>
              )}
              <span className="truncate">{item.label}</span>
            </button>
          </React.Fragment>
        );
      })}
    </div>,
    document.body
  );
};
