# Architecture Overview

`pi desktop` is a thin, faithful desktop shell built around your locally installed [**Pi Coding Agent**](https://pi.dev) (`pi --mode rpc`). It never reimplements Pi's agent loop, tool execution, prompt compaction, or session serialization.

## High-Level System Layers

```mermaid
flowchart TB
    subgraph UI["Frontend WebView (React 19 · TypeScript · Zustand · Tailwind v4)"]
        App["App Shell + AppErrorBoundary"]
        Store["Zustand Store (usePiStore + slices)"]
        Canvas["ChatView (Virtualizer + Fixed-Scale Minimap + MessageItem)"]
        Modals["Lazy Modals (Settings · Extensions · Auth · Tree · Session)"]
        SDK["Desktop Extension SDK Host (Slots + ErrorBoundary + Safe Mode)"]
        App --> Store
        App --> Canvas
        App --> Modals
        App --> SDK
    end

    subgraph IPC["Tauri v2 IPC Bridge (invoke + events)"]
        Cmds["Typed Commands (src/lib/tauri.ts)"]
        Events["Streams: pi://rpc-line · pi://rpc-exit · pi://upgrade-log · pi://desktop-extensions-changed"]
    end

    subgraph Rust["Rust Backend (src-tauri/src/)"]
        RpcMgr["rpc.rs — Multi-session Pi RPC Subprocess Pool (LF-only JSONL)"]
        Locator["pi_locator.rs — Pi Discovery, CLI Self-Update & Desktop Release Check"]
        Cap["capabilities/ — mcp.rs · skills.rs · packages.rs · prompts.rs"]
        Sessions["sessions.rs — JSONL Scanner, Rename, Import, Export, OS Trash"]
        Config["config.rs — settings.json, auth.json, models.json, trust.json, keybindings.json"]
        Providers["providers.rs — Read-only Provider Credential Discovery & Quota Queries"]
        DeskExt["desktop_extensions.rs — Watcher, Loader & Workspace-Scoped api.fs"]
    end

    subgraph Local["Local Machine & Pi CLI Ecosystem"]
        PiProc["pi --mode rpc subprocess(es)"]
        AgentDir["~/.pi/agent/* (Native Pi Files)"]
        ProjDir["<workspace>/.pi/* (Project Overrides)"]
    end

    UI <--> IPC
    IPC <--> Rust
    RpcMgr <-->|"stdin / stdout JSONL (strict \n)"| PiProc
    Cap <--> AgentDir
    Cap <--> ProjDir
    Sessions <--> AgentDir
    Config <--> AgentDir
    Config <--> ProjDir
    Providers --> AgentDir
    DeskExt --> AgentDir
```

## Multi-Session Concurrency Model

When you switch to another session while the current session is streaming, running a tool, executing `!bash`, retrying, or compacting:

1. `usePiStore` parks the active `SessionRuntimeSlice` into `backgroundSessions[runtimeId]` without terminating its `pi --mode rpc` subprocess.
2. `RpcManager` routes every incoming `pi://rpc-line` event tagged with `runtimeId` to either the foreground slice or the matching background slice.
3. Once a parked background session settles (no active stream, tool, bash, compaction, or retry), it gracefully retires after a short idle grace period via stdin EOF so Pi flushes the `.jsonl` file cleanly without lingering zombie processes.
4. Switching back to an active background session immediately re-focuses its live `runtimeId` with zero state loss.

## Framing & Protocol Purity

- **Strict LF Framing (`src-tauri/src/rpc.rs`)**: Reads raw byte lines split exclusively on `0x0A` (`\n`), stripping only a single trailing `\r` when present, preserving Unicode `U+2028` / `U+2029` characters inside JSON strings exactly as required by the Pi RPC specification.
- **Zero File-Schema Pollution**:
  - Reads/writes `~/.pi/agent/settings.json`, `mcp.json`, `auth.json`, `models.json`, `trust.json`, `keybindings.json`, and project `.pi/*` using merge-preserving atomic writes (`*.tmp` + rename).
  - Desktop-only preferences (UI zoom, sidebar width, pin/group/archive state, language, desktop dark/light appearance, hidden recent workspaces) are stored exclusively in WebView `localStorage`.
  - The optional Desktop UI SDK helper skill is injected per desktop RPC invocation via `--skill` and is never written into `~/.pi/agent/skills/`.

## Virtualized Transcript & Fixed-Scale Minimap

- **Transcript Coalescing (`src/lib/transcript-turns.ts`)**: Multi-loop assistant tool calls within a single user turn coalesce into one `AssistantTurnItem`, grouping adjacent tool invocations into collapsible trees (`read ×3  edit ×1`) with a single settled footer.
- **Windowed Virtualizer (`src/lib/chat-virtualizer.ts`)**: For sessions exceeding 36 transcript items, only visible items plus overscan are mounted in the DOM. Item heights are measured asynchronously with hysteresis so scrolling remains fluid without layout thrashing.
- **Fixed-Scale Minimap (`src/components/ChatMinimap.tsx`)**: Renders message bars at a constant pixel scale with exact 1 px gaps and a real-time viewport frame synchronized directly to the chat scroll container via `ResizeObserver` and pointer scrubbing.

## Security Boundaries

- **Credentials Stay in Rust**: API keys and OAuth tokens in `~/.pi/agent/auth.json` and `models.json` are read exclusively inside Rust (`providers.rs`, `config.rs`). The WebView only receives masked indicators and read-only quota summaries.
- **Explicit CSP & Sanitized Markdown**: `tauri.conf.json` enforces an explicit Content Security Policy. Markdown rendering (`src/lib/markdown.ts`) escapes raw HTML, neutralizes `javascript:` / `data:` URIs, converts safe local file links into controlled `data-file-link` attributes, and enforces `referrerpolicy="no-referrer"` on remote images.
- **Fault-Isolated Desktop Extensions**: Each extension runs behind a React `ErrorBoundary`, supports instant Safe Mode (`⌘⇧E`), and accesses workspace files strictly through canonicalized read-only `api.fs` commands in Rust that reject path escapes and symlinks outside the active workspace.
