import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  File,
  FileArchive,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Folder,
  Maximize2,
  X,
} from "lucide-react";
import { backend, isTauriRuntime } from "../../lib/tauri";
import { usePiStore } from "../../store/usePiStore";
import { useI18n } from "../../i18n";

const CODE_EXTS = new Set([
  "ts",
  "tsx",
  "mts",
  "cts",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "pyi",
  "go",
  "java",
  "kt",
  "kts",
  "swift",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "sh",
  "bash",
  "zsh",
  "fish",
  "css",
  "scss",
  "sass",
  "less",
  "html",
  "htm",
  "xml",
  "svg",
  "vue",
  "svelte",
  "astro",
  "sql",
  "graphql",
  "gql",
  "proto",
  "prisma",
]);

const JSON_EXTS = new Set(["json", "jsonl", "jsonc", "yaml", "yml", "toml"]);
const SHEET_EXTS = new Set(["csv", "tsv", "xls", "xlsx"]);
const DOC_EXTS = new Set(["md", "mdx", "txt", "log", "pdf", "doc", "docx", "rtf"]);
const ARCHIVE_EXTS = new Set(["zip", "tar", "gz", "tgz", "dmg", "pkg", "7z", "rar"]);

function getFileExtension(name: string): string {
  const withoutLine = name.replace(/:\d+(?:-\d+)?$/, "");
  const dot = withoutLine.lastIndexOf(".");
  if (dot <= 0 || dot === withoutLine.length - 1) return "";
  return withoutLine.slice(dot + 1).toLowerCase();
}

function renderFileTypeIcon(name: string, isDir: boolean) {
  if (isDir) {
    return <Folder size={13} strokeWidth={1.9} />;
  }
  const ext = getFileExtension(name);
  if (CODE_EXTS.has(ext)) return <FileCode2 size={13} strokeWidth={1.85} />;
  if (JSON_EXTS.has(ext)) return <FileJson size={13} strokeWidth={1.85} />;
  if (SHEET_EXTS.has(ext)) return <FileSpreadsheet size={13} strokeWidth={1.85} />;
  if (DOC_EXTS.has(ext)) return <FileText size={13} strokeWidth={1.85} />;
  if (ARCHIVE_EXTS.has(ext)) return <FileArchive size={13} strokeWidth={1.85} />;
  return <File size={13} strokeWidth={1.85} />;
}

function formatMimeBadge(mimeType?: string): string {
  if (!mimeType) return "IMG";
  const sub = mimeType.split("/")[1]?.toLowerCase() ?? "";
  if (sub === "jpeg") return "JPG";
  if (sub === "svg+xml") return "SVG";
  return (sub || "IMG").toUpperCase();
}

async function revealLocalAttachmentPath(rawPath: string) {
  if (!rawPath || !isTauriRuntime()) return;
  const cwd = usePiStore.getState().cwd || null;
  try {
    const res = await backend.resolveLocalPath(rawPath, cwd);
    const targetPath = res.exists ? res.path : res.existingParent;
    if (targetPath) {
      await backend.revealInFinder(targetPath);
    }
  } catch {
    // Non-fatal
  }
}

export interface FileAttachmentBlockProps {
  path: string;
  name: string;
  parentDir?: string | null;
  isDir?: boolean;
  variant?: "composer" | "message";
  onRemove?: () => void;
  inlineRef?: boolean;
}

export const FileAttachmentBlock: React.FC<FileAttachmentBlockProps> = React.memo(
  ({
    path,
    name,
    parentDir,
    isDir = false,
    variant = "composer",
    onRemove,
    inlineRef = false,
  }) => {
    const { t } = useI18n();
    const ext = isDir ? "" : getFileExtension(name);
    const subtitle = parentDir || (isDir ? t("composer.folderBadge") : ext ? ext.toUpperCase() : "");

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (onRemove && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        e.stopPropagation();
        onRemove();
      }
    };

    const handleOpen = (e: React.MouseEvent) => {
      if (variant !== "message") return;
      e.preventDefault();
      void revealLocalAttachmentPath(path);
    };

    return (
      <div
        role={variant === "message" ? "button" : "group"}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={handleOpen}
        data-attachment-block="file"
        data-attachment-variant={variant}
        data-inline-ref={inlineRef ? "true" : undefined}
        data-context-file={path}
        data-file-link={variant === "message" ? path : undefined}
        title={path}
        className={`pi-file-block pi-file-block-${variant} group relative inline-flex items-center gap-2 min-w-0 max-w-[230px] select-none ${
          variant === "message" ? "cursor-pointer" : ""
        }`}
      >
        <span
          className="pi-file-block-icon flex items-center justify-center shrink-0"
          data-is-dir={isDir ? "true" : undefined}
        >
          {renderFileTypeIcon(name, isDir)}
        </span>
        <span className="min-w-0 flex flex-col leading-tight">
          <span className="text-[12px] font-medium truncate text-[var(--text-primary)]">
            {name}
          </span>
          {subtitle && (
            <span className="text-[10px] font-mono truncate text-[var(--text-tertiary)]">
              {subtitle}
            </span>
          )}
        </span>
        {onRemove && (
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            aria-label={t("composer.removeAttachment")}
            title={t("composer.removeAttachment")}
            className="pi-attachment-remove ml-0.5 flex items-center justify-center shrink-0"
          >
            <X size={11} strokeWidth={2.2} />
          </button>
        )}
      </div>
    );
  }
);

