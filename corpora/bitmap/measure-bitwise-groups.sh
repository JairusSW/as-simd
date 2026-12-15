#!/bin/sh
set -eu
arch=$1
input=$2
output=$3
wago=$4
shift 4
suite=${AS_SIMD_BITWISE_SUITE:-bitwise-groups}
modules=${AS_SIMD_BITWISE_MODULES:-build/$suite}
case "$suite" in
  bitwise-groups) variants="plain hand mixed2 mixed4 mixed8 gp4 gp8";;
  native-bitwise) variants="plain hand loads2 loads4 loads4r loads8 loads8r";;
  bitwise-end-tiles) variants="plain hand endtiles4 endtiles8";;
  bitwise-preset) variants="plain hand auto";;
  packed-nibble-lookup) variants="auto plain-auto hand-auto polyfill-auto";;
  native-nibble-lookup) variants="auto plain-auto hand-auto auto-arithmetic";;
  bitwise-sparse) variants="plain sparse4 sparse8";;
  bitwise-adaptive) variants="plain adaptive";;
  bitwise-resume) variants="plain adaptive resume";;
  neutral-audio) variants="plain resume";;
  neutral-copy) variants="plain vector mixed plain-vector plain-mixed";;
  parity-update) variants="plain hand adaptive resume auto plain-auto hand-auto";;
  parity-alias|neutral-bitmap|neutral-intersection|fixed-point-maps) variants=auto;;
  stable-average) variants="equal rounded";;
  *) exit 2;;
esac
mkdir -p "$output"
for order in forward reverse; do
  for length do
    prefix="$output/$arch-$suite"
    for engine in ${AS_SIMD_BITWISE_ENGINES:-v8 jsc wago}; do
      dir="$modules/$arch/$engine"
      case "$engine" in
        v8) runtime=node ;;
        jsc) runtime=bun ;;
        wago)
          AS_SIMD_STREAM_SWEEP_BYTES="$length" "$wago" "$dir" "$input" "$order" \
            227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$prefix-wago-$order-$length.jsonl"
          continue ;;
        *) exit 2 ;;
      esac
      for variant in $variants; do
        case "$variant" in
          plain-auto|hand-auto|polyfill-auto) base=${variant%-*}; candidate=auto ;;
          auto-arithmetic) base=auto; candidate=arithmetic ;;
          plain-vector|plain-mixed) base=plain; candidate=${variant#plain-} ;;
          *) base=control; candidate=$variant ;;
        esac
        first="$dir/$base.wasm"
        second="$dir/$candidate.wasm"
        if [ "$order" = reverse ]; then
          swap=$first
          first=$second
          second=$swap
        fi
        round_bytes=16777216
        if [ "$suite" = packed-nibble-lookup ] || [ "$suite" = native-nibble-lookup ]; then round_bytes=4194304; fi
        if [ "$suite" = fixed-point-maps ] && [ "${AS_SIMD_FIXED_POINT_SINGLE_PASS:-0}" = 1 ]; then round_bytes=$length; fi
        if [ "$suite" = stable-average ] && [ "${AS_SIMD_STABLE_AVERAGE_SINGLE_PASS:-0}" = 1 ]; then round_bytes=$length; fi
        "$runtime" corpora/applications/run.mjs "$first" "$second" "$input" "$length" "$round_bytes" \
          > "$prefix-$runtime-$variant-$order-$length.jsonl"
      done
    done
  done
done
