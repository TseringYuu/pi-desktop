#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ -s "${HOME}/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "${HOME}/.nvm/nvm.sh"
fi

CREATE_DMG=0
TARGET_TRIPLE=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dmg)
      CREATE_DMG=1
      shift
      ;;
    --target)
      TARGET_TRIPLE="${2:-}"
      shift 2
      ;;
    --target=*)
      TARGET_TRIPLE="${1#--target=}"
      shift
      ;;
    *)
      echo "[pi-desktop] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

echo "[pi-desktop] Building production bundle..."
if [ -n "$TARGET_TRIPLE" ]; then
  pnpm tauri:build --bundles app --target "$TARGET_TRIPLE"
  BUNDLE_ROOT="$ROOT_DIR/src-tauri/target/${TARGET_TRIPLE}/release/bundle"
  case "$TARGET_TRIPLE" in
    aarch64-*) ARCH="arm64" ;;
    x86_64-*) ARCH="x86_64" ;;
    *) ARCH="$(uname -m)" ;;
  esac
else
  pnpm tauri:build --bundles app
  BUNDLE_ROOT="$ROOT_DIR/src-tauri/target/release/bundle"
  ARCH="$(uname -m)"
fi

APP_PATH="$BUNDLE_ROOT/macos/pi desktop.app"
IS_DEVELOPER_ID=0

if [ -d "$APP_PATH" ] && command -v codesign >/dev/null 2>&1; then
  SIGN_ID="${APPLE_SIGNING_IDENTITY:-}"

  # Auto-discover a local Apple signing certificate when not explicitly set
  # so macOS Local Network Privacy (TN3179) binds Info.plist and persists grants across rebuilds.
  if [ -z "$SIGN_ID" ] && [ "${PI_DESKTOP_ADHOC_SIGN:-0}" != "1" ] && command -v security >/dev/null 2>&1; then
    IDENTITIES="$(security find-identity -v -p codesigning 2>/dev/null || true)"
    SIGN_ID="$(printf '%s\n' "$IDENTITIES" | awk '/Developer ID Application:/ { print $2; exit }')"
    if [ -n "$SIGN_ID" ]; then
      IS_DEVELOPER_ID=1
    else
      SIGN_ID="$(printf '%s\n' "$IDENTITIES" | awk '/Apple Development:/ { print $2; exit }')"
    fi
  elif [[ "$SIGN_ID" == *"Developer ID Application"* ]]; then
    IS_DEVELOPER_ID=1
  fi

  if [ -n "$SIGN_ID" ]; then
    if [ "$IS_DEVELOPER_ID" = "1" ] || [ "${PI_DESKTOP_HARDENED_RUNTIME:-0}" = "1" ]; then
      echo "[pi-desktop] Signing app bundle with Developer ID + Hardened Runtime ($SIGN_ID)..."
      codesign --force --deep --options runtime --timestamp --sign "$SIGN_ID" "$APP_PATH"
    else
      echo "[pi-desktop] Signing app bundle with local Apple identity ($SIGN_ID)..."
      codesign --force --deep --sign "$SIGN_ID" "$APP_PATH"
    fi
  else
    echo "[pi-desktop] No Apple signing identity found; applying bound ad-hoc signature..."
    codesign --force --deep --sign - --identifier io.github.TseringYuu.pi-desktop "$APP_PATH"
  fi

  codesign --verify --deep --strict "$APP_PATH"
fi

if [ "$CREATE_DMG" = "1" ] && [ -d "$APP_PATH" ]; then
  VERSION="$(node -p "require('./package.json').version")"
  RELEASE_DIR="$BUNDLE_ROOT/release"
  STAGE_DIR="$(mktemp -d)"
  trap 'rm -rf "$STAGE_DIR"' EXIT

  mkdir -p "$RELEASE_DIR"
  rm -f "$RELEASE_DIR"/pi-desktop_*.dmg "$RELEASE_DIR"/pi-desktop_*.app.tar.gz "$RELEASE_DIR/SHA256SUMS.txt"

  DMG_NAME="pi-desktop_${VERSION}_macos_${ARCH}.dmg"
  TAR_NAME="pi-desktop_${VERSION}_macos_${ARCH}.app.tar.gz"
  DMG_PATH="$RELEASE_DIR/$DMG_NAME"
  TAR_PATH="$RELEASE_DIR/$TAR_NAME"

  NOTARIZE_ENABLED=0
  if [ "$IS_DEVELOPER_ID" = "1" ] && [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ] && [ -n "${APPLE_APP_PASSWORD:-}" ]; then
    NOTARIZE_ENABLED=1
  fi

  if [ "$NOTARIZE_ENABLED" = "1" ]; then
    echo "[pi-desktop] Notarizing app bundle via xcrun notarytool..."
    NOTARY_ZIP="$STAGE_DIR/app-notary.zip"
    ditto -c -k --keepParent "$APP_PATH" "$NOTARY_ZIP"
    xcrun notarytool submit "$NOTARY_ZIP" \
      --apple-id "$APPLE_ID" \
      --team-id "$APPLE_TEAM_ID" \
      --password "$APPLE_APP_PASSWORD" \
      --wait
    xcrun stapler staple "$APP_PATH"
    xcrun stapler validate "$APP_PATH"
    rm -f "$NOTARY_ZIP"
  fi

  echo "[pi-desktop] Packaging headless DMG ($DMG_NAME) and tarball ($TAR_NAME)..."
  ditto "$APP_PATH" "$STAGE_DIR/pi desktop.app"
  ln -s /Applications "$STAGE_DIR/Applications"

  hdiutil create \
    -volname "pi desktop ${VERSION}" \
    -srcfolder "$STAGE_DIR" \
    -ov \
    -format UDZO \
    "$DMG_PATH" >/dev/null

  if [ "$NOTARIZE_ENABLED" = "1" ]; then
    echo "[pi-desktop] Signing and notarizing DMG..."
    codesign --force --timestamp --sign "$SIGN_ID" "$DMG_PATH"
    xcrun notarytool submit "$DMG_PATH" \
      --apple-id "$APPLE_ID" \
      --team-id "$APPLE_TEAM_ID" \
      --password "$APPLE_APP_PASSWORD" \
      --wait
    xcrun stapler staple "$DMG_PATH"
    xcrun stapler validate "$DMG_PATH"
  fi

  tar -czf "$TAR_PATH" -C "$BUNDLE_ROOT/macos" "pi desktop.app"
  (cd "$RELEASE_DIR" && shasum -a 256 "$DMG_NAME" "$TAR_NAME" > SHA256SUMS.txt)

  echo "[pi-desktop] Release artifacts:"
  echo "  - $DMG_PATH"
  echo "  - $TAR_PATH"
  echo "  - $RELEASE_DIR/SHA256SUMS.txt"
fi

echo "[pi-desktop] Done! Bundle located at: $APP_PATH"
