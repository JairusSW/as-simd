#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
dir="build/word-lane-algebra/$arch"
mkdir -p "$out"
for size do
  for order in forward reverse; do
    for runtime in node bun; do
      for profile in plain hand core compare all; do
        set -- "$dir/control.wasm" "$dir/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
          > "$out/$arch-word-lane-algebra-$profile-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 word-lane-algebra \
      > "$out/$arch-word-lane-algebra-wago-$order-$size.jsonl"
  done
done
