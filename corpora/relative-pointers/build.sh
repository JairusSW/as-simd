#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
npm run build:transform
out=build/corpora/relative-pointers
mkdir -p "$out"
src=corpora/relative-pointers/index.ts
asc=node_modules/.bin/asc
"$asc" "$src" --config none --enable simd -O3 -o "$out/plain.wasm"
for layout in separate relative; do
  relative=0
  [ "$layout" != relative ] || relative=1
  for factor in 2 4 8; do
    AS_SIMD_TARGET=x64 AS_SIMD_RELATIVE_POINTERS="$relative" AS_SIMD_UNROLL_FACTOR="$factor" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/$layout-$factor.wasm"
  done
done
node corpora/check.mjs "$out"/*.wasm
