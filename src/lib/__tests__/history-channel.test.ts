import { describe, expect, it, vi } from "vitest";
import { HistoryChannel } from "../history-channel";
import {
  buildDisplayMessagesFromEntries,
  buildTranscriptItems,
  OMITTED_ENTRY_CUSTOM_TYPE,
  OMITTED_TOOL_OUTPUT_SENTINEL,
} from "../transcript-turns";
import type { SessionEntry, ToolResultMessage } from "../../protocol/pi-rpc";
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

  it("keeps TranscriptItem keys 100% stable when older pages are prepended and renders omitted placeholders", () => {
    const { manager, entries } = chain(50);
    for (let i = 0; i < entries.length; i++) {
      if (i % 2 === 1) {
        entries[i].message = {
          role: "assistant",
          content: [{ type: "text", text: String(i) }],
        };
      }
    }
    entries[49].message = {
      role: "toolResult",
      toolCallId: "call-big",
      toolName: "read",
      content: "x".repeat(220_000),
      isError: false,
    };
    entries[47].message = {
      role: "assistant",
      content: [{ type: "text", text: "y".repeat(220_000) }],
    };

    const first = historyPage(manager, { session: "s" });
    const recentMsgs = buildDisplayMessagesFromEntries(
      first.page.entries,
      first.page.start
    );
    const recentItemsBefore = buildTranscriptItems(recentMsgs, null, false);
    const recentKeysBefore = recentItemsBefore.map((it) => it.key);

    // Inline omitted placeholder for oversized assistant + sentinel toolResult for oversized tool output
    expect(
      recentMsgs.some((m) => {
        if (m.role !== "toolResult") return false;
        const tr = m as ToolResultMessage;
        return (
          tr.toolCallId === "call-big" &&
          tr.content[0]?.type === "text" &&
          tr.content[0].text === OMITTED_TOOL_OUTPUT_SENTINEL
        );
      })
    ).toBe(true);
    expect(
      recentMsgs.some(
        (m) =>
          m.role === "custom" && m.customType === OMITTED_ENTRY_CUSTOM_TYPE
      )
    ).toBe(true);

    const second = historyPage(
      manager,
      { session: "s", older: first.page.next, leaf: first.page.leaf },
      first.cursor
    );
    const olderMsgs = buildDisplayMessagesFromEntries(
      second.page.entries,
      second.page.start
    );
    const combinedItems = buildTranscriptItems(
      [...olderMsgs, ...recentMsgs],
      null,
      false
    );
    const tailKeysAfter = combinedItems
      .slice(combinedItems.length - recentKeysBefore.length)
      .map((it) => it.key);
    expect(tailKeysAfter).toEqual(recentKeysBefore);
  });

  it("allows older page pagination after forward leaf appends even if top page was re-synced", () => {
    const { manager, entries } = chain(60);
    const p1 = historyPage(manager, { session: "s" });
    const p2 = historyPage(
      manager,
      { session: "s", older: p1.page.next, leaf: p1.page.leaf },
      p1.cursor
    );
    expect(p2.page.next).toBeTruthy();

    // User sends a new turn (leaf advances forward from "59" -> "61"), then syncSessionFromRpc reads top page
    entries.push(
      {
        type: "message",
        id: "60",
        parentId: "59",
        timestamp: "",
        message: { role: "user", content: "60" },
      },
      {
        type: "message",
        id: "61",
        parentId: "60",
        timestamp: "",
        message: { role: "assistant", content: "61" },
      }
    );
    const resyncTop = historyPage(manager, { session: "s" });
    expect(resyncTop.page.leaf).toBe("61");

    // Loading even older turns from p2.page.next must still succeed because "59" is an ancestor of "61"
    const p3 = historyPage(
      manager,
      { session: "s", older: p2.page.next, leaf: p1.page.leaf },
      resyncTop.cursor
    );
    expect(p3.page.start).toBe(p2.page.next);
    expect(p3.page.leaf).toBe("61");
  });
});
