/**
 * Pi Desktop Optional Bridge Extension (Pi Extension API compatible).
 *
 * Keeps core communication 100% standard Pi RPC while exposing three
 * SessionManager / ExtensionCommandContext actions that Pi RPC does not yet
 * expose as top-level stdin commands:
 *   - /pi-desktop:navigate-tree <json>  -> ctx.navigateTree(targetId, options)
 *   - /pi-desktop:set-label <json>      -> pi.setLabel(targetId, label)
 *   - /pi-desktop:refresh-models <json> -> ctx.modelRegistry.refresh({ allowNetwork, force })
 *
 * Notice this uses only Pi's documented public Extension API. If Pi adds
 * native top-level RPC commands for these in a future version, Pi Desktop
 * automatically prefers the native commands.
 */
// The desktop opts in when it supplies this bridge. A single non-blocking RPC
// input dialog acts as a pull slot. Its answer is NEVER a prompt or CLI command.
const HISTORY = "pi-desktop:history/v1";
const MAX_BYTES = 192 * 1024;
const wireSize = (value) => Buffer.byteLength(JSON.stringify(JSON.stringify(value)));
// Avoid creating multiple giant escaped strings for images and tool output.
function oversized(value) {
  let remaining = MAX_BYTES;
  function visit(item) {
    if (typeof item === "string") remaining -= item.length;
    if (--remaining < 0) return true;
    if (item && typeof item === "object") {
      for (const key in item) {
        if (Object.hasOwn(item, key) && visit(item[key])) return true;
      }
    }
    return false;
  }
  return visit(value);
}

function resolveOlderCursorSeen(manager, olderId, expectedLeaf, currentLeaf) {
  if (!expectedLeaf || !currentLeaf) throw new Error("stale history cursor");
  const visited = new Set();
  let cur = currentLeaf;
  let sawExpectedLeaf = false;
  while (cur !== null) {
    if (cur === expectedLeaf) sawExpectedLeaf = true;
    if (cur === olderId) {
      if (!sawExpectedLeaf) throw new Error("stale history cursor");
      return visited;
    }
    if (visited.has(cur)) throw new Error("broken branch");
    visited.add(cur);
    const entry = manager.getEntry(cur);
    if (!entry || entry.id !== cur || !(entry.parentId === null || typeof entry.parentId === "string")) {
      throw new Error("broken branch");
    }
    cur = entry.parentId;
  }
  throw new Error("stale history cursor");
}

export function historyPage(manager, request, cursor) {
  const session = manager.getSessionId();
  const leaf = manager.getLeafId();
  if (request.session !== session) {
    throw new Error("stale history cursor");
  }
  let seen;
  if (request.older) {
    if (!request.leaf && (!cursor || cursor.session !== session || cursor.next !== request.older)) {
      throw new Error("stale history cursor");
    }
    const expectedLeaf = request.leaf ?? cursor?.leaf;
    seen = resolveOlderCursorSeen(manager, request.older, expectedLeaf, leaf);
  } else {
    seen = new Set();
  }
  const start = request.older || leaf;
  let next = start;
  let boundary = 0;
  let turns = 0;
  let bytes = 0;
  const rows = [];
  const local = new Set();
  const omitted = new Set();
  while (next !== null && turns < 12 && rows.length < 512) {
    const entry = manager.getEntry(next);
    if (!entry || !next || entry.id !== next || local.has(next) || seen.has(next) ||
        !(entry.parentId === null || typeof entry.parentId === "string")) throw new Error("broken branch");
    local.add(next);
    // The transcript renderer only needs identity for non-display entries.
    const { id, parentId, type, timestamp } = entry;
    let row = ["message", "custom_message", "branch_summary", "compaction"].includes(type)
      ? entry : { id, parentId, type, timestamp };
    let size = oversized(row) ? Infinity : wireSize(row) + 1;
    if (size > MAX_BYTES) {
      // Do not let a multi-MiB tool result defeat the frame limit. Keep a
      // structural link plus lightweight role/tool metadata for inline placeholders.
      const msgRole = type === "message" && typeof entry.message?.role === "string"
        ? entry.message.role.slice(0, 32) : undefined;
      const toolCallId = msgRole === "toolResult" && typeof entry.message?.toolCallId === "string"
        ? entry.message.toolCallId.slice(0, 128) : undefined;
      const toolName = msgRole === "toolResult" && typeof entry.message?.toolName === "string"
        ? entry.message.toolName.slice(0, 64) : undefined;
      const isError = msgRole === "toolResult" && typeof entry.message?.isError === "boolean"
        ? entry.message.isError : undefined;
      row = {
        id,
        parentId,
        type: "desktop_omitted",
        timestamp,
        ...(msgRole ? { omittedRole: msgRole } : {}),
        ...(toolCallId ? { toolCallId } : {}),
        ...(toolName ? { toolName } : {}),
        ...(isError !== undefined ? { isError } : {}),
      };
      omitted.add(id);
      size = wireSize(row) + 1;
    }
    if (bytes + size > MAX_BYTES) break;
    rows.push(row);
    bytes += size;
    next = parentId;
    if (type === "message" && entry.message?.role === "user") {
      boundary = rows.length;
      turns++;
    }
  }
  // Back up to the last complete user turn. A single turn larger than
  // the page is split at an entry boundary, never silently discarded.
  if (next !== null && boundary) {
    rows.length = boundary;
    next = rows.at(-1).parentId;
  }
  if ((start !== null && !rows.length) || seen.has(next) || rows.some((e) => e.id === next)) {
    throw new Error("non-advancing history cursor");
  }
  const page = { session, leaf, start, next, entries: rows.reverse(),
    omitted: rows.some((e) => omitted.has(e.id)), split: next !== null && !boundary };
  if (wireSize(page) > 208 * 1024) throw new Error("oversized history envelope");
  for (const row of rows) seen.add(row.id);
  return { page, cursor: next ? { session, leaf, next, seen } : null };
}

