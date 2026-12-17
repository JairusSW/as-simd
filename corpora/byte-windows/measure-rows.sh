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
suite=${AS_SIMD_ROWS_SUITE:-rows}
output=build/row-windows
profiles="plain hand current rows-roll2 rows-roll4 rows-roll8 rows-pairs4"
pairs="plain:rows-roll4 hand:rows-roll4 hand:rows-pairs4 current:rows-roll2 current:rows-roll4 current:rows-roll8 current:rows-pairs4"
if [ "$suite" = rows-wide ]; then
  output=build/rectangular-windows
  profiles="plain hand current rows-tree2 rows-tree4 rows-tree-load4"
  pairs="plain:rows-tree4 hand:rows-tree4 current:rows-tree2 current:rows-tree4 current:rows-tree-load4"
  if [ "${AS_SIMD_ROWS_PROFILE:-}" = single ]; then
    profiles="plain hand current rows-tree1"
    pairs="plain:rows-tree1 hand:rows-tree1 current:rows-tree1"
  fi
  if [ "${AS_SIMD_ROWS_PROFILE:-}" = loop ]; then
    profiles="plain hand current rows-tree1 rows-tree1-chain rows-tree1-top rows-tree1-chain-top"
    pairs="plain:rows-tree1 hand:rows-tree1 rows-tree1:rows-tree1-chain rows-tree1:rows-tree1-top rows-tree1:rows-tree1-chain-top"
  fi
  if [ "${AS_SIMD_ROWS_PROFILE:-}" = index ]; then
    profiles="plain hand current rows-tree1-chain rows-tree1-chain-index rows-tree4 rows-tree4-index"
    pairs="plain:rows-tree4-index hand:rows-tree4-index rows-tree1-chain:rows-tree1-chain-index rows-tree4:rows-tree4-index"
  fi
fi
if [ "$suite" = rows-gradient ]; then
  output=build/gradient-windows
  profiles="plain hand current rows-gradient2 rows-gradient4 rows-gradient8"
  pairs="plain:rows-gradient4 hand:rows-gradient4 current:rows-gradient2 current:rows-gradient4 current:rows-gradient8"
  if [ "${AS_SIMD_ROWS_PROFILE:-}" = stream ]; then
    profiles="plain hand current rows-gradient4 rows-gradient-stream4 rows-gradient-stream8"
    pairs="plain:rows-gradient-stream4 hand:rows-gradient-stream4 rows-gradient4:rows-gradient-stream4 rows-gradient4:rows-gradient-stream8"
  fi
fi
if [ "$suite" = rows-gradient-horizontal ]; then
  output=build/horizontal-gradient
  profiles="plain hand current horizontal-gradient2 horizontal-gradient4 horizontal-gradient8"
  pairs="plain:horizontal-gradient4 hand:horizontal-gradient4 current:horizontal-gradient2 current:horizontal-gradient4 current:horizontal-gradient8"
  if [ "${AS_SIMD_ROWS_PROFILE:-}" = loads ]; then
    profiles="plain hand current horizontal-gradient4 horizontal-gradient-load4 horizontal-gradient-load8 horizontal-gradient-preload4"
    pairs="plain:horizontal-gradient-load4 plain:horizontal-gradient-load8 plain:horizontal-gradient-preload4 hand:horizontal-gradient-load4 current:horizontal-gradient-load4 current:horizontal-gradient-load8 current:horizontal-gradient-preload4 horizontal-gradient4:horizontal-gradient-load4"
  fi
fi
if [ "$suite" = rows-gradient-horizontal-wide ]; then
  output=build/wide-gradient
  profiles="plain hand current horizontal-gradient-tree4"
  pairs="plain:horizontal-gradient-tree4 hand:horizontal-gradient-tree4 current:horizontal-gradient-tree4"
fi
if [ "$suite" = rows-gradient-rectangular ]; then
  output=build/rectangular-gradient
  profiles="plain hand current rows-gradient-tree4"
  pairs="plain:rows-gradient-tree4 hand:rows-gradient-tree4 current:rows-gradient-tree4"
fi
dir="${AS_SIMD_ROWS_DIR:-$output}/$target"
if [ "${AS_SIMD_ROWS_PROFILE:-}" = selected ]; then
  profiles="plain hand current default"
  pairs="plain:default hand:default current:default"
fi
case "$engine" in v8) command=node ;; jsc) command=bun ;; wago) : ;; *) exit 2 ;; esac
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    if [ "$engine" = wago ]; then
      AS_SIMD_WINDOW_SUITE="$suite" AS_SIMD_WINDOW_BYTES="$size" "$wago" "$dir" "$input" "$order" \
        227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles \
        > "$out/$target-$order-$size.jsonl"
      continue
    fi
    for pair in $pairs; do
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
