#!/bin/sh
set -eu
arch=$1
input=$2
output=$3
wago=$4
shift 4
mkdir -p "$output"
suite=${AS_SIMD_MAP_SUITE:-fusion}
case "$suite" in channel-chain|word-channel-chain) export AS_SIMD_BUFFER_PHASE="${AS_SIMD_BUFFER_PHASE:-0}";; esac
case "$suite" in fusion|masked|masked-locals|masked-fused-loads|masked-exact-inputs|masked-exact-loads|masked-word-exact-inputs|chain|channel-chain|word-channel-chain|word-chain|word-uniform|clamp|reduction|reduction4|statistics|statistics-packed|statistics-batch|statistics-sum|statistics-split|statistics-loads|statistics-mixed-counts);; *) exit 2;; esac
modules=${AS_SIMD_MAP_BUILD_DIR:-build/map-$suite}
modes="plain hand control"
if [ "$suite" = chain ]; then modes="$modes prior"; fi
if [ "$suite" = clamp ]; then modes="plain control"; fi
wagoProfile="map-$suite"
wagoLabel=wago
if [ "$suite" = word-channel-chain ]; then wagoProfile=map-channel-chain; fi
case "$suite" in statistics-batch|statistics-sum|statistics-split|statistics-loads|statistics-mixed-counts) wagoProfile=map-statistics-packed ;; esac
case "$suite" in masked-locals|masked-fused-loads|masked-exact-inputs|masked-exact-loads|masked-word-exact-inputs) wagoProfile=map-masked ;; esac
case "$suite" in
  masked-exact-inputs|masked-exact-loads|masked-word-exact-inputs)
    case "${AS_SIMD_MAP_ALIAS_PLACEMENT:-first-input}" in
      first-input) export AS_SIMD_OUTPUT_ALIAS=first-input ;;
      disjoint) unset AS_SIMD_OUTPUT_ALIAS ;;
      *) exit 2 ;;
    esac
    ;;
esac
if [ "$suite" = word-chain ]; then
  modes="plain hand control prior"
  wagoProfile=map-chain
fi
if [ "$suite" = word-uniform ]; then modes="control extrema saturation"; fi
if [ "${AS_SIMD_MAP_HAND4:-0}" = 1 ]; then
  modes=hand4
  wagoProfile="map-$suite-hand4"
  wagoLabel=wago4
fi
for order in forward reverse; do
  for size do
    for runtime in node bun; do
      profile=v8
      if [ "$runtime" = bun ]; then profile=jsc; fi
      dir="$modules/$arch-$profile"
      for mode in $modes; do
        first="$dir/$mode.wasm"
        second="$dir/auto.wasm"
        if [ "$order" = reverse ]; then first="$dir/auto.wasm"; second="$dir/$mode.wasm"; fi
        "$runtime" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 16777216 \
          > "$output/$arch-map-$suite-$runtime-$mode-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$modules/$arch-wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$wagoProfile" \
      > "$output/$arch-map-$suite-$wagoLabel-$order-$size.jsonl"
  done
done
