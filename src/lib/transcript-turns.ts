import {
  extractAssistantPlainText,
  type AgentMessage,
  type AssistantMessage,
  type BranchSummaryMessage,
  type CompactionSummaryMessage,
  type CustomMessage,
  type ImageContent,
  type SessionEntry,
  type TextContent,
  type ToolCallContent,
  type ToolResultMessage,
} from "../protocol/pi-rpc";

export const OMITTED_TOOL_OUTPUT_SENTINEL = "[pi-desktop:omitted-tool-output]";
export const OMITTED_ENTRY_CUSTOM_TYPE = "pi-desktop:omitted-entry";

const MESSAGE_ENTRY_IDS = new WeakMap<object, string>();

export function setMessageEntryId<T extends AgentMessage>(msg: T, entryId: string): T {
  if (entryId) {
    MESSAGE_ENTRY_IDS.set(msg as unknown as object, entryId);
  }
  return msg;
}

export function getMessageEntryId(msg: AgentMessage | null | undefined): string | undefined {
  if (!msg || typeof msg !== "object") return undefined;
  return MESSAGE_ENTRY_IDS.get(msg as unknown as object);
}

export interface ParsedThinking {
  /**
   * True when the thinking content consists solely of short heading-style status
   * summaries (e.g. OpenAI Codex / Responses API `**Running focused SDK tests**`).
   */
  isStatusSummaryOnly: boolean;
  /** Clean extracted step/status titles (markdown bold/heading markers removed) */
  statusTitles: string[];
  /** Concise single-line preview of the latest status */
  preview: string;
}

export interface ThinkingBlockEntry {
  text: string;
  redacted?: boolean;
  /** True when the block consists solely of short heading-style status lines */
  isStatusOnly?: boolean;
}

export type AssistantTurnSegment =
  | {
      kind: "toolGroup";
      calls: ToolCallContent[];
      /** Latest transient status shown on the active tool group while running (never replayed after) */
      activeStatus?: string;
    }
  | { kind: "text"; text: string };

export interface AssistantTurnItem {
  kind: "assistantTurn";
  key: string;
  messages: AssistantMessage[];
  segments: AssistantTurnSegment[];
  /** Preserved model thinking/reasoning blocks (shown when hideThinkingBlock is false or toggled via Ctrl+T) */
  thinkingBlocks: ThinkingBlockEntry[];
  /** Latest transient status while the turn is still in progress */
  liveStatus?: string;
  plainText: string;
  timestamp: number;
  model?: string;
  totalTokens: number;
  totalCost: number;
  errorMessages: string[];
  aborted: boolean;
  isStreaming: boolean;
}

export type TranscriptItem =
  | AssistantTurnItem
  | { kind: "message"; key: string; message: AgentMessage };

const MAX_STATUS_TITLE_LEN = 120;
const MAX_PREVIEW_LEN = 76;

function extractCompleteHeadingTitle(line: string): string | null {
  const boldMatch = line.match(/^\*\*([^*\n]+)\*\*$/);
  if (boldMatch) {
    const inner = boldMatch[1].trim();
    if (inner.length > 0 && inner.length <= MAX_STATUS_TITLE_LEN) {
      return inner;
    }
  }
  const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
  if (headingMatch) {
    const inner = headingMatch[1].replace(/^\*\*(.+)\*\*$/, "$1").trim();
    if (inner.length > 0 && inner.length <= MAX_STATUS_TITLE_LEN) {
      return inner;
    }
  }
  return null;
}

function extractStreamingHeadingTitle(line: string): string | null {
  const complete = extractCompleteHeadingTitle(line);
  if (complete !== null) return complete;
  if (/^\*{1,2}$/.test(line)) return "";
  const partialBold = line.match(/^\*\*([^*\n]{0,120})\*?$/);
  if (partialBold) {
    return partialBold[1].trim();
  }
  return null;
}

