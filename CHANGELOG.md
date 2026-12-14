# Changelog

All notable changes to `pi desktop` are documented in this file.

## [1.10.0] — 2026-12-14 (Pi CLI 1.10.0 Compatibility)

### Added
- **Pi CLI 1.10.0 Exact Compatibility**: Bumped `piCompatVersion` and verified live against `@earendil-works/pi-coding-agent@1.10.0`, including full support for **GPT-6.3 Astra** (`openai` / `openai-codex`, which disallows `off`/`minimal` thinking levels) and **llama.cpp chat-template thinking levels** (allowing exact template effort levels such as `low` / `medium` / `xhigh` even when the server sets `reasoning = off`).
- **Live Model Catalog Refresh in Model Selector (`ModelThinkingControl` & `ScopedModelsModal`)**: Opening the model picker or scoped-models dialog now automatically refreshes Pi's live model catalog in the background via `/pi-desktop:refresh-models` (`ctx.modelRegistry.refresh()`), eliminating the RPC startup race condition and long-lived session staleness. Also added an explicit **Refresh models** button right inside the model picker for instant on-demand revalidation against `pi.dev` without restarting the active RPC session.

### Fixed
- **Stale / Misleading "Up to date" Status in Settings**: Re-checks remote Pi CLI releases automatically when opening Settings (when cached status is > 60s old or previously errored) plus every 2 hours in the background with `Cache-Control: no-cache`, and stops displaying a green "Up to date" badge when a version check failed or has not yet resolved a remote version.

## [1.9.1] — 2026-12-11 (Pi CLI 1.9.1 Compatibility)

### Added
- **Pi CLI 1.9.1 Exact Compatibility**: Bumped `piCompatVersion` and verified live against `@earendil-works/pi-coding-agent@1.9.1` (full compatibility with Radius memberships & `deepseek-v4.1-flash` default, model-aware system prompts, unified `/export` & `/share` usage counts, `radiusIntroShown` settings preservation, and stdio MCP shutdown hardening).
- **Max-Height Bounded Scrollboxes (`BoundedScrollBox`)**: Capped very long tool call groups (`380px`), expanded long user messages (`460px`), thinking blocks (`340px`), tool arguments/outputs (`200px` / `320px`), direct/live Bash outputs (`300px` / `280px`), compaction/branch summaries (`360px`), and Markdown code blocks (`440px`) with 0px-layout-shift floating overlay scrollbars (including direct thumb dragging).
- **Global Link & File Right-Click Context Menus (`ContextMenu`)**: Added desktop right-click menus across Markdown links, safe `file://` & relative file links, inline code file paths/URLs, tool call rows, `@file` autocomplete entries, Bash output paths, workspaces, and config paths (Open in Browser, Copy Link, Reveal in Finder, Copy File, Open with Default App, Copy Full/Relative Path, Mention in Composer `@file`, and Copy Selection), with full keyboard navigation (`ArrowUp`/`ArrowDown`/`Enter`/`Escape`).
- **Native OS File Drag-and-Drop (`FileDropOverlay`)**: Drag and drop images, code/document files, or folders from Finder directly onto any part of the window — images attach as framed media blocks, files & folders attach as structured file blocks (serialized to canonical Pi CLI `@path` mentions on send), and dropping a single external folder offers a 1-click Switch Workspace toast action.
- **Composer Undo/Redo, Atomic Block Deletion & Rich File/Image Blocks**: Added unified Composer Undo/Redo (`⌘Z` / `⌘⇧Z`, `Ctrl+Z` / `Ctrl+Y`, plus macOS native Edit menu routing so React-controlled state, file blocks, and image blocks undo reliably), single-keystroke whole-block deletion (`Backspace` / `Delete`) for attached blocks and inline `@file` mentions, and dedicated visual File & Image Blocks across both the Composer and sent user messages (including inline `@file` chips and click-to-zoom image lightbox).
- **In-App Desktop Update Check**: Added non-blocking GitHub Releases check (`check_desktop_update`) and Settings status row so users know when a newer `pi desktop` build is published.
- **Crash Recovery & Accessibility**: Added top-level `AppErrorBoundary` (reload, copy crash details, Safe Mode & reload) and dialog focus trapping + focus restoration in `ModalShell`.
- **Release Packaging & Engineering Quality**: Added headless `--dmg` + dual-arch macOS (`arm64` + `x86_64`) + conditional Apple Developer ID signing/notarization workflow, ESLint v9 + `cargo fmt` CI gates, Dependabot, Vite bundle splitting (all chunks < 500 kB), modularized Rust capabilities & frontend store/components, React DOM component test suite, architecture/SDK docs, example desktop extension, and `CODE_OF_CONDUCT.md`.

### Changed
- **Unified 150ms Collapse/Expand Animations (`Collapsible`)**: Upgraded every collapsible section across chat messages, tool calls, tool groups, thinking blocks, long user prompts, compaction/branch summaries, sidebar groups, recent workspaces, MCP diagnostics/OAuth panels, and Pi upgrade logs to smooth 150ms height + opacity transitions.
- **Cleaner Sidebar & Tool Group Readouts**: Removed relative timestamps from resting sidebar session rows (preserved in hover summary cards) and formatted folded tool groups uniformly as `read ×3  edit ×1`.

