# pi desktop

[![CI](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Pi CLI Compat](https://img.shields.io/badge/Pi%20CLI-v1.10.0-3b82f6.svg)](https://pi.dev)
[![Platform](https://img.shields.io/badge/macOS-Primary-1f2937.svg)](#pi-cli-compatibility--platform-support)

> **Independent Community Project** — `pi desktop` is an **unofficial**, open-source desktop interface for [**Pi Coding Agent**](https://pi.dev) (`@earendil-works/pi-coding-agent`), built with **Tauri v2 + TypeScript + React 19 + Pi RPC**. It is not affiliated with, sponsored by, or endorsed by Mario Zechner or Earendil Works.

Designed around Pi's own ethos — **minimal, transparent, extensible, zero bloat** — `pi desktop` aims to make Pi CLI's native capabilities effortless to use on the desktop **without inventing a parallel agent runtime or altering Pi's behavior and on-disk files**.

<p align="center">
  <img src="docs/assets/overview-dark.svg" alt="pi desktop minimalist dark interface overview" width="100%" />
</p>

---

## Tribute to Pi

`pi desktop` exists solely because [**Pi**](https://github.com/earendil-works/pi) by **Mario Zechner** and **Earendil Works** is such a remarkably clean, hackable, and principled coding agent harness.

Every conversation turn, tool call, session tree, compaction, MCP server, skill, package, and prompt template in `pi desktop` is powered directly by your locally installed **Pi CLI** over its standard [`--mode rpc`](https://github.com/earendil-works/pi) protocol.

If you have not installed Pi yet, start at the official site:

- Homepage & installer: **[https://pi.dev](https://pi.dev)**
- Source repository: **[https://github.com/earendil-works/pi](https://github.com/earendil-works/pi)**
- npm package: **[`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)**

---

## Design Principles

1. **Zero Agent Reimplementation**: Spawns your local `pi --mode rpc` subprocess with strict byte-level LF (`\n`) JSONL framing (preserving `U+2028` / `U+2029` inside JSON strings per Pi RPC specification) and graceful stdin-EOF shutdown.
2. **100% Native Pi File Interoperability**: Directly reads and merges Pi CLI's native configuration and session files (`~/.pi/agent/{settings.json,mcp.json,auth.json,models.json,trust.json,keybindings.json,skills/,prompts/,sessions/*.jsonl}` and project `.pi/*`) while preserving unknown keys. You can switch freely between terminal `pi` and `pi desktop` on the same session at any time.
3. **Zero Pollution of Terminal Pi**: Desktop-only UI preferences (sidebar pin/group/archive state, sidebar width, UI zoom, language, desktop dark/light appearance, hidden recent workspaces) live exclusively in desktop `localStorage`. Even the optional Desktop UI SDK skill is injected only into `pi desktop` RPC sessions via `--skill`, leaving `~/.pi/agent/skills/` and terminal `pi` completely untouched.

---

## Pi CLI Compatibility & Platform Support

`pi desktop` tracks its verified target Pi CLI release via `piCompatVersion` in `package.json`:

| `pi desktop` | Target Pi CLI (`@earendil-works/pi-coding-agent`) | Platform Status |
|---|---|---|
| `1.10.0` | `1.10.0` | **macOS** (Primary / Verified: Apple Silicon & Intel) · **Windows & Linux** (Experimental — Rust backend cross-checked in CI; platform PRs welcome) |

### macOS Installation & Gatekeeper Note

Download the latest `.dmg` or `.app.tar.gz` from [GitHub Releases](https://github.com/TseringYuu/pi-desktop/releases), verify against `SHA256SUMS.txt`, and drag **pi desktop.app** into `/Applications`.

> **Temporary Gatekeeper Notice (until Apple Developer notarization is enabled)**: Pre-notarized community builds are ad-hoc signed. If macOS Gatekeeper warns that the app is from an unidentified developer, clear the quarantine attribute after copying to `/Applications`:
>
> ```bash
> xattr -cr "/Applications/pi desktop.app"
> ```
>
> Release CI already includes full Developer ID signing + `xcrun notarytool` notarization & stapling, which activates automatically once Apple Developer Program enrollment completes.

---

## Features

### Full Pi CLI Runtime Parity
- **Streaming Conversation Canvas**: Virtualized transcript for long sessions, proportional fixed-scale minimap with hover previews and scrub bar, Markdown rendering for both user & assistant messages (including safe `file://` and relative file links), max-height bounded scrollboxes with 0px-layout-shift overlay scrollbars, unified 150ms collapse/expand animations, collapsible tool groups (`read ×3  edit ×1`, `Ctrl+O`), native reasoning blocks (`hideThinkingBlock` + `Ctrl+T`), direct shell execution (`!` included in context / `!!` excluded), and desktop right-click menus for links and files (open in browser, copy link, reveal in Finder, copy file, open file, copy full/relative path, `@file` mention).
- **Queueing & Interruption**: `Enter` (`steer` while streaming), `Alt+Enter` (`followUp`), `Alt+Up` (dequeue to editor), `Esc` (abort active run/bash/retry, double-`Esc` for `/tree` or `/fork`), and Arrow-Up/Down prompt history recall.
- **Complete Slash Command Coverage**: All 24+ built-in Pi CLI commands (`/model` with Pi 1.9.0 ranked & labelled search, `/thinking`, `/scoped-models`, `/settings` including `codemode.mode` & `codemode.inlineBudget`, `/login` including Google AI Ultra plan & new built-in providers, `/logout`, `/new`, `/resume`, `/name`, `/session`, `/tree`, `/fork`, `/clone`, `/compact`, `/import`, `/copy`, `/export`, `/share`, `/bug`, `/trust`, `/reload`, `/hotkeys`, `/changelog`, `/debug`, `/quit`) plus dynamic extension commands (`/mcp`, `/llama`), `/skill:*`, and prompt templates.
- **Custom Keybindings**: Reads and applies `~/.pi/agent/keybindings.json` (single keys, chord arrays, `[]` unbinding, and macOS `Alt` chords) across global actions, composer shortcuts, and `/hotkeys`, warning on invalid JSON at startup and `/reload` with automatic fallback to defaults.
- **Extension UI Subprotocol**: Full support for Pi RPC `select`, `confirm`, `input`, `editor`, `notify`, `setStatus`, `setWidget`, `setTitle`, and `set_editor_text`.
- **Multi-Session Sidebar**: Concurrent background RPC runtimes with live activity indicators, search, workspace filtering, pinning, archiving, custom drag-and-drop groups, and resizable width.
- **In-App Pi CLI Upgrade & Desktop Update Check**: Checks Pi's official release API (`https://pi.dev/api/latest-version`) to run native `pi update --self/--all/--models` directly from Settings with live streaming logs, and checks GitHub Releases for newer `pi desktop` versions.
- **Resilience & Accessibility**: Top-level `AppErrorBoundary` with 1-click crash report copy and Safe Mode recovery, modal dialog focus trapping (`Tab`/`Shift+Tab` + focus restore), and keyboard-navigable context menus (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`).

### Unified Extensions & Capabilities Hub (`⌘⇧E` / `/extensions`)
- **MCP Servers**: Visual manager for global `~/.pi/agent/mcp.json` and project `.pi/mcp.json` (`$schema`, `stdio` & `Streamable HTTP`, stateless `protocol: "2026-07-28"`, user-level HTTPS/loopback provider token `auth.provider`, tool exposure policies `codemode` / `deferred` / `direct` / `hidden`, project-level overrides, `pi mcp list` diagnostics, `mcp.log` viewer, and OAuth `login` / `logout`).
- **Skills**: Discovers `SKILL.md` across all 4 official roots (`~/.pi/agent/skills`, `~/.agents/skills`, `.pi/skills`, `.agents/skills`), with visual Markdown editor, enable/disable (`settings.json` exclusions), and 1-click `/skill:<name>` insertion.
- **Pi Packages & Built-in Extensions**: Visual `pi install [-l]`, `pi remove [-l]`, `pi update --extensions`, plus `pi config`-aligned toggles for Pi's 4 built-in extensions (`builtin:mcp`, `builtin:codemode`, `builtin:tool-search`, `builtin:llama.cpp`) and local extensions.
- **Prompt Templates**: Manages `~/.pi/agent/prompts/*.md` and `.pi/prompts/*.md` with frontmatter (`description`, `argument-hint`) and 1-click `/<name>` insertion.
- **Desktop Extension SDK (Optional)**: Fault-isolated UI slot & CSS extension host (`~/.pi/agent/desktop-extensions/`) with hot reload, ErrorBoundary fallback, workspace-scoped read-only `api.fs`, and 1-click Safe Mode (`⌘⇧E`). See [docs/desktop-sdk.md](docs/desktop-sdk.md) and [examples/desktop-extensions/sample-badge](examples/desktop-extensions/sample-badge).

---

## Documentation & Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="pi desktop layered architecture" width="100%" />
</p>

- **[Architecture Guide](docs/architecture.md)** — Process pool lifecycle, strict LF JSONL framing, virtualized transcript/minimap design, and security boundaries.
- **[Desktop Extension SDK Reference](docs/desktop-sdk.md)** — Public slots, `api.fs` sandbox, hot reload, Safe Mode, and extension review guidelines.
- **[Example Desktop Extension](examples/desktop-extensions/sample-badge)** — Minimal working extension adding a header badge and `/wordcount` command.

### Transparency Notes
- **In-App OAuth Login (`src-tauri/resources/pi-oauth-helper.mjs`)**: Dynamically imports `dist/core/model-runtime.js` from your locally installed `@earendil-works/pi-coding-agent` package at runtime (no Pi code is bundled). Because this is an internal Pi path, it is version-checked against `piCompatVersion` and gracefully reports incompatibilities if Pi's internal layout changes.
- **Optional Bridge Extension (`src-tauri/resources/pi-desktop-bridge.mjs`)**: Uses only Pi's public Extension API for in-place `/tree` navigation and entry labels; falls back to pure RPC `/fork` if absent.
- **Sidebar Provider Quota Queries (`src-tauri/src/providers.rs`)**: Credentials remain strictly inside the Rust backend and are never exposed to the WebView. Supported providers optionally display read-only balance/quota summaries; failures degrade silently without noise. See [SECURITY.md](SECURITY.md) for full details.

---

## Local Development

### Prerequisites

- Installed Pi CLI (`pi --version` → `1.10.0`) — see [pi.dev](https://pi.dev)
- Node.js 22+ & `pnpm`
- Rust toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`)

### Quick Start

```bash
# Install frontend dependencies
pnpm install

# Launch hot-reload desktop app
./scripts/dev.sh
# Or target a specific local `pi` binary:
PI_BIN=/path/to/pi ./scripts/dev.sh
```

### Verification & Automated Tests (Headless)

```bash
# Lint, TypeScript typecheck & code-split production bundle
pnpm lint
pnpm typecheck
pnpm build

# Vitest unit, React DOM component & live headless Pi RPC integration suites
pnpm test

# Rust formatting, strict Clippy lint & unit tests
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

### Build macOS `.app` & `.dmg`

```bash
# Build signed macOS .app bundle
./scripts/build-app.sh

# Build signed (and optionally notarized) macOS .app + .dmg & SHA256SUMS.txt
./scripts/build-app.sh --dmg
```

`build-app.sh` automatically discovers a local Apple signing certificate if present (or applies a bound ad-hoc signature with `io.github.TseringYuu.pi-desktop`). When `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_TEAM_ID`, and `APPLE_APP_PASSWORD` are set, it enables Hardened Runtime and submits both `.app` and `.dmg` to `xcrun notarytool` + `xcrun stapler`.

### Built-in Developer Tools
- **Pi RPC Wire Inspector (`⌘⇧D` / `Ctrl+Shift+D`)**: Live drawer displaying raw stdin/stdout/stderr JSONL frames, Pi CLI version status, and a raw JSON command sender.
- **`/debug`**: Writes a diagnostic snapshot to `~/.pi/agent/pi-debug.log`.

---

## Community, Contributing & Security

- Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.
- Participation is governed by our [Code of Conduct](CODE_OF_CONDUCT.md).
- Please review [SECURITY.md](SECURITY.md) for the security model and responsible disclosure process.
- Third-party open-source attributions are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

[MIT](LICENSE) © 2026 Tsering Yuu
