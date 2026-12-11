# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in `pi desktop`, please **do not** open a public issue with exploit details.

Instead, report it privately via **GitHub Security Advisories** (`Security` → `Advisories` → `Report a vulnerability` on `https://github.com/TseringYuu/pi-desktop`), or open a minimal coordination issue asking for a private contact channel.

Please include:
- A clear description of the issue and potential impact
- Steps to reproduce or a minimal proof of concept
- Affected version and OS

## Security Architecture & Trust Boundaries

`pi desktop` is a local desktop application wrapping your locally installed **Pi Coding Agent** CLI. Key boundaries include:

1. **Credential Isolation**
   - Provider API keys and OAuth tokens in `~/.pi/agent/auth.json` and `~/.pi/agent/models.json` are read exclusively inside the Rust backend (`src-tauri/src/`). Raw secrets are never serialized or returned to the WebView frontend.
   - Credential writes use atomic temp-file renames with restrictive Unix permissions (`0600`).
   - Diagnostics exported via `/bug` sanitize secrets and never include `auth.json` or raw tokens.

2. **WebView Content Security Policy & Markdown Sanitization**
   - `src-tauri/tauri.conf.json` enforces an explicit Content Security Policy (`default-src 'self'; script-src 'self' blob:; ...; object-src 'none'`).
   - Markdown rendered from model/tool output escapes raw HTML tags, restricts clickable links to `https:`, `http:`, and `mailto:`, and restricts embedded images to `https:`, `http:`, and raster `data:image/*;base64` with `referrerpolicy="no-referrer"`.

3. **Desktop Extension SDK Trust Model**
   - User-installed desktop UI extensions in `~/.pi/agent/desktop-extensions/` execute in the WebView context as local ESM modules (similar to VS Code / browser extensions — install only code you trust).
   - Extensions have access only to the public `api.*` object (`withGlobalTauri: false`), and `api.fs` is strictly read-only and sandboxed to the active workspace with canonical path-traversal and symlink-escape rejection.
   - Safe Mode (`⌘⇧E`) immediately pauses all desktop extensions and reverts to built-in UI; every UI slot is wrapped in a React ErrorBoundary.

4. **Workspace Trust & Project Configs**
   - Project-level `.pi/*` trust decisions delegate directly to Pi CLI's own `trust.json` / project trust policy (`/trust`).

5. **Optional Read-Only Provider Quota Queries**
   - The sidebar optionally displays remaining balance or subscription usage for configured providers using credentials already stored locally in Pi's `auth.json` / environment variables.
   - All requests are read-only, executed over TLS (`rustls`) from the Rust backend, and fail silently if unavailable or unsupported. Note that some subscription usage displays (OpenAI Codex, Anthropic OAuth, GitHub Copilot) query provider-specific usage endpoints that may change over time.
