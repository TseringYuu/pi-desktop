import { describe, expect, it } from "vitest";
import type {
  AgentMessage,
  AssistantMessage,
  SessionEntry,
} from "../../protocol/pi-rpc";
import {
  decodeFileUriPath,
  extractToolCallTarget,
  formatRelativeToWorkspace,
  parseFileTarget,
  parseLinkTarget,
  parseMarkdownFileHref,
} from "../context-targets";
import { COLLAPSE_DURATION_MS } from "../../components/ui/Collapsible";
import { basename, formatRelativeTime, formatTokens, shortenPath } from "../relative-time";
import { isImeKeyEvent } from "../ime";
import { groupSessionsByWorkspace } from "../session-groups";
import {
  applyStreamingToTranscript,
  buildDisplayMessagesFromEntries,
  buildTranscriptItems,
  formatToolCallSummary,
  parseThinkingSummary,
  summarizeToolGroupNames,
} from "../transcript-turns";
import {
  computeVirtualLayout,
  findVisibleRange,
  shouldRewindowRange,
} from "../chat-virtualizer";
import type { SessionSummary } from "../tauri";
import { getBlueEnergyStyle } from "../../components/ModelThinkingControl";
import { adaptPlatformText, resolveLocale, translate } from "../../i18n";
import {
  localizeOAuthText,
  localizeProviderName,
  localizeQuotaText,
} from "../../i18n/runtime-text";
import { zhCN } from "../../i18n/locales/zh-CN";
import { en } from "../../i18n/locales/en";
import {
  computeMinimapBars,
  computeMinimapViewportFrame,
} from "../../components/ChatMinimap";
import { filterVisibleWorkspaces } from "../../store/usePiStore";
import { renderMarkdown } from "../markdown";
import { rankAndFilterModels } from "../model-search";
import { formatShortcut, getModKeySymbol, isMacPlatform } from "../platform";
import {
  formatPiFileMention,
  insertMentionsIntoComposerText,
  isSupportedImagePath,
  summarizeDroppedPaths,
} from "../file-drop";
import {
  buildComposerFileAttachment,
  findAtomicFileMentionDeletion,
  findFileMentionsInText,
  splitLeadingFileMentions,
} from "../file-mentions";
import {
  emptyComposerHistory,
  pushComposerUndo,
  stepComposerRedo,
  stepComposerUndo,
} from "../composer-history";

describe("UI helpers, i18n & session organization", () => {
  it("formats relative times accurately", () => {
    const now = 1_700_000_000_000;
    expect(formatRelativeTime(now - 3_000, now)).toBe("刚刚");
    expect(formatRelativeTime(now - 25_000, now)).toBe("25 秒前");
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe("5 分钟前");
    expect(formatRelativeTime(now - 2 * 3_600_000, now)).toBe("2 小时前");
    expect(formatTokens(272_000)).toBe("272.0k");
  });

  it("progresses blue energy segments from light to deep with increasing glow", () => {
    const low = getBlueEnergyStyle(0, 6);
    const mid = getBlueEnergyStyle(3, 6);
    const max = getBlueEnergyStyle(5, 6);

    const parseRgb = (s: string) => s.match(/\d+/g)!.map(Number);
    const parseMaxBlur = (s: string) => {
      if (s === "none") return 0;
      const matches = [...s.matchAll(/0 0 ([\d.]+)px/g)].map((m) => Number(m[1]));
      return Math.max(0, ...matches);
    };

    const lum = ([r, g, b]: number[]) => r * 0.299 + g * 0.587 + b * 0.114;
    expect(lum(parseRgb(low.color))).toBeGreaterThan(lum(parseRgb(mid.color)));
    expect(lum(parseRgb(mid.color))).toBeGreaterThan(lum(parseRgb(max.color)));

    expect(parseMaxBlur(low.glow)).toBe(0);
    expect(parseMaxBlur(low.glow)).toBeLessThan(parseMaxBlur(mid.glow));
    expect(parseMaxBlur(mid.glow)).toBeLessThan(parseMaxBlur(max.glow));
  });

  it("supports i18n locale resolution, parity, interpolation, and runtime localization", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhCN).sort());
    expect(resolveLocale("auto", "zh-CN")).toBe("zh-CN");
    expect(resolveLocale("auto", "en-US")).toBe("en");
    expect(resolveLocale("en", "zh-CN")).toBe("en");

    expect(translate("zh-CN", "zoom.hud", { pct: 120 })).toBe("缩放 120%");
    expect(translate("en", "zoom.hud", { pct: 120 })).toBe("Zoom 120%");

    const now = 1_700_000_000_000;
    expect(formatRelativeTime(now - 3_000, now, "en")).toBe("just now");
    expect(formatRelativeTime(now - 5 * 60_000, now, "en")).toBe("5m ago");
    expect(formatRelativeTime(now - 5 * 60_000, now, "zh-CN")).toBe("5 分钟前");

    expect(
      localizeOAuthText(
        "zh-CN",
        "GitHub Enterprise URL/domain (blank for github.com)"
      )
    ).toBe("GitHub Enterprise 域名或地址（使用 github.com 请留空）");
    expect(localizeOAuthText("zh-CN", "company.ghe.com")).toContain(
      "company.ghe.com"
    );
    expect(
      localizeOAuthText(
        "en",
        "GitHub Enterprise URL/domain (blank for github.com)"
      )
    ).toBe("GitHub Enterprise URL/domain (blank for github.com)");
    expect(localizeOAuthText("zh-CN", "Browser login (default)")).toBe(
      "浏览器登录（默认）"
    );
    expect(localizeOAuthText("zh-CN", "Sign in to Radius:")).toBe(
      "登录到 Radius："
    );
    expect(
      localizeOAuthText(
        "zh-CN",
        "Your Google AI Ultra plan sign-in is no longer valid. Please sign in again."
      )
    ).toBe("Google AI Ultra 套餐登录状态已失效，请重新登录。");
    expect(
      localizeOAuthText(
        "en",
        "Your Google AI Ultra plan sign-in is no longer valid. Please sign in again."
      )
    ).toBe(
      "Your Google AI Ultra plan sign-in is no longer valid. Please sign in again."
    );
    expect(
      localizeProviderName("zh-CN", "OpenAI Codex (ChatGPT Account)")
    ).toBe("OpenAI Codex（ChatGPT 账号）");
    expect(localizeQuotaText("zh-CN", "7d 95%")).toBe("7天 95%");
    expect(
      localizeQuotaText("zh-CN", "Plan: pro · 5h remaining: 80%")
    ).toBe("套餐：pro · 5小时 剩余：80%");
  });

  it("provides safe cross-platform shortcut formatting and platform text adaptation", () => {
    const sym = getModKeySymbol();
    expect(["⌘", "Ctrl+"]).toContain(sym);
    expect(formatShortcut("K")).toBe(isMacPlatform() ? "⌘K" : "Ctrl+K");
    expect(
      adaptPlatformText("切换侧边栏 (⌘B) · 扩展 (⌘⇧E) · 在 Finder 中显示", {
        isMac: false,
        isWindows: true,
      })
    ).toBe("切换侧边栏 (Ctrl+B) · 扩展 (Ctrl+Shift+E) · 在资源管理器中显示");
    expect(
      adaptPlatformText("Reveal in Finder (⌘⇧E)", {
        isMac: false,
        isWindows: true,
      })
    ).toBe("Reveal in File Explorer (Ctrl+Shift+E)");
    expect(
      adaptPlatformText("Reveal in Finder (⌘B)", {
        isMac: false,
        isWindows: false,
      })
    ).toBe("Reveal in File Manager (Ctrl+B)");
    expect(
      adaptPlatformText("在 Finder 中显示 (⌘B)", {
        isMac: true,
        isWindows: false,
      })
    ).toBe("在 Finder 中显示 (⌘B)");
  });

  it("groups sessions automatically by workspace and sorts groups & items by updatedAt descending", () => {
    const make = (id: string, cwd: string, updatedAt: number): SessionSummary => ({
      id,
      path: `/tmp/${id}.jsonl`,
      cwd,
      name: id,
      firstMessage: id,
      messageCount: 2,
      createdAt: new Date(updatedAt).toISOString(),
      updatedAt,
      parentSession: null,
      lastModel: null,
    });

    const groups = groupSessionsByWorkspace(
      [
        make("old-a", "/Users/alice/workspace", 1000),
        make("new-b", "/Users/alice/projects/pi_desktop/", 5000),
        make("new-a", "/Users/alice/workspace/", 4000),
        make("mid-b", "/Users/alice/projects/pi_desktop", 3000),
        make("dup-c", "/Users/alice/pi_desktop", 2000),
        make("no-cwd", "", 500),
      ],
      "未关联工作区"
    );

    // Groups sorted strictly by latest updatedAt descending
    expect(groups.map((g) => g.cwd)).toEqual([
      "/Users/alice/projects/pi_desktop",
      "/Users/alice/workspace",
      "/Users/alice/pi_desktop",
      "",
    ]);

    // Duplicate basenames disambiguated automatically with shortest distinguishing parent suffix
    expect(groups.map((g) => g.label)).toEqual([
      "projects/pi_desktop",
      "workspace",
      "alice/pi_desktop",
      "未关联工作区",
    ]);

    // Sessions inside each workspace sorted by updatedAt descending
    expect(groups[0].sessions.map((s) => s.id)).toEqual(["new-b", "mid-b"]);
    expect(groups[1].sessions.map((s) => s.id)).toEqual(["new-a", "old-a"]);
    expect(groups[2].sessions.map((s) => s.id)).toEqual(["dup-c"]);
    expect(groups[3].sessions.map((s) => s.id)).toEqual(["no-cwd"]);
  });

  it("blocks Enter submission during active IME composition and WebKit grace window", () => {
    expect(
      isImeKeyEvent({ key: "Enter", isComposing: true }, true, 0, 1000)
    ).toBe(true);
    expect(
      isImeKeyEvent(
        { key: "Enter", isComposing: false, keyCode: 229 },
        false,
        0,
        1000
      )
    ).toBe(true);
    expect(
      isImeKeyEvent(
        { key: "Enter", isComposing: false, keyCode: 13 },
        false,
        1000,
        1005
      )
    ).toBe(true);
    expect(
      isImeKeyEvent(
        { key: "Enter", isComposing: false, keyCode: 13 },
        false,
        1000,
        1200
      )
    ).toBe(false);
    expect(
      isImeKeyEvent(
        { key: "Enter", isComposing: false, keyCode: 13 },
        false,
        0,
        1200
      )
    ).toBe(false);
  });

  it("filters removed recent workspaces while keeping the active workspace visible", () => {
    const all = ["/work/a", "/work/b", "/work/c", "/work/b"];
    const hidden = new Set(["/work/b", "/work/a"]);
    expect(filterVisibleWorkspaces(all, hidden, "/work/a")).toEqual([
      "/work/a",
      "/work/c",
    ]);
    expect(filterVisibleWorkspaces(all, hidden, "/work/new")).toEqual([
      "/work/new",
      "/work/c",
    ]);
  });
});

