param(
  [switch]$SkipChecks
)

$ErrorActionPreference = "Stop"

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)][string]$Label,
    [Parameter(Mandatory = $true)][scriptblock]$Action
  )
  & $Action
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $Label"
  }
}

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $RepoRoot

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  Write-Error "pnpm not found. Install Node.js 22+ and run: corepack enable"
  exit 1
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  Write-Error "Rust toolchain (cargo) not found. Install from https://rustup.rs"
  exit 1
}

if (-not (Test-Path "node_modules")) {
  Invoke-Checked "pnpm install" { pnpm install --frozen-lockfile }
}

if (-not $SkipChecks) {
  Write-Host "Running frontend & Rust checks..."
  Invoke-Checked "pnpm lint" { pnpm lint }
  Invoke-Checked "pnpm typecheck" { pnpm typecheck }
  Push-Location "src-tauri"
  try {
    Invoke-Checked "cargo fmt --check" { cargo fmt --check }
    Invoke-Checked "cargo clippy" { cargo clippy --all-targets "--" -D warnings }
    Invoke-Checked "cargo test" { cargo test }
  } finally {
    Pop-Location
  }
}

Write-Host "Building pi desktop Windows installers (NSIS .exe & WiX .msi)..."
Invoke-Checked "pnpm tauri build" { pnpm tauri build --bundles nsis,msi }

$BundleRoot = Join-Path $RepoRoot "src-tauri\target\release\bundle"
$ReleaseDir = Join-Path $BundleRoot "release"
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null
Remove-Item (Join-Path $ReleaseDir "*") -Force -ErrorAction SilentlyContinue

$Version = (Get-Content (Join-Path $RepoRoot "package.json") -Raw | ConvertFrom-Json).version
$Arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }

$NsisInstaller = Get-ChildItem -Path (Join-Path $BundleRoot "nsis") -Filter "*-setup.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($NsisInstaller) {
  Copy-Item $NsisInstaller.FullName (Join-Path $ReleaseDir "pi-desktop-$Version-windows-$Arch-setup.exe") -Force
}

$MsiInstaller = Get-ChildItem -Path (Join-Path $BundleRoot "msi") -Filter "*.msi" -ErrorAction SilentlyContinue | Select-Object -First 1
if ($MsiInstaller) {
  Copy-Item $MsiInstaller.FullName (Join-Path $ReleaseDir "pi-desktop-$Version-windows-$Arch.msi") -Force
}

$Artifacts = Get-ChildItem -Path $ReleaseDir -File | Where-Object { $_.Extension -in @(".exe", ".msi") }
if ($Artifacts.Count -eq 0) {
  Write-Error "No Windows installer artifacts were produced under $BundleRoot"
  exit 1
}

$ChecksumLines = foreach ($File in $Artifacts) {
  $Hash = (Get-FileHash -Algorithm SHA256 -Path $File.FullName).Hash.ToLowerInvariant()
  "$Hash  $($File.Name)"
}
Set-Content -Path (Join-Path $ReleaseDir "SHA256SUMS.txt") -Value $ChecksumLines -Encoding ascii

Write-Host ""
Write-Host "Windows installers ready in: $ReleaseDir"
$Artifacts | ForEach-Object {
  $SizeMb = [Math]::Round($_.Length / 1MB, 2)
  Write-Host ("  - {0} ({1} MB)" -f $_.Name, $SizeMb)
}
