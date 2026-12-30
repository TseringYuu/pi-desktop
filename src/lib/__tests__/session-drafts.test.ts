// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getSessionDraftKeyForSummary,
  hasAnyDraftState,
  hasDraftComposerContent,
  isUnsavedNewSession,
  loadPersistedSessionDrafts,
  NEW_SESSION_DRAFT_KEY,
  recomputeDraftFilesForWorkspace,
  resolveActiveSessionDraftKey,
  savePersistedSessionDrafts,
  SESSION_DRAFTS_STORAGE_KEY,
} from "../session-drafts";
import { buildComposerFileAttachment } from "../file-mentions";
import { emptyComposerHistory } from "../composer-history";
import { backend, type SessionSummary } from "../tauri";
import { usePiStore } from "../../store/usePiStore";
import {
  loadPersistedLastSession,
  resolveStartupSessionTarget,
  savePersistedLastSession,
} from "../../store/preferences";
import type { PiModel, RpcSessionState, ThinkingLevel } from "../../protocol/pi-rpc";

const MODEL_ASTRA: PiModel = {
  id: "gpt-6.3-astra",
  name: "GPT-6.3 Astra",
  api: "openai-codex-responses",
  provider: "openai-codex",
  reasoning: true,
  input: ["text", "image"],
  contextWindow: 400000,
  maxTokens: 128000,
};

const MODEL_SONNET: PiModel = {
  id: "claude-sonnet-4",
  name: "Claude Sonnet 4",
  api: "anthropic-messages",
  provider: "anthropic",
  reasoning: true,
  input: ["text", "image"],
  contextWindow: 200000,
  maxTokens: 64000,
};

const SESSION_A: SessionSummary = {
  id: "sess-a",
  path: "/tmp/sessions/sess-a.jsonl",
  cwd: "/ws/alpha",
  name: "Session A",
  firstMessage: "Hello A",
  messageCount: 2,
  createdAt: "2026-12-15T00:00:00.000Z",
  updatedAt: 1000,
  parentSession: null,
  lastModel: "anthropic/claude-sonnet-4",
};

const SESSION_B: SessionSummary = {
  id: "sess-b",
  path: "/tmp/sessions/sess-b.jsonl",
  cwd: "/ws/beta",
  name: "Session B",
  firstMessage: "Hello B",
  messageCount: 3,
  createdAt: "2026-12-15T01:00:00.000Z",
  updatedAt: 2000,
  parentSession: null,
  lastModel: "openai-codex/gpt-6.3-astra",
};

