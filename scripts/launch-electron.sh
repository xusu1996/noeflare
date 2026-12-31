#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
ELECTRON_BIN="$PWD/runtime/electron/Electron.app/Contents/MacOS/Electron"
if [[ ! -x "$ELECTRON_BIN" ]]; then
  echo "Electron binary not found at $ELECTRON_BIN" >&2
  exit 1
fi
PLIST="$PWD/runtime/electron/Electron.app/Contents/Info.plist"
if [[ "$(uname -s)" == "Darwin" && -w "$PLIST" && -x /usr/libexec/PlistBuddy ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName Susie Dev" "$PLIST" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Susie Dev" "$PLIST" 2>/dev/null \
    || true
  /usr/libexec/PlistBuddy -c "Set :CFBundleName Susie Dev" "$PLIST" 2>/dev/null || true
fi
exec "$ELECTRON_BIN" "$PWD" "$@"
