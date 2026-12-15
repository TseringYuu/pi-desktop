import React, { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "../ui/Collapsible";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";
import { MarkdownBody } from "./MarkdownBody";

export const SummaryDisclosure: React.FC<{
  subtitle: string;
  summary: string;
  detailHint?: string;
}> = ({ subtitle, summary, detailHint }) => {
  const [open, setOpen] = useState(false);

  return (
    <div className="my-3" data-testid="summary-disclosure">
      <div className="flex items-center gap-3">
        <div
          className="h-px flex-1"
          style={{ background: "var(--border-subtle)" }}
        />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          title={detailHint}
          className="inline-flex items-center gap-1 border-none bg-transparent px-1 py-0.5 text-[12px] leading-[18px] cursor-pointer select-none transition-colors"
          style={{
            color: open ? "var(--text-secondary)" : "var(--text-tertiary)",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = "var(--text-secondary)";
          }}
          onMouseLeave={(e) => {
            if (!open) {
              e.currentTarget.style.color = "var(--text-tertiary)";
            }
          }}
        >
          <ChevronRight
            size={12}
            className="shrink-0 transition-transform duration-150"
            style={{
              transform: open ? "rotate(90deg)" : "rotate(0deg)",
            }}
          />
          <span>{subtitle}</span>
        </button>
        <div
          className="h-px flex-1"
          style={{ background: "var(--border-subtle)" }}
        />
      </div>

      <Collapsible open={open}>
        <div
          className="mt-2 rounded-xl px-3.5 py-2.5 text-[12.5px]"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {detailHint && (
            <div
              className="mb-1.5 text-[11px] font-mono"
              style={{ color: "var(--text-tertiary)" }}
            >
              {detailHint}
            </div>
          )}
          <BoundedScrollBox maxHeight={360} scrollClassName="pr-2.5">
            <MarkdownBody text={summary} />
          </BoundedScrollBox>
        </div>
      </Collapsible>
    </div>
  );
};
