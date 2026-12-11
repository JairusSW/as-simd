#!/bin/sh
set -eu

arch=$1
input=$2
out=$3
runner=${4:-}
mkdir -p "$out"
for target in "$arch-v8" "$arch-jsc" "$arch-wago"; do
  engine=${target#*-}
  dir=build/window-pairs/$target
  if [ "$engine" = wago ] && [ -z "$runner" ]; then continue; fi
  for length in 1024 65536 1048576; do
    profiles="plain roll4 pairs4 pairs8 pairs-overlap hand5 hand6 hand7"
    for order in forward reverse; do
      if [ "$engine" = wago ]; then
        AS_SIMD_WINDOW_BYTES="$length" "$runner" "$dir" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 current $profiles \
          > "$out/$target-$order-$length.jsonl"
        continue
      fi
      case "$engine" in v8) program=node;; jsc) program=bun;; esac
      for profile in $profiles; do
        set -- "$dir/current.wasm" "$dir/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$program" corpora/applications/run.mjs "$@" "$input" "$length" 16777216 \
          > "$out/$target-$profile-$order-$length.jsonl"
      done
    done
  done
done
