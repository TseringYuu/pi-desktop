import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import {
  applyAssistantMessageUpdate,
  extractAssistantPlainText,
  PI_COMPAT_VERSION,
  type AssistantMessage,
} from "../../protocol/pi-rpc";
import {
  BUILTIN_SLASH_COMMANDS,
  PROVIDER_CATALOG,
} from "../../protocol/pi-cli-commands";
import {
  getDistinctModelName,
  rankAndFilterModels,
  resolveModelFromQuery,
} from "../model-search";
import { compareSemver } from "../semver";
import {
  applyRpcEventToSlice,
  createEmptyRuntimeSlice,
  isSessionRuntimeBusy,
  matchesSessionIdentity,
} from "../session-runtime";
import {
  formatKeyChordDisplay,
  matchesPiAction,
  parseKeyChord,
  resolveActionBindings,
} from "../keybindings";

describe("Pi RPC streaming reconstructor", () => {
  it("reconstructs thinking, tool call, and text deltas cleanly", () => {
    let msg: AssistantMessage = {
      role: "assistant",
      content: [],
      stopReason: "pending",
      timestamp: 1000,
    };

    msg = applyAssistantMessageUpdate(msg, {
      type: "thinking_start",
      contentIndex: 0,
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "thinking_delta",
      contentIndex: 0,
      delta: "Let me ",
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "thinking_delta",
      contentIndex: 0,
      delta: "check.",
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "thinking_end",
      contentIndex: 0,
      content: "Let me check.",
    });

    msg = applyAssistantMessageUpdate(msg, {
      type: "toolcall_start",
      contentIndex: 1,
      id: "tc-1",
      toolName: "read",
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "toolcall_delta",
      contentIndex: 1,
      delta: '{"path":"README.md"}',
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "toolcall_end",
      contentIndex: 1,
      toolCall: {
        type: "toolCall",
        id: "tc-1",
        name: "read",
        arguments: { path: "README.md" },
      },
    });

    msg = applyAssistantMessageUpdate(msg, {
      type: "text_start",
      contentIndex: 2,
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "text_delta",
      contentIndex: 2,
      delta: "Done",
    });
    msg = applyAssistantMessageUpdate(msg, {
      type: "text_end",
      contentIndex: 2,
      content: "Done!",
    });

    expect(msg.content).toHaveLength(3);
    expect(msg.content[0]).toEqual({
      type: "thinking",
      thinking: "Let me check.",
    });
    expect(msg.content[1]).toMatchObject({
      type: "toolCall",
      id: "tc-1",
      name: "read",
      arguments: { path: "README.md" },
    });
    expect(extractAssistantPlainText(msg)).toBe("Done!");
  });
});

