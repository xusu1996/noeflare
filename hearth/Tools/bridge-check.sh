#!/bin/bash
# Compile HearthBridge.swift with a small driver and run it against dist/ + runtime/.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x runtime/bin/node ]] || { echo "请先运行 Tools/fetch-node.sh" >&2; exit 1; }
[[ -f dist/hearth.mjs ]] || ./Tools/node.sh Tools/bundle.mjs
work="$(mktemp -d "${TMPDIR:-/tmp}/hearth-bridge-check-XXXXXX")"
trap 'rm -rf "$work"' EXIT
cp host/HearthBridge.swift "$work/HearthBridge.swift"
cp host/BridgeCheck.swift "$work/main.swift"
swiftc -D BRIDGE_TEST -swift-version 5 -target "$(uname -m)-apple-macosx14.0" -module-cache-path "${SHIJU_SWIFT_CACHE:-${TMPDIR:-/tmp}/shiju-module-cache}" "$work/HearthBridge.swift" "$work/main.swift" -o "$work/bridge-check"
"$work/bridge-check" "$PWD"
