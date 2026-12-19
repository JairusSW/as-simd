#!/bin/sh
set -eu
dir=${1:?module directory}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
export AS_SIMD_COHORT_ALTERNATIVES=width2,width8,width16
export AS_SIMD_COHORT_ROUND_BYTES=33554432
export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
mkdir -p "$dir/results"
for size in ${AS_SIMD_WIDTH_SIZES:-65536 1048576}; do
  export AS_SIMD_STREAM_SWEEP_BYTES=$size
  for order in forward reverse; do
    "$dir/wago" "$dir" "$dir/input.bin" "$order" "$revision" current-cohort \
      > "$dir/results/$order-$size.jsonl"
  done
done