describe("Multi-session runtime reducer & busy detection", () => {
  it("tracks streaming, tool calls, bash, retry, and compaction busy states accurately", () => {
    let slice = createEmptyRuntimeSlice();
    slice.sessionState = {
      thinkingLevel: "medium",
      isStreaming: false,
      isCompacting: false,
      steeringMode: "all",
      followUpMode: "one-at-a-time",
      sessionId: "sess-a",
      sessionFile: "/tmp/sess-a.jsonl",
      autoCompactionEnabled: true,
      messageCount: 0,
      pendingMessageCount: 0,
    };

    expect(isSessionRuntimeBusy(slice)).toBe(false);

    const started = applyRpcEventToSlice(slice, { type: "agent_start" });
    slice = started.next;
    expect(started.agentStarted).toBe(true);
    expect(isSessionRuntimeBusy(slice)).toBe(true);

    slice = applyRpcEventToSlice(slice, {
      type: "message_start",
      message: {
        role: "assistant",
        content: [],
        stopReason: "pending",
        timestamp: 10,
      },
    }).next;
    slice = applyRpcEventToSlice(slice, {
      type: "message_update",
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: "Working...",
      },
    }).next;
    expect(slice.streamingAssistant).not.toBeNull();

    slice = applyRpcEventToSlice(slice, {
      type: "tool_execution_start",
      toolCallId: "tc-1",
      toolName: "bash",
      args: { command: "ls" },
    }).next;
    expect(slice.activeTools["tc-1"]?.status).toBe("running");

    slice = applyRpcEventToSlice(slice, {
      type: "message_end",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "Working..." }],
        stopReason: "toolUse",
        timestamp: 10,
      },
    }).next;
    expect(slice.streamingAssistant).toBeNull();
    expect(isSessionRuntimeBusy(slice)).toBe(true);

    slice = applyRpcEventToSlice(slice, {
      type: "tool_execution_end",
      toolCallId: "tc-1",
      toolName: "bash",
      result: { content: [{ type: "text", text: "ok" }] },
      isError: false,
      durationMs: 120,
    }).next;
    slice = applyRpcEventToSlice(slice, {
      type: "message_end",
      message: {
        role: "toolResult",
        toolCallId: "tc-1",
        toolName: "bash",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 11,
      },
    }).next;
    expect(slice.activeTools["tc-1"]).toBeUndefined();

    const settled = applyRpcEventToSlice(slice, {
      type: "agent_settled",
      aborted: false,
    });
    slice = settled.next;
    expect(settled.settled).toBe(true);
    expect(isSessionRuntimeBusy(slice)).toBe(false);
    expect(slice.messages).toHaveLength(2);
  });

  it("detects live bash, compaction, and retry as busy even when not streaming", () => {
    const base = createEmptyRuntimeSlice();
    expect(
      isSessionRuntimeBusy({
        ...base,
        liveBash: {
          id: "b1",
          command: "sleep 2",
          output: "",
          excludeFromContext: false,
          running: true,
        },
      })
    ).toBe(true);

    const compacting = applyRpcEventToSlice(base, {
      type: "compaction_start",
      reason: "manual",
    }).next;
    expect(isSessionRuntimeBusy(compacting)).toBe(true);

    const withPreMsg = {
      ...compacting,
      messages: [
        { role: "user" as const, content: "Original message", timestamp: 100 },
      ],
    };
    const compacted = applyRpcEventToSlice(withPreMsg, {
      type: "compaction_end",
      reason: "manual",
      aborted: false,
      willRetry: false,
      result: {
        summary: "Condensed history summary",
        firstKeptEntryId: "e1",
        tokensBefore: 128000,
      },
    });
    expect(isSessionRuntimeBusy(compacted.next)).toBe(false);
    expect(compacted.compactedTokensBefore).toBe(128000);
    expect(compacted.next.messages.map((m) => m.role)).toEqual([
      "user",
      "compactionSummary",
    ]);
    // Duplicate compaction_end with identical summary does not double-append
    const deduped = applyRpcEventToSlice(compacted.next, {
      type: "compaction_end",
      reason: "manual",
      aborted: false,
      willRetry: false,
      result: {
        summary: "Condensed history summary",
        firstKeptEntryId: "e1",
        tokensBefore: 128000,
      },
    });
    expect(deduped.next.messages).toHaveLength(2);

    // Aborted compaction leaves existing messages untouched
    const abortedCompact = applyRpcEventToSlice(withPreMsg, {
      type: "compaction_end",
      reason: "manual",
      aborted: true,
      willRetry: false,
    });
    expect(abortedCompact.next.messages).toHaveLength(1);

    const retrying = applyRpcEventToSlice(base, {
      type: "auto_retry_start",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 1000,
      errorMessage: "429",
    }).next;
    expect(isSessionRuntimeBusy(retrying)).toBe(true);

    const retryEnded = applyRpcEventToSlice(retrying, {
      type: "auto_retry_end",
      success: false,
      attempt: 3,
      finalError: "rate limited",
    });
    expect(isSessionRuntimeBusy(retryEnded.next)).toBe(false);
    expect(retryEnded.retryFailed).toBe("rate limited");
  });

  it("matches session identity with strict precedence so stale startup path never dual-activates", () => {
    const sessA = { id: "uuid-a", path: "/sessions/a.jsonl" };
    const sessB = { id: "uuid-b", path: "/sessions/b.jsonl" };

    expect(matchesSessionIdentity({ sessionId: "uuid-a" }, sessA)).toBe(true);
    expect(
      matchesSessionIdentity({ sessionFile: "/sessions/a.jsonl" }, sessA)
    ).toBe(true);
    expect(
      matchesSessionIdentity({ processSessionPath: "/sessions/a.jsonl" }, sessA)
    ).toBe(true);
    expect(
      matchesSessionIdentity(
        { sessionId: "other", sessionFile: "/sessions/b.jsonl" },
        sessA
      )
    ).toBe(false);

    const switchedTarget = {
      sessionId: "uuid-a",
      sessionFile: "/sessions/a.jsonl",
      processSessionPath: "/sessions/b.jsonl",
    };
    expect(matchesSessionIdentity(switchedTarget, sessA)).toBe(true);
    expect(matchesSessionIdentity(switchedTarget, sessB)).toBe(false);
  });
});

