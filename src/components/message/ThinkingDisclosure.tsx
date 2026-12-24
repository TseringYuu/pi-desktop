import React, { useEffect, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ThinkingBlockEntry } from "../../lib/transcript-turns";
import { useI18n } from "../../i18n";
import { Collapsible } from "../ui/Collapsible";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";
import { MarkdownBody } from "./MarkdownBody";

const MAX_MARKDOWN_THINKING_CHARS = 16_000;

/**
 * Quiet, borderless reasoning disclosure aligned with Pi CLI `hideThinkingBlock` & `Ctrl+T`.
 * - Hidden cleanly when `globalVisible === false` (unless manually expanded per turn).
 * - Shows full muted italic reasoning prose when `globalVisible === true`, with per-turn toggle.
 * - Uses single-node plain text while streaming or for very long multi-loop thinking dumps (>16k chars)
 *   so toggling visibility mid-stream never triggers heavy synchronous Markdown/DOM rebuilds.
 */
export const ThinkingDisclosure: React.FC<{
  blocks: ThinkingBlockEntry[];
  globalVisible: boolean;
  isStreaming: boolean;
}> = React.memo(({ blocks, globalVisible, isStreaming }) => {
  const { t } = useI18n();
  const [localOverride, setLocalOverride] = useState<boolean | null>(null);

  // Match Pi CLI `setHideThinkingBlock`: global toggle resets per-turn overrides
  useEffect(() => {
    setLocalOverride(null);
  }, [globalVisible]);

  const combinedText = useMemo(() => {
    const parts: string[] = [];
    for (const b of blocks) {
      if (b.text) parts.push(b.text);
      else if (b.redacted) parts.push(t("msg.thinkingRedacted"));
    }
    return parts.join("\n\n").trim();
  }, [blocks, t]);

  if (!combinedText) return null;

  // When globally hidden (`hideThinkingBlock: true`), hide cleanly unless overridden
  if (!globalVisible && localOverride === null) return null;

  const isExpanded = localOverride ?? globalVisible;
  const usePlainText = isStreaming || combinedText.length > MAX_MARKDOWN_THINKING_CHARS;

  return (
    <div className="my-1" data-pi-part="thinking-block">
      <button
        type="button"
        onClick={() => setLocalOverride(!isExpanded)}
        className="inline-flex items-center gap-1.5 py-0.5 px-0 text-[11.5px] border-none bg-transparent cursor-pointer select-none"
        style={{ color: "var(--text-tertiary)" }}
        title={t("hotkeys.desc.thinkingToggle")}
      >
        <ChevronRight
          size={11.5}
          className="shrink-0 transition-transform duration-150"
          style={{ transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)" }}
        />
        <span className={isStreaming ? "pi-text-shimmer" : ""}>
          {isStreaming ? t("msg.thinkingStreaming") : t("msg.thinkingDone")}
        </span>
      </button>

      <Collapsible open={isExpanded}>
        <div
          className="ml-[5px] pl-3 mt-1 mb-1.5 text-[12.5px] italic leading-[1.6]"
          style={{
            borderLeft: "1.5px solid var(--border-subtle)",
            color: "var(--text-tertiary)",
          }}
        >
          <BoundedScrollBox maxHeight={340} scrollClassName="pr-2.5">
            {usePlainText ? (
              <div
                data-testid="thinking-plain-body"
                className="pi-markdown pi-markdown-thinking whitespace-pre-wrap break-words"
              >
                {combinedText}
              </div>
            ) : (
              <MarkdownBody
                text={combinedText}
                className="pi-markdown pi-markdown-thinking"
              />
            )}
          </BoundedScrollBox>
        </div>
      </Collapsible>
    </div>
  );
});
