import { formatRelativeToWorkspace } from "./context-targets";
import { basename } from "./relative-time";

export interface ParsedFileMention {
  /** Start offset in source text (points to `@`) */
  start: number;
  /** End offset in source text (exclusive) */
  end: number;
  /** Raw token text including `@` and optional quotes */
  raw: string;
  /** Unquoted path string (may end with `/` for directories) */
  path: string;
  /** Clean display filename / folder name */
  name: string;
  /** Parent directory snippet (null when top-level) */
  parentDir: string | null;
  /** Whether path explicitly denotes a directory (ends with `/`) */
  isDir: boolean;
}

const KNOWN_EXTENSIONLESS_FILES = new Set([
  "makefile",
  "dockerfile",
  "jenkinsfile",
  "procfile",
  "gemfile",
  "rakefile",
  "podfile",
  "fastfile",
  "brewfile",
  "vagrantfile",
  "license",
  "readme",
  "changelog",
  "authors",
  "contributing",
  "security",
  "notice",
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".npmrc",
  ".nvmrc",
  ".prettierrc",
  ".eslintrc",
  ".env",
  ".env.local",
  ".env.example",
]);

const KNOWN_FILE_EXT_RE =
  /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs|json|jsonl|jsonc|md|mdx|txt|log|csv|tsv|yaml|yml|toml|ini|conf|cfg|env|xml|html|htm|css|scss|sass|less|svg|png|jpg|jpeg|webp|gif|bmp|ico|pdf|doc|docx|xls|xlsx|ppt|pptx|rs|py|pyi|go|java|kt|kts|swift|c|cc|cpp|cxx|h|hpp|cs|rb|php|sh|bash|zsh|fish|ps1|bat|cmd|sql|graphql|gql|proto|tf|tfvars|hcl|vue|svelte|astro|astro|prisma|lock|plist|xcconfig|gradle|cmake|mk|diff|patch|zip|tar|gz|tgz|dmg|pkg|wasm|db|sqlite|sqlite3)$/i;

