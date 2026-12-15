#!/bin/sh
set -eu
out=${1:?compiled module directory}
wago=${2:?Wago runner}
revision=${3:?Wago revision}
words=${4:-}
inputs=${AS_SIMD_STRUCTURAL_INPUTS:-"$out/inputs"}
results="$out/results"
mkdir -p "$results"
for order in forward reverse; do
  for engine in v8 jsc; do
    case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
    for size in 65536 1048576; do
      for baseline in plain "$engine-0" hand; do
        set -- "$out/$baseline.wasm" "$out/$engine-1.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$inputs/utf16-$size.bin" "$size" 33554432 \
          > "$results/$engine-$size-$baseline-$order.jsonl"
      done
      if [ -n "$words" ]; then
        for baseline in plain control; do
          set -- "$words/$baseline.wasm" "$words/count.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$runtime" corpora/applications/run.mjs "$@" "$inputs/utf16-$size.bin" "$size" 33554432 \
            > "$results/words-$engine-$size-$baseline-$order.jsonl"
        done
      fi
    done
  done
  "$wago" "$out" "$inputs" "$order" "$revision" plain wago-0 hand wago-1 \
    > "$results/wago-$order.jsonl"
  if [ -n "$words" ]; then
    "$wago" "$words" "$inputs" "$order" "$revision" plain control count mask \
      > "$results/words-wago-$order.jsonl"
  fi
done
