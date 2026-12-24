/**
 * Pure detection & normalization helpers for link and file right-click targets
 * across Markdown messages, tool calls, bash outputs, and config path labels.
 */
import type { ToolCallContent } from "../protocol/pi-rpc";

export interface LinkTarget {
  url: string;
  kind: "http" | "mailto";
}

export interface FileTarget {
  path: string;
  lineSpec?: string;
  displayName: string;
}

export type ToolCallContextTarget =
  | { kind: "file"; path: string; lineSpec?: string }
  | { kind: "link"; url: string };

const KNOWN_FILE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "mts",
  "cts",
  "rs",
  "py",
  "go",
  "rb",
  "java",
  "kt",
  "kts",
  "swift",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hh",
  "hpp",
  "cs",
  "php",
  "lua",
  "zig",
  "css",
  "scss",
  "sass",
  "less",
  "html",
  "htm",
  "vue",
  "svelte",
  "xml",
  "svg",
  "json",
  "jsonc",
  "jsonl",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "cfg",
  "md",
  "mdx",
  "txt",
  "log",
  "csv",
  "tsv",
  "sh",
  "zsh",
  "bash",
  "fish",
  "ps1",
  "bat",
  "cmd",
  "sql",
  "graphql",
  "gql",
  "proto",
  "lock",
  "env",
  "gitignore",
  "dockerignore",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "ico",
  "icns",
  "pdf",
  "zip",
  "tar",
  "gz",
  "dmg",
  "app",
  "exe",
  "msi",
]);

const KNOWN_EXTENSIONLESS_FILES = new Set([
  "Makefile",
  "Dockerfile",
  "Containerfile",
  "Procfile",
  "LICENSE",
  "README",
  "CHANGELOG",
  "Gemfile",
  "Podfile",
  "Brewfile",
  "Cargo.lock",
]);

const MIME_PREFIXES = new Set([
  "text",
  "image",
  "audio",
  "video",
  "application",
  "font",
  "multipart",
]);

const NON_FILE_CODE_IDENTIFIERS = new Set([
  "console.log",
  "math.log",
  "process.env",
]);

function extractBasename(p: string): string {
  const clean = p.replace(/[\\/]+$/, "");
  if (!clean) return p;
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? clean;
}

/**
 * Decodes a `file://...` URI (optionally carrying `#L10-L20`) into a clean local path.
 */
export function decodeFileUriPath(raw: string): { path: string; lineSpec?: string } | null {
  const trimmed = raw.trim();
  if (!/^file:\/\//i.test(trimmed)) return null;
  let rest = trimmed.replace(/^file:\/\//i, "");
  if (/^localhost\//i.test(rest)) {
    rest = rest.slice("localhost".length);
  }
  let lineSpec: string | undefined;
  const hashIdx = rest.indexOf("#");
  if (hashIdx !== -1) {
    const hash = rest.slice(hashIdx + 1);
    if (/^L?\d+(?:-L?\d+)?$/i.test(hash)) {
      lineSpec = hash;
    }
    rest = rest.slice(0, hashIdx);
  }
  const queryIdx = rest.indexOf("?");
  if (queryIdx !== -1) {
    rest = rest.slice(0, queryIdx);
  }
  try {
    rest = decodeURIComponent(rest);
  } catch {
    // Keep raw path if percent-encoding is malformed
  }
  // Normalize Windows file URLs (`file:///C:/Users/...` -> `C:/Users/...`)
  if (/^\/[A-Za-z]:\//.test(rest)) {
    rest = rest.slice(1);
  }
  if (!rest || (!rest.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(rest))) return null;
  return { path: rest, lineSpec };
}

/**
 * Parses a Markdown link `href` pointing to a local file or folder:
 * supports `file://...`, absolute POSIX paths (`/a/b.md`), home paths (`~/a.md`),
 * and relative workspace paths (`docs/spec.md`, `./spec.md`, `docs/中文.md#L10-L20`).
 * Strictly rejects unsafe URI schemes (`javascript:`, `data:`, `vbscript:`),
 * web URLs (`http:`, `https:`, `mailto:`), protocol-relative URLs (`//...`), and bare `#anchors`.
 */
export function parseMarkdownFileHref(
  raw: string
): { path: string; lineSpec?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) {
    return null;
  }

  if (/^file:\/\//i.test(trimmed)) {
    return decodeFileUriPath(trimmed);
  }

  // Strip optional `#...` fragment (keeping `#L10` / `#L10-L20` as `lineSpec`)
  let rest = trimmed;
  let lineSpec: string | undefined;
  const hashIdx = rest.indexOf("#");
  if (hashIdx !== -1) {
    const hash = rest.slice(hashIdx + 1);
    if (/^L?\d+(?:-L?\d+)?$/i.test(hash)) {
      lineSpec = hash;
    }
    rest = rest.slice(0, hashIdx);
  }

  const queryIdx = rest.indexOf("?");
  if (queryIdx !== -1) {
    rest = rest.slice(0, queryIdx);
  }

  // Strip optional trailing `:line` / `:start-end` / `:line:col` before checking URI schemes
  if (!lineSpec) {
    const sepIdx = Math.max(rest.lastIndexOf("/"), rest.lastIndexOf("\\"));
    const tail = rest.slice(sepIdx + 1);
    const colonMatch = tail.match(/:(\d+(?:[-:]\d+)?)$/);
    if (colonMatch) {
      lineSpec = colonMatch[1];
      rest = rest.slice(0, rest.length - colonMatch[0].length);
    }
  }

  // Reject any remaining URI scheme (`javascript:`, `data:`, `vbscript:`, `http:`, `https:`, `mailto:`, etc.)
  // while preserving Windows drive paths (`C:\...`, `C:/...`).
  if (!/^[a-zA-Z]:[\\/]/.test(rest) && /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rest)) {
    return null;
  }

  try {
    rest = decodeURIComponent(rest);
  } catch {
    // Keep raw path if percent-encoding is malformed
  }

  rest = rest.trim();
  if (!rest || /[\r\n\t\0]/.test(rest)) {
    return null;
  }
  return { path: rest, lineSpec };
}

