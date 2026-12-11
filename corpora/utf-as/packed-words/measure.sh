#!/bin/sh
set -eu
arch=$1
input=$2
runner=${3:-}
out=build/utf-fallback
mkdir -p "$out/complete"
export AS_SIMD_UTF8_ROUND_BYTES=1048576 AS_SIMD_UTF8_MANAGED_INPUT=1
for order in forward reverse; do
  for engine in node bun; do
    "$engine" corpora/utf-as/validator/run.mjs "$out" "$input" "$order" \
      "$arch-plain" "$arch-library" "$arch-direct" "$arch-words" "$arch-grouped" "$arch-sparse" "$arch-wide" \
      >"$out/complete/$arch-$engine-$order.jsonl"
  done
  if [ -n "$runner" ]; then
    "$runner" "$out" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      "$arch-plain" "$arch-library" "$arch-direct" "$arch-words" "$arch-grouped" "$arch-sparse" "$arch-wide" \
      >"$out/complete/$arch-wago-$order.jsonl"
  fi
done