describe("Transcript turns, thinking summary & tool-group folding", () => {
  it("coalesces multi-loop assistant turns into one footer and folds adjacent tool calls", () => {
    const msgs: AgentMessage[] = [
      { role: "user", content: "Fix sidebar", timestamp: 1000 },
      {
        role: "assistant",
        model: "claude-sonnet",
        stopReason: "toolUse",
        timestamp: 1100,
        usage: {
          input: 100,
          output: 50,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 150,
          cost: {
            input: 0.01,
            output: 0.01,
            cacheRead: 0,
            cacheWrite: 0,
            total: 0.02,
          },
        },
        content: [
          { type: "thinking", thinking: "**Step 1**: inspect files" },
          { type: "toolCall", id: "t1", name: "read", arguments: { path: "a.ts" } },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "t1",
        toolName: "read",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 1150,
      },
      {
        role: "assistant",
        model: "claude-sonnet",
        stopReason: "toolUse",
        timestamp: 1200,
        usage: {
          input: 200,
          output: 60,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 260,
          cost: {
            input: 0.02,
            output: 0.01,
            cacheRead: 0,
            cacheWrite: 0,
            total: 0.03,
          },
        },
        content: [
          { type: "toolCall", id: "t2", name: "read", arguments: { path: "b.ts" } },
          { type: "toolCall", id: "t3", name: "edit", arguments: { path: "a.ts" } },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "t2",
        toolName: "read",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 1250,
      },
      {
        role: "toolResult",
        toolCallId: "t3",
        toolName: "edit",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 1260,
      },
      {
        role: "assistant",
        model: "claude-sonnet",
        stopReason: "stop",
        timestamp: 1400,
        usage: {
          input: 300,
          output: 100,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 400,
          cost: {
            input: 0.03,
            output: 0.02,
            cacheRead: 0,
            cacheWrite: 0,
            total: 0.05,
          },
        },
        content: [{ type: "text", text: "All done!" }],
      },
    ];

    const items = buildTranscriptItems(msgs, null);
    expect(items).toHaveLength(2);
    expect(items[0].kind).toBe("message");
    expect(items[1].kind).toBe("assistantTurn");

    if (items[1].kind === "assistantTurn") {
      expect(items[1].segments).toHaveLength(2);
      expect(items[1].segments[0].kind).toBe("toolGroup");
      if (items[1].segments[0].kind === "toolGroup") {
        expect(items[1].segments[0].calls.map((c) => c.id)).toEqual([
          "t1",
          "t2",
          "t3",
        ]);
        expect(summarizeToolGroupNames(items[1].segments[0].calls)).toBe(
          "read ×2  edit ×1"
        );
      }
      expect(items[1].segments[1]).toEqual({ kind: "text", text: "All done!" });
      expect(items[1].timestamp).toBe(1400);
      expect(items[1].totalTokens).toBe(810);
      expect(items[1].totalCost).toBeCloseTo(0.1);
      expect(items[1].plainText).toBe("All done!");
      expect(items[1].isStreaming).toBe(false);
    }

    const midLoopItems = buildTranscriptItems(msgs.slice(0, 2), null, true);
    expect(midLoopItems).toHaveLength(2);
    if (midLoopItems[1].kind === "assistantTurn") {
      expect(midLoopItems[1].isStreaming).toBe(true);
    }
  });

  it("classifies Codex-style heading-only thinking separately from full reasoning prose", () => {
    const codex = parseThinkingSummary(
      "**Running focused SDK tests**\n\n**Fixing the focused test**"
    );
    expect(codex.isStatusSummaryOnly).toBe(true);
    expect(codex.statusTitles).toEqual([
      "Running focused SDK tests",
      "Fixing the focused test",
    ]);
    expect(codex.preview).toBe("Fixing the focused test");

    const streamingPartial = parseThinkingSummary(
      "**Running focused SDK tests**\n\n**Fixing the foc",
      true
    );
    expect(streamingPartial.isStatusSummaryOnly).toBe(true);
    expect(streamingPartial.statusTitles).toEqual([
      "Running focused SDK tests",
      "Fixing the foc",
    ]);

    const deepseek = parseThinkingSummary(
      'The user typed "/update". Let me check if there is a prompt template named update before running npm.'
    );
    expect(deepseek.isStatusSummaryOnly).toBe(false);
    expect(deepseek.preview).toContain('The user typed "/update".');
  });

  it("folds interleaved status-only thinking into one unified toolGroup without shattering tool calls", () => {
    const msgs: AgentMessage[] = [
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "**Inspecting setup**" },
          { type: "toolCall", id: "c1", name: "bash", arguments: { command: "ls" } },
        ],
        stopReason: "toolUse",
        timestamp: 100,
      },
      {
        role: "toolResult",
        toolCallId: "c1",
        toolName: "bash",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 101,
      },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "**Fixing script finalization**" },
          {
            type: "thinking",
            thinking:
              "**Running focused SDK tests**\n\n**Fixing the focused test**",
          },
          { type: "toolCall", id: "c2", name: "edit", arguments: { path: "a.js" } },
        ],
        stopReason: "toolUse",
        timestamp: 102,
      },
      {
        role: "toolResult",
        toolCallId: "c2",
        toolName: "edit",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 103,
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "c3",
            name: "bash",
            arguments: { command: "npm test" },
          },
        ],
        stopReason: "toolUse",
        timestamp: 104,
      },
      {
        role: "toolResult",
        toolCallId: "c3",
        toolName: "bash",
        content: [{ type: "text", text: "pass" }],
        isError: false,
        timestamp: 105,
      },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "**Preparing final summary**" },
          { type: "text", text: "全部测试已通过。" },
        ],
        stopReason: "stop",
        timestamp: 106,
      },
    ];

    const items = buildTranscriptItems(msgs, null, false);
    expect(items).toHaveLength(1);
    const turn = items[0];
    expect(turn.kind).toBe("assistantTurn");
    if (turn.kind !== "assistantTurn") return;

    expect(turn.segments).toHaveLength(2);
    expect(turn.segments[0].kind).toBe("toolGroup");
    expect(turn.segments[1]).toEqual({ kind: "text", text: "全部测试已通过。" });
    expect(turn.liveStatus).toBeUndefined();

    if (turn.segments[0].kind === "toolGroup") {
      expect(turn.segments[0].calls.map((c) => c.id)).toEqual([
        "c1",
        "c2",
        "c3",
      ]);
      expect(turn.segments[0].activeStatus).toBeUndefined();
    }
  });

  it("omits thinking segments and surfaces ONLY the latest live status while running", () => {
    const msgs: AgentMessage[] = [
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "**Inspecting package scripts**" },
          {
            type: "toolCall",
            id: "r1",
            name: "read",
            arguments: { path: "package.json" },
          },
        ],
        stopReason: "toolUse",
        timestamp: 200,
      },
      {
        role: "toolResult",
        toolCallId: "r1",
        toolName: "read",
        content: [{ type: "text", text: "{}" }],
        isError: false,
        timestamp: 201,
      },
      {
        role: "assistant",
        content: [
          {
            type: "thinking",
            thinking: "**Running build**\n\n**Setting up browser tests**",
          },
          {
            type: "toolCall",
            id: "b1",
            name: "bash",
            arguments: { command: "npm test" },
          },
        ],
        stopReason: "toolUse",
        timestamp: 202,
      },
    ];

    const liveTurnItems = buildTranscriptItems(msgs, null, true);
    if (liveTurnItems[0].kind === "assistantTurn") {
      const grp = liveTurnItems[0].segments[0];
      expect(grp.kind).toBe("toolGroup");
      if (grp.kind === "toolGroup") {
        expect(grp.calls.map((c) => c.id)).toEqual(["r1", "b1"]);
        expect(grp.activeStatus).toBe("Setting up browser tests");
      }
    }

    const streamingNext: AssistantMessage = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "**Verifying deployment checks" },
      ],
      stopReason: "pending",
      timestamp: 203,
    };
    const updatedLive = buildTranscriptItems(msgs, streamingNext, true);
    if (updatedLive[0].kind === "assistantTurn") {
      const grp = updatedLive[0].segments[0];
      if (grp.kind === "toolGroup") {
        expect(grp.activeStatus).toBe("Verifying deployment checks");
      }
    }

    const settledItems = buildTranscriptItems(msgs, null, false);
    if (settledItems[0].kind === "assistantTurn") {
      expect(settledItems[0].segments.map((s) => s.kind)).toEqual(["toolGroup"]);
      expect(settledItems[0].liveStatus).toBeUndefined();
    }
  });

  it("preserves full thinking blocks on AssistantTurnItem without shattering tool groups", () => {
    const msgs: AgentMessage[] = [
      {
        role: "assistant",
        content: [
          {
            type: "thinking",
            thinking: "Let me trace both call sites carefully before editing.",
          },
          { type: "toolCall", id: "t1", name: "read", arguments: { path: "a.ts" } },
        ],
        stopReason: "toolUse",
        timestamp: 500,
      },
      {
        role: "toolResult",
        toolCallId: "t1",
        toolName: "read",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 501,
      },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", redacted: true },
          { type: "toolCall", id: "t2", name: "edit", arguments: { path: "a.ts" } },
          { type: "text", text: "Done." },
        ],
        stopReason: "stop",
        timestamp: 502,
      },
    ];

    const built = buildTranscriptItems(msgs, null, false);
    expect(built).toHaveLength(1);
    const turn = built[0];
    if (turn.kind === "assistantTurn") {
      expect(turn.segments.map((s) => s.kind)).toEqual(["toolGroup", "text"]);
      expect(turn.thinkingBlocks).toHaveLength(2);
      expect(turn.thinkingBlocks[0].text).toContain("trace both call sites");
      expect(turn.thinkingBlocks[1].redacted).toBe(true);
    }
  });

  it("formats file and folder tool calls as basename + line range with full path tooltip", () => {
    expect(
      formatToolCallSummary("read", {
        path: "/workspace/src/api/api.js",
        offset: 211,
        limit: 76,
      })
    ).toEqual({
      label: "api.js:211-286",
      tooltip: "/workspace/src/api/api.js:211-286",
    });

    expect(
      formatToolCallSummary("edit", { path: "/workspace/src/utils/masking.ts" })
    ).toEqual({
      label: "masking.ts",
      tooltip: "/workspace/src/utils/masking.ts",
    });

    expect(
      formatToolCallSummary("ls", { path: "/workspace/src/views/" })
    ).toEqual({
      label: "views",
      tooltip: "/workspace/src/views/",
    });

    expect(
      formatToolCallSummary("grep", {
        pattern: "getStyle",
        path: "/workspace/src/components",
      })
    ).toEqual({
      label: "getStyle · components",
      tooltip: "/workspace/src/components",
    });

    expect(
      formatToolCallSummary("codex_file_change", {
        paths: ["/repo/a/foo.ts", "/repo/b/bar.ts", "/repo/c/baz.ts"],
      })
    ).toEqual({
      label: "foo.ts +2",
      tooltip: "/repo/a/foo.ts\n/repo/b/bar.ts\n/repo/c/baz.ts",
    });

    expect(
      formatToolCallSummary("bash", { command: "set -eu\nnpm test" })
    ).toEqual({
      label: "set -eu npm test",
      tooltip: "set -eu\nnpm test",
    });
  });
});