function installHistory(pi) {
  let controller;
  pi.on("session_shutdown", () => { controller?.abort(); });
  pi.on("session_start", (_event, ctx) => {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const manager = ctx.sessionManager;
    if (!ctx.hasUI || typeof manager.getEntry !== "function") return;
    async function serve() {
      let cursor = null;
      let reply = { ready: true };
      while (!signal.aborted) {
        const raw = await ctx.ui.input(HISTORY, JSON.stringify(reply), { signal });
        if (!raw || signal.aborted) return;
        const request = JSON.parse(raw);
        if (!Number.isSafeInteger(request.seq)) return;
        try {
          const result = historyPage(manager, request, cursor);
          cursor = result.cursor;
          reply = { seq: request.seq, page: result.page };
        } catch {
          cursor = null;
          reply = { seq: request.seq, failed: true };
        }
      }
    }
    void serve().catch(() => { /* Shutdown removes the pending input. */ });
  });
}

export default function piDesktopBridge(pi) {
  if (process.env.PI_DESKTOP_HISTORY_V1 === "1") installHistory(pi);
  let inflightModelRefresh = null;

  pi.registerCommand("pi-desktop:refresh-models", {
    description: "Internal Pi Desktop live model catalog refresh",
    handler: async (args, ctx) => {
      try {
        const payload = JSON.parse(args || "{}");
        const force = Boolean(payload.force);
        if (inflightModelRefresh && !force) {
          await inflightModelRefresh;
          return;
        }
        const run = (async () => {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 15_000);
          try {
            if (typeof ctx.modelRegistry?.refresh === "function") {
              await ctx.modelRegistry.refresh({
                allowNetwork: true,
                force,
                signal: controller.signal,
              });
            }
          } finally {
            clearTimeout(timeout);
          }
        })();
        inflightModelRefresh = run;
        try {
          await run;
        } finally {
          if (inflightModelRefresh === run) {
            inflightModelRefresh = null;
          }
        }
      } catch {
        // Non-fatal: caller falls back to the current cached snapshot
      }
    },
  });

  pi.registerCommand("pi-desktop:navigate-tree", {
    description: "Internal Pi Desktop tree branch navigation",
    handler: async (args, ctx) => {
      try {
        const payload = JSON.parse(args || "{}");
        const targetId = payload.targetId;
        if (!targetId || typeof targetId !== "string") {
          ctx.ui.notify("Tree navigation requires a valid targetId", "error");
          return;
        }
        const result = await ctx.navigateTree(targetId, {
          summarize: Boolean(payload.summarize),
          customInstructions: payload.customInstructions || undefined,
          replaceInstructions: Boolean(payload.replaceInstructions),
          label: payload.label || undefined,
        });
        if (result?.cancelled) {
          ctx.ui.notify("Tree navigation cancelled", "info");
        }
      } catch (err) {
        ctx.ui.notify(
          `Tree navigation failed: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },
  });

  pi.registerCommand("pi-desktop:set-label", {
    description: "Internal Pi Desktop tree entry label editor",
    handler: async (args, ctx) => {
      try {
        const payload = JSON.parse(args || "{}");
        const targetId = payload.targetId;
        if (!targetId || typeof targetId !== "string") {
          ctx.ui.notify("Label update requires a valid targetId", "error");
          return;
        }
        const label =
          typeof payload.label === "string" && payload.label.trim().length > 0
            ? payload.label.trim()
            : undefined;
        pi.setLabel(targetId, label);
      } catch (err) {
        ctx.ui.notify(
          `Failed to update label: ${err instanceof Error ? err.message : String(err)}`,
          "error"
        );
      }
    },
  });
}
