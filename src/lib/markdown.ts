import { Marked } from "marked";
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

function createMarkedInstance(breaks: boolean): Marked {
  const renderer = new Marked().defaults.renderer ?? undefined;
  return new Marked({
    gfm: true,
    breaks,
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
}

const markedStandard = createMarkedInstance(false);
const markedWithBreaks = createMarkedInstance(true);

// Bounded LRU cache so virtualized scrolling & fast minimap scrubbing never re-run
// synchronous marked + highlight.js parses on previously rendered messages.
const MARKDOWN_CACHE_LIMIT = 600;
const markdownCache = new Map<string, string>();

export function renderMarkdown(
  source: string,
  options?: { breaks?: boolean }
): string {
  if (!source) return "";
  const breaks = Boolean(options?.breaks);
  const cacheKey = `${breaks ? "b:" : "n:"}${source}`;
  const cached = markdownCache.get(cacheKey);
  if (cached !== undefined) {
    // Refresh recency (LRU)
    markdownCache.delete(cacheKey);
    markdownCache.set(cacheKey, cached);
    return cached;
  }

  const instance = breaks ? markedWithBreaks : markedStandard;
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
