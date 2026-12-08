#!/bin/sh
set -eu
dir=$1
input=$2
host=$3
out=$4
wago=${5:-}
mkdir -p "$out"
for order in forward reverse; do
  for size in 65536 1048576; do
    modes="2 roll2 roll4 roll8 reload4 reload8"
    if [ "$host" = hub ]; then modes="0 1 $modes"; fi
    for mode in $modes; do
      set -- "$dir/current.wasm" "$dir/$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      for engine in node bun; do
        "$engine" corpora/applications/run.mjs "$@" "$input" "$size" 67108864 \
          > "$out/$host-window-native-$mode-$engine-$order-$size.jsonl"
      done
    done
  done
  if [ -n "$wago" ]; then
    AS_SIMD_WINDOW_BYTES=65536 "$wago" "$dir" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 native current 0 1 2 \
      > "$out/$host-window-native-wago-$order.jsonl"
    AS_SIMD_WINDOW_BYTES=65536 "$wago" "$dir" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 native current 2 roll2 roll4 roll8 reload4 reload8 \
      > "$out/$host-window-native-auto-wago-$order.jsonl"
  fi
done
