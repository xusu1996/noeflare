#!/bin/bash
# Download the official Node.js LTS runtime for the sidecar (darwin, current arch),
# verify it against nodejs.org SHASUMS256, and install only bin/node into ./runtime.
set -euo pipefail
cd "$(dirname "$0")/.."
major="${1:-24}"
arch="$(uname -m)"; [[ "$arch" == "x86_64" ]] && arch="x64"
index="$(curl -fsSL https://nodejs.org/dist/index.json)"
version="$(printf '%s' "$index" | /usr/bin/python3 -c "import json,sys;d=json.load(sys.stdin);print(next(r['version'] for r in d if r['version'].startswith('v$major.') and r['lts']))")"
name="node-$version-darwin-$arch"
work="$(mktemp -d "${TMPDIR:-/tmp}/hearth-node-XXXXXX")"
trap 'rm -rf "$work"' EXIT
curl -fsSL "https://nodejs.org/dist/$version/SHASUMS256.txt" -o "$work/SHASUMS256.txt"
curl -fsSL "https://nodejs.org/dist/$version/$name.tar.gz" -o "$work/$name.tar.gz"
expected="$(grep " $name.tar.gz\$" "$work/SHASUMS256.txt" | awk '{print $1}')"
actual="$(shasum -a 256 "$work/$name.tar.gz" | awk '{print $1}')"
[[ -n "$expected" && "$expected" == "$actual" ]] || { echo "校验失败：$name.tar.gz" >&2; exit 1; }
tar -xzf "$work/$name.tar.gz" -C "$work" "$name/bin/node" "$name/LICENSE"
rm -rf runtime && mkdir -p runtime/bin
mv "$work/$name/bin/node" runtime/bin/node
mv "$work/$name/LICENSE" runtime/LICENSE
echo "$version" > runtime/VERSION
echo "已安装 Node $version ($arch) → runtime/bin/node（sha256 已核对）"
