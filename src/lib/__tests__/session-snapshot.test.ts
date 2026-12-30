// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { backend, type SessionSummary } from "../tauri";
import { usePiStore } from "../../store/usePiStore";

const session: SessionSummary = {
  id: "one", path: "/sessions/one.jsonl", cwd: "/workspace",
  name: null, firstMessage: "", messageCount: 0, createdAt: "", updatedAt: 1,
  parentSession: null, lastModel: null,
};

describe("session snapshot refresh", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
    localStorage.clear();
  });

  it("updates just the active summary without accepting an older response", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const full = vi.spyOn(backend, "listSessionSnapshot");
    const sibling = { ...session, path: "two.jsonl", id: "two", updatedAt: 2 };
    usePiStore.setState({ sessions: [sibling, session] });
    let finish!: (row: SessionSummary) => void;
    const one = vi.spyOn(backend, "refreshSessionSummary")
      .mockReturnValueOnce(new Promise((r) => { finish = r; }))
      .mockResolvedValue({ ...session, updatedAt: 3 });
    const stale = usePiStore.getState().refreshSessions(session.path);
    await usePiStore.getState().refreshSessions(session.path);
    finish(session);
    await stale;
    expect(one).toHaveBeenCalledTimes(2);
    expect(full).not.toHaveBeenCalled();
    expect(usePiStore.getState().sessions).toEqual([{ ...session, updatedAt: 3 }, sibling]);
  });

  it("uses one snapshot for sessions and workspaces", async () => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    const snapshot = vi.spyOn(backend, "listSessionSnapshot").mockResolvedValue({
      sessions: [session], workspaces: ["/workspace"],
    });
    const oldSessions = vi.spyOn(backend, "listSessions");
    const oldWorkspaces = vi.spyOn(backend, "listKnownWorkspaces");
    usePiStore.setState({ cwd: "/workspace", sessions: [], knownWorkspaces: [] });
    await usePiStore.getState().refreshSessions();
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(oldSessions).not.toHaveBeenCalled();
    expect(oldWorkspaces).not.toHaveBeenCalled();
    expect(usePiStore.getState().sessions).toEqual([session]);
    expect(usePiStore.getState().knownWorkspaces).toEqual(["/workspace"]);
  });
});
