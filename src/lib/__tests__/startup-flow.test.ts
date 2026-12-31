// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "../tauri";

const saved: SessionSummary = {
  id: "a", path: "/sessions/a.jsonl", cwd: "/work/a", firstMessage: "", name: null,
  createdAt: "", updatedAt: 1, parentSession: null, lastModel: null, messageCount: 0,
};
const recent = { ...saved, id: "b", cwd: "/work/b", path: "/sessions/b.jsonl", updatedAt: 2 };
const snapshot = { sessions: [recent, saved], workspaces: [recent.cwd, saved.cwd] };

async function setup() {
  const { backend } = await import("../tauri");
  const { usePiStore: store } = await import("../../store/usePiStore");
  const { savePersistedLastSession } = await import("../../store/preferences");
  savePersistedLastSession({ mode: "session", path: saved.path, id: saved.id, cwd: saved.cwd });
  const off = vi.fn();
  for (const key of ["onRpcMessage", "onRpcRaw", "onRpcExit", "onPiInstallLog", "onPiUpgradeLog"] as const) {
    vi.spyOn(backend, key).mockResolvedValue(off);
  }
  vi.spyOn(backend, "detectPi").mockResolvedValue({
    binaryPath: "pi", version: null, compatVersion: "", isExactCompat: true,
    agentDir: "/agent", packageDir: null, nodePath: null,
  });
  vi.spyOn(backend, "getDefaultWorkspace").mockResolvedValue("/default");
  vi.spyOn(backend, "startupSessionHeader").mockResolvedValue(saved);
  vi.spyOn(backend, "listSessionSnapshot").mockResolvedValue(snapshot);
  vi.spyOn(backend, "rpcStart").mockImplementation(async ({ cwd, sessionPath }) => ({
    runtimeId: 7, cwd, sessionPath: sessionPath ?? null, running: true, binaryPath: "pi",
    bridgeLoaded: true, piVersion: null, compatVersion: "",
  }));
  vi.spyOn(backend, "rpcStop").mockResolvedValue(undefined);
  vi.spyOn(backend, "getTrustStatus").mockImplementation(async (cwd) => ({
    cwd, decision: true, defaultPolicy: "ask", hasProjectConfig: false,
  }));
  store.setState({
    refreshSettings: vi.fn(), refreshKeybindings: vi.fn(),
    sendRpc: vi.fn(async ({ type }: { type: string }) => {
      const path = vi.mocked(backend.rpcStart).mock.calls.at(-1)?.[0].sessionPath;
      if (type === "get_state") return { sessionId: saved.id, sessionFile: path };
      return { entries: [], commands: [], models: [] };
    }) as ReturnType<typeof store.getState>["sendRpc"],
    refreshProviders: vi.fn(), checkPiUpdate: vi.fn(), checkDesktopUpdate: vi.fn(),
    refreshAvailableModels: vi.fn(),
  });
  return { backend, store, off, savePersistedLastSession };
}

