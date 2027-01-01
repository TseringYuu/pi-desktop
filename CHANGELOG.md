# Changelog

All notable changes to `pi desktop` are documented in this file.

## [Unreleased]

### Added
- **Instant Saved-Session Header Restore & SQLite Summary Cache (`#14`)**: Restores the last active session immediately from its bounded JSONL header while indexing `~/.pi/agent/sessions/` asynchronously in a disposable per-user SQLite cache under the OS application cache directory (`PI_DESKTOP_NO_SESSION_INDEX=1` to opt out), avoiding repeated parsing of unchanged transcripts and updating only the active file on live turns.
- **Bounded Active-Branch History Pagination (`pi-desktop:history/v1`, `#14`)**: Walks the active session branch backward from the leaf over bounded RPC bridge frames (`<= 12` user turns, `<= 512` entries, `<= 192 KiB` per page) with stable entry-ID virtualized row keys, inline placeholders for oversized omitted messages/tool outputs, partial-history search hints, and automatic retention of loaded older pages across new turns and background session switches.
- **Automated Multi-Platform Releases (macOS, Windows & Linux)**: Enabled automated Windows (`x64` NSIS `.exe` & `.msi`) and Linux (`x64` `.deb`, `.rpm`, `.AppImage`) packaging alongside Apple Developer ID signed & notarized macOS (`arm64` & `x86_64`) builds on every `v*` release tag, plus Linux Rust Clippy/unit-test CI gates.

## [1.12.0] — 2026-12-26 (Pi CLI 1.12.0 Compatibility)

### Added
- **Pi CLI 1.12.0 Exact Compatibility**: Bumped `piCompatVersion` and verified live against `@earendil-works/pi-coding-agent@1.12.0` (including newly added GitHub Copilot **Claude Opus 5.6 / Sonnet 5.6** models, updated `semver@7.8.6` ReDoS fix, and `bash` tool exit-time accuracy fix `#11613`).
- **Radius Device-Code `verificationUriComplete` Support**: Forwarded trusted `http(s):` `verificationUriComplete` URLs through `pi-oauth-helper.mjs` and preferred them in `AuthModal` when opening device authorization links (while keeping `userCode` copy/display and falling back safely to `verificationUri`).

### Changed
- **Google AI Ultra Expired Sign-In Localization**: Aligned `localizeOAuthText` with Pi CLI 1.12.0's updated error wording (`"Your Google AI Ultra plan sign-in is no longer valid. Please sign in again."`).

## [1.11.0] — 2026-12-22 (Pi CLI 1.11.0 Compatibility)

### Added
- **Pi CLI 1.11.0 Exact Compatibility**: Bumped `piCompatVersion` and verified live against `@earendil-works/pi-coding-agent@1.11.0`, including full support for **Claude Opus 5.6 / Sonnet 5.6**, **Gemini Helium** (Google AI Ultra default), and **Radius** account-recommended models & billing notices.
- **Decision (`classifier`) & Image (`image`) Models in `models.json`**: Custom Providers editor and Rust config writer now support `type: "classifier"` and `type: "image"` model entries with per-model API fields, key models by `(type, id)`, preserve `imageModelOverrides` / `classifierModelOverrides` / `output` / `compat`, and avoid writing invalid chat-only fields onto non-chat models.
- **`markdown.showLinkUrls` Setting**: Added the native **Show link URLs / 显示链接目标地址** toggle in Settings (synced with `~/.pi/agent/settings.json` and project `.pi/settings.json`), printing target URLs/paths next to clickable Markdown links and rendering unopenable links as plain text.
- **Workspace Auto-Grouping, Batch Archive & Friendly Quit Flow**: Automatically groups sidebar sessions by workspace sorted by latest message activity (`updatedAt` matching Pi CLI), adds workspace batch archive and single-session delete confirmation dialogs, collapses macOS fullscreen top inset cleanly, prompts before quitting, and automatically reopens the last session on relaunch.

