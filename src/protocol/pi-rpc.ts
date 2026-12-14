/**
 * Pi RPC Protocol v1.10.0 TypeScript Definitions & Streaming Reconstructor.
 *
 * Strictly aligned with @earendil-works/pi-coding-agent v1.10.0:
 *   - docs/rpc.md
 *   - docs/rpc-commands.md
 *   - docs/json.md
 *   - docs/message-types.md
 *   - docs/rpc-extension-ui.md
 *   - dist/modes/rpc/rpc-types.d.ts
 */

export const PI_COMPAT_VERSION = "1.10.0";

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export const ALL_THINKING_LEVELS: ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

export type QueueMode = "all" | "one-at-a-time";

export interface ModelCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface PiModel {
  id: string;
  name: string;
  api: string;
  provider: string;
  baseUrl?: string;
  reasoning: boolean;
  input: string[];
  contextWindow: number;
  maxTokens: number;
  cost?: ModelCost;
  type?: string;
  /** Optional model source/origin label added in Pi 1.9.0 (e.g. "preset", "hf cache", "draft for <preset>") */
  label?: string;
  /** Optional model selector sort rank added in Pi 1.9.0 (lower ranks appear first) */
  rank?: number;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cacheWrite1h?: number;
  reasoning?: number;
  totalTokens: number;
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}

export interface TextContent {
  type: "text";
  text: string;
  textSignature?: string;
}

export interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export interface ThinkingContent {
  type: "thinking";
  thinking: string;
  thinkingSignature?: string;
  redacted?: boolean;
}

export interface ToolCallContent {
  type: "toolCall";
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** Raw streaming JSON fragment while tool call arguments are arriving */
  _partialArgs?: string;
  thoughtSignature?: string;
  namespace?: string;
}

export type AssistantContentBlock = TextContent | ThinkingContent | ToolCallContent;

export interface SystemMessage {
  role: "system";
  content: string | TextContent[];
  timestamp: number;
}

export interface UserMessage {
  role: "user";
  content: string | (TextContent | ImageContent)[];
  timestamp: number;
}

export interface AssistantMessage {
  role: "assistant";
  content: AssistantContentBlock[];
  api?: string;
  provider?: string;
  model?: string;
  responseModel?: string;
  thinkingLevel?: ThinkingLevel;
  usage?: Usage;
  stopReason:
    | "pending"
    | "stop"
    | "length"
    | "toolUse"
    | "error"
    | "aborted"
    | "deferred";
  errorMessage?: string;
  timestamp: number;
}

export interface ToolResultMessage {
  role: "toolResult";
  toolCallId: string;
  toolName: string;
  content: (TextContent | ImageContent)[];
  details?: Record<string, unknown>;
  usage?: Usage;
  isError: boolean;
  timestamp: number;
}

export interface BashExecutionMessage {
  role: "bashExecution";
  command: string;
  output: string;
  exitCode: number | undefined;
  cancelled: boolean;
  truncated: boolean;
  fullOutputPath?: string;
  fullOutputError?: string;
  excludeFromContext?: boolean;
  timestamp: number;
}

export interface CustomMessage {
  role: "custom";
  customType: string;
  content: string | (TextContent | ImageContent)[];
  display: boolean;
  details?: unknown;
  timestamp: number;
}

export interface BranchSummaryMessage {
  role: "branchSummary";
  summary: string;
  fromId: string | null;
  timestamp: number;
}

export interface CompactionSummaryMessage {
  role: "compactionSummary";
  summary: string;
  tokensBefore: number;
  timestamp: number;
}

export type AgentMessage =
  | SystemMessage
  | UserMessage
  | AssistantMessage
  | ToolResultMessage
  | BashExecutionMessage
  | CustomMessage
  | BranchSummaryMessage
  | CompactionSummaryMessage
  | { role: string; [key: string]: unknown };

export interface SourceInfo {
  path: string;
  source: string;
  scope: string;
  origin: string;
  baseDir?: string;
}

export interface RpcSlashCommand {
  name: string;
  description?: string;
  source: "extension" | "prompt" | "skill";
  sourceInfo?: SourceInfo;
}

