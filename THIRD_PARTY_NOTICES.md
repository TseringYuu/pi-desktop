# Third-Party Notices & Attributions

`pi desktop` is built on top of and inspired by outstanding open-source projects. We are deeply grateful to their authors and communities.

---

## Primary Upstream Ecosystem

### Pi Coding Agent (`@earendil-works/pi-coding-agent`)
- **Author / Organization**: Mario Zechner / Earendil Works
- **Website**: https://pi.dev
- **Repository**: https://github.com/earendil-works/pi
- **License**: MIT License
- **Relationship**: `pi desktop` is an independent, unofficial community desktop client that communicates with a user's locally installed `pi` CLI via Pi's public RPC protocol, Extension API, and configuration schemas. No Pi source code or official logo assets are copied or bundled in this repository.

---

## Key Direct Open-Source Dependencies

### Frontend (JavaScript / TypeScript)
- **Tauri (`@tauri-apps/api`, `@tauri-apps/cli`, official Tauri plugins)** — Apache-2.0 / MIT (https://tauri.app)
- **React & React DOM** — MIT (https://react.dev)
- **Zustand** — MIT (https://github.com/pmndrs/zustand)
- **Marked** — MIT (https://marked.js.org)
- **highlight.js** — BSD-3-Clause (https://highlightjs.org)
- **Lucide React** — ISC (https://lucide.dev)
- **Tailwind CSS** — MIT (https://tailwindcss.com)
- **Vite** — MIT (https://vite.dev)
- **Vitest** — MIT (https://vitest.dev)
- **TypeScript** — Apache-2.0 (https://www.typescriptlang.org)

### Backend (Rust Crates)
- **tauri / tauri-build / tauri-plugin-{dialog,opener,clipboard-manager}** — Apache-2.0 / MIT
- **tokio** — MIT
- **serde / serde_json** — MIT / Apache-2.0
- **reqwest** — MIT / Apache-2.0
- **chrono** — MIT / Apache-2.0
- **dirs** — MIT / Apache-2.0
- **ignore** — Unlicense / MIT
- **trash** — MIT
- **uuid** — Apache-2.0 / MIT
- **zip** — MIT
- **base64** — MIT / Apache-2.0

For the complete transitive dependency license tree, inspect `pnpm-lock.yaml` and `src-tauri/Cargo.lock`.
