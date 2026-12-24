import React, { useEffect, useMemo, useRef } from "react";
import { renderMarkdown } from "../../lib/markdown";
import { backend, isTauriRuntime } from "../../lib/tauri";
import { usePiStore } from "../../store/usePiStore";
import { useI18n } from "../../i18n";

export const MarkdownBody: React.FC<{
  text: string;
  className?: string;
  breaks?: boolean;
  fileChips?: boolean;
  streaming?: boolean;
}> = React.memo(
  ({
    text,
    className = "pi-markdown",
    breaks = false,
    fileChips = false,
    streaming = false,
  }) => {
    const { t } = useI18n();
    const showLinkUrls = usePiStore((s) => s.showLinkUrls);
    const containerRef = useRef<HTMLDivElement>(null);
    const html = useMemo(
      () =>
        renderMarkdown(text, {
          breaks,
          fileChips,
          showLinkUrls,
          cache: !streaming,
        }),
      [text, breaks, fileChips, showLinkUrls, streaming]
    );
  const copyLabel = t("common.copy");
  const copiedLabel = t("common.copied");
  const hasCopyCode = html.includes("data-copy-code");
  const hasInteractive =
    hasCopyCode ||
    html.includes("data-external-link") ||
    html.includes("data-file-link");

  useEffect(() => {
    if (!hasCopyCode) return;
    const el = containerRef.current;
    if (!el) return;
    el.querySelectorAll<HTMLButtonElement>("[data-copy-code]").forEach((btn) => {
      if (btn.dataset.copied !== "true") {
        btn.textContent = copyLabel;
      }
    });
  }, [html, hasCopyCode, copyLabel]);

  useEffect(() => {
    if (!hasInteractive) return;
    const el = containerRef.current;
    if (!el) return;
    const handleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const copyBtn = target.closest<HTMLButtonElement>("[data-copy-code]");
      if (copyBtn) {
        const wrapper = copyBtn.closest<HTMLElement>(".pi-codeblock");
        const raw = wrapper?.dataset.code;
        if (raw) {
          void backend.copyText(decodeURIComponent(raw));
          copyBtn.dataset.copied = "true";
          copyBtn.textContent = copiedLabel;
          setTimeout(() => {
            delete copyBtn.dataset.copied;
            copyBtn.textContent = copyLabel;
          }, 1500);
        }
        return;
      }

      const link = target.closest<HTMLAnchorElement>("a[data-external-link]");
      if (link) {
        const href = link.dataset.externalLink;
        if (href && /^(https?:|mailto:)/i.test(href)) {
          e.preventDefault();
          void backend.openExternalUrl(href);
        }
        return;
      }

      const fileLink = target.closest<HTMLAnchorElement>("a[data-file-link]");
      if (fileLink) {
        const rawPath = fileLink.dataset.fileLink;
        if (rawPath) {
          e.preventDefault();
          const cwd = usePiStore.getState().cwd || null;
          if (isTauriRuntime()) {
            void backend
              .resolveLocalPath(rawPath, cwd)
              .then((res) => {
                const targetPath = res.exists ? res.path : res.existingParent;
                if (targetPath) {
                  return backend.revealInFinder(targetPath);
                }
              })
              .catch(() => {});
          }
        }
      }
    };

    el.addEventListener("click", handleClick);
    return () => el.removeEventListener("click", handleClick);
  }, [html, hasInteractive, copyLabel, copiedLabel]);

  return (
    <div
      ref={containerRef}
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
