#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

INSTALL=0
BUMP_APP=0
BUMP_HEARTH=0
CHECK_VERSION=0
SIGN=0
BUILD_DMG=0
NOTARIZE=0
CHANNEL="${NOEFLARE_CHANNEL:-test}"
for arg in "$@"; do
  if [ "$arg" = "--install" ]; then
    INSTALL=1
  elif [ "$arg" = "--release" ]; then
    CHANNEL="release"
  elif [ "$arg" = "--test" ]; then
    CHANNEL="test"
  elif [ "$arg" = "--bump" ]; then
    BUMP_APP=1
  elif [ "$arg" = "--bump-hearth" ]; then
    BUMP_HEARTH=1
  elif [ "$arg" = "--bump-all" ]; then
    BUMP_APP=1
    BUMP_HEARTH=1
  elif [ "$arg" = "--check-version" ]; then
    CHECK_VERSION=1
  elif [ "$arg" = "--sign" ]; then
    SIGN=1
  elif [ "$arg" = "--dmg" ]; then
    BUILD_DMG=1
  elif [ "$arg" = "--notarize" ]; then
    SIGN=1
    BUILD_DMG=1
    NOTARIZE=1
  else
    echo "Unknown flag: $arg" >&2
    exit 1
  fi
done

NODE_BIN="$ROOT/hearth/runtime/bin/node"
ELECTRON_SRC="$ROOT/runtime/electron/Electron.app"
OUT_DIR="$ROOT/dist"

# X.Y.NNN (+0.0.001) counter versioning & strict guard:
#   - Valid format: MAJOR.MINOR.NNN (e.g. 1.0.002, 0.6.002; no leading zeros on MAJOR/MINOR; >=3-digit patch)
#   - `--bump`: increments package.json by +0.0.001 (1.0.002 -> 1.0.003)
#   - `--bump-hearth`: increments hearth/package.json by +0.0.001 (0.6.002 -> 0.6.003)
#   - `--bump-all`: increments BOTH package.json and hearth/package.json by +0.0.001
#   - `--check-version`: applies requested bump, validates both versions, prints summary, and exits
VER_OUT="$(python3 - "$ROOT/package.json" "$ROOT/hearth/package.json" "$BUMP_APP" "$BUMP_HEARTH" <<'PY'
import json, re, sys

app_path, hearth_path, bump_app, bump_hearth = sys.argv[1:5]
bump_app = bump_app == '1'
bump_hearth = bump_hearth == '1'

VER_RE = re.compile(r'^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(\d{3,})$')

def load_pkg(path):
    with open(path, 'r', encoding='utf-8') as f:
        return json.load(f)

def save_pkg(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')

def parse_ver(label, ver):
    m = VER_RE.match(str(ver or '').strip())
    if not m:
        sys.stderr.write(
            f"ERROR: {label} version '{ver}' is not valid X.Y.NNN counter format "
            "(expected e.g. 1.0.002, 0.6.002; no leading zeros on MAJOR/MINOR, >=3-digit patch, no -alpha suffix)\n"
        )
        sys.exit(1)
    major, minor, patch = m.groups()
    return int(major), int(minor), int(patch)

def bump_next(v):
    major, minor, patch = v
    return f"{major}.{minor}.{patch + 1:03d}"

app_pkg = load_pkg(app_path)
hearth_pkg = load_pkg(hearth_path)
app_ver = str(app_pkg.get('version', '')).strip()
hearth_ver = str(hearth_pkg.get('version', '')).strip()

app_parsed = parse_ver('package.json', app_ver)
hearth_parsed = parse_ver('hearth/package.json', hearth_ver)

changed_app = False
changed_hearth = False

if bump_app:
    app_ver = bump_next(app_parsed)
    app_parsed = parse_ver('package.json', app_ver)
    app_pkg['version'] = app_ver
    changed_app = True

if bump_hearth:
    hearth_ver = bump_next(hearth_parsed)
    hearth_parsed = parse_ver('hearth/package.json', hearth_ver)
    hearth_pkg['version'] = hearth_ver
    changed_hearth = True

if changed_app:
    save_pkg(app_path, app_pkg)
if changed_hearth:
    save_pkg(hearth_path, hearth_pkg)

print(f"{app_ver}|{hearth_ver}")
PY
)"
VERSION="${VER_OUT%%|*}"
HEARTH_VER="${VER_OUT##*|}"
SHORT_VER="$VERSION"

