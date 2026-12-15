# Desktop Extension SDK (v1.1.0)

`pi desktop` includes an optional, hot-reloading **Desktop Extension SDK** that lets you customize the desktop UI, add panels or status widgets, override CSS tokens, and register desktop slash commands — without forking or rebuilding the application.

Extensions live in:

```text
~/.pi/agent/desktop-extensions/<extension-id>/
├── manifest.json   # Required metadata (id, name, version, description, author)
├── index.js        # Required ES module exporting default activate(api)
└── styles.css      # Optional stylesheet scoped/injected dynamically
```

> **Note**: Desktop extensions customize the **desktop UI shell** only. To add agent tools, providers, or CLI commands to Pi itself, author a native [Pi Extension](https://github.com/earendil-works/pi) (`~/.pi/agent/extensions/`).

---

## Quick Start

1. Copy any example from [`examples/desktop-extensions/`](../examples/desktop-extensions) — such as [`studio-3d-workbench`](../examples/desktop-extensions/studio-3d-workbench), [`skin-liquid-glass`](../examples/desktop-extensions/skin-liquid-glass), [`skin-atelier-paper`](../examples/desktop-extensions/skin-atelier-paper), or [`sample-badge`](../examples/desktop-extensions/sample-badge) — into `~/.pi/agent/desktop-extensions/<id>/`.
2. `pi desktop` automatically detects file changes via its Rust watcher (`pi://desktop-extensions-changed`) and hot-reloads the extension.
3. Open **Extensions Hub (`⌘⇧E` / `Ctrl+Shift+E`) → Desktop SDK** to toggle extensions, inspect errors, or enable **Safe Mode**.

---

## Extension Entrypoint (`index.js`)

```js
export const meta = {
  name: "Sample Workspace Badge",
  version: "1.0.0",
  description: "Displays active workspace badge and registers /wordcount",
};

export default function activate(api) {
  // 1. Append a lightweight React element into a UI slot
  api.ui.registerSlot("header.right", ({ cwd }) => {
    const folder = cwd ? cwd.split("/").pop() : "no workspace";
    return api.h("span", { className: "pi-sample-badge" }, folder);
  });

  // 2. Register a desktop slash command
  api.commands.register({
    name: "wordcount",
    description: "Show approximate word count of the current transcript",
    run: () => {
      const messages = api.state.get().messages;
      api.actions.toast(`Transcript has ${messages.length} messages`, "info");
    },
  });

  // 3. Optional cleanup callback executed on hot-reload or disable
  return () => {
    // Release timers, listeners, or custom resources here
  };
}
```

---

## Available UI Slots

| Slot Name | Kind | Props Passed | Typical Use |
|---|---|---|---|
| `header.left` | Append / Replace | `{ cwd, sessionName, isStreaming }` | Breadcrumbs, workspace indicator |
| `header.right` | Append / Replace | `{ cwd, sessionName, isStreaming }` | Status pills, quick actions |
| `sidebar.top` | Append / Replace | `{ cwd, sessionCount }` | Pinned shortcut bar |
| `sidebar.bottom` | Append / Replace | `{ cwd, sessionCount }` | Custom metrics above providers |
| `chat.emptyState` | Append / Replace | `{ cwd, model }` | Custom welcome prompts |
| `chat.toolGroup` | Replace | `{ calls, activeStatus, isActiveInTurn }` | Custom tool group renderer |
| `chat.turnLoading` | Replace | `{ isAgentBusy, isStreaming, liveStatus, isShowingToolStatus }` | Custom streaming indicator |
| `chat.turnFooter` | Replace | `{ turn }` | Custom assistant message actions |
| `chat.userMessageFooter` | Replace | `{ text }` | Custom user message actions |
| `chat.scrollToBottom` | Replace | `{ visible, isAgentBusy, scrollToBottom }` | Custom scroll-to-bottom control |
| `composer.above` | Append / Replace | `{ cwd, isStreaming }` | Context chips, active branch banner |
| `composer.toolbarLeft` | Append / Replace | `{ cwd, isStreaming }` | Extra composer buttons |
| `composer.toolbarRight` | Append / Replace | `{ cwd, isStreaming }` | Extra composer controls |
| `layout.centerPanel` | Append | `{ cwd, theme, locale, isAgentBusy }` | Center workbench canvas (3D viewport, design canvas, preview studio) between sidebar and chat |
| `layout.rightPanel` | Append | `{ cwd, theme, locale, isAgentBusy }` | Dockable file explorer or preview pane |
| `layout.bottomPanel` | Append | `{ cwd, theme, locale, isAgentBusy }` | Dockable log / task drawer |
| `overlay.floating` | Append | `{ theme, locale, isAgentBusy }` | Floating HUD widgets |

---

## API Surface Summary

- `api.h` / `api.React`: React element factory and hooks (`useState`, `useEffect`, `useMemo`, etc.) bound to the host React runtime.
- `api.ui.registerSlot(name, component, { order? })`: Appends a component to a slot.
- `api.ui.replaceSlot(name, component, { priority? })`: Replaces a slot's default renderer; receives `DefaultComponent` as a prop so you can wrap or augment the original UI.
- `api.actions.toast(message, level?)`: Shows a transient toast notification (`"info" | "success" | "warning" | "error"`).
- `api.commands.register({ name, description, run })`: Adds a `/command` to the composer autocomplete and slash dispatcher.
- `api.state`: Read-only access + subscriptions to core UI state (`get()`, `subscribe()`, `useSelector()`).
- `api.fs`: Workspace-scoped, read-only filesystem helpers enforced by Rust:
  - `readDir(relPath?, { includeHidden? })`
  - `readFile(relPath, { maxBytes? })`
  - `readDataUrl(relPath, { maxBytes? })`
  - `stat(relPath)`
  - `reveal(relPath?)`
  - `quickLook(relPath)` (macOS Quick Look preview)
- `api.onCleanup(fn)`: Registers teardown callbacks executed automatically on reload, disable, or error quarantine.

---

## Fault Isolation & Security Model

1. **Per-Slot ErrorBoundary & Quarantine**: If an extension throws during `activate()` or while rendering any UI slot, `pi desktop` catches the error, marks only that extension as `error`, strips its registered slots/commands, runs its cleanup hooks, and falls back to the built-in UI automatically.
2. **Always-Reachable Safe Mode (`⌘⇧E`)**: Pressing `⌘⇧E` (`Ctrl+Shift+E`) opens the Extensions Hub (never hijackable by extensions) where you can toggle Safe Mode to pause all desktop extensions immediately. The top-level `AppErrorBoundary` also offers a 1-click **Safe Mode & Reload** button if an unexpected UI crash ever occurs.
3. **Read-Only Workspace `api.fs`**: Every path passed to `api.fs.*` is canonicalized on the Rust side and strictly verified to remain inside the active workspace root. Parent traversal (`..`) and symlinks escaping the workspace are rejected.
4. **Trust & Code Review**: Desktop extension JavaScript executes inside the application WebView with access to the SDK API. **Only install desktop extensions from sources you trust**, and review `index.js` and `styles.css` before enabling third-party extensions.
