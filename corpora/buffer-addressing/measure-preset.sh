#!/bin/sh
set -eu
input=$1
out=$2
wago=$3
shift 3
if [ "$#" -eq 0 ]; then set -- 4096 16384 65520 65536 65552 1048576; fi
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" build/buffer-addressing/preset "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 stream-tile-preset \
      > "$out/arm64-buffer-addressing-preset-wago-$order-$size.jsonl"
  done
done
