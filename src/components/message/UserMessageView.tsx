import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import type { ImageContent, UserMessage } from "../../protocol/pi-rpc";
import { backend } from "../../lib/tauri";
import { splitLeadingFileMentions } from "../../lib/file-mentions";
import { useI18n } from "../../i18n";
import { Slot } from "../../sdk";
import {
  FileAttachmentBlock,
  ImageAttachmentBlock,
} from "../ui/AttachmentBlocks";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";
import { MarkdownBody } from "./MarkdownBody";

const USER_PROMPT_COLLAPSE_PX = 168; // ~7 lines at 14.5px * 1.6
const USER_PROMPT_OVERFLOW_BUFFER_PX = 28;
const USER_PROMPT_EXPANDED_MAX_PX = 460;

export const UserMessageView: React.FC<{ userMsg: UserMessage }> = React.memo(
  ({ userMsg }) => {
    const { t } = useI18n();
    const [copied, setCopied] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [isCollapsible, setIsCollapsible] = useState(false);
    const [naturalHeight, setNaturalHeight] = useState(0);
    const contentRef = useRef<HTMLDivElement>(null);

    const texts: string[] = [];
    const images: ImageContent[] = [];
    if (typeof userMsg.content === "string") {
      texts.push(userMsg.content);
    } else if (Array.isArray(userMsg.content)) {
      for (const b of userMsg.content) {
        if (b.type === "text") texts.push(b.text);
        else if (b.type === "image") images.push(b);
      }
    }
    const joined = texts.join("\n").trim();
    const { leadingFiles, bodyText } = useMemo(
      () => splitLeadingFileMentions(joined),
      [joined]
    );

    useEffect(() => {
      const el = contentRef.current;
      if (!el || !bodyText) {
        setIsCollapsible(false);
        setNaturalHeight(0);
        return;
      }
      // Short single-line plain messages cannot exceed 7 lines — skip ResizeObserver overhead
      const couldOverflow =
        bodyText.length > 140 ||
        bodyText.includes("\n") ||
        bodyText.includes("```") ||
        /^#{1,4}\s/m.test(bodyText);
      if (!couldOverflow) {
        setIsCollapsible(false);
        setNaturalHeight(0);
        return;
      }
      const measure = () => {
        const h = el.scrollHeight;
        setNaturalHeight(h);
        setIsCollapsible(
          h > USER_PROMPT_COLLAPSE_PX + USER_PROMPT_OVERFLOW_BUFFER_PX
        );
      };
      measure();
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }, [bodyText]);

    const handleCopy = async () => {
      if (!joined) return;
      await backend.copyText(joined);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    };

    const isCollapsed = isCollapsible && !expanded;
    const expandedCapPx =
      naturalHeight > 0
        ? Math.min(naturalHeight, USER_PROMPT_EXPANDED_MAX_PX)
        : USER_PROMPT_EXPANDED_MAX_PX;
    const activeMaxHeight = isCollapsible
      ? isCollapsed
        ? USER_PROMPT_COLLAPSE_PX
        : expandedCapPx
      : USER_PROMPT_EXPANDED_MAX_PX;

    return (
      <div className="group flex flex-col items-end pt-2 pb-1" data-user-message="true">
        <div
          data-pi-part="user-bubble"
          className="pi-part-user-bubble max-w-[82%] min-w-0 rounded-2xl px-4 py-2.5 text-[14.5px] leading-[1.6]"
        >
          {(images.length > 0 || leadingFiles.length > 0) && (
            <div
              className={`flex flex-col gap-2 ${bodyText ? "mb-2.5" : ""}`}
              data-user-attachments="true"
            >
              {images.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {images.map((img, i) => (
                    <ImageAttachmentBlock
                      key={`img-${i}`}
                      src={`data:${img.mimeType};base64,${img.data}`}
                      name={`image-${i + 1}`}
                      mimeType={img.mimeType}
                      variant="message"
                    />
                  ))}
                </div>
              )}
              {leadingFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {leadingFiles.map((file, i) => (
                    <FileAttachmentBlock
                      key={`${file.path}-${i}`}
                      path={file.path}
                      name={file.name}
                      parentDir={file.parentDir}
                      isDir={file.isDir}
                      variant="message"
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          {bodyText && (
            <div className="relative min-w-0">
              <BoundedScrollBox
                maxHeight={activeMaxHeight}
                scrollStyle={{
                  overflowY: isCollapsed ? "hidden" : "auto",
                  transition: "max-height 150ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
                scrollClassName={
                  expanded && naturalHeight > USER_PROMPT_EXPANDED_MAX_PX
                    ? "pr-2.5"
                    : ""
                }
              >
                <div ref={contentRef} className="min-w-0">
                  <MarkdownBody
                    text={bodyText}
                    className="pi-markdown pi-markdown-user"
                    breaks
                    fileChips
                  />
                </div>
              </BoundedScrollBox>
              {isCollapsible && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-10 transition-opacity duration-150"
                  style={{
                    opacity: isCollapsed ? 1 : 0,
                    background:
                      "linear-gradient(to bottom, transparent, var(--bg-user-bubble))",
                  }}
                />
              )}
            </div>
          )}

          {isCollapsible && (
            <div className="mt-1.5 flex justify-end">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] border-none bg-transparent cursor-pointer transition-colors select-none"
                style={{ color: "var(--text-tertiary)" }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = "var(--text-primary)";
                  e.currentTarget.style.background = "var(--bg-surface-hover)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = "var(--text-tertiary)";
                  e.currentTarget.style.background = "transparent";
                }}
              >
                <ChevronDown
                  size={12}
                  className="shrink-0 transition-transform duration-150"
                  style={{ transform: expanded ? "rotate(180deg)" : "rotate(0deg)" }}
                />
                <span>
                  {expanded ? t("msg.collapsePrompt") : t("msg.expandPrompt")}
                </span>
              </button>
            </div>
          )}
        </div>

        {joined && (
          <Slot
            name="chat.userMessageFooter"
            props={{ text: joined }}
            fallback={() => (
              <div
                className={`mt-1 h-[22px] flex items-center select-none transition-opacity duration-150 ${
                  copied
                    ? "opacity-100"
                    : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] border-none bg-transparent cursor-pointer transition-colors"
                  style={{ color: "var(--text-tertiary)" }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = "var(--text-primary)";
                    e.currentTarget.style.background = "var(--bg-surface-hover)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = "var(--text-tertiary)";
                    e.currentTarget.style.background = "transparent";
                  }}
                  title={t("common.copy")}
                >
                  {copied ? (
                    <>
                      <Check size={12} style={{ color: "var(--status-ok)" }} />
                      <span style={{ color: "var(--status-ok)" }}>
                        {t("common.copied")}
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} />
                      <span>{t("common.copy")}</span>
                    </>
                  )}
                </button>
              </div>
            )}
          />
        )}
      </div>
    );
  }
);
