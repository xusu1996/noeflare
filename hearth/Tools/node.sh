#!/bin/bash
# Locate a Node >= 22.6 runtime (type stripping + node:sqlite) for Hearth.
# Priority: $HEARTH_NODE, bundled runtime, system node, DeepSeek Harness runtime (dev fallback).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
pick() {
  if [[ -n "${HEARTH_NODE:-}" && -x "$HEARTH_NODE" ]]; then echo "$HEARTH_NODE"; return; fi
  if [[ -x "$here/runtime/bin/node" ]]; then echo "$here/runtime/bin/node"; return; fi
  if command -v node >/dev/null 2>&1; then command -v node; return; fi
  local dsh="/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness"
  if [[ -x "$dsh" ]]; then echo "electron:$dsh"; return; fi
  echo "未找到 Node 运行时。请设置 HEARTH_NODE 或运行 Tools/fetch-node.sh。" >&2
  exit 1
}
bin="$(pick)"
if [[ "$bin" == electron:* ]]; then
  export ELECTRON_RUN_AS_NODE=1
  exec "${bin#electron:}" --no-warnings=ExperimentalWarning "$@"
fi
exec "$bin" --no-warnings=ExperimentalWarning "$@"
