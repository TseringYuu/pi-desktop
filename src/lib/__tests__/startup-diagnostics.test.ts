import { afterEach, describe, expect, it, vi } from "vitest";
import { traceStartupStage } from "../startup-diagnostics";

describe("startup diagnostics", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports completion without logging the result", async () => {
    const log = vi.spyOn(console, "debug").mockImplementation(() => {});
    const secret = "private-content";
    expect(await traceStartupStage("session-scan", async () => secret)).toBe(secret);
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain(secret);
    expect(log.mock.calls[1][2]).toBe("returned");
  });

  it("propagates errors without logging their contents", async () => {
    const log = vi.spyOn(console, "debug").mockImplementation(() => {});
    const error = new Error("sensitive path or token");
    await expect(traceStartupStage("rpc-start", async () => { throw error; })).rejects.toBe(error);
    expect(JSON.stringify(log.mock.calls)).not.toContain(error.message);
    expect(log.mock.calls[1][2]).toBe("failed");
  });
});
