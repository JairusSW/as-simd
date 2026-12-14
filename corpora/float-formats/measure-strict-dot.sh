#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats/strict-dot
runner=$1
mkdir -p "$out/results"
for size in 65536 1048576; do
  for order in forward reverse; do
    for runtime in node bun; do
      for schedule in one two four; do
        for baseline in control plain hand; do
          if [ "$order" = forward ]; then set -- "$baseline" "$schedule"; else set -- "$schedule" "$baseline"; fi
          "$runtime" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$out/input.bin" "$size" 4194304 \
            > "$out/results/$baseline-$schedule-$runtime-$order-$size.jsonl"
        done
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out" "$out/input.bin" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 float-formats-strict-dot \
      > "$out/results/wago-$order-$size.jsonl"
  done
done
