import { describe, expect, it, vi } from "vitest";
import { HistoryChannel } from "../history-channel";
import { buildDisplayMessagesFromEntries } from "../transcript-turns";
import type { SessionEntry } from "../../protocol/pi-rpc";
// @ts-expect-error The installed extension is a standalone ESM resource, not a TS module.
import { historyPage } from "../../../src-tauri/resources/pi-desktop-bridge.mjs";

function chain(n: number) {
  const entries: SessionEntry[] = Array.from({length:n}, (_,i) => ({
    type: "message", id: String(i), parentId: i ? String(i-1) : null, timestamp: "",
    message: { role: i % 2 ? "assistant" : "user", content: String(i) },
  }));
  const manager = { getSessionId: () => "s", getLeafId: () => entries.at(-1)?.id ?? null,
    getEntry: vi.fn((id: string) => entries[Number(id)]) };
  return { entries, manager };
}
const input = (id: string, value: unknown) => ({ id, method: "input", title: "pi-desktop:history/v1", placeholder: JSON.stringify(value) });

describe("bounded history", () => {
  it("reads exactly twelve recent turns, then rebuilds the same branch as the full oracle", () => {
    const { manager, entries } = chain(101);
    entries[80].parentId = "73";
    const expected = buildDisplayMessagesFromEntries(entries, manager.getLeafId());
    let result = historyPage(manager, {session:"s"});
    expect(manager.getEntry).toHaveBeenCalledTimes(23);
    const messages = buildDisplayMessagesFromEntries(result.page.entries, result.page.start);
    while (result.page.next) {
      result = historyPage(manager, {session:"s",older:result.page.next},result.cursor);
      messages.unshift(...buildDisplayMessagesFromEntries(result.page.entries,result.page.start));
    }
    expect(messages).toEqual(expected);
    expect(messages.length).toBe(95);
  });
  it("handles empty histories, stale leaves and broken or cyclic ancestry", () => {
    expect(historyPage(chain(0).manager,{session:"s"}).page.entries).toEqual([]);
    const { manager, entries } = chain(30);
    const { page, cursor } = historyPage(manager,{session:"s"});
    entries.pop();
    expect(() => historyPage(manager,{session:"s",older:page.next},cursor)).toThrow(/stale/);
    entries[28].parentId = "28";
    expect(() => historyPage(manager,{session:"s"})).toThrow(/broken/);
    entries[28].parentId = "90";
    expect(() => historyPage(manager,{session:"s"})).toThrow(/broken/);
  });
  it("bounds escaped UTF-8 and marks an omitted tool result instead of overflowing", () => {
    const { manager, entries } = chain(4);
    entries[3].message = { role:"toolResult", content:"🔎".repeat(100000) };
    entries[2].message = { role:"user", content:'"'.repeat(40000) };
    entries[1].message = { role:"assistant", content:"x".repeat(90000) };
    const { page } = historyPage(manager,{session:"s"});
    expect(page.omitted).toBe(true);
    expect(page.next).toBe("1");
    expect(Buffer.byteLength(JSON.stringify(input("a",page)))).toBeLessThan(208*1024);
  });
  it("will not accept another runtime, an old sequence or a disconnected chain", async () => {
    const send = vi.fn(async (_line: string, _rid: number) => {});
    const channel = new HistoryChannel(send);
    expect(channel.receive(5,{method:"input",title:"normal"})).toBe(false);
    channel.receive(5,input("x",{ready:true}));
    const pending = channel.read(5,"s");
    expect(JSON.parse(send.mock.calls[0][0])).toMatchObject({id:"x",type:"extension_ui_response"});
    channel.receive(4,input("y",{seq:1,failed:true}));
    channel.receive(5,input("y",{seq:42,failed:true}));
    const {page} = historyPage(chain(3).manager,{session:"s"});
    page.entries[1].id = "wrong";
    channel.receive(5,input("z",{seq:1,page}));
    await expect(pending).rejects.toThrow(/ancestry/);
    const next = channel.read(5,"s");
    channel.close(5);
    await expect(next).rejects.toThrow(/closed/);
  });
});
