## Summary

- What does this PR change and why?

## Pi CLI Purity Checklist

- [ ] Does not alter Pi CLI's runtime behavior or write desktop-only fields into `~/.pi/agent/{settings,mcp,auth,models,keybindings}.json` or session `.jsonl`
- [ ] Does not pollute `~/.pi/agent/skills/` or `~/.pi/agent/extensions/` automatically
- [ ] `src/i18n/locales/zh-CN.ts` and `src/i18n/locales/en.ts` have exact key parity
- [ ] No hardcoded personal paths, credentials, or signing identities

## Verification

- [ ] `pnpm lint && pnpm typecheck && pnpm build && pnpm test`
- [ ] `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`
