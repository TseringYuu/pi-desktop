# Sample Workspace Badge Extension

A minimal working example for the `pi desktop` Extension SDK (v1.1.0).

## What It Demonstrates

1. Rendering a lightweight status pill in the `header.right` slot using `api.ui.registerSlot`.
2. Styling elements cleanly using `pi desktop` CSS custom properties (`styles.css`).
3. Registering a desktop slash command (`/wordcount`) via `api.commands.register`.

## Try It Locally

```bash
mkdir -p ~/.pi/agent/desktop-extensions
cp -R examples/desktop-extensions/sample-badge ~/.pi/agent/desktop-extensions/sample-badge
```

`pi desktop` automatically detects the new folder and hot-reloads the extension. Press `⌘⇧E` (`Ctrl+Shift+E`) to manage or disable it.
