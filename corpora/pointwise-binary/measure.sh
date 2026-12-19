#!/bin/sh
set -eu
root=${1:-build/pointwise-binary}
input=${2:?input payload}
wago=${3:?Wago stream runner}
node=${AS_SIMD_NODE:-node}
bun=${AS_SIMD_BUN:-bun}
mkdir -p "$root/results"
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
for order in forward reverse; do
  for engine in v8 jsc; do
    case "$engine" in v8) runtime=$node ;; jsc) runtime=$bun ;; esac
    if [ "$order" = forward ]; then set -- control word; else set -- word control; fi
    "$runtime" corpora/applications/run.mjs "$root/$1.wasm" "$root/$2.wasm" \
      "$input" 1048576 4194304 > "$root/results/$engine-$order.jsonl"
  done
  AS_SIMD_STREAM_SWEEP_BYTES=1048576 "$wago" "$root" "$input" "$order" \
    227dfd64ddb3760ae8547eb69a27da38c6cd8676 pointwise-binary \
    > "$root/results/wago-$order.jsonl"
done
