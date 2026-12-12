#!/bin/sh
set -eu
arch=$1
engine=$2
input=$3
out=$4
wago=$5
shift 5
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
target="$arch-$engine"
dir="build/row-windows/$target"
case "$engine" in v8) command=node ;; jsc) command=bun ;; wago) : ;; *) exit 2 ;; esac
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    if [ "$engine" = wago ]; then
      AS_SIMD_WINDOW_SUITE=rows AS_SIMD_WINDOW_BYTES="$size" "$wago" "$dir" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 plain hand current rows-roll2 rows-roll4 rows-roll8 rows-pairs4 \
        > "$out/$target-$order-$size.jsonl"
      continue
    fi
    for pair in plain:rows-roll4 hand:rows-roll4 hand:rows-pairs4 current:rows-roll2 current:rows-roll4 current:rows-roll8 current:rows-pairs4; do
      base=${pair%:*}
      candidate=${pair#*:}
      first="$dir/$base.wasm"
      second="$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then first="$dir/$candidate.wasm"; second="$dir/$base.wasm"; fi
      "$command" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 16777216 \
        > "$out/$target-$base-to-$candidate-$order-$size.jsonl"
    done
  done
done