describe("bootstrap with mocked Tauri commands", () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    vi.spyOn(console, "debug").mockImplementation(() => {});
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  it("finishes first sync before a blocked history scan; double bootstrap starts one RPC", async () => {
    const { backend, store } = await setup();
    let finish!: (value: typeof snapshot) => void;
    vi.mocked(backend.listSessionSnapshot).mockReturnValue(new Promise((r) => { finish = r; }));
    const first = store.getState().bootstrap();
    await store.getState().bootstrap();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState()).toMatchObject({ initialized: true, connecting: false, sessions: [saved], connectionError: null });
    expect(backend.rpcStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionPath: saved.path }));
    expect(store.getState().sendRpc).toHaveBeenCalledWith({ type: "get_state" }, 45000, 7);
    finish(snapshot);
    await first;
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().sessions).toEqual(snapshot.sessions);
    expect(store.getState().cwd).toBe(saved.cwd);
    expect(backend.listSessionSnapshot).toHaveBeenCalledTimes(1);
  });

  it("makes the runtime usable while history and catalog are pending", async () => {
    const { store } = await setup();
    let resolve!: (x: unknown) => void;
    const pending = new Promise((r) => { resolve = r; });
    const rpc = vi.mocked(store.getState().sendRpc);
    rpc.mockImplementation(async (cmd) => cmd.type === "get_state"
      ? { sessionId: saved.id, sessionFile: saved.path } : pending);
    await store.getState().bootstrap();
    expect(store.getState()).toMatchObject({ initialized: true, activeRuntimeId: 7, startupHistory: "loading" });
    store.setState({ activeRuntimeId: 9 });
    resolve({ entries: [], levels: ["high"], models: [{ id: "stale" }] });
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().availableModels).toEqual([]);
    expect(store.getState().startupHistory).toBeNull();
  });

  it("keeps a failed history request separate from handshake success", async () => {
    const { store } = await setup();
    vi.mocked(store.getState().sendRpc).mockImplementation(async (cmd) => {
      if (cmd.type === "get_state") return { sessionId: saved.id, sessionFile: saved.path };
      throw new Error("optional RPC failure");
    });
    await store.getState().bootstrap();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState()).toMatchObject({ initialized: true, activeRuntimeId: 7, startupHistory: "failed", startupFailed: false });
  });

  it.each([false, true])("prepends once and rejects navigation drift (switch=%s)", async (switchAway) => {
    const { store, backend } = await setup();
    const deliver = (id: string, frame: unknown) => vi.mocked(backend.onRpcMessage).mock.calls[0][0]({
      runtimeId: 7, line: JSON.stringify({ type:"extension_ui_request", method:"input", title:"pi-desktop:history/v1",
        id, placeholder: JSON.stringify(frame) }),
    });
    const reply = (seq: number, start: string, next: string | null) => ({ seq, page: {
      session: saved.id, leaf: "new", start, next, omitted:false, split:false,
      entries:[{id:start,parentId:next,type:"message",message:{role:"user",content:start}}],
    }});
    const send = vi.spyOn(backend,"rpcSend").mockResolvedValue(undefined);
    const start = backend.rpcStart;
    const original = vi.mocked(start).getMockImplementation()!;
    vi.mocked(start).mockImplementation(async (args) => {
      deliver("offer",{ready:true});
      return original(args);
    });
    await store.getState().bootstrap();
    expect(send).toHaveBeenCalledTimes(1);
    expect(vi.mocked(store.getState().sendRpc).mock.calls.map(([cmd]) => cmd.type)).not.toContain("get_entries");
    deliver("second",reply(1,"new","old"));
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().messages).toHaveLength(1);
    const earlier = store.getState().loadEarlier();
    await store.getState().loadEarlier();
    expect(send).toHaveBeenCalledTimes(2);
    if (switchAway) store.setState({activeRuntimeId: 8, messages: []});
    deliver("third",reply(2,"old",null));
    await earlier;
    expect(store.getState().messages).toEqual(switchAway ? [] : [
      {role:"user",content:"old"}, {role:"user",content:"new"},
    ]);
  });

  it("rejects a wrong session before enabling the composer", async () => {
    const { store, backend } = await setup();
    vi.mocked(store.getState().sendRpc).mockResolvedValueOnce({ sessionId: "wrong", sessionFile: saved.path });
    await store.getState().bootstrap();
    expect(backend.rpcStop).toHaveBeenCalledExactlyOnceWith(7);
    expect(store.getState()).toMatchObject({ startupFailed: true, activeRuntimeId: null });
    await store.getState().submitInput("must not be sent");
    expect(store.getState().sendRpc).toHaveBeenCalledTimes(1);
  });

  it("uses one scan to recover a moved session by id, not the latest unrelated file", async () => {
    const { backend, store } = await setup();
    vi.mocked(backend.startupSessionHeader).mockResolvedValue(null);
    const moved = { ...saved, path: "/sessions/moved.jsonl" };
    vi.mocked(backend.listSessionSnapshot).mockResolvedValue({ ...snapshot, sessions: [recent, moved] });
    await store.getState().bootstrap();
    expect(backend.rpcStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionPath: moved.path }));
    expect(backend.listSessionSnapshot).toHaveBeenCalledTimes(1);
  });

  it("never switches to a late result after the user chooses a new session", async () => {
    const { backend, store, savePersistedLastSession } = await setup();
    savePersistedLastSession(null);
    let finish!: (value: typeof snapshot) => void;
    vi.mocked(backend.listSessionSnapshot).mockReturnValue(new Promise((r) => { finish = r; }));
    const boot = store.getState().bootstrap();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().startupStage).toBe("session-scan");
    expect(backend.rpcStart).not.toHaveBeenCalled();
    store.getState().skipStartupScan!();
    await boot;
    expect(store.getState().skipStartupScan).toBeNull();
    finish(snapshot);
    await vi.advanceTimersByTimeAsync(1);
    expect(backend.rpcStart).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cwd: "/default", sessionPath: undefined }));
    expect(store.getState().cwd).toBe("/default");
    expect(store.getState().sessions).toEqual(snapshot.sessions);
    expect(backend.listSessionSnapshot).toHaveBeenCalledTimes(1);
  });

  it("rolls back partial listener registration and retries once", async () => {
    const { backend, store, off } = await setup();
    vi.mocked(backend.onRpcRaw).mockRejectedValueOnce(new Error("listener failed"));
    await store.getState().bootstrap();
    expect(off).toHaveBeenCalledTimes(1);
    expect(store.getState().startupFailed).toBe(true);
    await store.getState().retryStartup();
    expect(backend.onRpcMessage).toHaveBeenCalledTimes(2);
    expect(backend.rpcStart).toHaveBeenCalledTimes(1);
    expect(store.getState().startupFailed).toBe(false);
  });

  it("retires only the just-started runtime when trust IPC rejects", async () => {
    const { backend, store } = await setup();
    vi.mocked(backend.getTrustStatus).mockRejectedValueOnce(new Error("trust failed"));
    await store.getState().bootstrap();
    expect(backend.rpcStop).toHaveBeenCalledExactlyOnceWith(7);
    expect(store.getState().startupFailed).toBe(true);
    await store.getState().retryStartup();
    expect(backend.onRpcMessage).toHaveBeenCalledTimes(1);
    expect(store.getState().connectionError).toBeNull();
  });

  it("ignores a late workspace response after timeout and successful retry", async () => {
    const { backend, store } = await setup();
    let finish!: (workspace: string) => void;
    vi.mocked(backend.getDefaultWorkspace).mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const boot = store.getState().bootstrap();
    await vi.advanceTimersByTimeAsync(30001);
    await boot;
    expect(store.getState().connectionError).toBe("Startup timeout: workspace");
    await store.getState().retryStartup();
    finish("/stale");
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().cwd).toBe(saved.cwd);
    expect(backend.rpcStart).toHaveBeenCalledTimes(1);
  });

  it("keeps a rejected background index nonfatal and allows a later refresh", async () => {
    const { backend, store } = await setup();
    vi.mocked(backend.listSessionSnapshot).mockRejectedValueOnce(new Error("index unavailable"));
    await store.getState().bootstrap();
    await vi.advanceTimersByTimeAsync(1);
    expect(store.getState().sessions).toEqual([saved]);
    expect(store.getState().connectionError).toBeNull();
    await store.getState().refreshSessions();
    expect(store.getState().sessions).toEqual(snapshot.sessions);
  });

  it("coalesces refresh bursts and discards a snapshot invalidated while reading", async () => {
    const { backend, store } = await setup();
    let finish!: (value: typeof snapshot) => void;
    vi.mocked(backend.listSessionSnapshot).mockReturnValueOnce(new Promise((r) => { finish = r; }));
    const seen: SessionSummary[][] = [];
    const off = store.subscribe((s) => seen.push(s.sessions));
    const requests = Array.from({ length: 5 }, () => store.getState().refreshSessions());
    expect(backend.listSessionSnapshot).toHaveBeenCalledTimes(1);
    finish({ sessions: [saved], workspaces: [] });
    await Promise.all(requests);
    off();
    expect(backend.listSessionSnapshot).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([snapshot.sessions]);
  });

  it("retains loaded earlier pages across syncSessionFromRpc after a new turn settles", async () => {
    const { store, backend } = await setup();
    const deliver = (id: string, frame: unknown) =>
      vi.mocked(backend.onRpcMessage).mock.calls[0][0]({
        runtimeId: 7,
        line: JSON.stringify({
          type: "extension_ui_request",
          method: "input",
          title: "pi-desktop:history/v1",
          id,
          placeholder: JSON.stringify(frame),
        }),
      });
    vi.spyOn(backend, "rpcSend").mockResolvedValue(undefined);
    const origStart = vi.mocked(backend.rpcStart).getMockImplementation()!;
    vi.mocked(backend.rpcStart).mockImplementation(async (args) => {
      deliver("ready-1", { ready: true });
      return origStart(args);
    });

    await store.getState().bootstrap();
    deliver("slot-2", {
      seq: 1,
      page: {
        session: saved.id,
        leaf: "e3",
        start: "e3",
        next: "e2",
        omitted: false,
        split: false,
        entries: [
          {
            id: "e3",
            parentId: "e2",
            type: "message",
            message: { role: "user", content: "turn-2" },
          },
        ],
      },
    });
    await vi.advanceTimersByTimeAsync(1);

    const loadOlder = store.getState().loadEarlier();
    deliver("slot-3", {
      seq: 2,
      page: {
        session: saved.id,
        leaf: "e3",
        start: "e2",
        next: "e1",
        omitted: false,
        split: false,
        entries: [
          {
            id: "e2",
            parentId: "e1",
            type: "message",
            message: { role: "user", content: "turn-1" },
          },
        ],
      },
    });
    await loadOlder;
    expect(store.getState().messages).toHaveLength(2);
    expect(store.getState().historyWindow?.next).toBe("e1");

    // Simulate agent_settled calling syncSessionFromRpc after appending e4 onto e3
    const syncPromise = store.getState().syncSessionFromRpc(7);
    await vi.advanceTimersByTimeAsync(1);
    deliver("slot-4", {
      seq: 3,
      page: {
        session: saved.id,
        leaf: "e4",
        start: "e4",
        next: "e2",
        omitted: false,
        split: false,
        entries: [
          {
            id: "e3",
            parentId: "e2",
            type: "message",
            message: { role: "user", content: "turn-2" },
          },
          {
            id: "e4",
            parentId: "e3",
            type: "message",
            message: { role: "assistant", content: [{ type: "text", text: "reply-2" }] },
          },
        ],
      },
    });
    await syncPromise;

    // Older loaded turn ("turn-1") and older pagination cursor ("e1") must be preserved!
    expect(store.getState().messages).toHaveLength(3);
    expect(store.getState().historyWindow).toMatchObject({
      leaf: "e4",
      next: "e1",
    });
  });
});
