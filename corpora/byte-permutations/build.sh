#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/byte-permutations
mkdir -p "$out"
npm run build:transform
for mode in plain hand hand-shuffle auto compact shuffle control; do
  set --
  hand=0
  permutation=1
  unroll=1
  hoist=1
  case "$mode" in
    hand) hand=1 ;;
    hand-shuffle) hand=2 ;;
    compact) permutation=shuffle; unroll=0; hoist=0; set -- --transform ./transform ;;
    shuffle) permutation=shuffle; set -- --transform ./transform ;;
    control) permutation=0; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
  esac
  AS_SIMD_PERMUTATIONS="$permutation" AS_SIMD_UNROLL="$unroll" AS_SIMD_LOOP_CONSTANTS="$hoist" node_modules/.bin/asc corpora/byte-permutations/index.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
(
  unset AS_SIMD_PERMUTATIONS AS_SIMD_UNROLL AS_SIMD_LOOP_CONSTANTS AS_SIMD_TARGET AS_SIMD_ENGINE
  for hand in 0 1; do
    node_modules/.bin/asc corpora/byte-permutations/index.ts --config none --enable simd -O3 --use "HAND=$hand" --transform ./transform -o "$out/direct-$hand.wasm"
    cmp "$out/auto.wasm" "$out/direct-$hand.wasm"
  done
)
node corpora/byte-permutations/check.mjs