export interface ImageAttachmentBlockProps {
  src: string;
  name: string;
  mimeType?: string;
  path?: string;
  variant: "composer" | "message";
  onRemove?: () => void;
}

const ImageLightbox: React.FC<{
  src: string;
  name: string;
  onClose: () => void;
}> = ({ src, name, onClose }) => {
  const { t } = useI18n();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name || t("msg.previewImage")}
      onClick={onClose}
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center p-8"
      style={{
        background: "rgba(0, 0, 0, 0.78)",
        backdropFilter: "blur(6px)",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-w-[90vw] max-h-[85vh] flex flex-col items-center gap-2.5"
      >
        <img
          src={src}
          alt={name}
          className="max-w-[90vw] max-h-[78vh] rounded-xl object-contain"
          style={{
            border: "1px solid var(--border-medium)",
            boxShadow: "var(--shadow-modal)",
            background: "var(--bg-canvas)",
          }}
        />
        <div className="flex items-center gap-3 px-3 py-1.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[12px] text-[var(--text-secondary)]">
          <span className="truncate max-w-[320px]">{name}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="h-5 w-5 rounded-full flex items-center justify-center hover:bg-[var(--bg-surface-hover)] text-[var(--text-primary)] cursor-pointer"
          >
            <X size={12} />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const ImageAttachmentBlock: React.FC<ImageAttachmentBlockProps> = React.memo(
  ({ src, name, mimeType, path, variant, onRemove }) => {
    const { t } = useI18n();
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const badge = formatMimeBadge(mimeType);

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (onRemove && (e.key === "Backspace" || e.key === "Delete")) {
        e.preventDefault();
        e.stopPropagation();
        onRemove();
      }
    };

    if (variant === "composer") {
      return (
        <>
          <div
            role="group"
            tabIndex={0}
            onKeyDown={handleKeyDown}
            data-attachment-block="image"
            data-attachment-variant="composer"
            data-context-file={path || undefined}
            title={path || name}
            className="pi-image-block-composer group relative inline-flex items-center gap-2 min-w-0 max-w-[210px] select-none"
          >
            <button
              type="button"
              tabIndex={-1}
              onClick={() => setLightboxOpen(true)}
              aria-label={t("msg.previewImage")}
              className="relative h-7 w-7 rounded-[6px] overflow-hidden shrink-0 cursor-pointer border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
            >
              <img
                src={src}
                alt={name}
                className="h-full w-full object-cover"
              />
            </button>
            <span className="min-w-0 flex flex-col leading-tight">
              <span className="text-[12px] font-medium truncate text-[var(--text-primary)]">
                {name}
              </span>
              <span className="text-[10px] font-mono truncate text-[var(--text-tertiary)]">
                {badge}
              </span>
            </span>
            {onRemove && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                aria-label={t("composer.removeAttachment")}
                title={t("composer.removeAttachment")}
                className="pi-attachment-remove ml-0.5 flex items-center justify-center shrink-0"
              >
                <X size={11} strokeWidth={2.2} />
              </button>
            )}
          </div>
          {lightboxOpen && (
            <ImageLightbox
              src={src}
              name={name}
              onClose={() => setLightboxOpen(false)}
            />
          )}
        </>
      );
    }

    // Message variant: framed tactile media card with hover zoom affordance & click lightbox
    return (
      <>
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          data-attachment-block="image"
          data-attachment-variant="message"
          data-context-file={path || undefined}
          aria-label={t("msg.previewImage")}
          title={name || t("msg.previewImage")}
          className="pi-image-block-message group relative inline-flex flex-col overflow-hidden text-left cursor-pointer select-none"
        >
          <div className="relative overflow-hidden rounded-[7px] bg-[var(--bg-canvas)]">
            <img
              src={src}
              alt={name}
              className="block max-h-36 max-w-[200px] min-h-[56px] min-w-[56px] object-cover transition-transform duration-150 group-hover:scale-[1.02]"
            />
            <span className="pi-image-block-badge absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded-[5px] text-[9.5px] font-mono tracking-wide uppercase">
              {badge}
            </span>
            <span className="pi-image-block-zoom absolute top-1.5 right-1.5 h-5 w-5 rounded-md flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              <Maximize2 size={10} strokeWidth={2.1} />
            </span>
          </div>
        </button>
        {lightboxOpen && (
          <ImageLightbox
            src={src}
            name={name}
            onClose={() => setLightboxOpen(false)}
          />
        )}
      </>
    );
  }
);