## [1.9.0] — 2026-12-10 (Pi CLI 1.8.0 & 1.9.0 Compatibility)

### Added
- **In-App Pi CLI Synchronized Upgrade**: Checks `https://pi.dev/api/latest-version`, surfaces a dismissible titlebar pill & actionable mismatch toast when local Pi CLI trails desktop compatibility or latest release, and runs native `pi update --self`, `pi update --all`, and `pi update --models` right inside Settings with live streaming terminal logs and automatic session reload once idle.
- **Google AI Ultra Plan & New Built-in Providers**: Added `google-ai-ultra` (OAuth sign-in), `baseten`, `opencode-go`, `qwen-token-plan*`, `xiaomi-token-plan-*`, and `ant-ling` across the provider catalog, Rust backend credential/display registry, and bilingual localization.
- **Ranked & Labelled Models in `/model` and `/scoped-models`**: Supported Pi 1.9.0 `label` (e.g. `preset`, `hf cache`, `draft for <preset>`) and `rank` on `PiModel`, sorting lower-rank presets above higher-rank entries and applying Pi 1.9.0's `RANK_SEARCH_PENALTY = 5` during fuzzy search across `/model` popover, `/scoped-models`, and `/model <query>`.
- **MCP 1.8.0 / 1.9.0 Native Features**: Added stateless revision selection (`protocol: "auto" | "2026-07-28"`), user-level HTTPS/loopback provider credential auth (`auth: { provider }`, mutually exclusive with OAuth), and automatic `"$schema": "https://pi.dev/schemas/mcp.schema.json"` on `mcp.json` writes.
- **Codemode 1.9.0 Settings**: Added `codemode.mode` (`on` / `only`) and `codemode.inlineBudget` (default `0`, matching Pi 1.9.0) to `SettingsModal`.
- **Invalid `keybindings.json` Warning**: Reports malformed `~/.pi/agent/keybindings.json` via warning toast on startup and `/reload` while cleanly falling back to defaults.

### Fixed
- **Composer `Alt+Enter` (`app.message.followUp`) with Open Autocomplete**: Applies the highlighted `@file` or `/command` completion when the menu is open instead of queueing raw half-typed text (aligned with Pi 1.8.0).

## [1.7.0] — 2026-12-09 (Pi CLI 1.7.0 Compatibility)

### Added
- **Unified Extensions & Capabilities Hub (`⌘⇧E` / `/extensions`)**: 5-tab native manager aligned with Pi CLI v1.7.0 covering **MCP Servers** (`mcp.json`, stdio/HTTP, project overrides, `pi mcp list`, `mcp.log`, OAuth login/logout), **Skills** (all 4 discovery roots + `SKILL.md` editor), **Pi Packages & Built-in Extensions** (`pi install/remove/update` + `pi config` resource toggles), **Prompt Templates** (`prompts/*.md`), and **Desktop SDK**.
- **Native Pi CLI `keybindings.json` Support**: Parses and honors `~/.pi/agent/keybindings.json` (custom chords, multi-key arrays, `[]` unbinding, macOS `Alt` key fallback) in global shortcuts, composer controls, and `/hotkeys`.
- **Restored `hideThinkingBlock` & `Ctrl+T`**: Preserves full reasoning blocks per turn without breaking folded tool-call groups, supporting both `settings.json` (`hideThinkingBlock`) and live `Ctrl+T` toggling.
- **Conversation Minimap & Virtualized Transcript**: Fixed-scale, scroll-invariant minimap with hover previews, smooth scrubbing, and real-time viewport frame tracking on window/content resizes.
- **Multi-Session Concurrency & Organization**: Concurrent background Pi RPC sessions with live activity indicator, resizable sidebar, pinning, archiving, custom drag-and-drop groups, and removable recent workspaces.
- **Pi Desktop Extension SDK v1.1.0**: Optional fault-isolated UI slot & CSS extension system (`~/.pi/agent/desktop-extensions/`) with hot reload, workspace-scoped read-only `api.fs`, Safe Mode, and desktop-RPC-scoped `--skill` injection (zero global `~/.pi/agent/skills/` pollution).
- **Bilingual UI (zh-CN / en)** & smooth WebView zoom (`⌘+` / `⌘-` / `⌘0`).

### Security & Open-Source Polish
- Switched bundle identifier to `io.github.TseringYuu.pi-desktop` and decoupled desktop light/dark appearance from Pi CLI's TUI `theme` setting.
- Enabled explicit Tauri Content Security Policy (CSP), externalized boot theme script, and hardened Markdown link/image sanitization.
- Added clear unofficial-client attribution & tribute to Pi Coding Agent (`https://pi.dev`), `CONTRIBUTING.md`, `SECURITY.md`, `THIRD_PARTY_NOTICES.md`, and GitHub Actions CI.
