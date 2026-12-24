import { Marked, type TokenizerAndRendererExtension } from "marked";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scss from "highlight.js/lib/languages/scss";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { parseMarkdownFileHref } from "./context-targets";
import {
  MENTION_BOUNDARY_BEFORE_RE,
  matchFileMentionAtStart,
} from "./file-mentions";

const LANGS: Record<string, Parameters<typeof hljs.registerLanguage>[1]> = {
  bash,
  sh: bash,
  zsh: bash,
  c,
  cpp,
  cc: cpp,
  css,
  diff,
  patch: diff,
  dockerfile,
  docker: dockerfile,
  go,
  toml: ini,
  ini,
  java,
  javascript,
  js: javascript,
  jsx: javascript,
  json,
  kotlin,
  kt: kotlin,
  markdown,
  md: markdown,
  python,
  py: python,
  ruby,
  rb: ruby,
  rust,
  rs: rust,
  scss,
  shell,
  sql,
  swift,
  typescript,
  ts: typescript,
  tsx: typescript,
  xml,
  html: xml,
  svg: xml,
  yaml,
  yml: yaml,
};

for (const [name, mod] of Object.entries(LANGS)) {
  hljs.registerLanguage(name, mod);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const INLINE_FILE_ICON_SVG =
  '<svg class="pi-inline-file-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>';

const INLINE_FOLDER_ICON_SVG =
  '<svg class="pi-inline-file-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';

/**
 * Matches bare autolinks strictly within ASCII URL characters so CJK prose and
 * fullwidth punctuation (`，。、；：！？（）【】《》「」『』`) immediately terminate
 * the link instead of being swallowed by marked's default `[^\s<]*` GFM rule.
 */
const BARE_URL_RE =
  /^(?:((?:https?|ftp):\/\/)(?:\[[0-9a-fA-F:]+\]|(?:[a-zA-Z0-9-]+\.)*[a-zA-Z0-9-]+)(?::\d{1,5})?(?:[/?#][^\s<>"'`\u0080-\uFFFF]*)?|(www\.)[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?::\d{1,5})?(?:[/?#][^\s<>"'`\u0080-\uFFFF]*)?|([A-Za-z0-9._+-]+@[a-zA-Z0-9-_]+(?:\.[a-zA-Z0-9-_]+)+))/i;

function trimBareUrlTrailing(rawUrl: string): string {
  let url = rawUrl;
  while (url.length > 0) {
    const prev = url;
    // Strip standard trailing prose punctuation
    url = url.replace(/[.,:;!?*~]+$/, "");
    // Strip unmatched closing brackets/parentheses while preserving balanced ones (e.g. Wikipedia URLs)
    const pairs: Array<[string, string]> = [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ];
    for (const [openCh, closeCh] of pairs) {
      while (url.endsWith(closeCh)) {
        let opens = 0;
        let closes = 0;
        for (let i = 0; i < url.length; i++) {
          if (url[i] === openCh) opens++;
          else if (url[i] === closeCh) closes++;
        }
        if (closes > opens) {
          url = url.slice(0, -1);
        } else {
          break;
        }
      }
    }
    if (url === prev) break;
  }
  return url;
}

interface PiFileMentionToken {
  type: "piFileMention";
  raw: string;
  path: string;
  name: string;
  parentDir: string | null;
  isDir: boolean;
}

const piFileMentionExtension: TokenizerAndRendererExtension = {
  name: "piFileMention",
  level: "inline",
  start(src: string) {
    const len = src.length;
    let i = 0;
    while (i < len) {
      const ch = src[i];
      if (ch === "`") {
        if (src.startsWith("```", i)) {
          const close = src.indexOf("```", i + 3);
          i = close === -1 ? len : close + 3;
          continue;
        }
        const close = src.indexOf("`", i + 1);
        if (close !== -1 && !src.slice(i + 1, close).includes("\n")) {
          i = close + 1;
          continue;
        }
      }
      const atBoundary = i === 0 || MENTION_BOUNDARY_BEFORE_RE.test(src[i - 1]);
      if (atBoundary) {
        if (/^(?:https?:|ftp:|mailto:)/i.test(src.slice(i, i + 8))) {
          while (i < len && !/\s/.test(src[i])) i += 1;
          continue;
        }
        if (ch === "@" && matchFileMentionAtStart(src.slice(i), { allowPlain: false })) {
          return i;
        }
        if (
          ch === '"' &&
          matchFileMentionAtStart(src.slice(i), { allowPlain: true })
        ) {
          return i;
        }
        if (
          ch !== "@" &&
          ch !== '"' &&
          ch !== "[" &&
          !(i >= 2 && src[i - 1] === "(" && src[i - 2] === "]")
        ) {
          const plain = matchFileMentionAtStart(src.slice(i), { allowPlain: true });
          // For inline Markdown rendering without `@`, require a path separator (`/`, `\`)
          // so ordinary bare filenames or prose don't unexpectedly turn into inline chips.
          if (plain && /[\\/]/.test(plain.path)) {
            return i;
          }
        }
      }
      i += 1;
    }
    return -1;
  },
  tokenizer(src: string, tokens) {
    // Guard against mid-word matches or Markdown link targets `](path)`
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === "text" && prev.raw.length > 0) {
      if (prev.raw.endsWith("](")) return undefined;
      const lastChar = prev.raw[prev.raw.length - 1];
      if (!MENTION_BOUNDARY_BEFORE_RE.test(lastChar)) {
        return undefined;
      }
    }
    const isLegacyAt = src.startsWith("@");
    const matched = matchFileMentionAtStart(src, { allowPlain: !isLegacyAt });
    if (!matched) return undefined;
    if (!isLegacyAt && !src.startsWith('"') && !/[\\/]/.test(matched.path)) {
      return undefined;
    }
    const token: PiFileMentionToken = {
      type: "piFileMention",
      raw: matched.raw,
      path: matched.path,
      name: matched.name,
      parentDir: matched.parentDir,
      isDir: matched.isDir,
    };
    return token;
  },
  renderer(token) {
    const t = token as unknown as PiFileMentionToken;
    const safePath = escapeHtml(t.path);
    const safeName = escapeHtml(t.name);
    const icon = t.isDir ? INLINE_FOLDER_ICON_SVG : INLINE_FILE_ICON_SVG;
    const dirAttr = t.isDir ? ' data-file-dir="true"' : "";
    return `<a href="#" class="pi-inline-file-block" data-file-link="${safePath}" data-context-file="${safePath}"${dirAttr} title="${safePath}">${icon}<span class="pi-inline-file-name">${safeName}</span></a>`;
  },
};

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function formatLinkTargetSuffix(labelHtml: string, rawHref: string): string {
  if (!rawHref) return "";
  const plainLabel = stripHtmlTags(labelHtml).trim();
  if (plainLabel === rawHref || `mailto:${plainLabel}` === rawHref) {
    return "";
  }
  return `<span class="pi-markdown-link-url"> (${escapeHtml(rawHref)})</span>`;
}

function createMarkedInstance(
  breaks: boolean,
  fileChips: boolean,
  showLinkUrls: boolean
): Marked {
  const renderer = new Marked().defaults.renderer ?? undefined;
  const instance = new Marked({
    gfm: true,
    breaks,
    tokenizer: {
      url(src: string) {
        const cap = BARE_URL_RE.exec(src);
        if (!cap) return undefined;

        const isEmail = Boolean(cap[3]);
        const raw = isEmail ? cap[0] : trimBareUrlTrailing(cap[0]);
        if (!raw) return undefined;

        const href = isEmail
          ? `mailto:${raw}`
          : cap[2]
          ? `http://${raw}`
          : raw;

        return {
          type: "link",
          raw,
          text: raw,
          href,
          tokens: [
            {
              type: "text",
              raw,
              text: raw,
            },
          ],
        };
      },
    },
    renderer: {
      ...renderer,
      code({ text, lang }: { text: string; lang?: string }) {
        const language = (lang || "").trim().split(/\s+/)[0]?.toLowerCase() || "";
        let highlighted: string;
        if (language && hljs.getLanguage(language)) {
          try {
            highlighted = hljs.highlight(text, { language, ignoreIllegals: true }).value;
          } catch {
            highlighted = escapeHtml(text);
          }
        } else {
          highlighted = escapeHtml(text);
        }
        const displayLang = escapeHtml(language || "text");
        const encoded = encodeURIComponent(text);
        return `<div class="pi-codeblock" data-code="${encoded}">
        <div class="pi-codeblock-head">
          <span class="pi-codeblock-lang">${displayLang}</span>
          <button type="button" class="pi-codeblock-copy" data-copy-code="true">Copy</button>
        </div>
        <pre><code class="hljs language-${displayLang}">${highlighted}</code></pre>
      </div>`;
      },
      link({ href, title, text }: { href: string; title?: string | null; text: string }) {
        const raw = (href || "").trim();
        const safeTitle = title ? ` title="${escapeHtml(title)}"` : "";
        const targetSuffix = showLinkUrls ? formatLinkTargetSuffix(text, raw) : "";
        if (/^(https?:|mailto:)/i.test(raw)) {
          const safeHref = escapeHtml(raw);
          return `<a href="${safeHref}"${safeTitle} target="_blank" rel="noopener noreferrer" data-external-link="${safeHref}">${text}</a>${targetSuffix}`;
        }
        const localFile = parseMarkdownFileHref(raw);
        if (localFile) {
          const lineAttr = localFile.lineSpec
            ? ` data-file-line="${escapeHtml(localFile.lineSpec)}"`
            : "";
          return `<a href="#"${safeTitle} data-file-link="${escapeHtml(localFile.path)}"${lineAttr}>${text}</a>${targetSuffix}`;
        }
        // Pi 1.11.0: unopenable links render as plain text (never a dead clickable link; unsafe URIs stay neutralized)
        if (/^(?:javascript|vbscript|data):/i.test(raw)) {
          return text;
        }
        const fallbackSuffix = raw ? formatLinkTargetSuffix(text, raw) : "";
        return `${text}${fallbackSuffix}`;
      },
      image({ href, title, text }: { href: string; title?: string | null; text: string }) {
        const rawHref = (href || "").trim();
        const isSafeSrc =
          /^https?:\/\//i.test(rawHref) ||
          /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,/i.test(rawHref);
        if (!isSafeSrc) {
          return escapeHtml(text || rawHref);
        }
        const safeSrc = escapeHtml(rawHref);
        const safeAlt = escapeHtml(text || "");
        const safeTitle = title ? ` title="${escapeHtml(title)}"` : "";
        return `<img src="${safeSrc}" alt="${safeAlt}"${safeTitle} loading="lazy" referrerpolicy="no-referrer" />`;
      },
      html({ text }: { text: string }) {
        return escapeHtml(text);
      },
    },
  });
  if (fileChips) {
    instance.use({ extensions: [piFileMentionExtension] });
  }
  return instance;
}

const markedInstances = new Map<string, Marked>();
function getMarkedInstance(
  breaks: boolean,
  fileChips: boolean,
  showLinkUrls: boolean
): Marked {
  const key = `${breaks ? "b" : "n"}${fileChips ? "f" : ""}${showLinkUrls ? "u" : ""}`;
  let instance = markedInstances.get(key);
  if (!instance) {
    instance = createMarkedInstance(breaks, fileChips, showLinkUrls);
    markedInstances.set(key, instance);
  }
  return instance;
}

// Bounded LRU cache (capped by both entry count AND total char footprint) so
// virtualized scrolling & fast minimap scrubbing never re-run synchronous parses
// while huge thinking/assistant blocks can never balloon JS heap memory.
const MARKDOWN_CACHE_LIMIT = 400;
const MARKDOWN_CACHE_MAX_CHARS = 1_500_000;
const markdownCache = new Map<string, string>();
let markdownCacheChars = 0;

export function renderMarkdown(
  source: string,
  options?: {
    breaks?: boolean;
    fileChips?: boolean;
    showLinkUrls?: boolean;
    cache?: boolean;
  }
): string {
  if (!source) return "";
  const breaks = Boolean(options?.breaks);
  const fileChips = Boolean(options?.fileChips);
  const showLinkUrls = Boolean(options?.showLinkUrls);
  const useCache = options?.cache !== false;
  const cacheKey = useCache
    ? `${breaks ? "b" : "n"}${fileChips ? "f" : ""}${showLinkUrls ? "u" : ""}:${source}`
    : "";

  if (useCache) {
    const cached = markdownCache.get(cacheKey);
    if (cached !== undefined) {
      // Refresh recency (LRU)
      markdownCache.delete(cacheKey);
      markdownCache.set(cacheKey, cached);
      return cached;
    }
  }

  const instance = getMarkedInstance(breaks, fileChips, showLinkUrls);
  const html = instance.parse(source, { async: false }) as string;

  if (useCache) {
    const entrySize = cacheKey.length + html.length;
    if (entrySize <= MARKDOWN_CACHE_MAX_CHARS / 2) {
      while (
        markdownCache.size >= MARKDOWN_CACHE_LIMIT ||
        markdownCacheChars + entrySize > MARKDOWN_CACHE_MAX_CHARS
      ) {
        const oldest = markdownCache.entries().next().value as
          | [string, string]
          | undefined;
        if (!oldest) break;
        markdownCache.delete(oldest[0]);
        markdownCacheChars = Math.max(
          0,
          markdownCacheChars - (oldest[0].length + oldest[1].length)
        );
      }
      markdownCache.set(cacheKey, html);
      markdownCacheChars += entrySize;
    }
  }
  return html;
}
