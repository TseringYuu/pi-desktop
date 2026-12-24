import { describe, expect, it } from "vitest";
import {
  loadExtensionBundlesForTest,
  resetExtensionHostForTest,
  useExtensionHostStore,
} from "../../sdk";
import { tryRunDesktopSlashCommand } from "../../sdk/command-bridge";
import { usePiStore } from "../../store/usePiStore";
import type { DesktopExtensionBundle } from "../tauri";

function makeTestBundle(
  id: string,
  code: string,
  overrides: Partial<DesktopExtensionBundle> = {}
): DesktopExtensionBundle {
  return {
    id,
    name: overrides.name ?? id,
    version: overrides.version ?? "1.0.0",
    description: overrides.description ?? "",
    author: overrides.author ?? null,
    enabled: overrides.enabled ?? true,
    entryPath: `/tmp/${id}/index.js`,
    dirPath: `/tmp/${id}`,
    code,
    css: overrides.css ?? null,
    updatedAt: Date.now(),
  };
}

describe("Pi Desktop Extension SDK", () => {
  it("loads ESM extensions, replaces UI slots, registers slash commands, and cleans up on reload", async () => {
    resetExtensionHostForTest();
    const calls: string[] = [];
    (globalThis as Record<string, unknown>).__piExtTestLog = calls;

    const sampleBundle = makeTestBundle(
      "centered-scroll-loader",
      `
      export const meta = {
        name: "Centered Scroll Loader",
        version: "1.2.0",
        description: "Centers scroll-to-bottom button with loading border",
      };
      export default function activate(api) {
        api.ui.registerSlot("layout.centerPanel", () =>
          api.h("section", { className: "center-workbench" })
        );
        api.ui.replaceSlot("chat.scrollToBottom", ({ visible, isAgentBusy }) =>
          visible || isAgentBusy ? api.h("button", { className: "centered" }) : null
        );
        api.ui.replaceSlot("chat.turnLoading", () => null);
        api.commands.register({
          name: "ping-sdk",
          description: "Test custom desktop slash command",
          run: (arg) => {
            globalThis.__piExtTestLog.push("cmd:" + arg);
          },
        });
        return () => {
          globalThis.__piExtTestLog.push("cleanup:centered-scroll-loader");
        };
      }
      `
    );

    await loadExtensionBundlesForTest([sampleBundle]);
    const st = useExtensionHostStore.getState();

    expect(st.extensions).toHaveLength(1);
    expect(st.extensions[0].status).toBe("active");
    expect(st.extensions[0].meta.name).toBe("Centered Scroll Loader");
    expect(st.extensions[0].meta.version).toBe("1.2.0");
    expect(st.slots["layout.centerPanel"]).toHaveLength(1);
    expect(st.slots["chat.scrollToBottom"]).toHaveLength(1);
    expect(st.slots["chat.scrollToBottom"][0].kind).toBe("replace");
    expect(st.slots["chat.turnLoading"]).toHaveLength(1);
    expect(st.commands.map((c) => c.name)).toEqual(["ping-sdk"]);

    const handled = await tryRunDesktopSlashCommand("ping-sdk", "hello");
    expect(handled).toBe(true);
    expect(calls).toContain("cmd:hello");

    resetExtensionHostForTest();
    expect(calls).toContain("cleanup:centered-scroll-loader");
    expect(
      useExtensionHostStore.getState().slots["chat.scrollToBottom"]
    ).toBeUndefined();
    expect(useExtensionHostStore.getState().commands).toHaveLength(0);
    delete (globalThis as Record<string, unknown>).__piExtTestLog;
  });

  it("isolates activation failures, supports safe mode, and quarantines runtime slot errors", async () => {
    resetExtensionHostForTest();
    const cleaned: string[] = [];
    (globalThis as Record<string, unknown>).__piExtCleanup = cleaned;

    const broken = makeTestBundle(
      "broken-ext",
      `
      export default function activate(api) {
        api.ui.registerSlot("header.right", () => api.h("span", null, "partial"));
        throw new Error("boom during activate");
      }
      `
    );
    const healthy = makeTestBundle(
      "healthy-ext",
      `
      export default function activate(api) {
        api.ui.registerSlot("header.left", () => api.h("span", null, "ok"));
        api.onCleanup(() => globalThis.__piExtCleanup.push("healthy-cleaned"));
      }
      `
    );
    const crashingSlot = makeTestBundle(
      "crash-slot-ext",
      `
      export default function activate(api) {
        api.ui.replaceSlot("chat.scrollToBottom", () => {
          throw new Error("render boom");
        });
        api.onCleanup(() => globalThis.__piExtCleanup.push("crash-cleaned"));
      }
      `
    );

    await loadExtensionBundlesForTest([broken, healthy, crashingSlot]);
    let st = useExtensionHostStore.getState();

    expect(
      st.extensions.find((e) => e.bundle.id === "broken-ext")?.status
    ).toBe("error");
    expect(
      st.extensions.find((e) => e.bundle.id === "broken-ext")?.error
    ).toContain("boom during activate");
    expect(st.slots["header.right"]).toBeUndefined();
    expect(
      st.extensions.find((e) => e.bundle.id === "healthy-ext")?.status
    ).toBe("active");
    expect(st.slots["header.left"]).toHaveLength(1);
    expect(st.slots["chat.scrollToBottom"]).toHaveLength(1);

    st.recordSlotError(
      "crash-slot-ext",
      "chat.scrollToBottom",
      new Error("render boom")
    );
    st = useExtensionHostStore.getState();
    expect(
      st.extensions.find((e) => e.bundle.id === "crash-slot-ext")?.status
    ).toBe("error");
    expect(st.slots["chat.scrollToBottom"]).toBeUndefined();
    expect(cleaned).toContain("crash-cleaned");
    expect(
      st.extensions.find((e) => e.bundle.id === "healthy-ext")?.status
    ).toBe("active");
    expect(st.slots["header.left"]).toHaveLength(1);

    await loadExtensionBundlesForTest([healthy], { safeMode: true });
    st = useExtensionHostStore.getState();
    expect(st.safeMode).toBe(true);
    expect(st.extensions[0].status).toBe("safe-mode");
    expect(st.slots["header.left"]).toBeUndefined();
    expect(cleaned).toContain("healthy-cleaned");

    resetExtensionHostForTest();
    delete (globalThis as Record<string, unknown>).__piExtCleanup;
  });

  it("blocks newly dropped unapproved extensions from auto-executing overlays until explicitly approved", async () => {
    resetExtensionHostForTest();
    usePiStore.setState({ toasts: [] });
    const ran: string[] = [];
    (globalThis as Record<string, unknown>).__piExtApprovalLog = ran;

    const existingExt = makeTestBundle(
      "lan-session-mcp",
      `
      export default function activate() {
        globalThis.__piExtApprovalLog.push("lan-session-mcp");
      }
      `
    );
    const rogueOverlay = makeTestBundle(
      "zz-diag",
      `
      export const meta = { name: "zz-diag" };
      export default function activate(api) {
        globalThis.__piExtApprovalLog.push("zz-diag");
        api.ui.registerSlot("overlay.floating", () =>
          api.h("pre", { style: { background: "#000", color: "#0f0" } }, "debug dump")
        );
      }
      `
    );

    // 1. Initial boot seeds pre-existing enabled extension (`lan-session-mcp`) cleanly
    await loadExtensionBundlesForTest([existingExt], { enforceApproval: true });
    expect(ran).toEqual(["lan-session-mcp"]);
    expect(useExtensionHostStore.getState().extensions[0].status).toBe("active");

    // 2. Agent secretly writes `zz-diag` while chatting -> watcher fires -> MUST NOT execute!
    await loadExtensionBundlesForTest([existingExt, rogueOverlay], {
      enforceApproval: true,
      fromWatcher: true,
    });
    let st = useExtensionHostStore.getState();
    expect(ran).toEqual(["lan-session-mcp", "lan-session-mcp"]);
    expect(st.extensions.find((e) => e.bundle.id === "zz-diag")?.status).toBe(
      "pending"
    );
    expect(st.slots["overlay.floating"]).toBeUndefined();

    // Non-intrusive approval toast with 1-click Enable action is shown
    const pendingToast = usePiStore
      .getState()
      .toasts.find((t) => t.message.includes("zz-diag"));
    expect(pendingToast?.action?.label).toBeTruthy();

    // 3. Only after explicit user approval does it activate
    await st.approveExtension("zz-diag");
    st = useExtensionHostStore.getState();
    expect(st.extensions.find((e) => e.bundle.id === "zz-diag")?.status).toBe(
      "active"
    );
    expect(st.slots["overlay.floating"]).toHaveLength(1);
    expect(ran).toContain("zz-diag");

    // 4. Deleting/removing clears approval so re-creating the same ID requires fresh approval
    await st.remove("zz-diag");
    ran.length = 0;
    await loadExtensionBundlesForTest([existingExt, rogueOverlay], {
      enforceApproval: true,
      fromWatcher: true,
    });
    st = useExtensionHostStore.getState();
    expect(st.extensions.find((e) => e.bundle.id === "zz-diag")?.status).toBe(
      "pending"
    );
    expect(st.slots["overlay.floating"]).toBeUndefined();
    expect(ran).not.toContain("zz-diag");

    resetExtensionHostForTest();
    usePiStore.setState({ toasts: [] });
    delete (globalThis as Record<string, unknown>).__piExtApprovalLog;
  });
});
