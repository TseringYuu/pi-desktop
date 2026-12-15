# Contributing to pi desktop

Thank you for your interest in improving `pi desktop`!

## Core Engineering Boundaries

`pi desktop` is an independent community GUI wrapper around **Pi Coding Agent** (`@earendil-works/pi-coding-agent`). Every contribution must respect these architectural boundaries:

1. **Amplify Pi CLI — Never Replace or Alter It**
   - All agent execution, tool calling, session branching, compaction, MCP execution, and slash command expansion must go through standard `pi --mode rpc` or official Pi CLI subcommands.
   - Never silently write desktop-only keys into Pi's `~/.pi/agent/settings.json`, `mcp.json`, `auth.json`, `models.json`, `keybindings.json`, or session `.jsonl` files. Keep desktop-only preferences in `localStorage` or `~/.pi/agent/desktop-extensions/`.
   - Never pollute global `~/.pi/agent/skills/` or `~/.pi/agent/extensions/` automatically on behalf of the user.
2. **Respect Upstream Pi's Brand & Licensing**
   - Do not copy source code, documentation, or official logo assets from upstream Pi.
   - Clearly keep `pi desktop` framed as an unofficial community client with attribution to Pi (`https://pi.dev`).
3. **Preserve Security & Privacy Boundaries**
   - Provider API keys and OAuth tokens must never leave the Rust backend (`src-tauri/src/`).
   - File operations exposed to the Desktop Extension SDK (`api.fs`) must remain read-only and strictly confined to the active workspace (canonical path escape checks + symlink rejection).
   - Never hardcode personal filesystem paths, Apple signing identities, internal LAN hosts, or credentials in committed code or tests.
4. **Keep Translations in Exact Parity**
   - Every UI string key added to `src/i18n/locales/zh-CN.ts` must also be added to `src/i18n/locales/en.ts`. This invariant is enforced automatically in `pnpm test`.

## Development Workflow

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm build
pnpm test
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

All checks above must pass with zero warnings before opening a pull request.

## Help Wanted: Windows & Linux Ecosystem

`pi desktop` officially ships on **macOS** first, while cross-platform Rust/Tauri foundations, CI checks, and Windows build scripts (`scripts/build-windows.ps1`, `scripts/dev.ps1`) are already in place. Community contributions are especially welcome for:

- **Windows**: real-machine QA across Windows 10/11 (PowerShell / WSL / npm shims / WebView2 / file drag-and-drop), installer UX, and code-signing workflows.
- **Linux**: native packaging (`.AppImage` / `.deb` / `.rpm`), Wayland/X11 window chrome polish, file manager reveal (`xdg-open`), and clipboard file support.
- **Desktop SDK Extensions**: creative workbenches, themes, and workflow plugins under `examples/desktop-extensions/`.

## Pull Request Guidelines

- Keep PRs focused on a single feature or bug fix.
- Add tests (Vitest unit/integration tests in `src/lib/__tests__/`, React DOM tests in `src/components/__tests__/`, or Rust `#[cfg(test)]`) for protocol, state, security, accessibility, or layout changes.
- Verify no unintended layout shift occurs when scrollbars or popovers appear/disappear.
- If a change touches macOS-specific code (`Info.plist`, `codesign`, `qlmanage`, `osascript`), guard it with `#[cfg(target_os = "macos")]` so cross-platform builds remain clean.
- All interactions in this repository follow our [Code of Conduct](CODE_OF_CONDUCT.md).
