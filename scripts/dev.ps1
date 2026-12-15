$ErrorActionPreference = "Stop"

Set-Location (Resolve-Path (Join-Path $PSScriptRoot ".."))

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Write-Error "pnpm not found. Install Node.js 22+ and run: corepack enable"
  exit 1
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  Write-Error "Rust toolchain (cargo) not found. Install from https://rustup.rs"
  exit 1
}

if (-not (Test-Path "node_modules")) {
  pnpm install
}

Write-Host "Starting pi desktop (Tauri v2 dev mode)..."
pnpm tauri dev
