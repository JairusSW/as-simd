#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
runner=$1
fixture=${2:-strict-dot}
out="build/float-formats/$fixture"
schedules="one two four"
if [ "$fixture" = native-strict-dot ]; then schedules="ordered4 staged2 staged4 staged8"; fi
mkdir -p "$out/results"
for size in 65536 1048576; do
  for order in forward reverse; do
    for runtime in node bun; do
      for schedule in $schedules; do
        for baseline in control plain hand; do
          if [ "$order" = forward ]; then set -- "$baseline" "$schedule"; else set -- "$schedule" "$baseline"; fi
          "$runtime" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$out/input.bin" "$size" 4194304 \
            > "$out/results/$baseline-$schedule-$runtime-$order-$size.jsonl"
        done
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out" "$out/input.bin" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "float-formats-$fixture" \
      > "$out/results/wago-$order-$size.jsonl"
  done
done