describe("Pi CLI parity, models, SemVer & keybindings", () => {
  it("contains all core Pi CLI built-in slash commands", () => {
    const names = new Set(BUILTIN_SLASH_COMMANDS.map((c) => c.name));
    for (const required of [
      "settings",
      "model",
      "thinking",
      "scoped-models",
      "login",
      "logout",
      "new",
      "resume",
      "name",
      "session",
      "tree",
      "fork",
      "clone",
      "compact",
      "import",
      "copy",
      "export",
      "share",
      "bug",
      "trust",
      "reload",
      "extensions",
      "hotkeys",
      "changelog",
      "debug",
      "quit",
    ]) {
      expect(names.has(required)).toBe(true);
    }
  });

  it("ranks presets ahead of cached/draft models and matches labels while keeping better text matches first", () => {
    const models = [
      {
        id: "gemma-4-26b-draft",
        name: "Gemma 4 26B Draft",
        provider: "llama.cpp",
        label: "draft for gemma-4",
        rank: 3,
      },
      {
        id: "Llama-3.2-3B",
        name: "Llama 3.2 3B",
        provider: "llama.cpp",
        label: "hf cache",
        rank: 1,
      },
      {
        id: "gemma-3-12b",
        name: "Gemma 3 12B",
        provider: "llama.cpp",
        label: "preset",
        rank: 0,
      },
      {
        id: "gpt-5",
        name: "GPT-5",
        provider: "openai",
        rank: 0,
      },
      {
        id: "openai/gpt-5",
        name: "GPT-5",
        provider: "openrouter",
        rank: 0,
      },
    ];

    expect(rankAndFilterModels(models, "").map((m) => m.id)).toEqual([
      "gemma-3-12b",
      "gpt-5",
      "openai/gpt-5",
      "Llama-3.2-3B",
      "gemma-4-26b-draft",
    ]);

    expect(rankAndFilterModels(models, "3b")[0]?.id).toBe("Llama-3.2-3B");

    const gemmaResults = rankAndFilterModels(models, "gemma");
    expect(gemmaResults[0]?.id).toBe("gemma-3-12b");
    expect(gemmaResults[1]?.id).toBe("gemma-4-26b-draft");

    expect(rankAndFilterModels(models, "hf cache").map((m) => m.id)).toEqual([
      "Llama-3.2-3B",
    ]);

    expect(resolveModelFromQuery(models, "openai/gpt-5")?.provider).toBe(
      "openai"
    );

    expect(
      getDistinctModelName({ id: "gemma-3-12b", name: "Gemma 3 12B" })
    ).toBeUndefined();
    expect(
      getDistinctModelName({
        id: "minimax/minimax-m3",
        name: "MiniMax M3 [custom]",
      })
    ).toBe("MiniMax M3 [custom]");
  });

  it("includes Pi 1.8.0 and 1.9.0 built-in providers", () => {
    const ids = new Set(PROVIDER_CATALOG.map((p) => p.id));
    expect(ids.has("google-ai-ultra")).toBe(true);
    expect(ids.has("baseten")).toBe(true);
    expect(ids.has("opencode-go")).toBe(true);
    expect(ids.has("qwen-token-plan")).toBe(true);
    expect(ids.has("xiaomi-token-plan-cn")).toBe(true);
  });

  it("compares SemVer versions including prereleases cleanly for in-app Pi upgrade detection", () => {
    expect(compareSemver("1.7.0", "1.9.0")).toBe(-1);
    expect(compareSemver("1.10.0", "1.9.0")).toBe(1);
    expect(compareSemver("v1.9.0", "1.9.0")).toBe(0);
    expect(compareSemver("1.9.0-beta.1", "1.9.0")).toBe(-1);
    expect(compareSemver("1.9.0-beta.2", "1.9.0-beta.10")).toBe(-1);
    expect(compareSemver("invalid", "1.9.0")).toBeNull();
  });

  it("parses and matches Pi CLI keybindings.json overrides, disable arrays, and macOS Alt chords", () => {
    expect(parseKeyChord("ctrl+shift+up")).toEqual({
      ctrl: true,
      shift: true,
      alt: false,
      super: false,
      key: "arrowup",
    });

    const ctrlT = {
      key: "t",
      code: "KeyT",
      ctrlKey: true,
      shiftKey: false,
      altKey: false,
      metaKey: false,
    };
    expect(matchesPiAction(ctrlT, "app.thinking.toggle", {})).toBe(true);

    const overrides = {
      "app.thinking.toggle": ["alt+t"],
      "app.tools.expand": [],
      "app.session.tree": "ctrl+shift+t",
    };
    expect(matchesPiAction(ctrlT, "app.thinking.toggle", overrides)).toBe(
      false
    );
    expect(
      matchesPiAction(
        {
          key: "†",
          code: "KeyT",
          ctrlKey: false,
          shiftKey: false,
          altKey: true,
          metaKey: false,
        },
        "app.thinking.toggle",
        overrides
      )
    ).toBe(true);

    expect(resolveActionBindings("app.tools.expand", overrides)).toEqual([]);
    expect(
      matchesPiAction(
        {
          key: "o",
          code: "KeyO",
          ctrlKey: true,
          shiftKey: false,
          altKey: false,
          metaKey: false,
        },
        "app.tools.expand",
        overrides
      )
    ).toBe(false);

    expect(
      matchesPiAction(
        {
          key: "T",
          code: "KeyT",
          ctrlKey: true,
          shiftKey: true,
          altKey: false,
          metaKey: false,
        },
        "app.session.tree",
        overrides
      )
    ).toBe(true);

    expect(formatKeyChordDisplay("ctrl+shift+up")).toBe("Ctrl+Shift+Up");
    expect(formatKeyChordDisplay("super+k")).toBe("Cmd+K");
  });
});

