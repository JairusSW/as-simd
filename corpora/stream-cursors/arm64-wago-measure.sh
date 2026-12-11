#!/bin/sh
set -eu
suite=streams
case "$1" in
  --unary) suite=unary; shift;;
  --swizzle) suite=swizzle; shift;;
  --memory) suite=memory; shift;;
  --chacha) suite=chacha; shift;;
esac
input=$1
results=$2
wago=$3
shift 3
mkdir -p "$results"
for order in forward reverse; do
  for size do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "build/window-native/cohort/wago-arm64-$suite" \
      "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "arm64-$suite" \
      > "$results/arm64-window-$suite-wago-$order-$size.jsonl"
  done
done
