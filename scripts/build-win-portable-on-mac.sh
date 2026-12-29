#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ELECTRON_VER="$(tr -d '[:space:]' < "$ROOT/runtime/electron/version" 2>/dev/null || echo '36.9.5')"
APP_VER="$(./hearth/runtime/bin/node -p "JSON.parse(require('fs').readFileSync('package.json','utf8')).version")"
WIN_CACHE="$ROOT/runtime/electron-win32-x64"
WIN_ZIP_NAME="electron-v${ELECTRON_VER}-win32-x64.zip"
WIN_ZIP="$WIN_CACHE/$WIN_ZIP_NAME"
SHA_FILE="$WIN_CACHE/SHASUMS256.txt"
BASE_URL="https://github.com/electron/electron/releases/download/v${ELECTRON_VER}"

STAGE_ROOT="$ROOT/dist-win"
APP_DIR="$STAGE_ROOT/Susie-${APP_VER}-win-x64"
APP_PAYLOAD="$APP_DIR/resources/app"
OUT_DIR="$ROOT/dist-release"
OUT_ZIP="$OUT_DIR/Susie-${APP_VER}-win-x64-portable.zip"
OUT_SHA="${OUT_ZIP}.sha256"

echo "==> [1/5] Building Hearth kernel, Windows icon & web/overlay bundles..."
NOEFLARE_CHANNEL=release ./hearth/runtime/bin/node "$ROOT/hearth/Tools/bundle.mjs"
NOEFLARE_CHANNEL=release ./hearth/runtime/bin/node "$ROOT/scripts/build-win-icons.mjs"
NOEFLARE_CHANNEL=release ./hearth/runtime/bin/node "$ROOT/scripts/build-web.mjs"

echo "==> [2/5] Fetching & verifying Electron v${ELECTRON_VER} win32-x64 runtime..."
mkdir -p "$WIN_CACHE"
if [ ! -f "$SHA_FILE" ]; then
  curl -fL --retry 3 -o "$SHA_FILE" "$BASE_URL/SHASUMS256.txt"
fi
EXPECTED_SHA="$(grep " \*${WIN_ZIP_NAME}\$" "$SHA_FILE" | awk '{print $1}')"
if [ -z "$EXPECTED_SHA" ]; then
  echo "Failed to find SHA-256 entry for $WIN_ZIP_NAME in SHASUMS256.txt" >&2
  exit 1
fi
if [ ! -f "$WIN_ZIP" ] || [ "$(shasum -a 256 "$WIN_ZIP" | awk '{print $1}')" != "$EXPECTED_SHA" ]; then
  rm -f "$WIN_ZIP"
  curl -fL --retry 3 -o "$WIN_ZIP" "$BASE_URL/$WIN_ZIP_NAME"
fi
ACTUAL_SHA="$(shasum -a 256 "$WIN_ZIP" | awk '{print $1}')"
if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
  echo "SHA-256 mismatch for $WIN_ZIP_NAME (expected $EXPECTED_SHA, got $ACTUAL_SHA)" >&2
  exit 1
fi
echo "Verified $WIN_ZIP_NAME ($ACTUAL_SHA)"

echo "==> [3/5] Assembling Windows portable directory..."
rm -rf "$APP_DIR"
mkdir -p "$APP_DIR" "$OUT_DIR"
unzip -q "$WIN_ZIP" -d "$APP_DIR"
mv "$APP_DIR/electron.exe" "$APP_DIR/Susie.exe"
rm -f "$APP_DIR/resources/default_app.asar"

mkdir -p "$APP_PAYLOAD/assets" "$APP_PAYLOAD/hearth" "$APP_PAYLOAD/native"
cp "$ROOT/package.json" "$APP_PAYLOAD/package.json"
cp "$ROOT/THIRD_PARTY.txt" "$APP_PAYLOAD/THIRD_PARTY.txt"
cp -R "$ROOT/electron" "$APP_PAYLOAD/electron"
cp -R "$ROOT/dist-web" "$APP_PAYLOAD/dist-web"
cp "$ROOT/assets/Susie.ico" "$APP_PAYLOAD/assets/Susie.ico"
cp -R "$ROOT/assets/Susie-Icons" "$APP_PAYLOAD/assets/Susie-Icons"
cp -R "$ROOT/assets/NoefLare-Icons" "$APP_PAYLOAD/assets/NoefLare-Icons"
cp "$ROOT/hearth/package.json" "$APP_PAYLOAD/hearth/package.json"
cp -R "$ROOT/hearth/dist" "$APP_PAYLOAD/hearth/dist"
cp -R "$ROOT/hearth/skills" "$APP_PAYLOAD/hearth/skills"
cp -R "$ROOT/native/win" "$APP_PAYLOAD/native/win"

