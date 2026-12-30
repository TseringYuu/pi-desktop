#!/usr/bin/env bash
set -euo pipefail

# Build pi desktop Linux packages (.deb, .rpm, .AppImage) via Tauri v2.
# Usage: ./scripts/build-linux.sh [--skip-checks]

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SKIP_CHECKS=0
for arg in "$@"; do
  case "$arg" in
    --skip-checks) SKIP_CHECKS=1 ;;
    -h|--help)
      echo "Usage: ./scripts/build-linux.sh [--skip-checks]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

for cmd in node pnpm cargo; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: '$cmd' is required to build pi desktop on Linux." >&2
    exit 1
  fi
done

if [ ! -d "node_modules" ]; then
  pnpm install --frozen-lockfile
fi

if [ "$SKIP_CHECKS" -eq 0 ]; then
  echo "Running frontend & Rust checks..."
  pnpm lint
  pnpm typecheck
  (cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test)
fi

echo "Building pi desktop Linux bundles (.deb, .rpm, .AppImage)..."
export APPIMAGE_EXTRACT_AND_RUN=1
export NO_STRIP=true
pnpm tauri build --bundles deb,rpm,appimage

BUNDLE_ROOT="$ROOT_DIR/src-tauri/target/release/bundle"
RELEASE_DIR="$BUNDLE_ROOT/release"
mkdir -p "$RELEASE_DIR"
rm -f "$RELEASE_DIR"/*

VERSION="$(node -p "require('./package.json').version")"
UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64)
    DEB_ARCH="amd64"
    RPM_ARCH="x86_64"
    ;;
  aarch64|arm64)
    DEB_ARCH="arm64"
    RPM_ARCH="aarch64"
    ;;
  *)
    DEB_ARCH="$UNAME_ARCH"
    RPM_ARCH="$UNAME_ARCH"
    ;;
esac

DEB_FILE="$(find "$BUNDLE_ROOT/deb" -maxdepth 1 -type f -name '*.deb' 2>/dev/null | head -n 1 || true)"
if [ -n "$DEB_FILE" ]; then
  cp -f "$DEB_FILE" "$RELEASE_DIR/pi-desktop_${VERSION}_linux_${DEB_ARCH}.deb"
fi

RPM_FILE="$(find "$BUNDLE_ROOT/rpm" -maxdepth 1 -type f -name '*.rpm' 2>/dev/null | head -n 1 || true)"
if [ -n "$RPM_FILE" ]; then
  cp -f "$RPM_FILE" "$RELEASE_DIR/pi-desktop_${VERSION}_linux_${RPM_ARCH}.rpm"
fi

APPIMAGE_FILE="$(find "$BUNDLE_ROOT/appimage" -maxdepth 1 -type f -name '*.AppImage' 2>/dev/null | head -n 1 || true)"
if [ -n "$APPIMAGE_FILE" ]; then
  cp -f "$APPIMAGE_FILE" "$RELEASE_DIR/pi-desktop_${VERSION}_linux_${DEB_ARCH}.AppImage"
  chmod +x "$RELEASE_DIR/pi-desktop_${VERSION}_linux_${DEB_ARCH}.AppImage"
fi

shopt -s nullglob
ARTIFACTS=("$RELEASE_DIR"/*.deb "$RELEASE_DIR"/*.rpm "$RELEASE_DIR"/*.AppImage)
if [ "${#ARTIFACTS[@]}" -eq 0 ]; then
  echo "ERROR: No Linux package artifacts were produced under $BUNDLE_ROOT" >&2
  exit 1
fi

(
  cd "$RELEASE_DIR"
  sha256sum *.deb *.rpm *.AppImage > SHA256SUMS.txt
)

echo ""
echo "Linux packages ready in: $RELEASE_DIR"
ls -lh "$RELEASE_DIR"
