import React, { useState } from "react";
import { ChevronRight, Layers } from "lucide-react";
import { Collapsible } from "../ui/Collapsible";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";
import { MarkdownBody } from "./MarkdownBody";

export const SummaryDisclosure: React.FC<{ subtitle: string; summary: string }> = ({
  subtitle,
  summary,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="my-3 rounded-xl px-3.5 py-2.5 text-[12.5px]"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border-subtle)",
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center gap-2 text-left border-none bg-transparent p-0 cursor-pointer select-none"
        style={{ color: "var(--text-secondary)" }}
      >
        <ChevronRight
          size={12}
          className="shrink-0 transition-transform duration-150"
          style={{
            color: "var(--text-tertiary)",
            transform: open ? "rotate(90deg)" : "rotate(0deg)",
          }}
        />
        <Layers
          size={13}
          className="shrink-0"
          style={{ color: "var(--text-tertiary)" }}
        />
        <span className="truncate">{subtitle}</span>
      </button>
      <Collapsible open={open}>
        <div
          className="mt-2 pt-2"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          <BoundedScrollBox maxHeight={360} scrollClassName="pr-2.5">
            <MarkdownBody text={summary} />
          </BoundedScrollBox>
        </div>
      </Collapsible>
    </div>
  );
};