export interface RpcSessionState {
  model?: PiModel;
  thinkingLevel: ThinkingLevel;
  isStreaming: boolean;
  isCompacting: boolean;
  steeringMode: QueueMode;
  followUpMode: QueueMode;
  sessionFile?: string;
  sessionId: string;
  sessionName?: string;
  autoCompactionEnabled: boolean;
  messageCount: number;
  pendingMessageCount: number;
}

export interface ContextUsage {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}

export interface SessionStats {
  sessionFile?: string;
  sessionId: string;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  toolResults: number;
  totalMessages: number;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cost: number;
  contextUsage?: ContextUsage;
}

export interface CompactionResult {
  summary: string;
  firstKeptEntryId: string;
  tokensBefore: number;
  estimatedTokensAfter?: number;
  usage?: Usage;
  details?: Record<string, unknown>;
}

export interface BashResult {
  output: string;
  exitCode: number | undefined;
  cancelled: boolean;
  truncated: boolean;
  fullOutputPath?: string;
  fullOutputError?: string;
}

export interface SessionEntry {
  type: string;
  id: string;
  parentId: string | null;
  timestamp: string;
  [key: string]: unknown;
}

export interface SessionTreeNode {
  entry: SessionEntry;
  children: SessionTreeNode[];
  label?: string;
  labelTimestamp?: string;
}

export interface ForkMessageCandidate {
  entryId: string;
  text: string;
}

// =============================================================================
// RPC Commands (stdin)
// =============================================================================
export type RpcCommand =
  | {
      id?: string;
      type: "prompt";
      message: string;
      images?: ImageContent[];
      streamingBehavior?: "steer" | "followUp";
    }
  | { id?: string; type: "steer"; message: string; images?: ImageContent[] }
  | { id?: string; type: "follow_up"; message: string; images?: ImageContent[] }
  | { id?: string; type: "abort" }
  | { id?: string; type: "clear_queue" }
  | { id?: string; type: "new_session"; parentSession?: string }
  | { id?: string; type: "get_state" }
  | { id?: string; type: "get_messages" }
  | { id?: string; type: "set_model"; provider: string; modelId: string }
  | { id?: string; type: "cycle_model" }
  | { id?: string; type: "get_available_models" }
  | { id?: string; type: "set_thinking_level"; level: ThinkingLevel }
  | { id?: string; type: "cycle_thinking_level" }
  | { id?: string; type: "get_available_thinking_levels" }
  | { id?: string; type: "set_steering_mode"; mode: QueueMode }
  | { id?: string; type: "set_follow_up_mode"; mode: QueueMode }
  | { id?: string; type: "compact"; customInstructions?: string }
  | { id?: string; type: "set_auto_compaction"; enabled: boolean }
  | { id?: string; type: "set_auto_retry"; enabled: boolean }
  | { id?: string; type: "abort_retry" }
  | { id?: string; type: "bash"; command: string; excludeFromContext?: boolean }
  | { id?: string; type: "abort_bash" }
  | { id?: string; type: "get_session_stats" }
  | { id?: string; type: "export_html"; outputPath?: string }
  | { id?: string; type: "switch_session"; sessionPath: string }
  | { id?: string; type: "fork"; entryId: string }
  | { id?: string; type: "clone" }
  | { id?: string; type: "get_fork_messages" }
  | { id?: string; type: "get_entries"; since?: string }
  | { id?: string; type: "get_tree" }
  | { id?: string; type: "get_last_assistant_text" }
  | { id?: string; type: "set_session_name"; name: string }
  | { id?: string; type: "get_commands" };

export interface RpcResponseBase {
  id?: string;
  type: "response";
  command: string;
  success: boolean;
  data?: unknown;
  error?: string;
}

