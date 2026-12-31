import React, { useEffect, useMemo, useState } from "react";
import { AlertCircle, ChevronRight } from "lucide-react";
import type {
  ImageContent,
  TextContent,
  ToolCallContent,
  ToolResultMessage,
} from "../../protocol/pi-rpc";
import {
  formatToolCallSummary,
  OMITTED_TOOL_OUTPUT_SENTINEL,
  summarizeToolGroupNames,
} from "../../lib/transcript-turns";
import { extractToolCallTarget } from "../../lib/context-targets";
import { usePiStore, type ActiveToolExecution } from "../../store/usePiStore";
import { useI18n } from "../../i18n";
import { Collapsible } from "../ui/Collapsible";
import { BoundedScrollBox } from "../ui/BoundedScrollBox";

export const ToolCallCard: React.FC<{
  call: ToolCallContent;
  result?: ToolResultMessage;
  live?: ActiveToolExecution;
  globalExpanded: boolean;
  nested?: boolean;
  activeStatus?: string;
  isActiveInTurn?: boolean;
}> = ({
  call,
  result,
  live,
  globalExpanded,
  nested = false,
  activeStatus,
  isActiveInTurn = false,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(globalExpanded);

  useEffect(() => {
    setExpanded(globalExpanded);
  }, [globalExpanded]);

  const isRunning = live?.status === "running" && !result;
  const isError = result?.isError || live?.status === "error";
  const isLive = isRunning || (!nested && (Boolean(activeStatus) || isActiveInTurn));
  const summary = useMemo(
    () => formatToolCallSummary(call.name, call.arguments),
    [call.name, call.arguments]
  );
  const contextTarget = useMemo(() => extractToolCallTarget(call), [call]);

  const outputText = useMemo(() => {
    if (result) {
      return result.content
        .filter((b): b is TextContent => b.type === "text")
        .map((b) => b.text)
        .join("\n");
    }
    return live?.partialText ?? "";
  }, [result, live?.partialText]);

  const outputImages = useMemo(() => {
    if (!result) return [];
    return result.content.filter((b): b is ImageContent => b.type === "image");
  }, [result]);

  return (
    <div className={nested ? "py-0.5" : "my-1.5"}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        data-context-file={
          contextTarget?.kind === "file" ? contextTarget.path : undefined
        }
        data-context-line={
          contextTarget?.kind === "file" ? contextTarget.lineSpec : undefined
        }
        data-context-link={
          contextTarget?.kind === "link" ? contextTarget.url : undefined
        }
        className="group/tool w-full flex items-center justify-between gap-2 text-left border-none bg-transparent cursor-pointer py-1 px-0"
      >
        <div className="min-w-0 flex items-center gap-1.5">
          {isError && !isLive ? (
            <AlertCircle
              size={12}
              className="shrink-0"
              style={{ color: "var(--status-err)" }}
            />
          ) : (
            <ChevronRight
              size={12}
              className="shrink-0 transition-transform duration-150"
              style={{
                color: "var(--text-tertiary)",
                transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
              }}
            />
          )}

          {!nested && isLive && activeStatus ? (
            <div className="min-w-0 truncate leading-[18px]">
              <span className="pi-text-shimmer-strong text-[12px] font-medium mr-1.5">
                {activeStatus}
              </span>
              <span
                className="font-mono text-[11.5px]"
                style={{ color: "var(--text-tertiary)" }}
              >
                {call.name}
              </span>
            </div>
          ) : (
            <div className="min-w-0 truncate leading-[18px]">
              <span
                className={`font-mono text-[12px] font-medium transition-colors ${
                  summary.label ? "mr-1.5" : ""
                } ${isLive ? "pi-text-shimmer-strong" : ""}`}
                style={
                  isLive
                    ? undefined
                    : {
                        color: nested
                          ? "var(--text-secondary)"
                          : "var(--text-primary)",
                      }
                }
              >
                {call.name}
              </span>
              {summary.label && (
                <span
                  className="font-mono text-[11.5px]"
                  style={{ color: "var(--text-tertiary)" }}
                  title={summary.tooltip}
                >
                  {summary.label}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {live?.durationMs != null && !isLive && (
            <span
              className="font-mono text-[10.5px] tabular-nums"
              style={{ color: "var(--text-faint)" }}
            >
              {live.durationMs >= 1000
                ? `${(live.durationMs / 1000).toFixed(1)}s`
                : `${live.durationMs}ms`}
            </span>
          )}
        </div>
      </button>

      <Collapsible open={expanded}>
        <div
          className="ml-[5.5px] pl-3.5 mt-1 mb-1.5 space-y-2 text-[12px] font-mono"
          style={{
            borderLeft: "1px solid var(--border-subtle)",
          }}
        >
          {Object.keys(call.arguments ?? {}).length > 0 && (
            <div>
              <div
                className="text-[10.5px] font-sans tracking-wider mb-1"
                style={{ color: "var(--text-tertiary)" }}
              >
                {t("msg.toolArgs")}
              </div>
              <BoundedScrollBox
                maxHeight={200}
                className="rounded-md overflow-hidden"
                style={{ background: "var(--bg-code)" }}
              >
                <pre
                  className="m-0 px-2.5 py-2 whitespace-pre-wrap break-all text-[11.5px]"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {JSON.stringify(call.arguments, null, 2)}
                </pre>
              </BoundedScrollBox>
            </div>
          )}

          {outputText && (
            <div>
              <div
                className="text-[10.5px] font-sans tracking-wider mb-1"
                style={{
                  color: isError ? "var(--status-err)" : "var(--text-tertiary)",
                }}
              >
                {isError ? t("msg.toolError") : t("msg.toolOutput")}
              </div>
              {outputText === OMITTED_TOOL_OUTPUT_SENTINEL ? (
                <div
                  className="rounded-md px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 font-sans text-[11.5px]"
                  style={{
                    background: "var(--bg-code)",
                    color: "var(--text-tertiary)",
                  }}
                >
                  <span>{t("history.omittedToolOutput")}</span>
                  <button
                    type="button"
                    onClick={() => void usePiStore.getState().loadEarlier(true)}
                    className="rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer"
                    style={{
                      background: "var(--bg-surface)",
                      color: "var(--text-secondary)",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    {t("history.full")}
                  </button>
                </div>
              ) : (
                <BoundedScrollBox
                  maxHeight={320}
                  className="rounded-md overflow-hidden"
                  style={{ background: "var(--bg-code)" }}
                >
                  <pre
                    className="m-0 px-2.5 py-2 whitespace-pre-wrap break-words text-[11.5px]"
                    style={{
                      color: isError ? "var(--status-err)" : "var(--text-primary)",
                    }}
                  >
                    {outputText}
                  </pre>
                </BoundedScrollBox>
              )}
            </div>
          )}

          {outputImages.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {outputImages.map((img, i) => (
                <img
                  key={i}
                  src={`data:${img.mimeType};base64,${img.data}`}
                  alt="Tool output"
                  className="max-h-[240px] rounded-md"
                />
              ))}
            </div>
          )}
        </div>
      </Collapsible>
    </div>
  );
};

/**
 * Minimalist borderless tree-style tool call group.
 * While active, displays ONLY the latest live status with a light-sweep shimmer
 * alongside the compact tool summary (e.g. "Setting up browser tests  bash ×4  read ×3").
 * Expanding reveals a clean vertical-guide tree of tool calls with basename+line previews.
 */
export const ToolCallGroupCard: React.FC<{
  calls: ToolCallContent[];
  activeStatus?: string;
  isActiveInTurn?: boolean;
  toolResultMap: Map<string, ToolResultMessage>;
  activeTools: Record<string, ActiveToolExecution>;
  globalExpanded: boolean;
}> = ({
  calls,
  activeStatus,
  isActiveInTurn = false,
  toolResultMap,
  activeTools,
  globalExpanded,
}) => {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(globalExpanded);

  useEffect(() => {
    setExpanded(globalExpanded);
  }, [globalExpanded]);

  if (calls.length === 1) {
    const only = calls[0];
    return (
      <ToolCallCard
        call={only}
        result={toolResultMap.get(only.id)}
        live={activeTools[only.id]}
        globalExpanded={globalExpanded}
        activeStatus={activeStatus}
        isActiveInTurn={isActiveInTurn}
      />
    );
  }

  let runningCall: ToolCallContent | null = null;
  let completedCount = 0;
  let totalDurationMs = 0;
  let hasDuration = false;

  for (const c of calls) {
    const res = toolResultMap.get(c.id);
    const live = activeTools[c.id];
    const isRunning = live?.status === "running" && !res;
    if (isRunning) {
      runningCall = c;
    } else if (res || live?.status === "done" || live?.status === "error") {
      completedCount++;
    }
    if (live?.durationMs != null) {
      totalDurationMs += live.durationMs;
      hasDuration = true;
    }
  }

  const isGroupActive = Boolean(runningCall || isActiveInTurn || activeStatus);
  const namesSummary = summarizeToolGroupNames(calls);
  const runningSummary = runningCall
    ? formatToolCallSummary(runningCall.name, runningCall.arguments)
    : null;
  const runningPreview = runningCall
    ? `${runningCall.name} ${runningSummary?.label ?? ""}`.trim()
    : "";
  const livePrimaryLabel =
    activeStatus ||
    runningPreview ||
    t("msg.toolGroupRunning", {
      done: completedCount,
      total: calls.length,
    });

  return (
    <div className="my-1.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 py-1 px-0 text-left border-none bg-transparent cursor-pointer"
      >
        <div className="min-w-0 flex items-center gap-1.5">
          <ChevronRight
            size={12}
            className="shrink-0 transition-transform duration-150"
            style={{
              color: "var(--text-tertiary)",
              transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
            }}
          />

          {isGroupActive ? (
            <div className="min-w-0 truncate leading-[18px]">
              <span className="pi-text-shimmer-strong text-[12px] font-medium mr-1.5">
                {livePrimaryLabel}
              </span>
              <span
                className="font-mono text-[11.5px] whitespace-pre"
                style={{ color: "var(--text-tertiary)" }}
              >
                {namesSummary}
              </span>
            </div>
          ) : (
            <div className="min-w-0 truncate leading-[18px]">
              <span
                className="text-[12px] font-medium mr-1.5"
                style={{ color: "var(--text-secondary)" }}
              >
                {t("msg.toolGroupCount", { count: calls.length })}
              </span>
              <span
                className="font-mono text-[11.5px] whitespace-pre"
                style={{ color: "var(--text-tertiary)" }}
              >
                {namesSummary}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasDuration && !isGroupActive && (
            <span
              className="font-mono text-[10.5px] tabular-nums"
              style={{ color: "var(--text-faint)" }}
            >
              {totalDurationMs >= 1000
                ? `${(totalDurationMs / 1000).toFixed(1)}s`
                : `${totalDurationMs}ms`}
            </span>
          )}
        </div>
      </button>

      <Collapsible open={expanded}>
        <div
          className="ml-[5.5px] pl-3.5 mt-0.5"
          style={{
            borderLeft: "1px solid var(--border-subtle)",
          }}
        >
          <BoundedScrollBox maxHeight={380} scrollClassName="pr-2.5">
            <div className="space-y-0.5">
              {calls.map((call, idx) => (
                <ToolCallCard
                  key={call.id || `grp-${idx}`}
                  call={call}
                  result={toolResultMap.get(call.id)}
                  live={activeTools[call.id]}
                  globalExpanded={globalExpanded}
                  nested
                />
              ))}
            </div>
          </BoundedScrollBox>
        </div>
      </Collapsible>
    </div>
  );
};
