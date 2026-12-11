#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Load nvm if present so node/pnpm/pi resolve consistently
if [ -s "${HOME}/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "${HOME}/.nvm/nvm.sh"
fi

echo "[pi-desktop] Using pi: $(command -v "${PI_BIN:-pi}" || echo 'not found in PATH')"
echo "[pi-desktop] Starting Tauri dev mode (press Cmd+Shift+D inside app for RPC Wire Inspector)..."
exec pnpm tauri:dev