function dedupeTitles(titles: string[]): string[] {
  const out: string[] = [];
  for (const t of titles) {
    const trimmed = t.trim();
    if (!trimmed) continue;
    if (out[out.length - 1] !== trimmed) {
      out.push(trimmed);
    }
  }
  return out;
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

function truncatePreview(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_PREVIEW_LEN) return clean;
  return `${clean.slice(0, MAX_PREVIEW_LEN - 1).trimEnd()}…`;
}

/**
 * Extracts clean status heading(s) or a single-line summary from a thinking block
 * so live tool/turn status can display the latest progress concisely.
 */
export function parseThinkingSummary(
  text: string,
  isStreaming = false
): ParsedThinking {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { isStatusSummaryOnly: false, statusTitles: [], preview: "" };
  }

  let allHeadings = true;
  const headingTitles: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isLast = i === lines.length - 1;
    const title =
      isStreaming && isLast
        ? extractStreamingHeadingTitle(line)
        : extractCompleteHeadingTitle(line);

    if (title === null) {
      allHeadings = false;
      break;
    }
    if (title.length > 0) {
      headingTitles.push(title);
    }
  }

  if (allHeadings) {
    const deduped = dedupeTitles(headingTitles);
    return {
      isStatusSummaryOnly: true,
      statusTitles: deduped,
      preview: deduped.length > 0 ? truncatePreview(deduped[deduped.length - 1]) : "",
    };
  }

  const extractedHeadings: string[] = [];
  for (const line of lines) {
    const h = extractCompleteHeadingTitle(line);
    if (h) extractedHeadings.push(h);
  }
  const deduped = dedupeTitles(extractedHeadings);
  const firstPlain = stripInlineMarkdown(lines[0]);
  const preview =
    deduped.length > 0
      ? truncatePreview(deduped[deduped.length - 1])
      : truncatePreview(firstPlain);

  return {
    isStatusSummaryOnly: false,
    statusTitles: deduped,
    preview,
  };
}

