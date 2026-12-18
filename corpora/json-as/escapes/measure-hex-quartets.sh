#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$(node -p 'process.arch')
root=build/hex-quartets
runner=${1:?Wago stream runner}
input="$root/check/hex-utf16.bin"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
out="$root/$arch/results"
mkdir -p "$out"
for order in forward reverse; do
  set -- prior default
  if [ "$order" = reverse ]; then set -- default prior; fi
  for engine in v8 jsc; do
    case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
    "$runtime" corpora/applications/run.mjs "$root/$arch/$engine/$1.wasm" "$root/$arch/$engine/$2.wasm" \
      "$input" 65536 33554432 > "$out/$engine-$order.jsonl"
  done
  "$runner" "$root/$arch/wago" "$input" "$order" "$revision" hex-quartets > "$out/wago-$order.jsonl"
done
for engine in v8 jsc; do
  if [ -f "$root/$arch/json-$engine/prior.wasm" ] && [ -f "$root/$arch/json-$engine/0.wasm" ]; then
    case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
    "$runtime" corpora/json-as/escapes/measure.mjs "$root/$arch/json-$engine" prior 0 > "$out/json-$engine.jsonl"
  fi
done
