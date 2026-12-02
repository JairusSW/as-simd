#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/branch-masks
mkdir -p "$out"
src=corpora/branch-masks/scan.ts
asc=node_modules/.bin/asc
"$asc" "$src" --config none -O3 --enable simd -o "$out/plain.wasm"
"$asc" "$src" --config none -O3 --enable simd --use AS_SIMD_HAND_MASK=1 -o "$out/hand.wasm"
AS_SIMD_SHARED_MASKS=1 AS_SIMD_MASK_SENTINEL=0 AS_SIMD_TARGET=x64 "$asc" "$src" --config none -O3 --enable simd --transform ./transform -o "$out/shared.wasm"
"$asc" corpora/branch-masks/hand-sentinel.ts --config none -O3 --enable simd -o "$out/hand-sentinel.wasm"
for mode in 0 1; do
  AS_SIMD_SHARED_MASKS=$mode AS_SIMD_TARGET=x64 "$asc" "$src" --config none -O3 --enable simd --transform ./transform -o "$out/auto-$mode.wasm" -t "$out/auto-$mode.wat"
done
node corpora/check.mjs "$out"/*.wasm