export const MENTION_BOUNDARY_BEFORE_RE =
  /^[\s([{"'`，。、；：？！（）【】《》“”‘’—–-]$/;
const TOKEN_STOP_CHAR_RE = /[\s"'`<>()[\]{}，。、；：？！（）【】《》“”‘’…—]/;

const NON_FILE_IDENTIFIERS = new Set([
  "console.log",
  "math.log",
  "process.env",
]);

function parseQuotedStringAtStart(
  src: string,
  quoteOffset: number
): { end: number; value: string } | null {
  const len = src.length;
  if (quoteOffset >= len || src[quoteOffset] !== '"') return null;
  let j = quoteOffset + 1;
  let unescaped = "";
  let closed = false;
  while (j < len) {
    const ch = src[j];
    if (ch === "\\" && j + 1 < len && src[j + 1] === '"') {
      unescaped += '"';
      j += 2;
      continue;
    }
    if (ch === '"') {
      closed = true;
      j += 1;
      break;
    }
    if (ch === "\n") break;
    unescaped += ch;
    j += 1;
  }
  if (!closed) return null;
  const cleanPath = unescaped.trim();
  if (!cleanPath) return null;
  return { end: j, value: cleanPath };
}

/**
 * Attempts to parse a single Pi CLI file/folder token starting strictly at index 0 of `src`:
 * - Pi 1.11.0 plain quoted path: `"path with spaces/file.md"`
 * - Pi 1.11.0 plain unquoted path: `src/App.tsx`, `docs/`, `/tmp/file.pdf`, `~/a.md`
 * - Legacy Pi <=1.10.0 `@path` / `@"path with spaces"` mentions (backward compatibility)
 */
export function matchFileMentionAtStart(
  src: string,
  options?: { allowPlain?: boolean }
): ParsedFileMention | null {
  if (!src) return null;
  const len = src.length;
  const allowPlain = options?.allowPlain ?? false;

  // 1. Legacy `@` mention: `@"path with spaces"` or `@path`
  if (src[0] === "@") {
    if (len > 1 && src[1] === '"') {
      const quoted = parseQuotedStringAtStart(src, 1);
      if (quoted) {
        const info = splitPathDisplay(quoted.value);
        return {
          start: 0,
          end: quoted.end,
          raw: src.slice(0, quoted.end),
          path: quoted.value,
          name: info.name,
          parentDir: info.parentDir,
          isDir: info.isDir,
        };
      }
      return null;
    }

    let j = 1;
    while (j < len && !TOKEN_STOP_CHAR_RE.test(src[j])) {
      j += 1;
    }
    let end = j;
    while (end > 1 && /[.,;:!?]/.test(src[end - 1])) {
      end -= 1;
    }
    const candidate = src.slice(1, end);
    if (!isLikelyFileMentionPath(candidate)) {
      return null;
    }
    const info = splitPathDisplay(candidate);
    return {
      start: 0,
      end,
      raw: src.slice(0, end),
      path: candidate,
      name: info.name,
      parentDir: info.parentDir,
      isDir: info.isDir,
    };
  }

  if (!allowPlain) return null;

  // 2. Pi 1.11.0 plain quoted path: `"docs/design spec.md"` or paths with Unicode spaces (U+3000)
  if (src[0] === '"') {
    const quoted = parseQuotedStringAtStart(src, 0);
    if (quoted && isLikelyPlainFileToken(quoted.value)) {
      const info = splitPathDisplay(quoted.value);
      return {
        start: 0,
        end: quoted.end,
        raw: src.slice(0, quoted.end),
        path: quoted.value,
        name: info.name,
        parentDir: info.parentDir,
        isDir: info.isDir,
      };
    }
    return null;
  }

  // 3. Pi 1.11.0 plain unquoted path: `src/App.tsx`, `docs/`, `/tmp/file.pdf`, `~/notes.md`
  let j = 0;
  while (j < len && !TOKEN_STOP_CHAR_RE.test(src[j])) {
    j += 1;
  }
  let end = j;
  while (end > 0 && /[.,;:!?]/.test(src[end - 1])) {
    end -= 1;
  }
  const candidate = src.slice(0, end);
  if (
    !candidate ||
    candidate.includes("@") ||
    !isLikelyPlainFileToken(candidate)
  ) {
    return null;
  }
  const info = splitPathDisplay(candidate);
  return {
    start: 0,
    end,
    raw: src.slice(0, end),
    path: candidate,
    name: info.name,
    parentDir: info.parentDir,
    isDir: info.isDir,
  };
}

/**
 * Stricter check for unquoted plain paths (without `@`) so normal user prose
 * (`刷/`, `/cdn`, `刷新/cdn`, `2026/12/22`, `红/绿/蓝`), URLs, and code identifiers
 * (`console.log`) are never mistaken for file or folder blocks.
 */
function isLikelyPlainFileToken(candidate: string): boolean {
  if (!candidate || candidate.length > 512) return false;
  if (/^(?:https?:|ftp:|mailto:|data:|javascript:|www\.)/i.test(candidate)) {
    return false;
  }
  if (NON_FILE_IDENTIFIERS.has(candidate.toLowerCase())) {
    return false;
  }

  const withoutLine = candidate.replace(/:\d+(?:-\d+)?$/, "");

  // Explicit relative, home, or Windows drive anchors (`./docs/`, `../a.ts`, `~/notes.md`, `C:\dir\`)
  if (
    withoutLine.startsWith("./") ||
    withoutLine.startsWith("../") ||
    withoutLine.startsWith("~/") ||
    /^[a-zA-Z]:[\\/]/.test(withoutLine)
  ) {
    const rest = withoutLine
      .replace(/^(?:\.\.\/|\.\/|~\/|[a-zA-Z]:[\\/])/, "")
      .replace(/[\\/]+$/, "");
    return rest.length > 0;
  }

  // Absolute POSIX paths: require >= 2 segments (`/Users/alice/app`, `/workspace/demo/`)
  // or a known file extension (`/foo.txt`) so single-segment routes like `/cdn` stay plain text.
  if (withoutLine.startsWith("/")) {
    const segments = withoutLine.split("/").filter(Boolean);
    if (segments.length === 0) return false;
    if (segments.length >= 2) return true;
    return KNOWN_FILE_EXT_RE.test(withoutLine);
  }

  // Trailing directory slash without explicit anchor: require >= 2 segments (`src/components/`)
  // so short prose like `刷/` or `yes/` is NEVER mistaken for a folder.
  if (withoutLine.endsWith("/") || withoutLine.endsWith("\\")) {
    const segments = withoutLine.split(/[\\/]/).filter(Boolean);
    return segments.length >= 2;
  }

  // Relative path with `/` or `\`: require a known file extension or known extensionless filename
  // so `刷新/cdn`, `2026/12/22`, and `红/绿/蓝` stay plain text.
  if (/[\\/]/.test(withoutLine)) {
    if (KNOWN_FILE_EXT_RE.test(withoutLine)) return true;
    return KNOWN_EXTENSIONLESS_FILES.has(basename(withoutLine).toLowerCase());
  }

  // Bare filename without slash: only accept known file extensions (e.g. `README.md`, `App.tsx`)
  return KNOWN_FILE_EXT_RE.test(withoutLine);
}

export function splitPathDisplay(rawPath: string): {
  name: string;
  parentDir: string | null;
  isDir: boolean;
} {
  const clean = rawPath.trim();
  const isDir = clean.endsWith("/") || clean.endsWith("\\");
  const withoutTrailing = clean.replace(/[\\/]+$/, "");
  const norm = withoutTrailing.replace(/\\/g, "/");
  const slash = norm.lastIndexOf("/");
  if (slash === -1) {
    return {
      name: norm || clean,
      parentDir: null,
      isDir,
    };
  }
  const name = norm.slice(slash + 1) || norm;
  const parent = norm.slice(0, slash);
  return {
    name,
    parentDir: parent || "/",
    isDir,
  };
}

/**
 * Determines whether an unquoted `@<candidate>` token is genuinely a Pi CLI file/folder
 * mention rather than a social handle (`@alice`) or npm scoped package (`@types/react`).
 */
export function isLikelyFileMentionPath(candidate: string): boolean {
  if (!candidate || candidate.length > 512) return false;
  if (/^(?:https?:|mailto:|data:|javascript:)/i.test(candidate)) return false;

  // Explicit path anchors or trailing directory slash
  if (
    candidate.startsWith("/") ||
    candidate.startsWith("~/") ||
    candidate.startsWith("./") ||
    candidate.startsWith("../") ||
    /^[a-zA-Z]:[\\/]/.test(candidate) ||
    candidate.endsWith("/") ||
    candidate.endsWith("\\")
  ) {
    return candidate.length > 1;
  }

  // Known file extension (with or without path separators, optional `:line` suffix)
  const withoutLine = candidate.replace(/:\d+(?:-\d+)?$/, "");
  if (KNOWN_FILE_EXT_RE.test(withoutLine)) {
    return true;
  }

  // Known extensionless filenames (e.g. `Makefile`, `src/Dockerfile`, `.gitignore`)
  const leaf = basename(withoutLine).toLowerCase();
  if (KNOWN_EXTENSIONLESS_FILES.has(leaf)) {
    return true;
  }

  // Deep relative path with >= 2 slashes (e.g. `src/components/Button`) — avoids 1-slash npm `@scope/pkg`
  const slashCount = (withoutLine.match(/[\\/]/g) ?? []).length;
  if (slashCount >= 2) {
    return true;
  }

  return false;
}

/**
 * Finds all Pi CLI file/folder references inside `text`:
 * - Legacy `@path` / `@"path with spaces"` mentions
 * - Pi 1.11.0 plain-path references (`src/App.tsx`, `docs/`, `"docs/design spec.md"`, `/tmp/a.pdf`)
 * Respects fenced code blocks and inline backtick code spans when `skipCode` is true.
 */
export function findFileMentionsInText(
  text: string,
  options?: { skipCode?: boolean; includePlain?: boolean }
): ParsedFileMention[] {
  if (!text) return [];

  const skipCode = options?.skipCode ?? false;
  const includePlain = options?.includePlain ?? false;
  if (!includePlain && !text.includes("@")) return [];

  const results: ParsedFileMention[] = [];
  const len = text.length;
  let i = 0;

  while (i < len) {
    // Optionally skip fenced code blocks and inline backticks
    if (skipCode && text[i] === "`") {
      if (text.startsWith("```", i)) {
        const closeFence = text.indexOf("```", i + 3);
        i = closeFence === -1 ? len : closeFence + 3;
        continue;
      }
      const closeTick = text.indexOf("`", i + 1);
      if (closeTick !== -1 && !text.slice(i + 1, closeTick).includes("\n")) {
        i = closeTick + 1;
        continue;
      }
    }

    const prevChar = i === 0 ? "" : text[i - 1];
    const atBoundary = i === 0 || MENTION_BOUNDARY_BEFORE_RE.test(prevChar);

    if (atBoundary) {
      // Skip explicit URLs so we never extract `/path/file.html` out of `https://...`
      if (/^(?:https?:|ftp:|mailto:)/i.test(text.slice(i, i + 8))) {
        while (i < len && !/\s/.test(text[i])) i += 1;
        continue;
      }

      if (text[i] === "@") {
        const matched = matchFileMentionAtStart(text.slice(i), { allowPlain: false });
        if (matched) {
          results.push({
            ...matched,
            start: i,
            end: i + matched.end,
          });
          i += matched.end;
          continue;
        }
      } else if (includePlain && !TOKEN_STOP_CHAR_RE.test(text[i])) {
        const matched = matchFileMentionAtStart(text.slice(i), { allowPlain: true });
        if (matched) {
          results.push({
            ...matched,
            start: i,
            end: i + matched.end,
          });
          i += matched.end;
          continue;
        }
      } else if (includePlain && text[i] === '"') {
        const matched = matchFileMentionAtStart(text.slice(i), { allowPlain: true });
        if (matched) {
          results.push({
            ...matched,
            start: i,
            end: i + matched.end,
          });
          i += matched.end;
          continue;
        }
      }
    }
    i += 1;
  }

  return results;
}

/**
 * Removes `[start, end)` from `text` cleanly, collapsing any redundant adjacent space
 * created by removing an inline `@file` token.
 */
export function removeMentionRange(
  text: string,
  start: number,
  end: number
): { text: string; cursor: number } {
  let cutStart = Math.max(0, start);
  let cutEnd = Math.min(text.length, end);

  const hasSpaceBefore = cutStart > 0 && text[cutStart - 1] === " ";
  const hasSpaceAfter = cutEnd < text.length && text[cutEnd] === " ";

  if (hasSpaceBefore && hasSpaceAfter) {
    cutEnd += 1;
    if (cutEnd === text.length || text[cutEnd] === "\n") {
      cutStart -= 1;
    }
  } else if (hasSpaceAfter && (cutStart === 0 || text[cutStart - 1] === "\n")) {
    cutEnd += 1;
  } else if (hasSpaceBefore && (cutEnd === text.length || text[cutEnd] === "\n")) {
    cutStart -= 1;
  }

  return {
    text: text.slice(0, cutStart) + text.slice(cutEnd),
    cursor: cutStart,
  };
}

/**
 * Atomic Backspace / Delete detection for inline `@file` mentions in the Composer textarea.
 * When the caret touches or sits inside an `@file` token, returns the updated text & cursor
 * after removing the entire token in one keystroke; otherwise returns `null`.
 */
export function findAtomicFileMentionDeletion(
  text: string,
  selStart: number,
  selEnd: number,
  direction: "backward" | "forward"
): { text: string; cursor: number; removed: ParsedFileMention } | null {
  if (selStart !== selEnd) return null;
  const cursor = selStart;
  const mentions = findFileMentionsInText(text, { skipCode: false });
  if (mentions.length === 0) return null;

  for (const m of mentions) {
    if (direction === "backward") {
      // Directly at end of token, right after 1 trailing space following token, or inside token
      const rightAfterTrailingSpace =
        cursor === m.end + 1 && text[m.end] === " ";
      if (
        (cursor > m.start && cursor <= m.end) ||
        rightAfterTrailingSpace
      ) {
        const res = removeMentionRange(text, m.start, m.end);
        return { ...res, removed: m };
      }
    } else {
      // Forward Delete: directly before token or inside token
      if (cursor >= m.start && cursor < m.end) {
        const res = removeMentionRange(text, m.start, m.end);
        return { ...res, removed: m };
      }
    }
  }
  return null;
}

/**
 * Splits leading standalone file/folder references from a sent user message so they render
 * as structured File Attachment Blocks at the top of the user bubble, while leaving
 * mid-sentence file references intact for inline file-block rendering.
 *
 * Supports both Pi 1.11.0 plain-path lines and legacy Pi <=1.10.0 `@`-prefixed lines:
 * - `"src/App.tsx docs/\n\nReview these"` -> leading: [App.tsx, docs/], body: "Review these"
 * - `"@src/App.tsx @docs/\n\nReview these"` -> leading: [App.tsx, docs/], body: "Review these"
 * - `"src/App.tsx"` -> leading: [App.tsx], body: ""
 * - `"Compare @a.ts and @b.ts"` -> leading: [], body: "Compare @a.ts and @b.ts"
 */
export function splitLeadingFileMentions(text: string): {
  leadingFiles: ParsedFileMention[];
  bodyText: string;
} {
  const trimmed = text.trim();
  if (!trimmed) {
    return { leadingFiles: [], bodyText: text };
  }

  const firstNewline = trimmed.indexOf("\n");
  const firstLine = firstNewline === -1 ? trimmed : trimmed.slice(0, firstNewline);
  const mentions = findFileMentionsInText(firstLine, {
    skipCode: false,
    includePlain: true,
  });
  if (mentions.length === 0) {
    return { leadingFiles: [], bodyText: text };
  }

  // Verify the entire first line consists ONLY of file references and whitespace
  let cursor = 0;
  for (const m of mentions) {
    if (firstLine.slice(cursor, m.start).trim().length > 0) {
      return { leadingFiles: [], bodyText: text };
    }
    cursor = m.end;
  }
  if (firstLine.slice(cursor).trim().length > 0) {
    return { leadingFiles: [], bodyText: text };
  }

  const rest =
    firstNewline === -1 ? "" : trimmed.slice(firstNewline + 1).replace(/^\n+/, "");
  return {
    leadingFiles: mentions,
    bodyText: rest,
  };
}

/**
 * Helper to create a structured `ComposerFileAttachment` payload from a raw or resolved path.
 */
export function buildComposerFileAttachment(
  rawPath: string,
  options?: { cwd?: string | null; isDir?: boolean }
): {
  id: string;
  path: string;
  displayPath: string;
  name: string;
  parentDir: string | null;
  isDir: boolean;
} {
  const trimmed = rawPath.trim();
  const norm = trimmed.replace(/\\/g, "/");
  const normCwd = options?.cwd?.replace(/\\/g, "/") ?? null;
  const rel = formatRelativeToWorkspace(norm, normCwd);
  const isDir = Boolean(options?.isDir || trimmed.endsWith("/") || trimmed.endsWith("\\"));
  let displayPath = rel ?? trimmed;
  if (isDir && !displayPath.endsWith("/") && !displayPath.endsWith("\\")) {
    displayPath = `${displayPath}/`;
  }
  const info = splitPathDisplay(displayPath);
  return {
    id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    path: trimmed,
    displayPath,
    name: info.name,
    parentDir: info.parentDir,
    isDir,
  };
}
