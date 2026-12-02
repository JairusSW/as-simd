#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
mkdir -p "$out"
asc=node_modules/.bin/asc
for group in index validate; do
  src=corpora/applications/index.ts
  if [ "$group" = validate ]; then src=corpora/bounded-lookup/validate.ts; fi
  "$asc" "$src" --config none --enable simd --enable relaxed-simd -O3 -o "$out/$group-relaxed-plain.wasm"
  for mode in 0 1 shift; do
    AS_SIMD_BOUNDED_SWIZZLES="$mode" AS_SIMD_TARGET=x64 "$asc" "$src" --config none --enable simd --enable relaxed-simd -O3 --transform ./transform -o "$out/$group-relaxed-$mode.wasm"
  done
done
"$asc" corpora/handwritten/index.ts --config none --enable simd --enable relaxed-simd -O3 -o "$out/index-relaxed-hand.wasm"
node corpora/check.mjs "$out"/index-relaxed-*.wasm
node corpora/bounded-lookup/check.mjs "$out"/validate-relaxed-*.wasm