describe("session-drafts helpers", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("distinguishes unsaved new sessions from persisted sessions and normalizes Windows paths", () => {
    // Pi CLI assigns a temporary sessionFile even before the first message is sent
    expect(
      isUnsavedNewSession({
        messagesCount: 0,
        hasStreaming: false,
        hasLiveBash: false,
        sessionFile: "/tmp/sessions/unsaved-temp.jsonl",
        sessionId: "temp-id",
        knownSessions: [SESSION_A],
      })
    ).toBe(true);

    expect(
      resolveActiveSessionDraftKey({
        messagesCount: 0,
        hasStreaming: false,
        hasLiveBash: false,
        sessionFile: "/tmp/sessions/unsaved-temp.jsonl",
        sessionId: "temp-id",
        knownSessions: [SESSION_A],
      })
    ).toBe(NEW_SESSION_DRAFT_KEY);

    // Once messages exist (or session is known on disk), key resolves to normalized path
    expect(
      resolveActiveSessionDraftKey({
        messagesCount: 2,
        hasStreaming: false,
        hasLiveBash: false,
        sessionFile: "C:\\Users\\alice\\.pi\\sessions\\s1.jsonl",
        sessionId: "s1",
        knownSessions: [],
      })
    ).toBe("C:/Users/alice/.pi/sessions/s1.jsonl");
  });

  it("recomputes file attachment display paths when switching draft workspace", () => {
    const file = buildComposerFileAttachment("/ws/beta/src/index.ts", {
      cwd: "/ws/alpha",
    });
    expect(file.displayPath).toBe("/ws/beta/src/index.ts");

    const rerooted = recomputeDraftFilesForWorkspace([file], "/ws/beta");
    expect(rerooted[0].displayPath).toBe("src/index.ts");
    expect(rerooted[0].name).toBe("index.ts");
    expect(rerooted[0].parentDir).toBe("src");
  });

  it("persists and reloads drafts including workspace, model, thinking level, files, and images", () => {
    const file = buildComposerFileAttachment("/ws/alpha/README.md", {
      cwd: "/ws/alpha",
    });
    savePersistedSessionDrafts({
      [NEW_SESSION_DRAFT_KEY]: {
        text: "Draft in new session",
        attachments: [
          {
            id: "img-1",
            name: "shot.png",
            mimeType: "image/png",
            data: "ZmFrZQ==",
            path: "/tmp/shot.png",
          },
        ],
        files: [file],
        cwd: "/ws/alpha",
        model: { provider: "openai-codex", id: "gpt-6.3-astra" },
        thinkingLevel: "xhigh",
        updatedAt: Date.now(),
      },
      "/tmp/sessions/empty.jsonl": {
        text: "   ",
        attachments: [],
        files: [],
        cwd: null,
        model: null,
        thinkingLevel: null,
        updatedAt: Date.now(),
      },
    });

    const loaded = loadPersistedSessionDrafts();
    expect(Object.keys(loaded)).toEqual([NEW_SESSION_DRAFT_KEY]);
    expect(loaded[NEW_SESSION_DRAFT_KEY].text).toBe("Draft in new session");
    expect(loaded[NEW_SESSION_DRAFT_KEY].cwd).toBe("/ws/alpha");
    expect(loaded[NEW_SESSION_DRAFT_KEY].model).toEqual({
      provider: "openai-codex",
      id: "gpt-6.3-astra",
    });
    expect(loaded[NEW_SESSION_DRAFT_KEY].thinkingLevel).toBe("xhigh");
    expect(loaded[NEW_SESSION_DRAFT_KEY].files).toHaveLength(1);
    expect(loaded[NEW_SESSION_DRAFT_KEY].attachments).toHaveLength(1);
    expect(hasDraftComposerContent(loaded[NEW_SESSION_DRAFT_KEY])).toBe(true);
    expect(hasAnyDraftState(loaded[NEW_SESSION_DRAFT_KEY], NEW_SESSION_DRAFT_KEY)).toBe(true);
    expect(localStorage.getItem(SESSION_DRAFTS_STORAGE_KEY)).toBeTruthy();
  });
});

