#!/bin/sh
set -eu
arch=$1
input=$2
output=$3
wago=$4
shift 4
mkdir -p "$output"
modes="plain hand control"
wagoProfile=map-fusion
wagoLabel=wago
if [ "${AS_SIMD_MAP_HAND4:-0}" = 1 ]; then
  modes=hand4
  wagoProfile=map-fusion-hand4
  wagoLabel=wago4
fi
for order in forward reverse; do
  for size do
    for runtime in node bun; do
      profile=v8
      if [ "$runtime" = bun ]; then profile=jsc; fi
      dir="build/map-fusion/$arch-$profile"
      for mode in $modes; do
        first="$dir/$mode.wasm"
        second="$dir/auto.wasm"
        if [ "$order" = reverse ]; then first="$dir/auto.wasm"; second="$dir/$mode.wasm"; fi
        "$runtime" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 16777216 \
          > "$output/$arch-map-fusion-$runtime-$mode-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "build/map-fusion/$arch-wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$wagoProfile" \
      > "$output/$arch-map-fusion-$wagoLabel-$order-$size.jsonl"
  done
done
