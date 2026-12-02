#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
src=corpora/flag-counts
out=build/corpora/flag-counts
mkdir -p "$out"
asc=node_modules/.bin/asc
"$asc" "$src/simd.ts" --config none --enable simd -O3 -o "$out/simd.wasm"
"$asc" "$src/count.ts" --config none -O3 -o "$out/plain.wasm"
"$asc" "$src/count.ts" --config none -O3 --use HAND_FLAGS=1 -o "$out/hand.wasm"
"$asc" "$src/count.ts" --config none -O3 --transform ./transform -o "$out/auto.wasm"
node corpora/flag-counts/check.mjs