describe("Virtualizer, Minimap, Markdown & Context Targets", () => {
  it("computes proportional virtual list offsets and binary-searches visible ranges", () => {
    const msgs: AgentMessage[] = [];
    for (let i = 0; i < 60; i++) {
      msgs.push({
        role: "user",
        content: i % 5 === 0 ? "line\n".repeat(12) : "ok",
        timestamp: 1000 + i * 2,
      });
      msgs.push({
        role: "assistant",
        content: [{ type: "text", text: "hello ".repeat((i % 10) * 20 + 4) }],
        stopReason: "stop",
        timestamp: 1001 + i * 2,
      });
    }
    const items = buildTranscriptItems(msgs, null, false);
    const measured = new Map<string, number>([[items[0].key, 120]]);
    const layout = computeVirtualLayout(items, measured, 4);

    expect(layout.heights).toHaveLength(items.length);
    expect(layout.offsets).toHaveLength(items.length + 1);
    expect(layout.heights[0]).toBe(120);
    expect(layout.totalHeight).toBeGreaterThan(5000);

    const midRange = findVisibleRange(
      layout.offsets,
      items.length,
      layout.totalHeight / 2,
      700,
      400
    );
    expect(midRange.startIndex).toBeGreaterThan(0);
    expect(midRange.endIndex).toBeLessThan(items.length - 1);
    expect(midRange.endIndex - midRange.startIndex).toBeLessThan(35);
  });

  it("keeps fixed-scale unstretched minimap bar heights with exact 1px gaps", () => {
    const shortHeights = [60, 300, 72, 120];
    const shortMetrics = computeMinimapBars(shortHeights, 0.032, 1, 2);

    const longHeights = [...shortHeights, 60, 480, 72, 1200, 64, 300];
    const longMetrics = computeMinimapBars(longHeights, 0.032, 1, 2);

    expect(shortMetrics.barHeights).toEqual(longMetrics.barHeights.slice(0, 4));
    expect(shortMetrics.barHeights[0]).toBe(2);
    expect(shortMetrics.barHeights[1]).toBeGreaterThan(
      shortMetrics.barHeights[0]
    );
    expect(longMetrics.barHeights[7]).toBeGreaterThan(longMetrics.barHeights[5]);

    for (let i = 0; i < longHeights.length; i++) {
      expect(Number.isInteger(longMetrics.barHeights[i])).toBe(true);
      expect(longMetrics.barHeights[i]).toBeGreaterThanOrEqual(2);
    }
    for (let i = 0; i < longHeights.length - 1; i++) {
      expect(
        longMetrics.barTops[i + 1] -
          (longMetrics.barTops[i] + longMetrics.barHeights[i])
      ).toBe(1);
    }

    const offsets = [0, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000];
    expect(shouldRewindowRange(offsets, 10, 1, 8, 600, 500, 250)).toBe(false);
    expect(shouldRewindowRange(offsets, 10, 1, 8, 300, 500, 250)).toBe(true);
    expect(shouldRewindowRange(offsets, 10, 1, 8, 1200, 500, 250)).toBe(true);

    const hugeHeights = Array.from({ length: 200 }, (_, i) =>
      i % 2 === 0 ? 60 : 320
    );
    const hugeMetrics = computeMinimapBars(hugeHeights, 0.032, 1, 2);
    expect(hugeMetrics.contentHeight).toBeGreaterThanOrEqual(200 * 2 + 199);
    for (let i = 0; i < hugeHeights.length - 1; i++) {
      expect(hugeMetrics.barHeights[i]).toBeGreaterThanOrEqual(2);
      expect(
        hugeMetrics.barTops[i + 1] -
          (hugeMetrics.barTops[i] + hugeMetrics.barHeights[i])
      ).toBe(1);
    }
  });

  it("scales minimap viewport frame dynamically with real chat viewport height", () => {
    const shortWin = computeMinimapViewportFrame({
      scrollTop: 0,
      scrollHeight: 16000,
      clientHeight: 400,
      trackHeight: 400,
      paddedContentHeight: 400,
    });
    const medWin = computeMinimapViewportFrame({
      scrollTop: 0,
      scrollHeight: 16000,
      clientHeight: 600,
      trackHeight: 400,
      paddedContentHeight: 400,
    });
    const tallWin = computeMinimapViewportFrame({
      scrollTop: 0,
      scrollHeight: 16000,
      clientHeight: 900,
      trackHeight: 400,
      paddedContentHeight: 400,
    });
    expect(shortWin.frameHeight).toBe(10);
    expect(medWin.frameHeight).toBe(15);
    expect(tallWin.frameHeight).toBe(23);

    const collapsedContent = computeMinimapViewportFrame({
      scrollTop: 0,
      scrollHeight: 6000,
      clientHeight: 600,
      trackHeight: 200,
      paddedContentHeight: 200,
    });
    const expandedContent = computeMinimapViewportFrame({
      scrollTop: 0,
      scrollHeight: 12000,
      clientHeight: 600,
      trackHeight: 200,
      paddedContentHeight: 200,
    });
    expect(collapsedContent.frameHeight).toBe(20);
    expect(expandedContent.frameHeight).toBe(10);

    const bottomFull = computeMinimapViewportFrame({
      scrollTop: 29250,
      scrollHeight: 30000,
      clientHeight: 750,
      trackHeight: 440,
      paddedContentHeight: 720,
    });
    expect(bottomFull.frameHeight).toBe(18);
    expect(bottomFull.frameTop).toBe(440 - 18);
    expect(bottomFull.panOffset).toBe(720 - 440);

    const fitsAll = computeMinimapViewportFrame({
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 800,
      trackHeight: 48,
      paddedContentHeight: 48,
    });
    expect(fitsAll.frameHeight).toBe(48);
    expect(fitsAll.frameTop).toBe(0);
    expect(fitsAll.panOffset).toBe(0);
  });

  it("renders user markdown with single-line breaks and neutralizes XSS vectors", () => {
    const sample = "第一行 **加粗** 与 `code`\n第二行\n\n```ts\nconst x = 1;\n```";
    const userHtml = renderMarkdown(sample, { breaks: true });
    const stdHtml = renderMarkdown(sample, { breaks: false });

    expect(userHtml).toContain("<strong>加粗</strong>");
    expect(userHtml).toContain("<code>code</code>");
    expect(userHtml).toContain("<br>");
    expect(userHtml).toContain("pi-codeblock");
    expect(stdHtml).not.toContain("<br>");
    expect(renderMarkdown(sample, { breaks: true })).toBe(userHtml);

    const xss = renderMarkdown(
      '<script>alert(1)</script>\n\n[bad](javascript:alert(2)) [local](file:///etc/passwd) ![img](javascript:alert(3)) ![ok](https://example.com/a.png)'
    );
    expect(xss).not.toContain("<script>");
    expect(xss).not.toContain("javascript:");
    expect(xss).not.toContain("file:///etc/passwd");
    expect(xss).toContain('href="#"');
    expect(xss).toContain('referrerpolicy="no-referrer"');
    expect(xss).toContain('src="https://example.com/a.png"');
  });

  it("parses link and file context-menu targets safely without matching JS identifiers", () => {
    expect(COLLAPSE_DURATION_MS).toBe(150);

    expect(parseLinkTarget("https://pi.dev/changelog")).toEqual({
      url: "https://pi.dev/changelog",
      kind: "http",
    });
    expect(parseLinkTarget("mailto:hello@example.com")).toEqual({
      url: "mailto:hello@example.com",
      kind: "mailto",
    });
    expect(parseLinkTarget("javascript:alert(1)")).toBeNull();

    expect(decodeFileUriPath("file:///work/my%20file.ts#L12-L30")).toEqual({
      path: "/work/my file.ts",
      lineSpec: "L12-L30",
    });

    const fileMd = renderMarkdown(
      "[App.tsx](file:///work/src/App.tsx#L10-L20) [设计文档](docs/Design%20%E6%96%87%E6%A1%A3.md#overview) [abs](/work/spec.md:12-30)"
    );
    expect(fileMd).toContain('href="#"');
    expect(fileMd).toContain('data-file-link="/work/src/App.tsx"');
    expect(fileMd).toContain('data-file-line="L10-L20"');
    expect(fileMd).toContain('data-file-link="docs/Design 文档.md"');
    expect(fileMd).toContain('data-file-link="/work/spec.md"');
    expect(fileMd).toContain('data-file-line="12-30"');
    expect(fileMd).not.toContain("file:///");

    expect(parseMarkdownFileHref("javascript:alert(1)")).toBeNull();
    expect(parseMarkdownFileHref("data:text/html,hi")).toBeNull();
    expect(parseMarkdownFileHref("//evil.com/a.md")).toBeNull();
    expect(parseMarkdownFileHref("#section-1")).toBeNull();
    expect(parseMarkdownFileHref("https://pi.dev/docs")).toBeNull();
    expect(parseMarkdownFileHref("docs/设计文档.md")).toEqual({
      path: "docs/设计文档.md",
      lineSpec: undefined,
    });

    expect(parseFileTarget("src/components/MessageItem.tsx:120-140")).toEqual({
      path: "src/components/MessageItem.tsx",
      lineSpec: "120-140",
      displayName: "MessageItem.tsx",
    });
    expect(parseFileTarget("@src/App.tsx")).toEqual({
      path: "src/App.tsx",
      lineSpec: undefined,
      displayName: "App.tsx",
    });
    expect(parseFileTarget("package.json", { allowBareFilename: true })).toEqual(
      {
        path: "package.json",
        lineSpec: undefined,
        displayName: "package.json",
      }
    );
    expect(parseFileTarget("user.name", { allowBareFilename: true })).toBeNull();
    expect(
      parseFileTarget("console.log", { allowBareFilename: true })
    ).toBeNull();
    expect(parseFileTarget("application/json")).toBeNull();
    expect(parseFileTarget("28/28")).toBeNull();
    expect(parseFileTarget("https://pi.dev/changelog")).toBeNull();

    expect(
      extractToolCallTarget({
        name: "read",
        arguments: { path: "src/App.tsx", offset: 10, limit: 20 },
      })
    ).toEqual({
      kind: "file",
      path: "src/App.tsx",
      lineSpec: "10-29",
    });
    expect(
      extractToolCallTarget({
        name: "fetch",
        arguments: { url: "https://pi.dev/changelog" },
      })
    ).toEqual({
      kind: "link",
      url: "https://pi.dev/changelog",
    });

    expect(
      formatRelativeToWorkspace("/work/repo/src/App.tsx", "/work/repo")
    ).toBe("src/App.tsx");
    expect(
      formatRelativeToWorkspace("/other/file.txt", "/work/repo")
    ).toBeNull();
  });

  it("classifies, quotes, and inserts dragged-and-dropped file paths matching Pi CLI syntax", () => {
    expect(isSupportedImagePath("/tmp/shot.PNG")).toBe(true);
    expect(isSupportedImagePath("/tmp/photo.webp")).toBe(true);
    expect(isSupportedImagePath("/tmp/icon.svg")).toBe(false);
    expect(isSupportedImagePath("/tmp/.png")).toBe(false);

    // Pi 1.11.0 (#12758): workspace-relative plain paths without synthetic `@` prefix
    expect(
      formatPiFileMention("/work/repo/src/App.tsx", { cwd: "/work/repo" })
    ).toBe("src/App.tsx");
    expect(
      formatPiFileMention("/work/repo/docs", { cwd: "/work/repo", isDir: true })
    ).toBe("./docs/");
    expect(
      formatPiFileMention("/work/repo/src/components", {
        cwd: "/work/repo",
        isDir: true,
      })
    ).toBe("src/components/");
    expect(
      formatPiFileMention("/work/repo/@types/global.d.ts", { cwd: "/work/repo" })
    ).toBe("@types/global.d.ts");

    // External paths & paths with ASCII/Unicode spaces or CJK punctuation are quoted
    expect(
      formatPiFileMention("/tmp/My Reports/design spec.pdf", {
        cwd: "/work/repo",
      })
    ).toBe('"/tmp/My Reports/design spec.pdf"');
    expect(
      formatPiFileMention("/work/repo/docs/设计 文档.md", { cwd: "/work/repo" })
    ).toBe('"docs/设计 文档.md"');
    expect(
      formatPiFileMention("/work/repo/docs/会議\u3000メモ.md", { cwd: "/work/repo" })
    ).toBe('"docs/会議\u3000メモ.md"');

    // Clean insertion into empty, trailing, and mid-cursor composer text
    expect(insertMentionsIntoComposerText("", ["@src/App.tsx"])).toEqual({
      text: "@src/App.tsx ",
      cursor: 13,
    });
    expect(
      insertMentionsIntoComposerText("Review", ["@a.ts", "@b.ts"])
    ).toEqual({
      text: "Review @a.ts @b.ts ",
      cursor: 19,
    });
    expect(
      insertMentionsIntoComposerText("Check this now", ["@a.ts"], {
        start: 6,
        end: 10,
      })
    ).toEqual({
      text: "Check @a.ts now",
      cursor: 11,
    });

    // Summary preview truncates gracefully at maxPreview
    const summary = summarizeDroppedPaths([
      "/tmp/a.png",
      "/tmp/b.ts",
      "/tmp/a.png",
      "/tmp/c.md",
      "/tmp/d.json",
      "/tmp/e.rs",
    ]);
    expect(summary).toEqual({
      total: 5,
      imageCount: 1,
      fileCount: 4,
      previewNames: ["a.png", "b.ts", "c.md", "d.json"],
      overflowCount: 1,
    });
  });

  it("parses file mentions, supports atomic whole-token deletion, and renders inline file chips cleanly", () => {
    const sample =
      '请对比 @src/App.tsx 和 @"docs/design spec.md" 与 @docs/，忽略 alice@example.com、@types/react 和 `@ignored.ts`';
    const mentions = findFileMentionsInText(sample, { skipCode: true });
    expect(mentions.map((m) => [m.path, m.name, m.isDir])).toEqual([
      ["src/App.tsx", "App.tsx", false],
      ["docs/design spec.md", "design spec.md", false],
      ["docs/", "docs", true],
    ]);

    // Backspace right after trailing space deletes entire `@src/App.tsx` atomically
    const backAfterSpace = findAtomicFileMentionDeletion(
      "Check @src/App.tsx now",
      19,
      19,
      "backward"
    );
    expect(backAfterSpace?.text).toBe("Check now");
    expect(backAfterSpace?.removed.path).toBe("src/App.tsx");

    // Backspace inside quoted path deletes the whole quoted token atomically
    const backInsideQuoted = findAtomicFileMentionDeletion(
      'Open @"my folder/report.pdf" please',
      15,
      15,
      "backward"
    );
    expect(backInsideQuoted?.text).toBe("Open please");
    expect(backInsideQuoted?.removed.path).toBe("my folder/report.pdf");

    // Forward Delete at start of token deletes whole token
    const fwd = findAtomicFileMentionDeletion(
      "See @README.md next",
      4,
      4,
      "forward"
    );
    expect(fwd?.text).toBe("See next");
    expect(fwd?.removed.path).toBe("README.md");

    // Leading standalone file mention line splits out for user-message block header (both legacy `@` & Pi 1.11.0 plain paths)
    const split = splitLeadingFileMentions(
      '@src/App.tsx @"docs/my notes.md"\n\nSummarize these'
    );
    expect(split.leadingFiles.map((f) => f.name)).toEqual([
      "App.tsx",
      "my notes.md",
    ]);
    expect(split.bodyText).toBe("Summarize these");

    const plainSplit = splitLeadingFileMentions(
      'src/App.tsx "docs/my notes.md" ./docs/\n\nSummarize plain paths'
    );
    expect(plainSplit.leadingFiles.map((f) => [f.path, f.name, f.isDir])).toEqual([
      ["src/App.tsx", "App.tsx", false],
      ["docs/my notes.md", "my notes.md", false],
      ["./docs/", "docs", true],
    ]);
    expect(plainSplit.bodyText).toBe("Summarize plain paths");

    // Plain prose prompts containing slashes must NEVER be misclassified as folders or files
    for (const prose of [
      "刷/",
      "/cdn",
      "刷新/cdn",
      "2026/12/22",
      "红/绿/蓝",
      '"刷/"',
      "Hello world\n\nBody",
    ]) {
      expect(splitLeadingFileMentions(prose)).toEqual({
        leadingFiles: [],
        bodyText: prose,
      });
      expect(findFileMentionsInText(prose, { skipCode: true })).toEqual([]);
      const proseHtml = renderMarkdown(prose, { breaks: true, fileChips: true });
      expect(proseHtml).not.toContain("pi-inline-file-block");
    }

    // Mid-sentence mentions remain in bodyText for inline chip rendering
    const inlineOnly = splitLeadingFileMentions("Compare @a.ts and @b.ts");
    expect(inlineOnly.leadingFiles).toEqual([]);
    expect(inlineOnly.bodyText).toBe("Compare @a.ts and @b.ts");

    // Markdown fileChips renders both legacy `@file` and Pi 1.11.0 plain-path blocks without touching code/URLs/links
    const html = renderMarkdown(
      'Check @src/App.tsx, src/main.ts, @"docs/spec v2.md", [guide](docs/guide.md), `@code.ts`, user@example.com, @types/react\n\n```\n@fenced.ts\n```',
      { breaks: true, fileChips: true }
    );
    expect(html).toContain('class="pi-inline-file-block"');
    expect(html).toContain('data-file-link="src/App.tsx"');
    expect(html).toContain('data-file-link="src/main.ts"');
    expect(html).toContain('data-file-link="docs/spec v2.md"');
    expect(html).toContain('data-file-link="docs/guide.md">guide</a>');
    expect(html).not.toContain('data-file-link="code.ts"');
    expect(html).not.toContain('data-file-link="fenced.ts"');
    expect(html).not.toContain('data-file-link="example.com"');
    expect(html).not.toContain('data-file-link="types/react"');
  });

  it("manages unified composer undo/redo history across typing, file blocks, and image blocks", () => {
    const fileA = buildComposerFileAttachment("/work/repo/src/App.tsx", {
      cwd: "/work/repo",
    });
    const imgA = {
      id: "img-1",
      name: "shot.png",
      mimeType: "image/png",
      data: "AAAA",
    };

    let history = emptyComposerHistory();
    // Rapid typing coalesces into one checkpoint
    history = pushComposerUndo(
      history,
      { text: "", attachments: [], files: [], cursor: 0 },
      { text: "h", attachments: [], files: [] },
      { coalesce: true, now: 1000 }
    );
    history = pushComposerUndo(
      history,
      { text: "h", attachments: [], files: [], cursor: 1 },
      { text: "hi", attachments: [], files: [] },
      { coalesce: true, now: 1200 }
    );
    expect(history.undoStack).toHaveLength(1);

    // Structural attachment edit creates its own distinct checkpoint
    history = pushComposerUndo(
      history,
      { text: "hi", attachments: [], files: [], cursor: 2 },
      { text: "hi", attachments: [imgA], files: [fileA] },
      { coalesce: false, now: 1300 }
    );
    expect(history.undoStack).toHaveLength(2);

    // Undo #1 removes attached blocks while keeping "hi"
    const u1 = stepComposerUndo(history, {
      text: "hi",
      attachments: [imgA],
      files: [fileA],
      cursor: 2,
    });
    expect(u1.restored?.text).toBe("hi");
    expect(u1.restored?.files).toEqual([]);
    expect(u1.restored?.attachments).toEqual([]);

    // Undo #2 reverts "hi" back to ""
    const u2 = stepComposerUndo(u1.history, {
      text: "hi",
      attachments: [],
      files: [],
      cursor: 2,
    });
    expect(u2.restored?.text).toBe("");

    // Redo #1 -> "hi", Redo #2 -> restores file & image blocks
    const r1 = stepComposerRedo(u2.history, {
      text: "",
      attachments: [],
      files: [],
      cursor: 0,
    });
    expect(r1.restored?.text).toBe("hi");
    const r2 = stepComposerRedo(r1.history, {
      text: "hi",
      attachments: [],
      files: [],
      cursor: 2,
    });
    expect(r2.restored?.files).toHaveLength(1);
    expect(r2.restored?.attachments).toHaveLength(1);
  });

  it("hides transient errors once a turn recovers or while retrying, and keeps final unrecovered errors", () => {
    const errMsg: AssistantMessage = {
      role: "assistant",
      content: [],
      stopReason: "error",
      errorMessage: "terminated: other side closed (UND_ERR_SOCKET)",
      timestamp: 2000,
    };
    const okBefore: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "Starting analysis" }],
      stopReason: "toolUse",
      timestamp: 1000,
    };
    const okRecovered: AssistantMessage = {
      role: "assistant",
      content: [{ type: "text", text: "Completed after retry" }],
      stopReason: "stop",
      timestamp: 3000,
    };

    // 1. Mid-turn error followed by recovery -> error disappears
    const recoveredItems = buildTranscriptItems(
      [okBefore, errMsg, okRecovered],
      null,
      false
    );
    expect(recoveredItems).toHaveLength(1);
    expect(recoveredItems[0].kind).toBe("assistantTurn");
    if (recoveredItems[0].kind === "assistantTurn") {
      expect(recoveredItems[0].errorMessages).toEqual([]);
    }

    // 2. Error while turn is still actively retrying/busy -> suppressed (retryNotice handles it)
    const retryingItems = buildTranscriptItems([okBefore, errMsg], null, true);
    expect(retryingItems).toHaveLength(1);
    if (retryingItems[0].kind === "assistantTurn") {
      expect(retryingItems[0].errorMessages).toEqual([]);
    }

    // 3. Final unrecovered error after turn finishes -> shown cleanly
    const failedItems = buildTranscriptItems([okBefore, errMsg], null, false);
    expect(failedItems).toHaveLength(1);
    if (failedItems[0].kind === "assistantTurn") {
      expect(failedItems[0].errorMessages).toEqual([
        "terminated: other side closed (UND_ERR_SOCKET)",
      ]);
    }
  });

  it("reconstructs full pre-compaction transcript with inline compactionSummary at the trigger point", () => {
    const entries: SessionEntry[] = [
      {
        type: "message",
        id: "e1",
        parentId: null,
        timestamp: "2026-12-15T02:00:00.000Z",
        message: { role: "system", content: "System prompt", timestamp: 1000 },
      },
      {
        type: "message",
        id: "e2",
        parentId: "e1",
        timestamp: "2026-12-15T02:01:00.000Z",
        message: {
          role: "user",
          content: "First prompt before compaction",
          timestamp: 2000,
        },
      },
      {
        type: "message",
        id: "e-alt",
        parentId: "e2",
        timestamp: "2026-12-15T02:01:30.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Abandoned sibling branch" }],
          stopReason: "stop",
          timestamp: 2500,
        },
      },
      {
        type: "message",
        id: "e3",
        parentId: "e2",
        timestamp: "2026-12-15T02:02:00.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "toolCall", id: "tc1", name: "read", arguments: { path: "README.md" } },
          ],
          stopReason: "toolUse",
          timestamp: 3000,
        },
      },
      {
        type: "message",
        id: "e4",
        parentId: "e3",
        timestamp: "2026-12-15T02:02:05.000Z",
        message: {
          role: "toolResult",
          toolCallId: "tc1",
          toolName: "read",
          content: [{ type: "text", text: "# pi desktop" }],
          isError: false,
          timestamp: 3100,
        },
      },
      {
        type: "message",
        id: "e5",
        parentId: "e4",
        timestamp: "2026-12-15T02:02:10.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Original reply before compaction" }],
          stopReason: "stop",
          timestamp: 3200,
        },
      },
      {
        type: "compaction",
        id: "e6",
        parentId: "e5",
        timestamp: "2026-12-15T02:03:00.000Z",
        firstKeptEntryId: "e5",
        tokensBefore: 258514,
        summary: "## Summary\nPreserved architecture context.",
      },
      {
        type: "message",
        id: "e7",
        parentId: "e6",
        timestamp: "2026-12-15T02:04:00.000Z",
        message: {
          role: "user",
          content: "Continue after compaction",
          timestamp: 4000,
        },
      },
      {
        type: "message",
        id: "e8",
        parentId: "e7",
        timestamp: "2026-12-15T02:04:10.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Post-compaction reply" }],
          stopReason: "stop",
          timestamp: 4100,
        },
      },
    ];

    expect(buildDisplayMessagesFromEntries(entries, null)).toEqual([]);

    const displayMessages = buildDisplayMessagesFromEntries(entries, "e8");
    expect(displayMessages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "toolResult",
      "assistant",
      "compactionSummary",
      "user",
      "assistant",
    ]);

    // Sibling branch must not appear
    expect(JSON.stringify(displayMessages)).not.toContain("Abandoned sibling branch");

    const compactionMsg = displayMessages[4];
    expect(compactionMsg.role).toBe("compactionSummary");
    if (compactionMsg.role === "compactionSummary") {
      expect(compactionMsg.tokensBefore).toBe(258514);
      expect(compactionMsg.summary).toContain("Preserved architecture context.");
    }

    // Transcript items split cleanly at the compaction boundary
    const transcript = buildTranscriptItems(displayMessages, null, false);
    expect(transcript.map((item) => (item.kind === "assistantTurn" ? "assistantTurn" : item.message.role))).toEqual([
      "user",
      "assistantTurn",
      "compactionSummary",
      "user",
      "assistantTurn",
    ]);
  });

  it("terminates bare URL autolinks cleanly before CJK punctuation and CJK text without breaking balanced URLs", () => {
    // Exact bug repro: bare URL followed by Chinese fullwidth comma & prose
    const html1 = renderMarkdown(
      "https://docs.example.com，我更新了缓存配置，但为什么部分请求仍然带有自定义头",
      { breaks: true, fileChips: true }
    );
    expect(html1).toContain('href="https://docs.example.com"');
    expect(html1).toContain(">https://docs.example.com</a>，我更新了缓存配置");
    expect(html1).not.toContain("docs.example.com%EF%BC%8C");

    // Two bare URLs separated by Chinese enumeration comma & ending period
    const html2 = renderMarkdown(
      "请看https://example.com/a、https://example.com/b。说明文字"
    );
    expect(html2).toContain('>https://example.com/a</a>、');
    expect(html2).toContain('>https://example.com/b</a>。说明文字');

    // Fullwidth brackets around bare URL
    const html3 = renderMarkdown("（https://example.com/docs）和「http://localhost:3000/api」");
    expect(html3).toContain('（<a href="https://example.com/docs"');
    expect(html3).toContain('>https://example.com/docs</a>）');
    expect(html3).toContain('「<a href="http://localhost:3000/api"');
    expect(html3).toContain('>http://localhost:3000/api</a>」');

    // Balanced ASCII parentheses preserved (e.g. Wikipedia), unbalanced trailing paren stripped
    const html4 = renderMarkdown(
      "See (https://en.wikipedia.org/wiki/Rust_(programming_language))."
    );
    expect(html4).toContain(
      'href="https://en.wikipedia.org/wiki/Rust_(programming_language)"'
    );
    expect(html4).toContain(
      ">https://en.wikipedia.org/wiki/Rust_(programming_language)</a>)."
    );

    // Explicit Markdown links remain untouched
    const html5 = renderMarkdown("[示例文档](https://docs.example.com)");
    expect(html5).toContain('href="https://docs.example.com"');
    expect(html5).toContain(">示例文档</a>");
  });

  it("applyStreamingToTranscript matches buildTranscriptItems while preserving historical item references", () => {
    const history: AgentMessage[] = [
      { role: "user", content: "Turn 1", timestamp: 100 },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Deep thought 1" },
          { type: "text", text: "Answer 1" },
        ],
        stopReason: "stop",
        timestamp: 101,
      },
      { role: "user", content: "Turn 2", timestamp: 200 },
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "**Reading config**" },
          { type: "toolCall", id: "tc1", name: "read", arguments: { path: "a.ts" } },
        ],
        stopReason: "toolUse",
        timestamp: 201,
      },
      {
        role: "toolResult",
        toolCallId: "tc1",
        toolName: "read",
        content: [{ type: "text", text: "file body" }],
        isError: false,
        timestamp: 202,
      },
    ];

    const settled = buildTranscriptItems(history, null, false);
    const stream1: AssistantMessage = {
      role: "assistant",
      content: [{ type: "thinking", thinking: "Streaming step 1" }],
      stopReason: "pending",
      timestamp: 203,
    };
    const stream2: AssistantMessage = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "Streaming step 1 + step 2" },
        { type: "text", text: "Partial reply" },
      ],
      stopReason: "pending",
      timestamp: 203,
    };

    const inc1 = applyStreamingToTranscript(settled, history.length, stream1, true);
    const inc2 = applyStreamingToTranscript(settled, history.length, stream2, true);
    const full1 = buildTranscriptItems(history, stream1, true);
    const full2 = buildTranscriptItems(history, stream2, true);

    expect(inc1).toEqual(full1);
    expect(inc2).toEqual(full2);

    // Every earlier historical item keeps identical object identity across streaming tokens
    expect(inc1[0]).toBe(settled[0]);
    expect(inc1[1]).toBe(settled[1]);
    expect(inc1[2]).toBe(settled[2]);
    expect(inc2[0]).toBe(settled[0]);
    expect(inc2[1]).toBe(settled[1]);
    expect(inc2[2]).toBe(settled[2]);
  });

  it("supports Pi 1.11.0 markdown.showLinkUrls and renders unopenable links as plain text", () => {
    const md =
      "[Pi Docs](https://pi.dev/docs) · [https://pi.dev](https://pi.dev) · [Spec](docs/spec.md) · [Unsafe](javascript:alert(1))";

    const hidden = renderMarkdown(md, { showLinkUrls: false });
    expect(hidden).not.toContain("pi-markdown-link-url");
    expect(hidden).toContain('data-external-link="https://pi.dev/docs">Pi Docs</a>');
    expect(hidden).toContain('data-file-link="docs/spec.md">Spec</a>');
    expect(hidden).not.toContain("javascript:");
    expect(hidden).toContain("Unsafe");
    expect(hidden).not.toContain(">Unsafe</a>");

    const shown = renderMarkdown(md, { showLinkUrls: true });
    expect(shown).toContain(
      'data-external-link="https://pi.dev/docs">Pi Docs</a><span class="pi-markdown-link-url"> (https://pi.dev/docs)</span>'
    );
    // Do not duplicate target when link label already equals URL
    expect(shown).not.toContain(
      '>https://pi.dev</a><span class="pi-markdown-link-url">'
    );
    expect(shown).toContain(
      'data-file-link="docs/spec.md">Spec</a><span class="pi-markdown-link-url"> (docs/spec.md)</span>'
    );
  });

  it("ranks Pi 1.11.0 fuzzy model word+version queries accurately (opus55 / opus56 / 56opus / helium)", () => {
    const catalog = [
      { id: "claude-sonnet-5-5", provider: "anthropic", name: "Claude Sonnet 5.5" },
      { id: "claude-opus-5-5", provider: "anthropic", name: "Claude Opus 5.5" },
      { id: "claude-sonnet-5-6", provider: "anthropic", name: "Claude Sonnet 5.6" },
      { id: "claude-opus-5-6", provider: "anthropic", name: "Claude Opus 5.6" },
      { id: "gemini-helium", provider: "google-ai-ultra", name: "Gemini Helium" },
    ];

    expect(rankAndFilterModels(catalog, "opus55")[0]?.id).toBe("claude-opus-5-5");
    expect(rankAndFilterModels(catalog, "opus56")[0]?.id).toBe("claude-opus-5-6");
    expect(rankAndFilterModels(catalog, "56opus")[0]?.id).toBe("claude-opus-5-6");
    expect(rankAndFilterModels(catalog, "sonnet56")[0]?.id).toBe("claude-sonnet-5-6");
    expect(rankAndFilterModels(catalog, "helium")[0]?.id).toBe("gemini-helium");
  });

  it("handles Windows paths cleanly in basename, shortenPath, and context-targets helpers", () => {
    expect(basename("C:\\pi-win-e2e\\ws-alpha")).toBe("ws-alpha");
    expect(basename("C:\\pi-win-e2e\\ws-alpha\\")).toBe("ws-alpha");
    expect(basename("C:/Users/potto/projects/demo/")).toBe("demo");
    expect(basename("C:\\")).toBe("C:\\");
    expect(basename("/Users/alice/workspace/")).toBe("workspace");
    expect(shortenPath("C:\\Users\\potto\\projects\\demo")).toBe("~\\projects\\demo");
    expect(shortenPath("C:/Users/potto/projects/demo")).toBe("~/projects/demo");

    expect(decodeFileUriPath("file:///C:/Users/potto/app.ts#L10-L20")).toEqual({
      path: "C:/Users/potto/app.ts",
      lineSpec: "L10-L20",
    });
    expect(parseMarkdownFileHref("C:\\Users\\potto\\docs\\spec.md#L5")).toEqual({
      path: "C:\\Users\\potto\\docs\\spec.md",
      lineSpec: "L5",
    });
    expect(parseMarkdownFileHref("javascript:alert(1)")).toBeNull();
    expect(parseFileTarget("C:\\Program Files\\pi desktop\\app.exe")).toEqual({
      path: "C:\\Program Files\\pi desktop\\app.exe",
      lineSpec: undefined,
      displayName: "app.exe",
    });
    expect(parseFileTarget("src\\components\\App.tsx:42")).toEqual({
      path: "src\\components\\App.tsx",
      lineSpec: "42",
      displayName: "App.tsx",
    });
    expect(parseFileTarget("~\\.pi\\agent\\settings.json")).toEqual({
      path: "~\\.pi\\agent\\settings.json",
      lineSpec: undefined,
      displayName: "settings.json",
    });
    expect(
      formatRelativeToWorkspace(
        "c:\\pi-win-e2e\\ws-alpha\\src\\app.ts",
        "C:\\pi-win-e2e\\ws-alpha\\"
      )
    ).toBe("src/app.ts");
  });
});
