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
    for mode in native roll4 3 4 overlap zero; do
      set -- "$dir/current.wasm" "$dir/$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      for engine in node bun; do
        "$engine" corpora/applications/run.mjs "$@" "$input" "$size" 67108864 \
          > "$out/$host-window-overlap-$mode-$engine-$order-$size.jsonl"
      done
    done
    if [ -n "$wago" ]; then
      AS_SIMD_WINDOW_BYTES="$size" "$wago" "$dir" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 native current roll4 3 4 overlap zero \
        > "$out/$host-window-native-overlap-wago-$order-$size.jsonl"
    fi
  done
done
