import React, { useState } from "react";
import { AlertCircle, Check, Copy, GitBranch, Terminal } from "lucide-react";
import type {
  AgentMessage,
  AssistantMessage,
  BashExecutionMessage,
  BranchSummaryMessage,
  CompactionSummaryMessage,
  CustomMessage,
  TextContent,
  ToolResultMessage,
  UserMessage,
} from "../protocol/pi-rpc";
import {
  buildTranscriptItems,
  OMITTED_ENTRY_CUSTOM_TYPE,
  type AssistantTurnItem,
} from "../lib/transcript-turns";
import {
  formatCost,
  formatRelativeTime,
  formatShortTimestamp,
  formatTokens,
} from "../lib/relative-time";
import { backend } from "../lib/tauri";
import { usePiStore, type ActiveToolExecution } from "../store/usePiStore";
import { useI18n } from "../i18n";
import { Slot } from "../sdk";
import { BoundedScrollBox } from "./ui/BoundedScrollBox";
import { MarkdownBody } from "./message/MarkdownBody";
import { ToolCallGroupCard } from "./message/ToolCallViews";
import { ThinkingDisclosure } from "./message/ThinkingDisclosure";
import { UserMessageView } from "./message/UserMessageView";
import { SummaryDisclosure } from "./message/SummaryDisclosure";

interface MessageItemProps {
  message: AgentMessage;
  toolResultMap: Map<string, ToolResultMessage>;
  activeTools: Record<string, ActiveToolExecution>;
  toolsExpanded: boolean;
  thinkingVisible?: boolean;
  isStreaming?: boolean;
  nowTick: number;
  highlightQuery?: string;
  onForkRequest?: () => void;
}

interface AssistantTurnViewProps {
  turn: AssistantTurnItem;
  toolResultMap: Map<string, ToolResultMessage>;
  activeTools: Record<string, ActiveToolExecution>;
  toolsExpanded: boolean;
  thinkingVisible: boolean;
  isCompacting?: boolean;
  nowTick: number;
  onForkRequest?: () => void;
}

/**
 * Coalesced Assistant Turn View:
 * - Merges multi-loop tool-calling assistant turns into ONE seamless response.
 * - Adjacent tool calls are folded into a single collapsible ToolCallGroupCard.
 * - Renders ONLY ONE footer (copy, fork, relative time, hover token/cost readout) at the end.
 */
