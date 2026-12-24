import React, { useMemo } from "react";
import { Folder, Pin } from "lucide-react";
import {
  basename,
  formatRelativeTime,
  formatShortTimestamp,
  shortenPath,
} from "../../lib/relative-time";
import { renderMarkdown } from "../../lib/markdown";
import type { SessionSummary } from "../../lib/tauri";
import { useI18n } from "../../i18n";
import { SessionRunningIndicator } from "./SessionRunningIndicator";

export const SessionSummaryCard: React.FC<{
  session: SessionSummary;
  left: number;
  top: number;
  isRunning: boolean;
  isPinned?: boolean;
  groupName?: string | null;
  nowTick: number;
}> = ({
  session,
  left,
  top,
  isRunning,
  isPinned = false,
  groupName = null,
  nowTick,
}) => {
  const { t, locale } = useI18n();
  const title =
    session.name || session.firstMessage || t("sidebar.untitledSession");
  const showPromptBlock =
    Boolean(session.firstMessage) &&
    session.firstMessage.trim() !== title.trim();
  const showLatestBlock =
    Boolean(session.lastMessage) &&
    session.lastMessage!.trim() !== session.firstMessage.trim();
  const latestHtml = useMemo(
    () =>
      showLatestBlock && session.lastMessage
        ? renderMarkdown(session.lastMessage)
        : "",
    [showLatestBlock, session.lastMessage]
  );
  const modelShort = session.lastModel
    ? session.lastModel.split("/").pop() ?? session.lastModel
    : null;

  return (
    <div
      className="pointer-events-none fixed z-[110] w-[276px] rounded-xl p-3 space-y-2 select-none"
      style={{
        left,
        top,
        background: "var(--bg-elevated)",
        boxShadow: "var(--shadow-popover)",
      }}
    >
      {/* Full title & optional status badges */}
      <div className="space-y-1">
        <div
          className="text-[12.5px] font-medium leading-[1.45] line-clamp-2 break-words"
          style={{ color: "var(--text-primary)" }}
        >
          {title}
        </div>

        {(isRunning || isPinned || groupName) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {isRunning && (
              <span
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium"
                style={{
                  background: "var(--session-active-bg)",
                  color: "var(--session-running-dot)",
                }}
              >
                <SessionRunningIndicator size="sm" />
                {t("sidebar.summaryRunning")}
              </span>
            )}
            {isPinned && (
              <span
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-tertiary)",
                }}
              >
                <Pin size={9} />
                {t("sidebar.group.pinned")}
              </span>
            )}
            {groupName && (
              <span
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px]"
                style={{
                  background: "var(--bg-surface)",
                  color: "var(--text-tertiary)",
                }}
              >
                <Folder size={9} />
                {groupName}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Task prompt & latest progress summary */}
      {(showPromptBlock || showLatestBlock) && (
        <div
          className="space-y-1.5 pt-2 text-[11.5px] leading-[1.5]"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          {showPromptBlock && (
            <div>
              <div
                className="text-[10px] mb-0.5"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("sidebar.summaryPrompt")}
              </div>
              <div
                className="line-clamp-2 break-words"
                style={{ color: "var(--text-secondary)" }}
              >
                {session.firstMessage}
              </div>
            </div>
          )}

          {showLatestBlock && (
            <div>
              <div
                className="text-[10px] mb-0.5"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("sidebar.summaryLatest")}
              </div>
              <div className="relative max-h-[60px] overflow-hidden">
                <div
                  className="pi-markdown pi-markdown-summary"
                  dangerouslySetInnerHTML={{ __html: latestHtml }}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-4"
                  style={{
                    background:
                      "linear-gradient(to bottom, transparent, var(--bg-elevated))",
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Compact metadata footer */}
      <div
        className="pt-2 space-y-1 text-[10.5px]"
        style={{
          borderTop: "1px solid var(--border-subtle)",
          color: "var(--text-tertiary)",
        }}
      >
        {session.cwd && (
          <div
            className="truncate font-mono"
            style={{ color: "var(--text-secondary)" }}
          >
            {basename(session.cwd)}{" "}
            <span style={{ color: "var(--text-faint)" }}>
              · {shortenPath(session.cwd)}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 tabular-nums">
          <span className="truncate">
            {t("sidebar.summaryTurns", { count: session.messageCount })}
            {(session.toolCallCount ?? 0) > 0 &&
              ` · ${t("sidebar.summaryTools", {
                count: session.toolCallCount ?? 0,
              })}`}
            {modelShort ? ` · ${modelShort}` : ""}
          </span>
          <span
            className="shrink-0"
            title={formatShortTimestamp(session.updatedAt)}
          >
            {formatRelativeTime(session.updatedAt, nowTick, locale)}
          </span>
        </div>
      </div>
    </div>
  );
};