const hasLocalPiCli =
  spawnSync(process.env.PI_BIN || "pi", ["--version"], { stdio: "ignore" })
    .status === 0;

describe("Live headless Pi RPC integration", () => {
  it.skipIf(!hasLocalPiCli)(
    "speaks Pi RPC v1.10.0 protocol with bridge extension loaded",
    async () => {
      const bridgePath = path.resolve(
        process.cwd(),
        "src-tauri/resources/pi-desktop-bridge.mjs"
      );

      const records: Record<string, unknown>[] = [];
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          process.env.PI_BIN || "pi",
          ["--mode", "rpc", "--no-session", "-e", bridgePath],
          {
            cwd: process.cwd(),
            env: { ...process.env, NO_COLOR: "1" },
          }
        );

        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("Timed out waiting for Pi RPC responses"));
        }, 15_000);

        let buf = "";
        let seenResponses = 0;

        child.stdout.on("data", (chunk: Buffer) => {
          buf += chunk.toString("utf8");
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const raw of lines) {
            const line = raw.replace(/\r$/, "");
            if (!line) continue;
            const obj = JSON.parse(line) as Record<string, unknown>;
            records.push(obj);
            if (obj.type === "response") {
              seenResponses++;
              if (seenResponses >= 7) {
                clearTimeout(timer);
                child.stdin.end();
                resolve();
              }
            }
          }
        });

        child.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });

        const send = (cmd: Record<string, unknown>) => {
          child.stdin.write(JSON.stringify(cmd) + "\n");
        };

        send({ id: "t1", type: "get_state" });
        send({ id: "t2", type: "get_available_thinking_levels" });
        send({ id: "t3", type: "get_available_models" });
        send({ id: "t4", type: "get_commands" });
        send({
          id: "t5",
          type: "bash",
          command: "echo pi-rpc-ok",
          excludeFromContext: true,
        });
        send({
          id: "t6",
          type: "prompt",
          message: '/pi-desktop:refresh-models {"force":false}',
        });
        send({ id: "t7", type: "get_entries" });
      });

      expect(PI_COMPAT_VERSION).toBe("1.10.0");
      const byId = new Map(
        records
          .filter((r) => r.type === "response" && typeof r.id === "string")
          .map((r) => [r.id as string, r])
      );

      expect(byId.get("t1")?.success).toBe(true);
      expect(byId.get("t2")?.success).toBe(true);
      expect(byId.get("t3")?.success).toBe(true);
      expect(byId.get("t4")?.success).toBe(true);
      expect(byId.get("t5")?.success).toBe(true);
      expect(byId.get("t6")?.success).toBe(true);
      expect(byId.get("t7")?.success).toBe(true);
      const entriesPayload = byId.get("t7")?.data as {
        entries?: unknown[];
        leafId?: string | null;
      };
      expect(Array.isArray(entriesPayload?.entries)).toBe(true);
      expect("leafId" in (entriesPayload ?? {})).toBe(true);
      expect(
        (byId.get("t6")?.data as { disposition?: string } | undefined)
          ?.disposition
      ).toBe("handled");

      const commands = (
        byId.get("t4")?.data as { commands: Array<{ name: string }> }
      ).commands.map((c) => c.name);
      expect(commands).toContain("pi-desktop:navigate-tree");
      expect(commands).toContain("pi-desktop:set-label");
      expect(commands).toContain("pi-desktop:refresh-models");

      const bashData = byId.get("t5")?.data as {
        output: string;
        exitCode: number;
      };
      expect(bashData.exitCode).toBe(0);
      expect(bashData.output).toContain("pi-rpc-ok");
    },
    20_000
  );
});