// =============================================================================
// Extension UI Subprotocol
// =============================================================================
export type RpcExtensionUIRequest =
  | {
      type: "extension_ui_request";
      id: string;
      method: "select";
      title: string;
      options: string[];
      timeout?: number;
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "confirm";
      title: string;
      message: string;
      timeout?: number;
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "input";
      title: string;
      placeholder?: string;
      timeout?: number;
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "editor";
      title: string;
      prefill?: string;
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "notify";
      message: string;
      notifyType?: "info" | "warning" | "error";
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "setStatus";
      statusKey: string;
      statusText: string | undefined;
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "setWidget";
      widgetKey: string;
      widgetLines: string[] | undefined;
      widgetPlacement?: "aboveEditor" | "belowEditor";
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "setTitle";
      title: string;
    }
  | {
      type: "extension_ui_request";
      id: string;
      method: "set_editor_text";
      text: string;
    };

export type RpcExtensionUIResponse =
  | { type: "extension_ui_response"; id: string; value: string }
  | { type: "extension_ui_response"; id: string; confirmed: boolean }
  | { type: "extension_ui_response"; id: string; cancelled: true };

// =============================================================================
// JSON Event Stream (stdout)
// =============================================================================
export type JsonAssistantMessageEvent =
  | { type: "start" }
  | { type: "text_start"; contentIndex: number }
  | { type: "text_delta"; contentIndex: number; delta: string }
  | { type: "text_end"; contentIndex: number; content: string }
  | { type: "thinking_start"; contentIndex: number }
  | { type: "thinking_delta"; contentIndex: number; delta: string }
  | { type: "thinking_end"; contentIndex: number; content: string }
  | { type: "toolcall_start"; contentIndex: number; id: string; toolName: string }
  | { type: "toolcall_delta"; contentIndex: number; delta: string }
  | { type: "toolcall_end"; contentIndex: number; toolCall: ToolCallContent }
  | { type: "done"; reason: string; message?: AssistantMessage }
  | { type: "error"; reason: string; error?: AssistantMessage };

export type PiRpcEvent =
  | { type: "agent_start" }
  | { type: "agent_end"; messages: AgentMessage[]; willRetry?: boolean }
  | { type: "agent_settled"; aborted: boolean }
  | { type: "turn_start" }
  | { type: "turn_end"; message: AssistantMessage; toolResults: ToolResultMessage[] }
  | { type: "message_start"; message: AgentMessage }
  | {
      type: "message_update";
      usage?: Usage;
      assistantMessageEvent: JsonAssistantMessageEvent;
    }
  | { type: "message_end"; message: AgentMessage }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
    }
  | {
      type: "tool_execution_update";
      toolCallId: string;
      toolName: string;
      args: Record<string, unknown>;
      partialResult: {
        content?: (TextContent | ImageContent)[];
        details?: Record<string, unknown>;
      };
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName: string;
      result: {
        content?: (TextContent | ImageContent)[];
        details?: Record<string, unknown>;
      };
      isError: boolean;
      durationMs?: number;
    }
  | { type: "queue_update"; steering: string[]; followUp: string[] }
  | { type: "entry_appended"; entry: SessionEntry }
  | { type: "session_info_changed"; name?: string }
  | { type: "thinking_level_changed"; level: ThinkingLevel }
  | { type: "compaction_start"; reason: "manual" | "threshold" | "overflow" }
  | {
      type: "compaction_end";
      reason: "manual" | "threshold" | "overflow";
      result?: CompactionResult;
      aborted: boolean;
      willRetry: boolean;
      errorMessage?: string;
    }
  | {
      type: "auto_retry_start";
      attempt: number;
      maxAttempts: number;
      delayMs: number;
      errorMessage: string;
    }
  | {
      type: "auto_retry_end";
      success: boolean;
      attempt: number;
      finalError?: string;
    }
  | {
      type: "summarization_retry_scheduled";
      attempt: number;
      maxAttempts: number;
      delayMs: number;
      errorMessage: string;
    }
  | {
      type: "summarization_retry_attempt_start";
      source: "compaction" | "branchSummary";
      reason?: string;
    }
  | { type: "summarization_retry_finished" }
  | { type: "bash_execution_update"; id?: string; delta: string }
  | {
      type: "extension_error";
      extensionPath: string;
      event: string;
      error: string;
    };

// =============================================================================
// Streaming Assistant Message Reconstructor (delta-only wire protocol)
// =============================================================================