describe("usePiStore per-session & new-session drafts", () => {
  const origSendRpc = usePiStore.getState().sendRpc;
  const origSyncSession = usePiStore.getState().syncSessionFromRpc;
  const origRefreshSessions = usePiStore.getState().refreshSessions;
  const origRefreshSettings = usePiStore.getState().refreshSettings;
  const origRefreshKeybindings = usePiStore.getState().refreshKeybindings;

  let runtimeCounter = 10;
  let rpcCalls: Array<Record<string, unknown>> = [];
  let runtimeModelMap: Map<number, PiModel>;
  let runtimeThinkingMap: Map<number, ThinkingLevel>;
  let runtimeSessionPathMap: Map<number, string | null>;

  const makeSessionState = (
    rid: number,
    sessionId: string,
    sessionFile: string | null
  ): RpcSessionState => ({
    sessionId,
    sessionFile: sessionFile ?? undefined,
    model: runtimeModelMap.get(rid) ?? MODEL_SONNET,
    thinkingLevel: runtimeThinkingMap.get(rid) ?? "medium",
    isStreaming: false,
    isCompacting: false,
    steeringMode: "one-at-a-time",
    followUpMode: "one-at-a-time",
    autoCompactionEnabled: true,
    messageCount: sessionFile && [SESSION_A.path, SESSION_B.path].includes(sessionFile) ? 2 : 0,
    pendingMessageCount: 0,
  });

  beforeEach(() => {
    localStorage.clear();
    rpcCalls = [];
    runtimeCounter = 10;
    runtimeModelMap = new Map([[10, MODEL_SONNET]]);
    runtimeThinkingMap = new Map([[10, "medium"]]);
    runtimeSessionPathMap = new Map([[10, null]]);

    vi.spyOn(backend, "rpcStart").mockImplementation(async (opts) => {
      const rid = ++runtimeCounter;
      runtimeModelMap.set(rid, MODEL_SONNET);
      runtimeThinkingMap.set(rid, "medium");
      runtimeSessionPathMap.set(rid, opts.sessionPath ?? null);
      return {
        runtimeId: rid,
        running: true,
        cwd: opts.cwd,
        sessionPath: opts.sessionPath ?? null,
        bridgeLoaded: true,
        piVersion: "1.10.0",
        compatVersion: "1.10.0",
        binaryPath: "/usr/local/bin/pi",
      };
    });
    vi.spyOn(backend, "rpcStop").mockResolvedValue(undefined);
    vi.spyOn(backend, "getTrustStatus").mockResolvedValue({
      cwd: "/ws/alpha",
      decision: true,
      defaultPolicy: "ask",
      hasProjectConfig: false,
    });
    vi.spyOn(backend, "deleteSession").mockResolvedValue(undefined);

    const mockSendRpc = vi.fn(
      async (command: Record<string, unknown>, _timeout?: number, targetRid?: number | null) => {
        rpcCalls.push(command);
        const rid = targetRid ?? usePiStore.getState().activeRuntimeId ?? 10;
        switch (command.type) {
          case "set_model": {
            const m =
              command.modelId === MODEL_ASTRA.id ? MODEL_ASTRA : MODEL_SONNET;
            runtimeModelMap.set(rid, m);
            return m;
          }
          case "set_thinking_level": {
            runtimeThinkingMap.set(rid, command.level as ThinkingLevel);
            return {};
          }
          case "get_available_thinking_levels":
            return { levels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] };
          case "get_state": {
            const sp = runtimeSessionPathMap.get(rid) ?? null;
            const sid =
              sp === SESSION_A.path
                ? SESSION_A.id
                : sp === SESSION_B.path
                ? SESSION_B.id
                : `new-${rid}`;
            return makeSessionState(rid, sid, sp);
          }
          case "switch_session": {
            runtimeSessionPathMap.set(rid, command.sessionPath as string);
            runtimeModelMap.set(rid, MODEL_SONNET);
            runtimeThinkingMap.set(rid, "medium");
            return { cancelled: false };
          }
          case "new_session": {
            runtimeSessionPathMap.set(rid, null);
            runtimeModelMap.set(rid, MODEL_SONNET);
            runtimeThinkingMap.set(rid, "medium");
            return { cancelled: false };
          }
          case "prompt":
            return { disposition: "queued" };
          default:
            return {};
        }
      }
    );

    const mockSyncSession = vi.fn(async (targetRid?: number | null) => {
      const rid = targetRid ?? usePiStore.getState().activeRuntimeId ?? 10;
      const sp = runtimeSessionPathMap.get(rid) ?? null;
      const isSavedA = sp === SESSION_A.path;
      const isSavedB = sp === SESSION_B.path;
      const sid = isSavedA ? SESSION_A.id : isSavedB ? SESSION_B.id : `new-${rid}`;
      usePiStore.setState((s) => ({
        sessionState: makeSessionState(rid, sid, sp),
        processInfo: s.processInfo ? { ...s.processInfo, sessionPath: sp } : s.processInfo,
        messages:
          isSavedA || isSavedB
            ? [
                {
                  role: "user",
                  content: isSavedA ? "Hello A" : "Hello B",
                  timestamp: 1000,
                },
              ]
            : [],
        availableModels: [MODEL_SONNET, MODEL_ASTRA],
        availableThinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
      }));
    });

    usePiStore.setState({
      cwd: "/ws/alpha",
      knownWorkspaces: ["/ws/alpha", "/ws/beta"],
      sessions: [SESSION_A, SESSION_B],
      initialized: true, // fixture starts with an already connected foreground runtime
      activeRuntimeId: 10,
      processInfo: {
        runtimeId: 10,
        running: true,
        cwd: "/ws/alpha",
        sessionPath: null,
        bridgeLoaded: true,
        piVersion: "1.10.0",
        compatVersion: "1.10.0",
        binaryPath: "/usr/local/bin/pi",
      },
      backgroundSessions: {},
      sessionState: makeSessionState(10, "new-10", null),
      messages: [],
      streamingAssistant: null,
      liveBash: null,
      availableModels: [MODEL_SONNET, MODEL_ASTRA],
      availableThinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
      composerText: "",
      composerAttachments: [],
      composerFiles: [],
      composerHistory: emptyComposerHistory(),
      sessionDrafts: {},
      sendRpc: mockSendRpc as unknown as typeof origSendRpc,
      syncSessionFromRpc: mockSyncSession,
      refreshSessions: vi.fn().mockResolvedValue(undefined),
      refreshSettings: vi.fn().mockResolvedValue(undefined),
      refreshKeybindings: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    usePiStore.setState({
      sendRpc: origSendRpc,
      syncSessionFromRpc: origSyncSession,
      refreshSessions: origRefreshSessions,
      refreshSettings: origRefreshSettings,
      refreshKeybindings: origRefreshKeybindings,
      composerText: "",
      composerAttachments: [],
      composerFiles: [],
      composerHistory: emptyComposerHistory(),
      sessionDrafts: {},
    });
  });

  it("isolates drafts per session including text, files, images, model, and thinking level", async () => {
    const store = usePiStore.getState();

    // Open Session A and build an unsent draft
    await store.openSession(SESSION_A);
    usePiStore.getState().setComposerText("Unfinished prompt for Session A");
    usePiStore.getState().addComposerFiles([
      buildComposerFileAttachment("/ws/alpha/src/app.ts", { cwd: "/ws/alpha" }),
    ]);
    usePiStore.getState().addComposerAttachments([
      {
        id: "img-a",
        name: "mockup.png",
        mimeType: "image/png",
        data: "aW1nQQ==",
      },
    ]);
    await usePiStore.getState().selectModel(MODEL_ASTRA.provider, MODEL_ASTRA.id);
    await usePiStore.getState().selectThinkingLevel("xhigh");

    // Switch to Session B -> Session A draft must NOT leak into Session B
    await usePiStore.getState().openSession(SESSION_B);
    expect(usePiStore.getState().composerText).toBe("");
    expect(usePiStore.getState().composerFiles).toHaveLength(0);
    expect(usePiStore.getState().composerAttachments).toHaveLength(0);

    // Write a separate draft in Session B
    usePiStore.getState().setComposerText("Separate draft for Session B");
    await usePiStore.getState().selectThinkingLevel("low");

    // Switch back to Session A -> restores A's text, files, images, model & thinking!
    rpcCalls = [];
    await usePiStore.getState().openSession(SESSION_A);
    const stateA = usePiStore.getState();
    expect(stateA.composerText).toBe("Unfinished prompt for Session A");
    expect(stateA.composerFiles.map((f) => f.name)).toEqual(["app.ts"]);
    expect(stateA.composerAttachments.map((a) => a.name)).toEqual(["mockup.png"]);
    expect(stateA.sessionState?.model?.id).toBe("gpt-6.3-astra");
    expect(stateA.sessionState?.thinkingLevel).toBe("xhigh");
    expect(
      rpcCalls.some(
        (c) => c.type === "set_model" && c.modelId === "gpt-6.3-astra"
      )
    ).toBe(true);
    expect(
      rpcCalls.some(
        (c) => c.type === "set_thinking_level" && c.level === "xhigh"
      )
    ).toBe(true);

    // Switch back to Session B -> restores B's draft cleanly
    await usePiStore.getState().openSession(SESSION_B);
    expect(usePiStore.getState().composerText).toBe("Separate draft for Session B");
    expect(usePiStore.getState().sessionState?.thinkingLevel).toBe("low");
  });

  it("preserves New Session draft (workspace, model, thinking, files, images, text) across switches and clears on send", async () => {
    // Start on New Session in /ws/alpha, compose draft, and switch workspace to /ws/beta
    usePiStore.getState().setComposerText("Build Windows installer");
    usePiStore.getState().addComposerFiles([
      buildComposerFileAttachment("/ws/beta/README.md", { cwd: "/ws/alpha" }),
    ]);
    usePiStore.getState().addComposerAttachments([
      {
        id: "img-new",
        name: "spec.png",
        mimeType: "image/png",
        data: "c3BlYw==",
      },
    ]);
    await usePiStore.getState().selectModel(MODEL_ASTRA.provider, MODEL_ASTRA.id);
    await usePiStore.getState().selectThinkingLevel("max");

    // Switching workspace while composing New Session keeps the entire draft and re-roots file paths
    await usePiStore.getState().switchWorkspace("/ws/beta", false);
    expect(usePiStore.getState().cwd).toBe("/ws/beta");
    expect(usePiStore.getState().composerText).toBe("Build Windows installer");
    expect(usePiStore.getState().composerFiles[0].displayPath).toBe("README.md");
    expect(usePiStore.getState().composerAttachments).toHaveLength(1);
    expect(usePiStore.getState().sessionState?.model?.id).toBe("gpt-6.3-astra");
    expect(usePiStore.getState().sessionState?.thinkingLevel).toBe("max");

    // Open existing Session A (in /ws/alpha) -> New Session draft is stored under __new__
    await usePiStore.getState().openSession(SESSION_A);
    expect(usePiStore.getState().cwd).toBe("/ws/alpha");
    expect(usePiStore.getState().composerText).toBe("");
    expect(usePiStore.getState().sessionDrafts[NEW_SESSION_DRAFT_KEY]).toMatchObject({
      text: "Build Windows installer",
      cwd: "/ws/beta",
      model: { provider: "openai-codex", id: "gpt-6.3-astra" },
      thinkingLevel: "max",
    });

    // Click New Session (+) -> restores workspace /ws/beta + text + files + images + model + thinking!
    await usePiStore.getState().startNewSession();
    const restored = usePiStore.getState();
    expect(restored.cwd).toBe("/ws/beta");
    expect(restored.composerText).toBe("Build Windows installer");
    expect(restored.composerFiles[0].displayPath).toBe("README.md");
    expect(restored.composerAttachments.map((a) => a.name)).toEqual(["spec.png"]);
    expect(restored.sessionState?.model?.id).toBe("gpt-6.3-astra");
    expect(restored.sessionState?.thinkingLevel).toBe("max");

    // Clicking New Session (+) again while already on New Session must NOT wipe the draft
    await usePiStore.getState().startNewSession();
    expect(usePiStore.getState().composerText).toBe("Build Windows installer");

    // Sending the prompt clears the New Session draft completely
    await usePiStore.getState().submitInput();
    expect(usePiStore.getState().composerText).toBe("");
    expect(usePiStore.getState().composerFiles).toHaveLength(0);
    expect(usePiStore.getState().composerAttachments).toHaveLength(0);
    expect(usePiStore.getState().sessionDrafts[NEW_SESSION_DRAFT_KEY]).toBeUndefined();
  });

  it("removes a session's stored draft when that session is deleted", async () => {
    await usePiStore.getState().openSession(SESSION_A);
    usePiStore.getState().setComposerText("Draft before deletion");
    const keyA = getSessionDraftKeyForSummary(SESSION_A);
    expect(usePiStore.getState().sessionDrafts[keyA]?.text).toBe(
      "Draft before deletion"
    );

    await usePiStore.getState().deleteSession(SESSION_A.path);
    expect(usePiStore.getState().sessionDrafts[keyA]).toBeUndefined();
    expect(usePiStore.getState().composerText).toBe("");
  });

  it("batch-deletes all sessions of a workspace, cleans their drafts, and refreshes once", async () => {
    await usePiStore.getState().openSession(SESSION_A);
    usePiStore.getState().setComposerText("Draft A before workspace archive");
    await usePiStore.getState().openSession(SESSION_B);
    usePiStore.getState().setComposerText("Draft B before workspace archive");

    const keyA = getSessionDraftKeyForSummary(SESSION_A);
    const keyB = getSessionDraftKeyForSummary(SESSION_B);
    expect(usePiStore.getState().sessionDrafts[keyA]?.text).toBe(
      "Draft A before workspace archive"
    );
    expect(usePiStore.getState().sessionDrafts[keyB]?.text).toBe(
      "Draft B before workspace archive"
    );

    const deleteSpy = vi.spyOn(backend, "deleteSession").mockResolvedValue(undefined);
    const refreshMock = usePiStore.getState().refreshSessions as unknown as ReturnType<typeof vi.fn>;
    refreshMock.mockClear();

    await usePiStore
      .getState()
      .deleteSessions([SESSION_A.path, SESSION_B.path], "workspace");

    expect(deleteSpy).toHaveBeenCalledTimes(2);
    expect(deleteSpy).toHaveBeenCalledWith(SESSION_A.path);
    expect(deleteSpy).toHaveBeenCalledWith(SESSION_B.path);
    // Refreshed immediately after batch delete + once after startNewSession respawn (never N times per session)
    expect(refreshMock).toHaveBeenCalledTimes(2);
    expect(usePiStore.getState().sessionDrafts[keyA]).toBeUndefined();
    expect(usePiStore.getState().sessionDrafts[keyB]).toBeUndefined();
    expect(usePiStore.getState().composerText).toBe("");
    const latestToast = usePiStore.getState().toasts.at(-1);
    expect(latestToast?.message).toContain("workspace");
    expect(latestToast?.message).toContain("2");
  });

  it("switches UI optimistically to target session before switch_session RPC settles and handles rapid switches cleanly", async () => {
    const SESSION_A2: SessionSummary = {
      ...SESSION_B,
      id: "sess-a2",
      path: "/tmp/sessions/sess-a2.jsonl",
      cwd: "/ws/alpha",
      name: "Session A2",
    };
    usePiStore.setState({ sessions: [SESSION_A, SESSION_A2, SESSION_B] });

    await usePiStore.getState().openSession(SESSION_A);
    usePiStore.getState().setComposerText("Draft A");

    const prevSendRpc = usePiStore.getState().sendRpc;
    const resolvers: Array<() => void> = [];
    usePiStore.setState({
      sendRpc: vi.fn((command: Record<string, unknown>, timeout?: number, rid?: number | null) => {
        if (command.type === "switch_session") {
          return new Promise<{ cancelled: boolean }>((resolve) => {
            resolvers.push(() => {
              void prevSendRpc(command as never, timeout, rid).then(() =>
                resolve({ cancelled: false })
              );
            });
          });
        }
        return prevSendRpc(command as never, timeout, rid);
      }) as unknown as typeof prevSendRpc,
    });

    // Start opening same-cwd SESSION_A2 (switch_session RPC stays pending)
    const openA2 = usePiStore.getState().openSession(SESSION_A2);

    // Immediately (0ms, before switch_session resolves): UI already switched to A2 with loading state
    expect(usePiStore.getState().loadingSession?.path).toBe(SESSION_A2.path);
    expect(usePiStore.getState().messages).toEqual([]);
    expect(usePiStore.getState().composerText).toBe("");
    // Outgoing draft A was persisted cleanly
    expect(
      usePiStore.getState().sessionDrafts[getSessionDraftKeyForSummary(SESSION_A)]?.text
    ).toBe("Draft A");

    // User starts typing draft A2 while A2 is still loading -> saved under A2, and submitInput is safely guarded
    usePiStore.getState().setComposerText("Typing while A2 loads");
    await usePiStore.getState().submitInput();
    expect(usePiStore.getState().composerText).toBe("Typing while A2 loads");

    // Rapid switch back to SESSION_A before A2's switch_session finishes
    const openA = usePiStore.getState().openSession(SESSION_A);
    expect(usePiStore.getState().loadingSession?.path).toBe(SESSION_A.path);
    expect(usePiStore.getState().composerText).toBe("Draft A");
    expect(
      usePiStore.getState().sessionDrafts[getSessionDraftKeyForSummary(SESSION_A2)]?.text
    ).toBe("Typing while A2 loads");

    // Resolve stale A2 first -> must NOT clear loadingSession or overwrite A
    expect(resolvers).toHaveLength(2);
    resolvers[0]();
    await openA2;
    expect(usePiStore.getState().loadingSession?.path).toBe(SESSION_A.path);

    // Resolve A -> completes cleanly and clears loadingSession
    resolvers[1]();
    await openA;
    expect(usePiStore.getState().loadingSession).toBeNull();
    expect(usePiStore.getState().sessionState?.sessionFile).toBe(SESSION_A.path);
    expect(usePiStore.getState().composerText).toBe("Draft A");
  });

  it("persists the last opened session and resolves startup restoration accurately", async () => {
    // 1. Opening a session writes its pointer to localStorage
    await usePiStore.getState().openSession(SESSION_A);
    const saved = loadPersistedLastSession();
    expect(saved).toEqual({
      mode: "session",
      path: SESSION_A.path,
      id: SESSION_A.id,
      cwd: SESSION_A.cwd,
    });

    // 2. Startup resolver reopens exact saved session even if another session is newer
    const resolvedExact = resolveStartupSessionTarget({
      savedTarget: saved,
      allSessions: [SESSION_B, SESSION_A],
      hasNewSessionDraft: false,
      savedCwd: "/ws/beta",
      visibleWorkspaces: ["/ws/beta", "/ws/alpha"],
      defaultCwd: "/ws/default",
    });
    expect(resolvedExact.session?.path).toBe(SESSION_A.path);
    expect(resolvedExact.cwd).toBe(SESSION_A.cwd);

    // 3. When no saved target exists (or saved session was deleted externally), falls back to newest session
    const resolvedFallback = resolveStartupSessionTarget({
      savedTarget: { mode: "session", path: "/tmp/deleted.jsonl", cwd: "/ws/gone" },
      allSessions: [SESSION_B, SESSION_A],
      hasNewSessionDraft: false,
      savedCwd: null,
      visibleWorkspaces: ["/ws/beta"],
      defaultCwd: "/ws/default",
    });
    expect(resolvedFallback.session?.path).toBe(SESSION_B.path);
    expect(resolvedFallback.cwd).toBe(SESSION_B.cwd);

    // 4. Explicit New Session with unsent draft is preserved across restart
    savePersistedLastSession({ mode: "new", cwd: "/ws/beta" });
    const resolvedNewDraft = resolveStartupSessionTarget({
      savedTarget: loadPersistedLastSession(),
      allSessions: [SESSION_B, SESSION_A],
      hasNewSessionDraft: true,
      newSessionDraftCwd: "/ws/beta",
      savedCwd: "/ws/alpha",
      visibleWorkspaces: ["/ws/alpha", "/ws/beta"],
      defaultCwd: "/ws/default",
    });
    expect(resolvedNewDraft.session).toBeNull();
    expect(resolvedNewDraft.cwd).toBe("/ws/beta");

    // 5. confirmAppExit saves draft + session pointer and invokes backend.confirmAppExit
    await usePiStore.getState().openSession(SESSION_B);
    usePiStore.getState().setComposerText("Unsent note before quit");
    const confirmExitSpy = vi
      .spyOn(backend, "confirmAppExit")
      .mockResolvedValue(undefined);
    await usePiStore.getState().confirmAppExit();
    expect(confirmExitSpy).toHaveBeenCalledTimes(1);
    expect(loadPersistedLastSession()).toEqual({
      mode: "session",
      path: SESSION_B.path,
      id: SESSION_B.id,
      cwd: SESSION_B.cwd,
    });
    expect(
      usePiStore.getState().sessionDrafts[getSessionDraftKeyForSummary(SESSION_B)]?.text
    ).toBe("Unsent note before quit");
  });
});