if [ "$CHECK_VERSION" -eq 1 ]; then
  echo "VERSION_OK channel=$CHANNEL app=$VERSION hearth=$HEARTH_VER"
  exit 0
fi

if [ "$CHANNEL" = "release" ]; then
  DISPLAY_NAME="NoefLare"
  EXEC_NAME="NoefLare"
  BUNDLE_ID="com.xusulabs.noeflare"
else
  DISPLAY_NAME="noeflaretest ${SHORT_VER}"
  EXEC_NAME="noeflaretest"
  BUNDLE_ID="com.xusulabs.noeflaretest"
fi

APP_BUNDLE="$OUT_DIR/${DISPLAY_NAME}.app"
APP_PAYLOAD="$APP_BUNDLE/Contents/Resources/app"

echo "==> Building channel=$CHANNEL name=\"$DISPLAY_NAME\" id=$BUNDLE_ID version=$VERSION ($SHORT_VER) hearth=$HEARTH_VER"
echo "==> [1/6] Building Hearth kernel and web bundle..."
NOEFLARE_CHANNEL="$CHANNEL" "$NODE_BIN" "$ROOT/hearth/Tools/bundle.mjs"
NOEFLARE_CHANNEL="$CHANNEL" "$NODE_BIN" "$ROOT/scripts/build-web.mjs"

echo "==> [2/6] Checking native macOS Fuel Capture helper..."
if [ ! -x "$ROOT/native/mac/bin/NoefLareCaptureHelper" ]; then
  echo "Helper missing; building..."
  "$ROOT/scripts/build-mac-helper.sh"
fi

echo "==> [3/6] Creating app bundle skeleton..."
rm -rf "$APP_BUNDLE"
mkdir -p "$OUT_DIR"
cp -R "$ELECTRON_SRC" "$APP_BUNDLE"

# Rename main executable
mv "$APP_BUNDLE/Contents/MacOS/Electron" "$APP_BUNDLE/Contents/MacOS/$EXEC_NAME"
chmod +x "$APP_BUNDLE/Contents/MacOS/$EXEC_NAME"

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
python3 - "$APP_BUNDLE/Contents/Info.plist" "$DISPLAY_NAME" "$EXEC_NAME" "$BUNDLE_ID" "$SHORT_VER" <<'PY'
import plistlib, sys
path, display_name, exec_name, bundle_id, short_ver = sys.argv[1:6]
with open(path, 'rb') as f:
    plist = plistlib.load(f)

plist['CFBundleDevelopmentRegion'] = 'zh_CN'
plist['CFBundleDisplayName'] = display_name
plist['CFBundleName'] = display_name
plist['CFBundleIdentifier'] = bundle_id
plist['CFBundleIconFile'] = 'NoefLare.icns'
plist['CFBundleExecutable'] = exec_name
plist['CFBundleShortVersionString'] = short_ver
plist['CFBundleVersion'] = short_ver
plist['CFBundlePackageType'] = 'APPL'
plist['LSMinimumSystemVersion'] = '14.0'
plist['LSMultipleInstancesProhibited'] = True
plist['NSHighResolutionCapable'] = True
plist['NSAppTransportSecurity'] = {'NSAllowsLocalNetworking': True}
plist['NSScreenCaptureUsageDescription'] = '仅在你触发语料捕捉时截取一帧画面，在本机识字。'
plist['CFBundleDocumentTypes'] = [{
    'CFBundleTypeRole': 'Viewer',
    'LSHandlerRank': 'Alternate',
    'LSItemContentTypes': ['public.image']
}]