/**
 * Pure reducer that applies a single wire `message_update` event onto an
 * in-flight `AssistantMessage`, following `docs/json.md#reconstruct-streaming-messages`.
 */
export function applyAssistantMessageUpdate(
  current: AssistantMessage,
  event: JsonAssistantMessageEvent,
  usage?: Usage
): AssistantMessage {
  const nextContent = current.content.slice();

  const ensureSlot = (idx: number, fallback: AssistantContentBlock) => {
    while (nextContent.length <= idx) {
      nextContent.push({ type: "text", text: "" });
    }
    if (!nextContent[idx] || nextContent[idx].type !== fallback.type) {
      nextContent[idx] = fallback;
    }
  };

  switch (event.type) {
    case "text_start": {
      ensureSlot(event.contentIndex, { type: "text", text: "" });
      nextContent[event.contentIndex] = { type: "text", text: "" };
      break;
    }
    case "text_delta": {
      ensureSlot(event.contentIndex, { type: "text", text: "" });
      const block = nextContent[event.contentIndex] as TextContent;
      nextContent[event.contentIndex] = {
        ...block,
        text: block.text + event.delta,
      };
      break;
    }
    case "text_end": {
      ensureSlot(event.contentIndex, { type: "text", text: "" });
      nextContent[event.contentIndex] = {
        type: "text",
        text: event.content,
      };
      break;
    }
    case "thinking_start": {
      ensureSlot(event.contentIndex, { type: "thinking", thinking: "" });
      nextContent[event.contentIndex] = { type: "thinking", thinking: "" };
      break;
    }
    case "thinking_delta": {
      ensureSlot(event.contentIndex, { type: "thinking", thinking: "" });
      const block = nextContent[event.contentIndex] as ThinkingContent;
      nextContent[event.contentIndex] = {
        ...block,
        thinking: block.thinking + event.delta,
      };
      break;
    }
    case "thinking_end": {
      ensureSlot(event.contentIndex, { type: "thinking", thinking: "" });
      const prev = nextContent[event.contentIndex] as ThinkingContent;
      nextContent[event.contentIndex] = {
        ...prev,
        thinking: event.content,
      };
      break;
    }
    case "toolcall_start": {
      ensureSlot(event.contentIndex, {
        type: "toolCall",
        id: event.id,
        name: event.toolName,
        arguments: {},
        _partialArgs: "",
      });
      nextContent[event.contentIndex] = {
        type: "toolCall",
        id: event.id,
        name: event.toolName,
        arguments: {},
        _partialArgs: "",
      };
      break;
    }
    case "toolcall_delta": {
      const existing = nextContent[event.contentIndex];
      if (existing && existing.type === "toolCall") {
        const partialArgs = (existing._partialArgs ?? "") + event.delta;
        let parsedArgs = existing.arguments;
        try {
          const parsed = JSON.parse(partialArgs);
          if (parsed && typeof parsed === "object") {
            parsedArgs = parsed as Record<string, unknown>;
          }
        } catch {
          // Incomplete JSON fragment while streaming; keep previous parsed snapshot
        }
        nextContent[event.contentIndex] = {
          ...existing,
          _partialArgs: partialArgs,
          arguments: parsedArgs,
        };
      }
      break;
    }
    case "toolcall_end": {
      ensureSlot(event.contentIndex, event.toolCall);
      nextContent[event.contentIndex] = event.toolCall;
      break;
    }
    case "done": {
      if (event.message) {
        return event.message;
      }
      break;
    }
    case "error": {
      if (event.error) {
        return event.error;
      }
      break;
    }
    case "start":
    default:
      break;
  }

  return {
    ...current,
    content: nextContent,
    usage: usage ?? current.usage,
  };
}

export function extractAssistantPlainText(message: AssistantMessage): string {
  return message.content
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n\n")
    .trim();
}

export function extractUserPlainText(message: UserMessage): string {
  if (typeof message.content === "string") {
    return message.content;
  }
  return message.content
    .filter((b): b is TextContent => b.type === "text")
    .map((b) => b.text)
    .join("\n");
}
