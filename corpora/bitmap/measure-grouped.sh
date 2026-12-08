#!/bin/sh
set -eu
dir=$1
input=$2
out=$3
wago=$4
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for order in forward reverse; do
  for size in 65536 1048576; do
    for engine in node bun; do
      for base in control plain; do
        control="$dir/$engine/$base.wasm"
        if [ "$base" = plain ]; then control="$dir/wago/plain.wasm"; fi
        auto="$dir/$engine/auto.wasm"
        if [ "$order" = reverse ]; then set -- "$auto" "$control"
        else set -- "$control" "$auto"; fi
        "$engine" corpora/applications/run.mjs "$@" "$input" "$size" \
          > "$out/hub-bitmap-grouped-$engine-$base-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" "$revision" native-windows \
      > "$out/hub-bitmap-grouped-wago-$order-$size.jsonl"
  done
done