python3 - "$APP_DIR/使用说明.txt" "$APP_VER" <<'PY'
import sys
path, ver = sys.argv[1], sys.argv[2]
text = f"""Susie（苏西）v{ver} Windows x64 便携版 · 使用说明
========================================================

1. 启动方式
   - 请先【完整解压整个压缩包】到任意普通文件夹（不要在压缩包窗口里直接双击运行）。
   - 解压后双击文件夹中的 Susie.exe 即可启动。

2. Windows 安全提示（SmartScreen）
   - 当前版本暂未进行商业代码签名。
   - 若首次打开提示「Windows 已保护你的电脑」，请点击【更多信息】→【仍要运行】。

3. 首次配置模型
   - 打开软件后，点击左下角用户卡 →【设置】→【模型与服务】。
   - 可填入 DeepSeek 或 Google Gemini 官方 API Key（使用 Windows DPAPI 加密保存在本机），或连接本机 Magpie 网关（127.0.0.1:3425）。

4. 屏幕 OCR 语料捕捉与内置浏览器
   - 全局快捷键：Alt+Shift+S 全屏捕捉连摘、Alt+Shift+L 搜索语料。
   - 屏幕捕捉使用 Windows 内置 PowerShell 5.1 WinRT OCR 引擎；若提示缺少中文 OCR 语言包，请在【设置 → 语料捕捉与存储】点击「打开语言设置」添加简体中文语言功能。
   - 也可直接在右侧内置浏览器中划选任意网页文字，零 OCR 误差一键收入语料库。

5. 升级与数据位置
   - 您的文稿、语料、伙伴配置与密钥均保存在系统数据目录（%APPDATA%\\Susie）及您挂载的工作区文件夹中，与程序目录分离。
   - 推荐优先使用官方安装包（Susie-Setup-*.exe）安装，后续新版本可直接在软件内一键静默覆盖升级。

6. 注意事项
   - 请勿删除 resources 文件夹或移动单独的 Susie.exe。
   - 如有问题，请前往 https://github.com/xusu1996/noeflare/issues 反馈。
"""
data = b'\xef\xbb\xbf' + text.replace('\n', '\r\n').encode('utf-8')
with open(path, 'wb') as f:
    f.write(data)
PY

echo "==> [4/5] Compressing $OUT_ZIP (UTF-8 filenames via Python zipfile)..."
rm -f "$OUT_ZIP" "$OUT_SHA"
python3 - "$STAGE_ROOT" "Susie-${APP_VER}-win-x64" "$OUT_ZIP" <<'PY'
import os, sys, zipfile
stage_root, folder, out_zip = sys.argv[1], sys.argv[2], sys.argv[3]
src_dir = os.path.join(stage_root, folder)
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for root, dirs, files in os.walk(src_dir):
        dirs.sort()
        files.sort()
        for name in files:
            full = os.path.join(root, name)
            arc = os.path.relpath(full, stage_root).replace(os.sep, '/')
            zf.write(full, arc)
print(f"Created {out_zip}")
PY
(cd "$OUT_DIR" && shasum -a 256 "$(basename "$OUT_ZIP")" > "$(basename "$OUT_SHA")")

echo "==> [5/5] Verifying zip integrity & required payload files..."
python3 - "$OUT_ZIP" "Susie-${APP_VER}-win-x64" <<'PY'
import sys, zipfile
out_zip, base = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, 'r') as zf:
    bad = zf.testzip()
    if bad:
        raise SystemExit(f"Corrupt entry in zip: {bad}")
    names = set(zf.namelist())
    required = [
        f"{base}/Susie.exe",
        f"{base}/resources/app/package.json",
        f"{base}/resources/app/electron/channel.mjs",
        f"{base}/resources/app/electron/updater.mjs",
        f"{base}/resources/app/dist-web/index.html",
        f"{base}/resources/app/dist-web/capture-overlay.html",
        f"{base}/resources/app/dist-web/creation-covers.webp",
        f"{base}/resources/app/dist-web/characters/01.png",
        f"{base}/resources/app/dist-web/characters/32.png",
        f"{base}/resources/app/dist-web/splash/susie-celestial.mp4",
        f"{base}/resources/app/dist-web/splash/susie-celestial-thumb.jpg",
        f"{base}/resources/app/hearth/dist/hearth.mjs",
        f"{base}/resources/app/native/win/ocr-worker.ps1",
        f"{base}/resources/app/assets/Susie.ico",
        f"{base}/resources/app/assets/Susie-Icons/avatar/avatar-256.png",
        f"{base}/使用说明.txt",
    ]
    missing = [r for r in required if r not in names]
    if missing:
        raise SystemExit(f"Missing in zip: {missing}")
    print(f"Verified {len(names)} UTF-8 entries cleanly.")
PY

cat "$OUT_SHA"
ls -lh "$OUT_ZIP" "$OUT_SHA"
echo "Done! Built Windows x64 portable package: $OUT_ZIP"