### Changed
- **Pi 1.11.0 Plain-Path `@` File Insertion & Path Resolution (`#12758`)**: `@` file completion and attached File Blocks now serialize clean plain paths (without adding a synthetic `@` prefix) while preserving real leading `@` paths (`@types/global.d.ts`) and internal Unicode spaces (`会議　メモ.md`); both new plain-path messages and legacy `@`-prefixed session history continue rendering as structured File Blocks.
- **Anchor-Aware Fuzzy Model Search (`model-search.ts`)**: Aligned fuzzy model ranking with Pi CLI 1.11.0 so queries combining model word and version (`opus55`, `opus56`, `56opus`) accurately prioritize Claude Opus over `anthropic/claude-sonnet-*`.
- **Quiet Extensions Icon Badge**: Removed the persistent blue status dot on the sidebar Desktop Extensions icon when extensions are running normally, retaining the warning badge only when an extension fails to load.
- **Desktop Extension Approval Gate**: Newly discovered extensions dropped into `~/.pi/agent/desktop-extensions/` now remain `Pending approval` (never auto-executing UI overlays or styles) until explicitly approved via the notification toast or Extensions Manager (`⌘⇧E`), while pre-existing enabled extensions migrate seamlessly and approved extensions continue hot-reloading.

### Fixed
- **Instant Optimistic Session Switching & Mid-Stream Thinking Toggle Freeze**: Eliminated 1–2s wait on session switch via optimistic instant selection + loading skeleton, coalesced streaming updates, bounded RPC inspector logs, split settled vs streaming transcript identity, and added multi-source npm registry fallback (`registry.npmjs.org` → `registry.npmmirror.com`) for resilient Pi version checks.

## [1.10.0] — 2026-12-15 (Pi CLI 1.10.0 Compatibility)

### Added
- **Zero-Prerequisite Auto-Install for Pi CLI**: Automatically detects local Pi CLI on first launch and installs the official Pi CLI + managed Node runtime with live streaming progress when missing (`PiInstallOverlay`).
- **Pi CLI 1.10.0 Exact Compatibility**: Bumped `piCompatVersion` and verified live against `@earendil-works/pi-coding-agent@1.10.0`, including full support for **GPT-6.3 Astra** (`openai` / `openai-codex`) and **llama.cpp chat-template thinking levels**.
- **Live Model Catalog Refresh (`ModelThinkingControl` & `ScopedModelsModal`)**: Opening the model picker or scoped-models dialog automatically refreshes Pi's live model catalog via `/pi-desktop:refresh-models`, with an explicit on-demand **Refresh models** button.
- **Full Per-Session & New-Session Draft Isolation (`session-drafts.ts`)**: Each existing session and unsaved new session independently preserves and persists composer text, attached files/images, workspace (`cwd`), model, thinking level, and undo history across session switches and restarts.
- **Full Pre-Compaction History & Inline Collapsible Compaction Row**: Reconstructs the active branch via native Pi RPC `get_entries` so all original pre-compaction messages remain visible, with a clean single-line collapsible `Context compacted` / `上下文已压缩` divider at the exact compaction trigger point.
- **Open Desktop SDK Center Workbench Slot (`layout.centerPanel`) & Live Examples**: Expanded the fault-isolated Desktop SDK to 22 UI slots, adding runnable drop-in examples [studio-3d-workbench](examples/desktop-extensions/studio-3d-workbench) (center 3D modeling workbench) and [skin-atelier-paper](examples/desktop-extensions/skin-atelier-paper) (warm archival paper hardware skin).
- **Cross-Platform Foundations (Windows / Linux Experimental)**: Added cross-platform process launching, Windows installer scaffolding (`scripts/build-windows.ps1`), and multi-OS CI gates to welcome community maintenance alongside the official macOS release.

### Fixed
- **Bare URL Autolink Boundary with CJK Punctuation & Prose**: Overrode `marked`'s GFM URL tokenizer so bare URLs stop cleanly before Chinese/fullwidth punctuation (`，。、；：！？（）「」`) and CJK text without swallowing the rest of the sentence, while preserving balanced ASCII parentheses and explicit Markdown links.
- **Busy Composer Action Button & Hover Options**: Replaced the dual Stop + Send buttons during an active run with a single unified `32×32` circular button that switches cleanly from a refined rounded squircle Stop icon to Send when typing, revealing a hover menu for **Steer**, **Queue**, and **Stop current task**.
- **Recovered Turn Errors & Minimal Error Styling**: Suppressed intermediate retry/socket errors once a turn recovers (or while retrying) and restyled unrecovered turn errors as compact red inline lines.
- **Scroll-to-Bottom Button & Stale Settings Update Badge**: Fixed virtualized scroll-to-bottom behavior and ensured Settings revalidates remote Pi CLI releases instead of showing a misleading "Up to date" badge on failed checks.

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