export const AssistantTurnView: React.FC<AssistantTurnViewProps> = React.memo(
  ({
    turn,
    toolResultMap,
    activeTools,
    toolsExpanded,
    thinkingVisible,
    isCompacting = false,
    nowTick,
    onForkRequest,
  }) => {
    const { t, locale } = useI18n();
    const [copied, setCopied] = useState(false);

    const relativeTime = formatRelativeTime(turn.timestamp, nowTick, locale);
    const lastSeg = turn.segments[turn.segments.length - 1];
    const isShowingToolStatus = turn.isStreaming && lastSeg?.kind === "toolGroup";

    const handleCopy = async () => {
      if (!turn.plainText) return;
      await backend.copyText(turn.plainText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    };

    return (
      <div
        className="group py-2.5"
        data-assistant-message="true"
        data-pi-part="assistant-turn"
      >
        {/* Pure response body — strictly NO header/logo/timestamp above */}
        <div className="space-y-1.5">
          {turn.thinkingBlocks.length > 0 && (
            <ThinkingDisclosure
              blocks={turn.thinkingBlocks}
              globalVisible={thinkingVisible}
              isStreaming={turn.isStreaming}
            />
          )}

          {turn.segments.map((seg, idx) => {
            if (seg.kind === "toolGroup") {
              const isActiveInTurn =
                turn.isStreaming && idx === turn.segments.length - 1;
              return (
                <Slot
                  key={`tg-${seg.calls[0]?.id ?? idx}`}
                  name="chat.toolGroup"
                  props={{
                    calls: seg.calls,
                    activeStatus: seg.activeStatus ?? null,
                    isActiveInTurn,
                  }}
                  fallback={() => (
                    <ToolCallGroupCard
                      calls={seg.calls}
                      activeStatus={seg.activeStatus}
                      isActiveInTurn={isActiveInTurn}
                      toolResultMap={toolResultMap}
                      activeTools={activeTools}
                      globalExpanded={toolsExpanded}
                    />
                  )}
                />
              );
            }
            return (
              <MarkdownBody
                key={`tx-${idx}`}
                text={seg.text}
                streaming={turn.isStreaming && idx === turn.segments.length - 1}
              />
            );
          })}

          {turn.errorMessages.map((errMsg, idx) => (
            <div
              key={`err-${idx}`}
              data-testid="turn-error-line"
              className="my-1.5 py-1 flex items-start gap-1.5 text-[12px] leading-[18px] select-text"
              style={{ color: "var(--status-err)" }}
            >
              <AlertCircle size={12} className="shrink-0 mt-[3px]" />
              <span className="font-mono break-words min-w-0">{errMsg}</span>
            </div>
          ))}

          {turn.aborted && turn.errorMessages.length === 0 && (
            <div className="text-[12px]" style={{ color: "var(--text-tertiary)" }}>
              {t("msg.aborted")}
            </div>
          )}
        </div>

        {/* Unified turn footer */}
        {turn.isStreaming ? (
          isCompacting ? null : (
            <Slot
              name="chat.turnLoading"
              props={{
                isAgentBusy: true,
                isStreaming: true,
                liveStatus: turn.liveStatus ?? null,
                isShowingToolStatus,
              }}
              fallback={({ isShowingToolStatus: hideForTool, liveStatus: statusText }) =>
                hideForTool ? null : (
                  <div className="mt-2 h-[24px] flex items-center text-[12px] select-none min-w-0">
                    <span className="pi-text-shimmer truncate">
                      {statusText || t("msg.responding")}
                    </span>
                  </div>
                )
              }
            />
          )
        ) : (
          (turn.plainText || turn.timestamp > 0) && (
            <Slot
              name="chat.turnFooter"
              props={{ turn }}
              fallback={() => (
                <div className="mt-2 min-h-[24px] flex items-center justify-between gap-3 select-none">
                  <div className="flex items-center gap-1">
                    {turn.plainText && (
                      <button
                        type="button"
                        onClick={() => void handleCopy()}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] border-none bg-transparent cursor-pointer transition-colors"
                        style={{ color: "var(--text-tertiary)" }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = "var(--text-primary)";
                          e.currentTarget.style.background = "var(--bg-surface-hover)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = "var(--text-tertiary)";
                          e.currentTarget.style.background = "transparent";
                        }}
                        title={t("msg.copyResponse")}
                      >
                        {copied ? (
                          <>
                            <Check size={12.5} style={{ color: "var(--status-ok)" }} />
                            <span style={{ color: "var(--status-ok)" }}>
                              {t("common.copied")}
                            </span>
                          </>
                        ) : (
                          <>
                            <Copy size={12.5} />
                            <span>{t("common.copy")}</span>
                          </>
                        )}
                      </button>
                    )}

                    {onForkRequest && (
                      <button
                        type="button"
                        onClick={onForkRequest}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11.5px] border-none bg-transparent cursor-pointer transition-colors"
                        style={{ color: "var(--text-tertiary)" }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = "var(--text-primary)";
                          e.currentTarget.style.background = "var(--bg-surface-hover)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = "var(--text-tertiary)";
                          e.currentTarget.style.background = "transparent";
                        }}
                        title={t("msg.forkFromTurn")}
                      >
                        <GitBranch size={12.5} />
                      </button>
                    )}

                    {relativeTime && (
                      <span
                        className="ml-1 text-[11.5px] tabular-nums whitespace-nowrap shrink-0"
                        style={{ color: "var(--text-tertiary)" }}
                        title={formatShortTimestamp(turn.timestamp)}
                      >
                        {relativeTime}
                      </span>
                    )}
                  </div>

                  {turn.totalTokens > 0 && (
                    <div
                      className="opacity-0 group-hover:opacity-100 transition-opacity text-[11px] font-mono tabular-nums"
                      style={{ color: "var(--text-faint)" }}
                    >
                      {turn.model ? `${turn.model} · ` : ""}
                      {formatTokens(turn.totalTokens)} tok
                      {turn.totalCost > 0 ? ` · ${formatCost(turn.totalCost)}` : ""}
                    </div>
                  )}
                </div>
              )}
            />
          )
        )}
      </div>
    );
  }
);

