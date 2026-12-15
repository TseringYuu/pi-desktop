import {
  applyAssistantMessageUpdate,
  type AgentMessage,
  type AssistantMessage,
  type PiRpcEvent,
  type RpcSessionState,
  type ToolResultMessage,
} from "../protocol/pi-rpc";

export interface ActiveToolExecution {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  partialText: string;
  status: "running" | "done" | "error";
  durationMs?: number;
}

export interface LiveBashExecution {
  id: string;
  command: string;
  output: string;
  excludeFromContext: boolean;
  running: boolean;
}

export interface RetryNotice {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  errorMessage: string;
}

export interface SessionRuntimeSlice {
  sessionState: RpcSessionState | null;
  messages: AgentMessage[];
  streamingAssistant: AssistantMessage | null;
  activeTools: Record<string, ActiveToolExecution>;
  liveBash: LiveBashExecution | null;
  steeringQueue: string[];
  followUpQueue: string[];
  retryNotice: RetryNotice | null;
  compactionReason: string | null;
}

export interface ApplyRpcEventResult {
  next: SessionRuntimeSlice;
  changed: boolean;
  agentStarted?: boolean;
  settled?: boolean;
  userMessageEnded?: boolean;
  sessionInfoChanged?: boolean;
  compactionError?: string;
  compactedTokensBefore?: number;
  retryFailed?: string;
  extensionError?: { event: string; error: string };
}

export function createEmptyRuntimeSlice(): SessionRuntimeSlice {
  return {
    sessionState: null,
    messages: [],
    streamingAssistant: null,
    activeTools: {},
    liveBash: null,
    steeringQueue: [],
    followUpQueue: [],
    retryNotice: null,
    compactionReason: null,
  };
}

/**
 * Returns true if the session runtime has any active work in flight
 * (streaming LLM output, executing tools, running `!` bash, compacting, or retrying).
 */
export function isSessionRuntimeBusy(slice: SessionRuntimeSlice): boolean {
  return Boolean(
    slice.sessionState?.isStreaming ||
      slice.streamingAssistant ||
      slice.liveBash?.running ||
      slice.sessionState?.isCompacting ||
      slice.compactionReason ||
      slice.retryNotice ||
      Object.values(slice.activeTools).some((t) => t.status === "running")
  );
}

/**
 * Matches a runtime's known session identity against a sidebar SessionSummary.
 * Uses strict precedence (`sessionFile` -> `sessionId` -> startup `processSessionPath`)
 * so an in-place `switch_session` or `new_session` on an existing runtime can NEVER
 * match both the old startup path and the newly switched session at the same time.
 */
export function matchesSessionIdentity(
  target: {
    sessionId?: string | null;
    sessionFile?: string | null;
    processSessionPath?: string | null;
  },
  session: { id: string; path: string }
): boolean {
  if (target.sessionFile) {
    return target.sessionFile === session.path;
  }
  if (target.sessionId) {
    return target.sessionId === session.id;
  }
  if (target.processSessionPath) {
    return target.processSessionPath === session.path;
  }
  return false;
}

/**
 * Pure reducer that applies a Pi RPC stream event to a session runtime slice.
 * Used identically for both the active foreground session and parked background sessions.
 */
