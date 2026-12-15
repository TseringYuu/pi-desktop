<div align="center">

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/logo-light.svg" />
    <img src="docs/assets/logo-dark.svg" alt="pi desktop" width="178" height="52" />
  </picture>
</p>

**Pure, lightweight, native desktop client for Pi CLI**

[![CI](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml/badge.svg)](https://github.com/TseringYuu/pi-desktop/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Pi CLI Compat](https://img.shields.io/badge/Pi%20CLI-v1.10.0-3b82f6.svg)](https://pi.dev)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-1f2937.svg)](#download--install)

**English** · [简体中文](README.zh-CN.md)

</div>

`pi desktop` maps and reuses 100% of your local [Pi CLI](https://pi.dev) capabilities — configuration, sessions, models, MCP, Skills, prompt templates, and keybindings stay seamlessly shared with zero pollution to terminal `pi`, delivering a native desktop experience.

<p align="center">
  <img src="docs/assets/preview-en.png" alt="pi desktop dark full-window interface" width="100%" />
</p>

<p align="center">
  <sub><a href="https://YOUR_WEBSITE_URL">▶ Watch the full 60fps demo video on the website →</a></sub>
</p>

---

## Download & Install

- **macOS (Apple Silicon / Intel)** & **Windows (x64)**: Download the installer (`.dmg` / `.exe` / `.msi`, with `SHA256SUMS.txt` checksums) from [GitHub Releases](https://github.com/TseringYuu/pi-desktop/releases).
- **Linux**: Experimental support (build from source).
- **Out of the box**: Automatically detects local [**Pi CLI**](https://pi.dev) on first launch; if not installed yet, automatically installs the official Pi CLI and required runtime with zero manual setup.

> Before Apple notarization is enabled, if macOS Gatekeeper warns on first launch, run:
>
> ```bash
> xattr -cr "/Applications/pi desktop.app"
> ```

<details>
<summary>Build from source (macOS / Windows / Linux)</summary>

**macOS / Linux:**

```bash
pnpm install
./scripts/dev.sh              # Local hot-reload dev mode
./scripts/build-app.sh --dmg  # Build macOS .app and .dmg
```

**Windows (PowerShell):**

```powershell
pnpm install
.\scripts\dev.ps1             # Local hot-reload dev mode
.\scripts\build-windows.ps1   # Build NSIS (.exe) and MSI (.msi) installers
```

For architecture details, automated tests, and security boundaries, see [docs/architecture.md](docs/architecture.md) and [SECURITY.md](SECURITY.md).

</details>

---

## Open Desktop SDK

`pi desktop` ships with a fault-isolated extension host (`~/.pi/agent/desktop-extensions/`) exposing **22 UI slots (including a center workbench panel), CSS theme injection, read-only workspace `api.fs`, and custom slash commands**, with live hot reload and one-key Safe Mode (`⌘⇧E` / `Ctrl+Shift+E`). Describe what you want to Pi — without ever touching app source code — to turn `pi desktop` into any custom workbench or visual skin:

#### 1. Center 3D Modeling Workbench ([`studio-3d-workbench`](examples/desktop-extensions/studio-3d-workbench))

Mounts an interactive parametric 3D viewport in `layout.centerPanel` (orbit, zoom, Shaded / Wireframe / X-Ray, live sliders, and `/3d`) while docking Pi chat on the right as a real-time modeling co-pilot.

<p align="center">
  <img src="docs/assets/sdk-demo-3d-workbench-en.png" alt="pi desktop SDK demo — center 3D modeling workbench" width="100%" />
</p>

#### 2. Bespoke Skin · Liquid Aurora Glass ([`skin-liquid-glass`](examples/desktop-extensions/skin-liquid-glass))

Transforms the entire shell with layered frosted glassmorphism and replaces `chat.scrollToBottom` + `chat.turnLoading` with a centered glass pill whose border glows while Pi responds.

<p align="center">
  <img src="docs/assets/sdk-demo-liquid-glass-en.png" alt="pi desktop SDK demo — liquid aurora glass skin" width="100%" />
</p>

#### 3. Bespoke Skin · Atelier Paper Hardware ([`skin-atelier-paper`](examples/desktop-extensions/skin-atelier-paper))

Full light-theme material overhaul with warm archival cotton paper, `18px` drafting dot-grid, vermilion hardware accents, and a live header telemetry strip — zero residue when disabled.

<p align="center">
  <img src="docs/assets/sdk-demo-atelier-paper-en.png" alt="pi desktop SDK demo — atelier paper hardware skin" width="100%" />
</p>

Copy any folder from [`examples/desktop-extensions/`](examples/desktop-extensions) into `~/.pi/agent/desktop-extensions/` to try it live, or read [docs/desktop-sdk.md](docs/desktop-sdk.md) for the full API reference.

---

## Tribute to Pi

`pi desktop` is an independent, unofficial community open-source project and is not affiliated with Mario Zechner or Earendil Works. Heartfelt tribute to [**Pi**](https://github.com/earendil-works/pi) ([pi.dev](https://pi.dev)) for its restrained, transparent, and deeply extensible coding agent experience.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Third-Party Notices](THIRD_PARTY_NOTICES.md) · [MIT License](LICENSE) © 2026 Tsering Yuu
