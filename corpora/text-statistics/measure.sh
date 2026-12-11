#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=${4:-}
mkdir -p "$out"
for engine in v8 jsc wago; do
  dir="build/text-statistics/$arch-$engine"
  if [ "$engine" = wago ] && [ -z "$wago" ]; then continue; fi
  for size in 1024 65536 1048576; do
    for order in forward reverse; do
      if [ "$engine" = wago ]; then
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 text-statistics \
          > "$out/$arch-wago-$order-$size.jsonl"
        continue
      fi
      case "$engine" in v8) program=node;; jsc) program=bun;; esac
      for profile in control hand hand-mixed fused mixed batch; do
        set -- "$dir/plain.wasm" "$dir/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$program" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-$engine-$profile-$order-$size.jsonl"
      done
    done
  done
done