/**
 * Parses an HTTP(S) or `mailto:` URL from raw link text or `href`.
 */
export function parseLinkTarget(raw: string): LinkTarget | null {
  const trimmed = raw.trim().replace(/^[<("'`]+|[>)"'`,.;!?]+$/g, "");
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^https?:\/\/[^\s/$.?#].\S*$/i.test(trimmed)) {
    return { url: trimmed, kind: "http" };
  }
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(trimmed)) {
    return { url: trimmed, kind: "mailto" };
  }
  return null;
}

/**
 * Parses a local file/directory path candidate from tool args, `file://` links,
 * `@file` mentions, or inline Markdown code spans.
 */
export function parseFileTarget(
  raw: string,
  options?: { allowBareFilename?: boolean; allowWhitespace?: boolean }
): FileTarget | null {
  const trimmed = raw.trim().replace(/^[`"'<]+|[`"'>]+$/g, "").trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (/[\r\n\t]/.test(trimmed)) return null;

  // Reject web/mailto/javascript URLs immediately
  if (/^(https?|mailto|javascript|data|vbscript|tel):/i.test(trimmed)) {
    return null;
  }

  // Handle `file://` URIs explicitly
  if (/^file:\/\//i.test(trimmed)) {
    const decoded = decodeFileUriPath(trimmed);
    if (!decoded) return null;
    return {
      path: decoded.path,
      lineSpec: decoded.lineSpec,
      displayName: extractBasename(decoded.path),
    };
  }

  // Strip leading `@` for Pi `@file` mentions
  let candidate = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
  if (!candidate) return null;

  // Extract optional `#L10-L20` or `:10` / `:10-20` / `:10:4` suffix
  let lineSpec: string | undefined;
  const hashMatch = candidate.match(/#(L\d+(?:-L?\d+)?)$/i);
  if (hashMatch) {
    lineSpec = hashMatch[1];
    candidate = candidate.slice(0, candidate.length - hashMatch[0].length);
  } else {
    const sepIdx = Math.max(candidate.lastIndexOf("/"), candidate.lastIndexOf("\\"));
    const tail = candidate.slice(sepIdx + 1);
    const colonMatch = tail.match(/:(\d+(?:[-:]\d+)?)$/);
    if (colonMatch) {
      lineSpec = colonMatch[1];
      candidate = candidate.slice(0, candidate.length - colonMatch[0].length);
    }
  }

  if (!candidate) return null;

  const isWindowsDriveRoot = /^[a-zA-Z]:[\\/]/.test(candidate);
  const isExplicitRoot =
    candidate.startsWith("/") ||
    candidate.startsWith("~/") ||
    candidate.startsWith("~\\") ||
    candidate.startsWith("./") ||
    candidate.startsWith(".\\") ||
    candidate.startsWith("../") ||
    candidate.startsWith("..\\") ||
    isWindowsDriveRoot;

  if (!options?.allowWhitespace && /\s/.test(candidate)) {
    // Allow spaces inside explicit absolute or `~/` paths (e.g. `/Applications/pi desktop.app`, `C:\Program Files\...`)
    if (!isExplicitRoot) return null;
  }

  // Reject shell flags, globs, or pure punctuation
  if (candidate.startsWith("-") || /[*?{}[\]|&;$<>]/.test(candidate)) {
    return null;
  }

  if (isExplicitRoot) {
    if (
      candidate === "/" ||
      candidate === "./" ||
      candidate === "../" ||
      candidate === ".\\" ||
      candidate === "..\\"
    ) {
      return null;
    }
    return {
      path: candidate,
      lineSpec,
      displayName: extractBasename(candidate),
    };
  }

  // Relative path containing `/` or `\` (e.g. `src/components/App.tsx`, `src\App.tsx`, `src-tauri/src/`)
  if (candidate.includes("/") || candidate.includes("\\")) {
    const parts = candidate.split(/[\\/]/).filter(Boolean);
    if (parts.length < 2) return null;
    // Reject MIME types like `text/plain`, `application/json`, `image/png`
    if (parts.length === 2 && MIME_PREFIXES.has(parts[0].toLowerCase())) {
      return null;
    }
    // Reject pure numeric ratios like `28/28` or dates `2026/12/11`
    if (parts.every((p) => /^\d+$/.test(p))) {
      return null;
    }
    // Reject scoped npm package names like `@scope/pkg` (unless originally had a file ext)
    if (trimmed.startsWith("@") && parts.length === 2 && !parts[1].includes(".")) {
      return null;
    }
    // Must contain only sensible path characters (including Unicode/CJK filenames and Windows separators)
    if (!/^[\p{L}\p{N}._@\-+/\\]+$/u.test(candidate)) {
      return null;
    }
    return {
      path: candidate,
      lineSpec,
      displayName: extractBasename(candidate),
    };
  }

  // Bare filename without `/` (e.g. `package.json`, `Cargo.toml`, `README.md`, `文档.md`)
  if (options?.allowBareFilename) {
    if (NON_FILE_CODE_IDENTIFIERS.has(candidate.toLowerCase())) {
      return null;
    }
    if (KNOWN_EXTENSIONLESS_FILES.has(candidate)) {
      return {
        path: candidate,
        lineSpec,
        displayName: candidate,
      };
    }
    const dotIdx = candidate.lastIndexOf(".");
    if (dotIdx > 0 && dotIdx < candidate.length - 1) {
      const ext = candidate.slice(dotIdx + 1).toLowerCase();
      const stem = candidate.slice(0, dotIdx);
      // Avoid matching `v1.9.0` or `foo.bar` JS property accesses
      if (
        KNOWN_FILE_EXTENSIONS.has(ext) &&
        !/^v?\d+(?:\.\d+)*$/i.test(candidate) &&
        /^[\p{L}\p{N}._\-+]+$/u.test(stem)
      ) {
        return {
          path: candidate,
          lineSpec,
          displayName: candidate,
        };
      }
    }
  }

  return null;
}

/**
 * Extracts a file or URL right-click target from a Pi `ToolCallContent`.
 */
export function extractToolCallTarget(
  call: Pick<ToolCallContent, "name" | "arguments">
): ToolCallContextTarget | null {
  const args = call.arguments;
  if (!args || typeof args !== "object") return null;

  const rawPath =
    (typeof args.path === "string" && args.path.trim()) ||
    (typeof args.file_path === "string" && args.file_path.trim()) ||
    (typeof args.filePath === "string" && args.filePath.trim()) ||
    (typeof args.Path === "string" && args.Path.trim()) ||
    (typeof args.dir === "string" && args.dir.trim()) ||
    (typeof args.directory === "string" && args.directory.trim()) ||
    (typeof args.target_file === "string" && args.target_file.trim()) ||
    (Array.isArray(args.paths) &&
      typeof args.paths[0] === "string" &&
      args.paths[0].trim()) ||
    null;

  if (rawPath) {
    const start =
      typeof args.start_line === "number"
        ? args.start_line
        : typeof args.startLine === "number"
        ? args.startLine
        : typeof args.offset === "number"
        ? args.offset
        : null;
    const end =
      typeof args.end_line === "number"
        ? args.end_line
        : typeof args.endLine === "number"
        ? args.endLine
        : typeof args.offset === "number" && typeof args.limit === "number" && args.limit > 1
        ? args.offset + args.limit - 1
        : null;
    const lineSpec =
      start !== null && start >= 1
        ? end !== null && end > start
          ? `${Math.floor(start)}-${Math.floor(end)}`
          : `${Math.floor(start)}`
        : undefined;
    return { kind: "file", path: rawPath, lineSpec };
  }

  if (typeof args.url === "string") {
    const parsed = parseLinkTarget(args.url);
    if (parsed) {
      return { kind: "link", url: parsed.url };
    }
  }

  return null;
}

/**
 * Returns a clean workspace-relative path when `absPath` lives inside `cwd`.
 */
export function formatRelativeToWorkspace(
  absPath: string,
  cwd: string | null | undefined
): string | null {
  if (!absPath || !cwd) return null;
  const normAbs = absPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const normCwd = cwd.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normCwd) return null;
  const cmpAbs = /^[A-Za-z]:\//.test(normAbs)
    ? normAbs[0].toLowerCase() + normAbs.slice(1)
    : normAbs;
  const cmpCwd = /^[A-Za-z]:\//.test(normCwd)
    ? normCwd[0].toLowerCase() + normCwd.slice(1)
    : normCwd;
  if (cmpAbs === cmpCwd) return null;
  if (cmpAbs.startsWith(`${cmpCwd}/`)) {
    return normAbs.slice(normCwd.length + 1);
  }
  return null;
}
