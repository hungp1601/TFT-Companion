#!/usr/bin/env bash
set -euo pipefail

REPO="hungp1601/TFT-Companion"
APP_NAME="HexForge Companion.app"
INSTALL_DIR="/Applications"

echo "==> Installing HexForge Companion for macOS..."

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Error: This installer is for macOS only." >&2
  exit 1
fi

ARCH="$(uname -m)"
if [ "$ARCH" != "arm64" ]; then
  echo "Warning: Prebuilt release targets Apple Silicon (arm64). Detected: $ARCH."
fi

TMP_DIR="$(mktemp -d)"
MOUNT_DIR="$TMP_DIR/mnt"
DMG_PATH="$TMP_DIR/HexForgeCompanion.dmg"

cleanup() {
  if mount | grep -q "$MOUNT_DIR"; then
    hdiutil detach "$MOUNT_DIR" -quiet || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

echo "==> Fetching latest release metadata from GitHub ($REPO)..."
DMG_URL="$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" \
  | grep -Eo 'https://github\.com/[^"]+\.dmg' \
  | head -n 1 || true)"

if [ -z "$DMG_URL" ]; then
  echo "Error: Could not find a .dmg asset in the latest GitHub release." >&2
  exit 1
fi

echo "==> Downloading $(basename "$DMG_URL")..."
curl -fL --progress-bar "$DMG_URL" -o "$DMG_PATH"

echo "==> Mounting disk image..."
mkdir -p "$MOUNT_DIR"
hdiutil attach "$DMG_PATH" -nobrowse -quiet -mountpoint "$MOUNT_DIR"

if [ ! -d "$MOUNT_DIR/$APP_NAME" ]; then
  echo "Error: '$APP_NAME' not found inside the mounted DMG." >&2
  exit 1
fi

if pgrep -f "hexforge-companion" >/dev/null 2>&1; then
  echo "==> Closing running HexForge Companion..."
  pkill -f "hexforge-companion" || true
  sleep 1
fi

echo "==> Copying to $INSTALL_DIR/$APP_NAME..."
rm -rf "$INSTALL_DIR/$APP_NAME"
cp -R "$MOUNT_DIR/$APP_NAME" "$INSTALL_DIR/$APP_NAME"

# Ensure no macOS Gatekeeper quarantine attribute blocks first launch
xattr -cr "$INSTALL_DIR/$APP_NAME" 2>/dev/null || true

echo "==> Launching HexForge Companion..."
open -a "$INSTALL_DIR/$APP_NAME"

echo "Done! Installed at $INSTALL_DIR/$APP_NAME"
echo "Tip: Grant Screen Recording permission in System Settings -> Privacy & Security -> Screen Recording for Augment OCR."
