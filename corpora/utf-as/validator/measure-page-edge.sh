#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
input=${1:?directory with Classic JSON fixtures}
runner=${2:?Wago UTF-8 validator runner}
root=build/utf-page-edge
arch=$(node -p 'process.arch')
out="$root/results"
mkdir -p "$out"
export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1
AS_SIMD_UTF8_PAGE_EDGE=1 "$runner" "$root" "$input" check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
  "$arch-wago-bounded" > "$out/$arch-wago-check.log"
for order in forward reverse; do
  for engine in node bun; do
    case "$engine" in node) hint=v8 ;; bun) hint=jsc ;; esac
    "$engine" corpora/utf-as/validator/run.mjs "$root" "$input" "$order" \
      "$arch-$hint-prior" "$arch-$hint-bounded" > "$out/$arch-$engine-$order.jsonl"
  done
  "$runner" "$root" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
    "$arch-wago-prior" "$arch-wago-bounded" > "$out/$arch-wago-$order.jsonl"
done
