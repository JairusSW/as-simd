#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/xxhash64
mkdir -p "$out"
unset AS_SIMD_LOOP_CONSTANTS AS_SIMD_ENGINE AS_SIMD_MANAGED_FIELDS AS_SIMD_MASKED_EXTREMA
unset AS_SIMD_PACK_PREFIX AS_SIMD_PERMUTATIONS AS_SIMD_LANE_CLAMP AS_SIMD_LANE_MAGNITUDE AS_SIMD_FLAG_COUNTS
for mode in simd mixed gp control auto; do
  pairs=0
  rule=1
  set --
  case $mode in
    mixed) pairs=1 ;;
    gp) pairs=2 ;;
    control) rule=0; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
  esac
  for entry in hash bench; do
    AS_SIMD_WORD_RECURRENCES=$rule AS_SIMD_TARGET=x64 node_modules/.bin/asc "corpora/xxhash64/$entry.ts" --enable simd --config none -O3 --use "GP_PAIRS=$pairs" "$@" -o "$out/$entry-$mode.wasm"
  done
done
unset AS_SIMD_WORD_RECURRENCES AS_SIMD_TARGET
for entry in hash bench; do
  compile() {
    node_modules/.bin/asc "corpora/xxhash64/$entry.ts" --enable simd --config none -O3 --use GP_PAIRS=0 --transform ./transform -o "$out/$entry-$1.wasm"
  }
  compile portable-enabled
  (export AS_SIMD_WORD_RECURRENCES=0; compile portable-disabled)
  (export AS_SIMD_TARGET=arm64; compile arm64)
  cmp "$out/$entry-portable-enabled.wasm" "$out/$entry-arm64.wasm"
  cmp "$out/$entry-portable-enabled.wasm" "$out/$entry-auto.wasm"
done
node corpora/xxhash64/check.mjs "$out/hash-simd.wasm" "$out/hash-mixed.wasm" "$out/hash-gp.wasm" "$out/hash-control.wasm" "$out/hash-auto.wasm" "$out/hash-portable-enabled.wasm" "$out/hash-portable-disabled.wasm" "$out/hash-arm64.wasm"