function parseEntryTimestamp(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/**
 * Reconstruct the full chronological display message list along the active branch
 * (`root -> leafId`) from Pi RPC `get_entries`.
 *
 * Unlike `get_messages` (which returns only the LLM's post-compaction context window
 * and drops pre-compaction messages), walking `entries` preserves all original messages
 * before compaction and places each `compactionSummary` right where compaction occurred.
 */
export function buildDisplayMessagesFromEntries(
  entries: ReadonlyArray<SessionEntry>,
  leafId: string | null
): AgentMessage[] {
  if (!entries || entries.length === 0 || leafId === null) return [];

  const byId = new Map<string, SessionEntry>();
  for (const entry of entries) {
    if (entry && typeof entry.id === "string" && entry.id) {
      byId.set(entry.id, entry);
    }
  }

  let current: SessionEntry | undefined = leafId
    ? byId.get(leafId)
    : entries[entries.length - 1];
  if (!current) {
    current = entries[entries.length - 1];
  }

  const branch: SessionEntry[] = [];
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    branch.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  branch.reverse();

  const messages: AgentMessage[] = [];
  for (const entry of branch) {
    if (entry.type === "message") {
      const msg = entry.message as AgentMessage | undefined;
      if (!msg || typeof msg !== "object" || msg.role === "system") {
        continue;
      }
      const cloned: AgentMessage =
        (msg.role === "user" ||
          msg.role === "assistant" ||
          msg.role === "toolResult") &&
        (msg as { content?: unknown }).content == null
          ? ({ ...msg, content: [] } as AgentMessage)
          : ({ ...msg } as AgentMessage);
      messages.push(setMessageEntryId(cloned, entry.id));
    } else if (entry.type === "compaction") {
      const compactMsg: CompactionSummaryMessage = {
        role: "compactionSummary",
        summary: typeof entry.summary === "string" ? entry.summary : "",
        tokensBefore:
          typeof entry.tokensBefore === "number" && Number.isFinite(entry.tokensBefore)
            ? entry.tokensBefore
            : 0,
        timestamp: parseEntryTimestamp(entry.timestamp),
      };
      messages.push(setMessageEntryId(compactMsg, entry.id));
    } else if (entry.type === "branch_summary" && typeof entry.summary === "string" && entry.summary) {
      const branchMsg: BranchSummaryMessage = {
        role: "branchSummary",
        summary: entry.summary,
        fromId: typeof entry.fromId === "string" ? entry.fromId : null,
        timestamp: parseEntryTimestamp(entry.timestamp),
      };
      messages.push(setMessageEntryId(branchMsg, entry.id));
    } else if (entry.type === "custom_message") {
      const customMsg: CustomMessage = {
        role: "custom",
        customType: typeof entry.customType === "string" ? entry.customType : "",
        content:
          (entry.content as string | (TextContent | ImageContent)[]) ?? [],
        display: Boolean(entry.display),
        details: entry.details,
        timestamp: parseEntryTimestamp(entry.timestamp),
      };
      messages.push(setMessageEntryId(customMsg, entry.id));
    } else if (entry.type === "desktop_omitted") {
      const omittedRole =
        typeof entry.omittedRole === "string" ? entry.omittedRole : null;
      const toolCallId =
        typeof entry.toolCallId === "string" && entry.toolCallId
          ? entry.toolCallId
          : null;
      if (omittedRole === "toolResult" && toolCallId) {
        const omittedToolResult: ToolResultMessage = {
          role: "toolResult",
          toolCallId,
          toolName: typeof entry.toolName === "string" ? entry.toolName : "tool",
          content: [{ type: "text", text: OMITTED_TOOL_OUTPUT_SENTINEL }],
          isError: Boolean(entry.isError),
          timestamp: parseEntryTimestamp(entry.timestamp),
        };
        messages.push(setMessageEntryId(omittedToolResult, entry.id));
      } else {
        const omittedPlaceholder: CustomMessage = {
          role: "custom",
          customType: OMITTED_ENTRY_CUSTOM_TYPE,
          content: OMITTED_ENTRY_CUSTOM_TYPE,
          display: true,
          details: { omittedRole },
          timestamp: parseEntryTimestamp(entry.timestamp),
        };
        messages.push(setMessageEntryId(omittedPlaceholder, entry.id));
      }
    }
  }

  return messages;
}

function buildAssistantTurnItem(
  pendingAssistants: AssistantMessage[],
  pendingStartIdx: number,
  isTurnInProgress: boolean,
  hasLiveStreamMsg: boolean,
  overrideKey?: string
): AssistantTurnItem | null {
  if (pendingAssistants.length === 0) return null;

  const segments: AssistantTurnSegment[] = [];
  const thinkingBlocks: ThinkingBlockEntry[] = [];
  const plainParts: string[] = [];
  const errorMessages: string[] = [];
  let totalTokens = 0;
  let totalCost = 0;
  let model: string | undefined;
  let timestamp = 0;
  let aborted = false;
  let latestStatus: string | undefined;

  for (let mi = 0; mi < pendingAssistants.length; mi++) {
    const msg = pendingAssistants[mi];
    const isLastMsg = mi === pendingAssistants.length - 1;

    if (msg.timestamp > timestamp) timestamp = msg.timestamp;
    if (msg.model) model = msg.model;
    if (msg.usage) {
      totalTokens += msg.usage.totalTokens || 0;
      totalCost += msg.usage.cost?.total || 0;
    }
    if (isLastMsg && !isTurnInProgress) {
      if (msg.errorMessage) errorMessages.push(msg.errorMessage);
      if (msg.stopReason === "aborted") aborted = true;
    }

    const textForCopy = extractAssistantPlainText(msg);
    if (textForCopy) plainParts.push(textForCopy);

    for (let bi = 0; bi < msg.content.length; bi++) {
      const block = msg.content[bi];
      const isLastBlock = isLastMsg && bi === msg.content.length - 1;

      if (block.type === "thinking") {
        const trimmedThinking = block.thinking?.trim() ?? "";
        if (trimmedThinking.length > 0 || block.redacted) {
          const parsed =
            trimmedThinking.length > 0
              ? parseThinkingSummary(
                  trimmedThinking,
                  hasLiveStreamMsg && isLastBlock
                )
              : null;
          thinkingBlocks.push({
            text: trimmedThinking,
            redacted: Boolean(block.redacted),
            isStatusOnly: parsed?.isStatusSummaryOnly ?? false,
          });
          if (isTurnInProgress && parsed) {
            const candidate =
              parsed.statusTitles.length > 0
                ? parsed.statusTitles[parsed.statusTitles.length - 1]
                : parsed.preview;
            if (candidate) {
              latestStatus = candidate;
            }
          }
        }
      } else if (block.type === "toolCall") {
        const prev = segments[segments.length - 1];
        if (prev && prev.kind === "toolGroup") {
          prev.calls.push(block);
        } else {
          segments.push({
            kind: "toolGroup",
            calls: [block],
          });
        }
      } else if (block.type === "text") {
        if (block.text && block.text.trim().length > 0) {
          const prev = segments[segments.length - 1];
          if (prev && prev.kind === "text") {
            prev.text = `${prev.text}\n\n${block.text}`;
          } else {
            segments.push({ kind: "text", text: block.text });
          }
          // Once visible reply text arrives, clear earlier pre-tool status
          latestStatus = undefined;
        }
      }
    }
  }

  if (isTurnInProgress && latestStatus) {
    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg.kind === "toolGroup") {
      lastSeg.activeStatus = latestStatus;
    }
  }

  const liveStatus = isTurnInProgress ? latestStatus : undefined;
  const hasVisibleBody =
    segments.length > 0 ||
    thinkingBlocks.length > 0 ||
    Boolean(liveStatus) ||
    errorMessages.length > 0 ||
    aborted;

  if (!hasVisibleBody && !isTurnInProgress) return null;

  const firstAssistant = pendingAssistants[0];
  const firstEntryId = getMessageEntryId(firstAssistant);
  const firstTs = firstAssistant?.timestamp ?? pendingStartIdx;
  const defaultKey = firstEntryId
    ? `turn-entry-${firstEntryId}`
    : `turn-ts-${firstTs}`;
  return {
    kind: "assistantTurn",
    key: overrideKey ?? defaultKey,
    messages: pendingAssistants,
    segments,
    thinkingBlocks,
    liveStatus,
    plainText: plainParts.join("\n\n").trim(),
    timestamp,
    model,
    totalTokens,
    totalCost,
    errorMessages,
    aborted,
    isStreaming: isTurnInProgress,
  };
}