export function applyRpcEventToSlice(
  slice: SessionRuntimeSlice,
  event: PiRpcEvent
): ApplyRpcEventResult {
  switch (event.type) {
    case "agent_start": {
      return {
        next: {
          ...slice,
          sessionState: slice.sessionState
            ? { ...slice.sessionState, isStreaming: true }
            : slice.sessionState,
          retryNotice: null,
        },
        changed: true,
        agentStarted: true,
      };
    }

    case "agent_end": {
      // Retries, compaction, or queued follow-ups may still run until `agent_settled`
      return { next: slice, changed: false };
    }

    case "agent_settled": {
      return {
        next: {
          ...slice,
          streamingAssistant: null,
          activeTools: {},
          retryNotice: null,
          sessionState: slice.sessionState
            ? { ...slice.sessionState, isStreaming: false }
            : slice.sessionState,
        },
        changed: true,
        settled: true,
      };
    }

    case "message_start": {
      const msg = event.message;
      if (msg.role === "assistant") {
        return {
          next: {
            ...slice,
            streamingAssistant: msg as AssistantMessage,
          },
          changed: true,
        };
      }
      if (msg.role !== "system") {
        return {
          next: {
            ...slice,
            messages: [...slice.messages, msg],
          },
          changed: true,
        };
      }
      return { next: slice, changed: false };
    }

    case "message_update": {
      const base: AssistantMessage = slice.streamingAssistant ?? {
        role: "assistant",
        content: [],
        stopReason: "pending",
        timestamp: Date.now(),
      };
      return {
        next: {
          ...slice,
          streamingAssistant: applyAssistantMessageUpdate(
            base,
            event.assistantMessageEvent,
            event.usage
          ),
        },
        changed: true,
      };
    }

    case "message_end": {
      const msg = event.message;
      if (msg.role === "assistant") {
        return {
          next: {
            ...slice,
            streamingAssistant: null,
            messages: [...slice.messages, msg],
          },
          changed: true,
        };
      }
      if (msg.role === "toolResult") {
        const tr = msg as ToolResultMessage;
        const nextTools = { ...slice.activeTools };
        delete nextTools[tr.toolCallId];
        return {
          next: {
            ...slice,
            activeTools: nextTools,
            messages: [...slice.messages, msg],
          },
          changed: true,
        };
      }
      if (msg.role !== "system") {
        const copy = slice.messages.slice();
        const last = copy[copy.length - 1];
        if (
          last &&
          last.role === msg.role &&
          "timestamp" in last &&
          "timestamp" in msg &&
          last.timestamp === msg.timestamp
        ) {
          copy[copy.length - 1] = msg;
        } else {
          copy.push(msg);
        }
        return {
          next: {
            ...slice,
            messages: copy,
          },
          changed: true,
          userMessageEnded: msg.role === "user",
        };
      }
      return { next: slice, changed: false };
    }

    case "tool_execution_start": {
      return {
        next: {
          ...slice,
          activeTools: {
            ...slice.activeTools,
            [event.toolCallId]: {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              args: event.args ?? {},
              partialText: "",
              status: "running",
            },
          },
        },
        changed: true,
      };
    }

    case "tool_execution_update": {
      const partialText = (event.partialResult?.content ?? [])
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      return {
        next: {
          ...slice,
          activeTools: {
            ...slice.activeTools,
            [event.toolCallId]: {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              args: event.args ?? {},
              partialText,
              status: "running",
            },
          },
        },
        changed: true,
      };
    }

    case "tool_execution_end": {
      const text = (event.result?.content ?? [])
        .filter((b): b is { type: "text"; text: string } => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      return {
        next: {
          ...slice,
          activeTools: {
            ...slice.activeTools,
            [event.toolCallId]: {
              toolCallId: event.toolCallId,
              toolName: event.toolName,
              args: slice.activeTools[event.toolCallId]?.args ?? {},
              partialText: text,
              status: event.isError ? "error" : "done",
              durationMs: event.durationMs,
            },
          },
        },
        changed: true,
      };
    }

    case "queue_update": {
      return {
        next: {
          ...slice,
          steeringQueue: event.steering ?? [],
          followUpQueue: event.followUp ?? [],
        },
        changed: true,
      };
    }

    case "session_info_changed": {
      return {
        next: {
          ...slice,
          sessionState: slice.sessionState
            ? { ...slice.sessionState, sessionName: event.name }
            : slice.sessionState,
        },
        changed: true,
        sessionInfoChanged: true,
      };
    }

    case "thinking_level_changed": {
      return {
        next: {
          ...slice,
          sessionState: slice.sessionState
            ? { ...slice.sessionState, thinkingLevel: event.level }
            : slice.sessionState,
        },
        changed: true,
      };
    }

    case "compaction_start": {
      return {
        next: {
          ...slice,
          compactionReason: event.reason,
          sessionState: slice.sessionState
            ? { ...slice.sessionState, isCompacting: true }
            : slice.sessionState,
        },
        changed: true,
      };
    }

    case "compaction_end": {
      const compactedSummary =
        !event.errorMessage && !event.aborted && event.result
          ? {
              role: "compactionSummary" as const,
              summary: event.result.summary ?? "",
              tokensBefore: event.result.tokensBefore ?? 0,
              timestamp: Date.now(),
            }
          : null;
      const lastMsg = slice.messages[slice.messages.length - 1];
      const alreadyAppended =
        Boolean(compactedSummary) &&
        lastMsg?.role === "compactionSummary" &&
        (lastMsg as { summary?: string }).summary === compactedSummary?.summary;

      return {
        next: {
          ...slice,
          compactionReason: null,
          messages:
            compactedSummary && !alreadyAppended
              ? [...slice.messages, compactedSummary]
              : slice.messages,
          sessionState: slice.sessionState
            ? { ...slice.sessionState, isCompacting: false }
            : slice.sessionState,
        },
        changed: true,
        compactionError: event.errorMessage,
        compactedTokensBefore:
          !event.errorMessage && !event.aborted && event.result
            ? event.result.tokensBefore
            : undefined,
      };
    }

    case "auto_retry_start": {
      return {
        next: {
          ...slice,
          retryNotice: {
            attempt: event.attempt,
            maxAttempts: event.maxAttempts,
            delayMs: event.delayMs,
            errorMessage: event.errorMessage,
          },
        },
        changed: true,
      };
    }

    case "auto_retry_end": {
      return {
        next: {
          ...slice,
          retryNotice: null,
        },
        changed: true,
        retryFailed:
          !event.success && event.finalError ? event.finalError : undefined,
      };
    }

    case "bash_execution_update": {
      if (!slice.liveBash) {
        return { next: slice, changed: false };
      }
      if (event.id && slice.liveBash.id !== event.id) {
        return { next: slice, changed: false };
      }
      return {
        next: {
          ...slice,
          liveBash: {
            ...slice.liveBash,
            output: slice.liveBash.output + event.delta,
          },
        },
        changed: true,
      };
    }

    case "extension_error": {
      return {
        next: slice,
        changed: false,
        extensionError: {
          event: event.event,
          error: event.error,
        },
      };
    }

    default:
      return { next: slice, changed: false };
  }
}
