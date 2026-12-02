#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
src=corpora/sparse-classes
asc=node_modules/.bin/asc
mkdir -p "$out"
for mode in hand plain; do
  "$asc" "$src/$mode.ts" --config none --enable simd -O3 -o "$out/sparse-$mode.wasm"
done
for mode in 0 1; do
  AS_SIMD_SPARSE_KEYS="$mode" AS_SIMD_TARGET=x64 "$asc" "$src/plain.ts" --config none --enable simd -O3 --transform ./transform -o "$out/sparse-$mode.wasm"
done
node corpora/check.mjs "$out/sparse-plain.wasm" "$out/sparse-hand.wasm" "$out/sparse-0.wasm" "$out/sparse-1.wasm"
