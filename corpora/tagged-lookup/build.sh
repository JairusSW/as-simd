#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/tagged-lookup
mkdir -p "$out"
asc=node_modules/.bin/asc
src=corpora/tagged-lookup/index.ts
set -- --config none --enable simd --enable relaxed-simd -O3
"$asc" "$src" "$@" -o "$out/plain.wasm"
"$asc" "$src" "$@" --use AS_SIMD_HAND_LOOKUP=1 -o "$out/hand.wasm"
for mode in 0 1; do
  AS_SIMD_TARGET=x64 AS_SIMD_SIGNED_SWIZZLES=$mode "$asc" "$src" "$@" --transform ./transform -o "$out/auto-$mode.wasm" -t "$out/auto-$mode.wat"
done
node corpora/check.mjs "$out"/*.wasm