/**
 * Group transcript messages into renderable items:
 * - Consecutive assistant loop messages (with interleaved toolResult / system messages)
 *   are coalesced into a single `AssistantTurnItem` with ONE footer per turn.
 * - Thinking blocks are preserved for `ThinkingDisclosure`; while a turn is in progress,
 *   the latest status title is surfaced on the active tool group (or turn status).
 * - Adjacent `toolCall` blocks across loop iterations merge cleanly into one `toolGroup`.
 */
export function buildTranscriptItems(
  messages: AgentMessage[],
  streamingAssistant: AssistantMessage | null,
  isAgentBusy: boolean = false
): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const usedKeys = new Map<string, number>();
  let pendingAssistants: AssistantMessage[] = [];
  let pendingStartIdx = 0;

  const claimUniqueKey = (base: string): string => {
    const seen = usedKeys.get(base) ?? 0;
    usedKeys.set(base, seen + 1);
    return seen === 0 ? base : `${base}#${seen + 1}`;
  };

  const flushAssistants = (isTurnInProgress: boolean, hasLiveStreamMsg: boolean) => {
    const built = buildAssistantTurnItem(
      pendingAssistants,
      pendingStartIdx,
      isTurnInProgress,
      hasLiveStreamMsg
    );
    if (built) {
      built.key = claimUniqueKey(built.key);
      items.push(built);
    }
    pendingAssistants = [];
  };

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role === "toolResult" || msg.role === "system") {
      continue;
    }
    if (msg.role === "assistant") {
      if (pendingAssistants.length === 0) pendingStartIdx = i;
      pendingAssistants.push(msg as AssistantMessage);
      continue;
    }

    flushAssistants(false, false);
    const entryId = getMessageEntryId(msg);
    const ts = "timestamp" in msg && msg.timestamp ? String(msg.timestamp) : "0";
    const baseKey = entryId
      ? `${msg.role}-entry-${entryId}`
      : `${msg.role}-ts-${ts}`;
    items.push({
      kind: "message",
      key: claimUniqueKey(baseKey),
      message: msg,
    });
  }

  if (streamingAssistant) {
    if (pendingAssistants.length === 0) pendingStartIdx = messages.length;
    pendingAssistants.push(streamingAssistant);
    flushAssistants(true, true);
  } else {
    flushAssistants(isAgentBusy, false);
  }

  return items;
}

