#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
ELECTRON_BIN="$PWD/runtime/electron/Electron.app/Contents/MacOS/Electron"
if [[ ! -x "$ELECTRON_BIN" ]]; then
  echo "Electron binary not found at $ELECTRON_BIN" >&2
  exit 1
fi
exec "$ELECTRON_BIN" "$PWD" "$@"
