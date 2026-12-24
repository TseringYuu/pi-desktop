import { formatRelativeToWorkspace } from "./context-targets";
import { basename } from "./relative-time";

export const SUPPORTED_IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
]);

/**
 * Matches Pi CLI's `@path` quoting separator set: whitespace or CJK punctuation/quotes
 * require wrapping the path as `@"..."`.
 */
const NEEDS_QUOTES_RE =
  /[\s"'`，。、；：？！（）【】《》“”‘’…—]/;

export function isSupportedImagePath(rawPath: string): boolean {
  const clean = rawPath.trim().replace(/[\\/]+$/, "");
  const dot = clean.lastIndexOf(".");
  const sep = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  if (dot <= sep + 1) return false;
  const ext = clean.slice(dot + 1).toLowerCase();
  return SUPPORTED_IMAGE_EXTENSIONS.has(ext);
}

/**
 * Formats a local file or directory path into Pi CLI v1.11.0's plain-path insertion syntax (#12758):
 * - Inserts plain paths WITHOUT adding a synthetic `@` prefix (so Pi 1.11.0 file tools can use paths
 *   as given and real leading `@` paths such as `@types/global.d.ts` are preserved intact).
 * - Uses workspace-relative path when inside `cwd`, full path otherwise.
 * - Appends trailing `/` for directories (matching Pi CLI autocomplete).
 * - Wraps paths containing spaces (including Unicode spaces such as U+3000) or CJK punctuation in `"..."`.
 */
export function formatPiFileMention(
  rawPath: string,
  options?: { cwd?: string | null; isDir?: boolean }
): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";

  const normalized = trimmed.replace(/\\/g, "/");
  const normalizedCwd = options?.cwd?.replace(/\\/g, "/") ?? null;
  const rel = formatRelativeToWorkspace(normalized, normalizedCwd);

  let displayPath = rel ?? trimmed;
  if (options?.isDir && !displayPath.endsWith("/") && !displayPath.endsWith("\\")) {
    displayPath = `${displayPath}/`;
  }
  // Prefix single-segment relative directories (`docs/` -> `./docs/`) so they remain
  // unambiguous plain paths distinct from short prose ending with `/` (e.g. `刷/`).
  if (
    options?.isDir &&
    displayPath.endsWith("/") &&
    !displayPath.startsWith("/") &&
    !displayPath.startsWith("./") &&
    !displayPath.startsWith("../") &&
    !displayPath.startsWith("~/") &&
    !/^[a-zA-Z]:[\\/]/.test(displayPath) &&
    !displayPath.slice(0, -1).includes("/") &&
    !displayPath.slice(0, -1).includes("\\")
  ) {
    displayPath = `./${displayPath}`;
  }

  if (NEEDS_QUOTES_RE.test(displayPath)) {
    const escaped = displayPath.replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return displayPath;
}

/**
 * Inserts one or more `@file` mentions into composer text cleanly at the active
 * caret position (or appended to the end) with single-space boundaries.
 */
export function insertMentionsIntoComposerText(
  currentText: string,
  mentions: string[],
  selection?: { start: number; end: number } | null
): { text: string; cursor: number } {
  const cleanMentions = mentions.map((m) => m.trim()).filter(Boolean);
  if (cleanMentions.length === 0) {
    const endPos = selection?.end ?? currentText.length;
    return { text: currentText, cursor: endPos };
  }

  const start = selection
    ? Math.max(0, Math.min(currentText.length, selection.start))
    : currentText.length;
  const end = selection
    ? Math.max(start, Math.min(currentText.length, selection.end))
    : currentText.length;

  const before = currentText.slice(0, start);
  const after = currentText.slice(end);
  const joined = cleanMentions.join(" ");

  const leadingSpace = before.length > 0 && !/\s$/.test(before) ? " " : "";
  const trailingSpace = after.length === 0 || !/^\s/.test(after) ? " " : "";

  const inserted = `${leadingSpace}${joined}${trailingSpace}`;
  const text = `${before}${inserted}${after}`;
  const cursor = before.length + inserted.length;
  return { text, cursor };
}

export interface DroppedPathSummary {
  total: number;
  imageCount: number;
  fileCount: number;
  previewNames: string[];
  overflowCount: number;
}

export function summarizeDroppedPaths(
  paths: string[],
  maxPreview = 4
): DroppedPathSummary {
  const unique = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
  let imageCount = 0;
  let fileCount = 0;

  for (const p of unique) {
    if (isSupportedImagePath(p)) imageCount++;
    else fileCount++;
  }

  const previewNames = unique.slice(0, maxPreview).map((p) => basename(p) || p);
  const overflowCount = Math.max(0, unique.length - previewNames.length);

  return {
    total: unique.length,
    imageCount,
    fileCount,
    previewNames,
    overflowCount,
  };
}