/**
 * O(1) incremental overlay of the active streaming assistant onto pre-built settled
 * transcript items. Preserves strict object identity for every historical turn so
 * `React.memo` on mounted rows & minimap entries never invalidates on streaming tokens.
 */
export function applyStreamingToTranscript(
  settledItems: TranscriptItem[],
  settledMessageCount: number,
  streamingAssistant: AssistantMessage | null,
  isAgentBusy: boolean
): TranscriptItem[] {
  if (!streamingAssistant && !isAgentBusy) {
    return settledItems;
  }

  const last =
    settledItems.length > 0 ? settledItems[settledItems.length - 1] : null;

  if (last && last.kind === "assistantTurn") {
    const nextAssistants = streamingAssistant
      ? [...last.messages, streamingAssistant]
      : last.messages;
    const updatedLast = buildAssistantTurnItem(
      nextAssistants,
      settledMessageCount,
      true,
      Boolean(streamingAssistant),
      last.key
    );
    if (!updatedLast) return settledItems;
    const copy = settledItems.slice();
    copy[copy.length - 1] = updatedLast;
    return copy;
  }

  if (!streamingAssistant) {
    return settledItems;
  }

  const liveTurn = buildAssistantTurnItem(
    [streamingAssistant],
    settledMessageCount,
    true,
    true,
    "turn-streaming-live"
  );
  if (!liveTurn) return settledItems;
  return [...settledItems, liveTurn];
}

/**
 * Format a concise tool-name summary for a folded tool group, e.g. "read ×3  edit ×1".
 */
