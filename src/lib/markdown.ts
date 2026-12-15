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
    let idx = src.indexOf("@");
    while (idx !== -1) {
      if (idx === 0 || MENTION_BOUNDARY_BEFORE_RE.test(src[idx - 1])) {
        if (matchFileMentionAtStart(src.slice(idx))) {
          return idx;
        }
      }
      idx = src.indexOf("@", idx + 1);
    }
    return -1;
  },
  tokenizer(src: string, tokens) {
    if (!src.startsWith("@")) return undefined;
    // Guard against mid-word `@` (e.g. `user@example.ts`) when Marked sliced right before `@`
    const prev = tokens[tokens.length - 1];
    if (prev && prev.type === "text" && prev.raw.length > 0) {
      const lastChar = prev.raw[prev.raw.length - 1];
      if (!MENTION_BOUNDARY_BEFORE_RE.test(lastChar)) {
        return undefined;
      }
    }
    const matched = matchFileMentionAtStart(src);
    if (!matched) return undefined;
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

function createMarkedInstance(breaks: boolean, fileChips: boolean): Marked {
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
        if (/^(https?:|mailto:)/i.test(raw)) {
          const safeHref = escapeHtml(raw);
          return `<a href="${safeHref}"${safeTitle} target="_blank" rel="noopener noreferrer" data-external-link="${safeHref}">${text}</a>`;
        }
        const localFile = parseMarkdownFileHref(raw);
        if (localFile) {
          const lineAttr = localFile.lineSpec
            ? ` data-file-line="${escapeHtml(localFile.lineSpec)}"`
            : "";
          return `<a href="#"${safeTitle} data-file-link="${escapeHtml(localFile.path)}"${lineAttr}>${text}</a>`;
        }
        return `<a href="#"${safeTitle}>${text}</a>`;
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

const markedStandard = createMarkedInstance(false, false);
const markedWithBreaks = createMarkedInstance(true, false);
const markedStandardFileChips = createMarkedInstance(false, true);
const markedWithBreaksFileChips = createMarkedInstance(true, true);

// Bounded LRU cache so virtualized scrolling & fast minimap scrubbing never re-run
// synchronous marked + highlight.js parses on previously rendered messages.
const MARKDOWN_CACHE_LIMIT = 600;
const markdownCache = new Map<string, string>();

export function renderMarkdown(
  source: string,
  options?: { breaks?: boolean; fileChips?: boolean }
): string {
  if (!source) return "";
  const breaks = Boolean(options?.breaks);
  const fileChips = Boolean(options?.fileChips);
  const cacheKey = `${breaks ? "b" : "n"}${fileChips ? "f" : ""}:${source}`;
  const cached = markdownCache.get(cacheKey);
  if (cached !== undefined) {
    // Refresh recency (LRU)
    markdownCache.delete(cacheKey);
    markdownCache.set(cacheKey, cached);
    return cached;
  }

  const instance = fileChips
    ? breaks
      ? markedWithBreaksFileChips
      : markedStandardFileChips
    : breaks
    ? markedWithBreaks
    : markedStandard;
  const html = instance.parse(source, { async: false }) as string;

  if (markdownCache.size >= MARKDOWN_CACHE_LIMIT) {
    const oldestKey = markdownCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownCache.delete(oldestKey);
    }
  }
  markdownCache.set(cacheKey, html);
  return html;
}
