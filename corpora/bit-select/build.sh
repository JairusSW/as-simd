#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/bit-select
mkdir -p "$out"
unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_LOOP_CONSTANTS
asc=node_modules/.bin/asc
for hand in 0 1; do
  "$asc" corpora/bit-select/index.ts --config none --enable simd -O3 --use "HAND=$hand" -o "$out/$hand.wasm"
done
for fuse in 0 1; do
  AS_SIMD_TARGET=arm64 AS_SIMD_ARM_BITSELECT=$fuse "$asc" corpora/bit-select/index.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/arm-$fuse.wasm"
  cmp "$out/arm-$fuse.wasm" "$out/$fuse.wasm"
done
for mode in plain hand control auto hand-auto mask-first and-not; do
  set --
  hand=0
  fuse=1
  first=0
  andnot=0
  case $mode in
    hand) hand=1 ;;
    control) fuse=0; set -- --transform ./transform ;;
    and-not) andnot=1; set -- --transform ./transform ;;
    mask-first) first=1; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
    hand-auto) hand=1; set -- --transform ./transform ;;
  esac
  AS_SIMD_MASKED_EXTREMA=$fuse "$asc" corpora/bit-select/extrema.ts --config none --enable simd -O3 --use "HAND=$hand" --use "MASK_FIRST=$first" --use "AND_NOT=$andnot" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
  case $mode in
    plain|auto|hand|control)
      AS_SIMD_MASKED_EXTREMA=$fuse "$asc" corpora/bit-select/median.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/median-$mode.wasm" ;;
  esac
done
cmp "$out/auto.wasm" "$out/hand-auto.wasm"
cmp "$out/auto.wasm" "$out/hand.wasm"
cmp "$out/auto.wasm" "$out/mask-first.wasm"
cmp "$out/auto.wasm" "$out/and-not.wasm"
cmp "$out/control.wasm" "$out/plain.wasm"
node corpora/check.mjs "$out/0.wasm" "$out/1.wasm"
node corpora/check.mjs "$out/plain.wasm" "$out/auto.wasm" "$out/control.wasm" "$out/hand.wasm"
cmp "$out/median-auto.wasm" "$out/median-hand.wasm"
cmp "$out/median-control.wasm" "$out/median-plain.wasm"
node corpora/bit-select/check-median.mjs
