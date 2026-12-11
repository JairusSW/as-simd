#!/bin/sh
set -eu
arch=$1
input=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then set -- 1024 65536 1048576; fi
dir=build/affine-counts-preset/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for size in "$@"; do
  for order in forward reverse; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" \
      "$revision" affine-counts-preset > "$out/$arch-affine-counts-preset-wago-$order-$size.jsonl"
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      hand="$dir/$engine/handwide.wasm"
      selected="$dir/$engine/selected.wasm"
      if [ "$order" = forward ]; then set -- "$hand" "$selected"
      else set -- "$selected" "$hand"; fi
      "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" \
        > "$out/$arch-affine-counts-preset-selected-$runtime-$order-$size.jsonl"
    done
  done
done