with open(path, 'wb') as f:
    plistlib.dump(plist, f)
print(f'Patched Info.plist OK ({display_name} / {bundle_id})')
PY

if [ "$SIGN" -eq 1 ]; then
  SIGN_IDENTITY="${NOEFLARE_SIGN_IDENTITY:-}"
  if [ -z "$SIGN_IDENTITY" ]; then
    SIGN_IDENTITY="$(security find-identity -v -p codesigning | sed -n 's/.*"Developer ID Application: \([^"]*\)".*/Developer ID Application: \1/p' | head -n 1)"
  fi
  if [ -z "$SIGN_IDENTITY" ]; then
    echo "ERROR: No 'Developer ID Application' certificate found in keychain." >&2
    echo "Please create one in Xcode -> Settings -> Accounts -> Manage Certificates -> '+' -> Developer ID Application," >&2
    echo "or set NOEFLARE_SIGN_IDENTITY explicitly." >&2
    exit 1
  fi

  ENT_MAIN="$ROOT/build/entitlements.mac.plist"
  ENT_HELPER="$ROOT/build/entitlements.mac.helper.plist"
  echo "==> [6/6] Developer ID signing (Hardened Runtime, inside-out): $SIGN_IDENTITY"

  sign_bin() {
    local target="$1"
    local ent="${2:-}"
    if [ ! -e "$target" ]; then
      return 0
    fi
    if [ -n "$ent" ]; then
      codesign --force --options runtime --timestamp --entitlements "$ent" --sign "$SIGN_IDENTITY" "$target"
    else
      codesign --force --options runtime --timestamp --sign "$SIGN_IDENTITY" "$target"
    fi
  }

  # 1. Embedded Node runtime & native capture helper
  sign_bin "$APP_PAYLOAD/hearth/runtime/bin/node" "$ENT_MAIN"
  sign_bin "$APP_PAYLOAD/native/mac/bin/NoefLareCaptureHelper" "$ENT_HELPER"

  # 2. Inner dylibs & helpers inside Electron / Squirrel frameworks
  FW_DIR="$APP_BUNDLE/Contents/Frameworks"
  for lib in "$FW_DIR/Electron Framework.framework/Versions/A/Libraries/"*.dylib; do
    [ -e "$lib" ] && sign_bin "$lib"
  done
  for helper_bin in "$FW_DIR/Electron Framework.framework/Versions/A/Helpers/"*; do
    [ -f "$helper_bin" ] && [ -x "$helper_bin" ] && sign_bin "$helper_bin"
  done
  sign_bin "$FW_DIR/Squirrel.framework/Versions/A/Resources/ShipIt"

  # 3. Frameworks
  for fw in \
    "$FW_DIR/Electron Framework.framework" \
    "$FW_DIR/Mantle.framework" \
    "$FW_DIR/ReactiveObjC.framework" \
    "$FW_DIR/Squirrel.framework"; do
    [ -d "$fw" ] && sign_bin "$fw"
  done

  # 4. Electron Helper apps
  for helper_app in "$FW_DIR/Electron Helper"*.app; do
    [ -d "$helper_app" ] && sign_bin "$helper_app" "$ENT_MAIN"
  done

  # 5. Main app bundle
  sign_bin "$APP_BUNDLE" "$ENT_MAIN"
  codesign --verify --deep --strict --verbose=2 "$APP_BUNDLE"
else
  echo "==> [6/6] Ad-hoc signing ${DISPLAY_NAME}.app..."
  codesign --force --deep --sign - "$APP_BUNDLE"
  codesign --verify --deep --strict "$APP_BUNDLE"
fi
echo "Built: $APP_BUNDLE"

if [ "$BUILD_DMG" -eq 1 ]; then
  ARCH="$(uname -m)"
  DMG_PATH="$OUT_DIR/${DISPLAY_NAME}-${VERSION}-mac-${ARCH}.dmg"
  STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/noeflare-dmg.XXXXXX")"
  trap 'rm -rf "$STAGE_DIR"' EXIT
  echo "==> Packaging DMG: $DMG_PATH"
  ditto "$APP_BUNDLE" "$STAGE_DIR/${DISPLAY_NAME}.app"
  ln -s /Applications "$STAGE_DIR/Applications"
  rm -f "$DMG_PATH"
  hdiutil create -volname "$DISPLAY_NAME" -srcfolder "$STAGE_DIR" -ov -format UDZO "$DMG_PATH"
  rm -rf "$STAGE_DIR"
  trap - EXIT
  if [ "$SIGN" -eq 1 ]; then
    codesign --force --timestamp --sign "$SIGN_IDENTITY" "$DMG_PATH"
    codesign --verify --verbose=2 "$DMG_PATH"
  fi
  echo "DMG: $DMG_PATH"
fi

if [ "$NOTARIZE" -eq 1 ]; then
  NOTARY_PROFILE="${NOEFLARE_NOTARY_PROFILE:-noeflare-notary}"
  echo "==> Submitting DMG for Apple Notarization (profile: $NOTARY_PROFILE)..."
  if ! xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" >/dev/null 2>&1; then
    echo "ERROR: notarytool keychain profile '$NOTARY_PROFILE' not found or invalid." >&2
    echo "Run this once to store your App-Specific Password in keychain:" >&2
    echo "  xcrun notarytool store-credentials \"$NOTARY_PROFILE\" --apple-id \"<YOUR_APPLE_ID>\" --team-id \"L929Z34RN9\" --password \"<APP_SPECIFIC_PASSWORD>\"" >&2
    exit 1
  fi
  xcrun notarytool submit "$DMG_PATH" --keychain-profile "$NOTARY_PROFILE" --wait
  echo "==> Stapling notarization ticket..."
  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
  xcrun stapler staple "$APP_BUNDLE" || true
  spctl --assess --type execute --verbose=2 "$APP_BUNDLE" || true
  ZIP_PATH="$OUT_DIR/${DISPLAY_NAME}-${VERSION}-mac-${ARCH}.zip"
  echo "==> Packaging Squirrel.Mac auto-update ZIP: $ZIP_PATH"
  rm -f "$ZIP_PATH" "${ZIP_PATH}.sha256" "${DMG_PATH}.sha256"
  ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "$ZIP_PATH"
  (cd "$OUT_DIR" && shasum -a 256 "$(basename "$DMG_PATH")" > "$(basename "$DMG_PATH").sha256")
  (cd "$OUT_DIR" && shasum -a 256 "$(basename "$ZIP_PATH")" > "$(basename "$ZIP_PATH").sha256")
  echo "Notarized & stapled: $DMG_PATH"
  echo "Auto-update ZIP: $ZIP_PATH"
fi

if [ "$INSTALL" -eq 1 ]; then
  TARGET_APP="/Applications/${DISPLAY_NAME}.app"
  echo "==> Installing to ${TARGET_APP}..."
  if [ "$CHANNEL" = "release" ]; then
    pkill -f "/Applications/NoefLare.app/Contents/MacOS/NoefLare" 2>/dev/null || true
    pkill -f "/Applications/NoefLare.app/Contents/Resources/app/hearth/dist/hearth.mjs" 2>/dev/null || true
  else
    pkill -f "$ROOT/runtime/electron" 2>/dev/null || true
    pkill -f "$ROOT/hearth/dist/hearth.mjs" 2>/dev/null || true
    pkill -f "${TARGET_APP}/Contents/MacOS/noeflaretest" 2>/dev/null || true
    pkill -f "${TARGET_APP}/Contents/Resources/app/hearth/dist/hearth.mjs" 2>/dev/null || true
  fi
  sleep 0.6

  rm -rf "$TARGET_APP"
  cp -R "$APP_BUNDLE" "$TARGET_APP"
  codesign -v "$TARGET_APP"
  LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  if [ -x "$LSREG" ]; then
    "$LSREG" -f "$TARGET_APP" || true
  fi
  echo "Installed: ${TARGET_APP}"
fi
