#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p native/mac/bin
cache="${TMPDIR:-/tmp}/noeflare-electron-swift-cache"
swiftc -swift-version 5 -target "$(uname -m)-apple-macosx14.0" \
  -module-cache-path "$cache" -O \
  -module-name NoefLareCaptureHelper \
  native/mac/main.swift \
  native/mac/Overlay.swift \
  native/mac/Recognition.swift \
  native/mac/Origin.swift \
  native/mac/ScreenSelection.swift \
  native/mac/Picker.swift \
  native/mac/Store.swift \
  -o native/mac/bin/NoefLareCaptureHelper
codesign --force --sign - --timestamp=none native/mac/bin/NoefLareCaptureHelper
echo "Built native/mac/bin/NoefLareCaptureHelper"