export function summarizeToolGroupNames(calls: ToolCallContent[]): string {
  const order: string[] = [];
  const counts = new Map<string, number>();
  for (const c of calls) {
    const name = c.name || "tool";
    if (!counts.has(name)) order.push(name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return order
    .map((name) => {
      const n = counts.get(name) ?? 1;
      return `${name} ×${n}`;
    })
    .join("  ");
}

export interface ToolCallDisplaySummary {
  /** Compact inline preview (filename + line range, folder name, or command) */
  label: string;
  /** Full path or full command shown on hover */
  tooltip?: string;
}

function pathBasename(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (trimmed === "/" || trimmed === "~" || trimmed === "~/") return trimmed;
  const noTrailing = trimmed.replace(/[\\/]+$/, "");
  const parts = noTrailing.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || trimmed;
}

function extractLineRangeSuffix(args: Record<string, unknown>): string {
  const toPosInt = (v: unknown): number | null => {
    if (typeof v === "number" && Number.isFinite(v) && v >= 1) return Math.floor(v);
    return null;
  };

  const startLine = toPosInt(args.start_line ?? args.startLine ?? args.StartLine);
  const endLine = toPosInt(args.end_line ?? args.endLine ?? args.EndLine);
  if (startLine !== null) {
    if (endLine !== null && endLine > startLine) return `:${startLine}-${endLine}`;
    return `:${startLine}`;
  }

  const offset = toPosInt(args.offset);
  const limit = toPosInt(args.limit);
  if (offset !== null) {
    if (limit !== null && limit > 1) return `:${offset}-${offset + limit - 1}`;
    return `:${offset}`;
  }

  const singleLine = toPosInt(args.line ?? args.lineNumber);
  if (singleLine !== null) return `:${singleLine}`;

  return "";
}

/**
 * Produces a concise display label + full hover tooltip for a tool call.
 * File/folder tools show only basename (+ line range when present) inline,
 * with the full path exposed on hover via `tooltip`.
 */
export function formatToolCallSummary(
  name: string,
  args: Record<string, unknown>
): ToolCallDisplaySummary {
  if (!args || typeof args !== "object") return { label: "" };

  const rawPath =
    (typeof args.path === "string" && args.path) ||
    (typeof args.file_path === "string" && args.file_path) ||
    (typeof args.filePath === "string" && args.filePath) ||
    (typeof args.Path === "string" && args.Path) ||
    (typeof args.dir === "string" && args.dir) ||
    (typeof args.directory === "string" && args.directory) ||
    (typeof args.target_file === "string" && args.target_file) ||
    null;

  if (rawPath && rawPath.trim()) {
    const fullPath = rawPath.trim();
    const base = pathBasename(fullPath);
    const lineSuffix = extractLineRangeSuffix(args);
    const searchTerm =
      (typeof args.pattern === "string" && args.pattern.trim()) ||
      (typeof args.query === "string" && args.query.trim()) ||
      null;

    if (searchTerm) {
      return {
        label: `${searchTerm} · ${base}${lineSuffix}`,
        tooltip: `${fullPath}${lineSuffix}`,
      };
    }

    return {
      label: `${base}${lineSuffix}`,
      tooltip: `${fullPath}${lineSuffix}`,
    };
  }

  if (Array.isArray(args.paths)) {
    const strPaths = args.paths.filter(
      (p): p is string => typeof p === "string" && p.trim().length > 0
    );
    if (strPaths.length === 1) {
      return {
        label: pathBasename(strPaths[0]),
        tooltip: strPaths[0].trim(),
      };
    }
    if (strPaths.length > 1) {
      return {
        label: `${pathBasename(strPaths[0])} +${strPaths.length - 1}`,
        tooltip: strPaths.map((p) => p.trim()).join("\n"),
      };
    }
  }

  if (typeof args.command === "string" && args.command.trim()) {
    const compact = args.command.replace(/\s+/g, " ").trim();
    return {
      label: compact,
      tooltip: args.command.trim(),
    };
  }

  if (typeof args.title === "string" && args.title.trim()) {
    return { label: args.title.trim() };
  }

  if (typeof args.pattern === "string" && args.pattern.trim()) {
    return { label: args.pattern.trim() };
  }

  if (typeof args.query === "string" && args.query.trim()) {
    return { label: args.query.trim() };
  }

  if (typeof args.url === "string" && args.url.trim()) {
    return { label: args.url.trim(), tooltip: args.url.trim() };
  }

  const keys = Object.keys(args);
  if (keys.length === 0) return { label: "" };
  const firstVal = args[keys[0]];
  if (typeof firstVal === "string" && firstVal.trim()) {
    const clean = firstVal.replace(/\s+/g, " ").trim();
    return {
      label: clean.slice(0, 80),
      tooltip: clean.length > 80 ? clean : undefined,
    };
  }
  return { label: `${name}(${keys.join(", ")})` };
}