export const MessageItem: React.FC<MessageItemProps> = React.memo(
  ({
    message,
    toolResultMap,
    activeTools,
    toolsExpanded,
    thinkingVisible = false,
    isStreaming = false,
    nowTick,
    onForkRequest,
  }) => {
    const { t } = useI18n();

    // Tool result messages are paired directly inside their matching ToolCallCard
    if (message.role === "toolResult" || message.role === "system") {
      return null;
    }

    // 1. User Message
    if (message.role === "user") {
      return <UserMessageView userMsg={message as UserMessage} />;
    }

    // 2. Fallback standalone Assistant Message (normally coalesced via AssistantTurnView)
    if (message.role === "assistant") {
      const assistant = message as AssistantMessage;
      const built = buildTranscriptItems(
        isStreaming ? [] : [assistant],
        isStreaming ? assistant : null,
        isStreaming
      );
      const syntheticTurn = built.find(
        (item): item is AssistantTurnItem => item.kind === "assistantTurn"
      );
      if (!syntheticTurn) return null;
      return (
        <AssistantTurnView
          turn={syntheticTurn}
          toolResultMap={toolResultMap}
          activeTools={activeTools}
          toolsExpanded={toolsExpanded}
          thinkingVisible={thinkingVisible}
          nowTick={nowTick}
          onForkRequest={onForkRequest}
        />
      );
    }

    // 3. Direct Bash Execution Message (`!` / `!!`)
    if (message.role === "bashExecution") {
      const bash = message as BashExecutionMessage;
      return (
        <div
          className="my-2.5 rounded-xl overflow-hidden"
          style={{
            background: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div
            className="flex items-center justify-between gap-2 px-3 py-1.5 text-[12px] font-mono"
            style={{
              borderBottom: "1px solid var(--border-subtle)",
              background: "var(--bg-surface)",
            }}
          >
            <div className="min-w-0 flex items-center gap-2">
              <Terminal
                size={12.5}
                style={{ color: "var(--energy-mid)" }}
                className="shrink-0"
              />
              <span className="truncate" style={{ color: "var(--text-primary)" }}>
                {bash.excludeFromContext ? "!!" : "!"} {bash.command}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-[11px]">
              {bash.excludeFromContext && (
                <span style={{ color: "var(--text-tertiary)" }}>
                  {t("msg.bashExcluded")}
                </span>
              )}
              <span
                style={{
                  color: bash.cancelled
                    ? "var(--status-warn)"
                    : bash.exitCode === 0
                    ? "var(--status-ok)"
                    : "var(--status-err)",
                }}
              >
                {bash.cancelled
                  ? t("msg.bashCancelled")
                  : t("msg.bashExit", { code: bash.exitCode ?? "?" })}
              </span>
            </div>
          </div>
          {bash.output && (
            <BoundedScrollBox maxHeight={300}>
              <pre
                className="m-0 px-3 py-2.5 text-[12px] font-mono whitespace-pre-wrap break-words"
                style={{ color: "var(--text-secondary)" }}
              >
                {bash.output}
              </pre>
            </BoundedScrollBox>
          )}
          {bash.truncated && bash.fullOutputPath && (
            <div
              data-context-file={bash.fullOutputPath}
              className="px-3 py-1 text-[11px] font-mono cursor-default"
              style={{
                borderTop: "1px solid var(--border-subtle)",
                color: "var(--text-tertiary)",
              }}
              title={bash.fullOutputPath}
            >
              {t("msg.bashTruncated", { path: bash.fullOutputPath })}
            </div>
          )}
        </div>
      );
    }

    // 4. Compaction / Branch Summary Message
    if (message.role === "compactionSummary" || message.role === "branchSummary") {
      const isCompact = message.role === "compactionSummary";
      const summary = isCompact
        ? (message as CompactionSummaryMessage).summary
        : (message as BranchSummaryMessage).summary;
      const tokensBefore = isCompact
        ? (message as CompactionSummaryMessage).tokensBefore
        : 0;
      const subtitle = isCompact
        ? t("msg.compactionSummary")
        : t("msg.branchSummary");
      const detailHint =
        isCompact && tokensBefore > 0
          ? t("msg.compactionTokens", { tokens: formatTokens(tokensBefore) })
          : undefined;

      return (
        <SummaryDisclosure
          subtitle={subtitle}
          summary={summary}
          detailHint={detailHint}
        />
      );
    }

    // 5. Custom Extension Message (or inline omitted oversized entry placeholder)
    if (message.role === "custom") {
      const custom = message as CustomMessage;
      if (!custom.display) return null;
      if (custom.customType === OMITTED_ENTRY_CUSTOM_TYPE) {
        return (
          <div
            className="my-2 rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
            style={{
              background: "var(--bg-surface)",
              border: "1px dashed var(--border-medium)",
              color: "var(--text-tertiary)",
            }}
          >
            <span>{t("history.omittedInline")}</span>
            <button
              type="button"
              onClick={() => void usePiStore.getState().loadEarlier(true)}
              className="rounded-md px-2 py-0.5 text-[11.5px] font-medium cursor-pointer"
              style={{
                background: "var(--bg-surface-hover)",
                color: "var(--text-secondary)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {t("history.full")}
            </button>
          </div>
        );
      }
      const contentText =
        typeof custom.content === "string"
          ? custom.content
          : custom.content
              .filter((b): b is TextContent => b.type === "text")
              .map((b) => b.text)
              .join("\n");
      if (!contentText) return null;
      return (
        <div
          className="my-2 rounded-xl px-3.5 py-2.5 text-[13px]"
          style={{
            background: "var(--bg-surface)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div
            className="text-[10.5px] font-mono mb-1"
            style={{ color: "var(--text-tertiary)" }}
          >
            {custom.customType}
          </div>
          <MarkdownBody text={contentText} />
        </div>
      );
    }

    return null;
  }
);
