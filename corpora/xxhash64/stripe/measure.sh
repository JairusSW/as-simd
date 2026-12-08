#!/bin/sh
set -eu
arch=$1
payload=$2
results=$3
runner=${4:-}
mkdir -p "$results"
for order in forward reverse; do
  for engine in node bun; do
    target=v8
    if [ "$engine" = bun ]; then target=jsc; fi
    dir="build/xxh-stripe/$arch-$target"
    for length in 256 65536; do
      for variant in plain hand preload unroll2 unroll4 premultiply gp-vector-load; do
        set -- "$dir/bench-control.wasm" "$dir/bench-$variant.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/applications/run.mjs "$@" "$payload" "$length" 16777216 \
          > "$results/$engine-$variant-$length-$order.jsonl"
      done
    done
  done
  if [ -n "$runner" ]; then
    for length in 256 65536 1048576; do
      AS_SIMD_STREAM_SWEEP_BYTES="$length" "$runner" "build/xxh-stripe/$arch-wago" "$payload" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 xxh-stripe > "$results/wago-$length-$order.jsonl"
    done
  fi
done
