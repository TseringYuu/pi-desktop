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
export default function piDesktopBridge(pi) {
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
