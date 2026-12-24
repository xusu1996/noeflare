#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

INSTALL=0
for arg in "$@"; do
  if [ "$arg" = "--install" ]; then
    INSTALL=1
  fi
done

NODE_BIN="$ROOT/hearth/runtime/bin/node"
ELECTRON_SRC="$ROOT/runtime/electron/Electron.app"
OUT_DIR="$ROOT/dist"
APP_BUNDLE="$OUT_DIR/NoefLare.app"
APP_PAYLOAD="$APP_BUNDLE/Contents/Resources/app"

echo "==> [1/6] Building Hearth kernel and web bundle..."
"$NODE_BIN" "$ROOT/hearth/Tools/bundle.mjs"
"$NODE_BIN" "$ROOT/scripts/build-web.mjs"

echo "==> [2/6] Checking native macOS Fuel Capture helper..."
if [ ! -x "$ROOT/native/mac/bin/NoefLareCaptureHelper" ]; then
  echo "Helper missing; building..."
  "$ROOT/scripts/build-mac-helper.sh"
fi

echo "==> [3/6] Creating app bundle skeleton..."
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"
cp -R "$ELECTRON_SRC" "$APP_BUNDLE"

# Rename main executable
mv "$APP_BUNDLE/Contents/MacOS/Electron" "$APP_BUNDLE/Contents/MacOS/NoefLare"
chmod +x "$APP_BUNDLE/Contents/MacOS/NoefLare"

# Replace icon and strip default Electron demo app
cp "$ROOT/assets/NoefLare.icns" "$APP_BUNDLE/Contents/Resources/NoefLare.icns"
rm -f "$APP_BUNDLE/Contents/Resources/electron.icns" "$APP_BUNDLE/Contents/Resources/default_app.asar"

echo "==> [4/6] Copying production payload into Contents/Resources/app/..."
mkdir -p "$APP_PAYLOAD/hearth" "$APP_PAYLOAD/native/mac/bin"
cp "$ROOT/package.json" "$APP_PAYLOAD/package.json"
cp "$ROOT/THIRD_PARTY.txt" "$APP_PAYLOAD/THIRD_PARTY.txt"
cp -R "$ROOT/electron" "$APP_PAYLOAD/electron"
cp -R "$ROOT/dist-web" "$APP_PAYLOAD/dist-web"
cp -R "$ROOT/assets" "$APP_PAYLOAD/assets"
cp "$ROOT/hearth/package.json" "$APP_PAYLOAD/hearth/package.json"
cp -R "$ROOT/hearth/dist" "$APP_PAYLOAD/hearth/dist"
cp -R "$ROOT/hearth/runtime" "$APP_PAYLOAD/hearth/runtime"
cp -R "$ROOT/hearth/skills" "$APP_PAYLOAD/hearth/skills"
cp "$ROOT/native/mac/bin/NoefLareCaptureHelper" "$APP_PAYLOAD/native/mac/bin/NoefLareCaptureHelper"
chmod +x "$APP_PAYLOAD/native/mac/bin/NoefLareCaptureHelper" "$APP_PAYLOAD/hearth/runtime/bin/node"

echo "==> [5/6] Patching Info.plist..."
python3 - "$APP_BUNDLE/Contents/Info.plist" <<'PY'
import plistlib, sys
path = sys.argv[1]
with open(path, 'rb') as f:
    plist = plistlib.load(f)

plist['CFBundleDevelopmentRegion'] = 'zh_CN'
plist['CFBundleDisplayName'] = 'NoefLare'
plist['CFBundleName'] = 'NoefLare'
plist['CFBundleIdentifier'] = 'com.xusulabs.noeflare'
plist['CFBundleIconFile'] = 'NoefLare.icns'
plist['CFBundleExecutable'] = 'NoefLare'
plist['CFBundleShortVersionString'] = '0.9.7'
plist['CFBundleVersion'] = '30'
plist['CFBundlePackageType'] = 'APPL'
plist['LSMinimumSystemVersion'] = '14.0'
plist['LSMultipleInstancesProhibited'] = True
plist['NSHighResolutionCapable'] = True
plist['NSScreenCaptureUsageDescription'] = '仅在你触发语料捕捉时截取一帧画面，在本机识字。'
plist['CFBundleDocumentTypes'] = [{
    'CFBundleTypeRole': 'Viewer',
    'LSHandlerRank': 'Alternate',
    'LSItemContentTypes': ['public.image']
}]

with open(path, 'wb') as f:
    plistlib.dump(plist, f)
print('Patched Info.plist OK')
PY

echo "==> [6/6] Ad-hoc signing NoefLare.app..."
codesign --force --deep --sign - "$APP_BUNDLE"
codesign -v "$APP_BUNDLE"
echo "Built: $APP_BUNDLE"

if [ "$INSTALL" -eq 1 ]; then
  echo "==> Installing to /Applications/NoefLare.app..."
  pkill -f "$ROOT/runtime/electron" 2>/dev/null || true
  pkill -f "$ROOT/hearth/dist/hearth.mjs" 2>/dev/null || true
  pkill -f "/Applications/NoefLare.app/Contents/MacOS/ShijuLocal" 2>/dev/null || true
  pkill -f "/Applications/NoefLare.app/Contents/MacOS/NoefLare" 2>/dev/null || true
  pkill -f "/Applications/NoefLare.app/Contents/Resources/app/hearth/dist/hearth.mjs" 2>/dev/null || true
  pkill -f "/Applications/NoefLare.app/Contents/Resources/Hearth" 2>/dev/null || true
  sleep 0.6

  rm -rf "/Applications/NoefLare.app"
  cp -R "$APP_BUNDLE" "/Applications/NoefLare.app"
  codesign -v "/Applications/NoefLare.app"
  LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  if [ -x "$LSREG" ]; then
    "$LSREG" -f "/Applications/NoefLare.app" || true
  fi
  echo "Installed: /Applications/NoefLare.app"
fi
