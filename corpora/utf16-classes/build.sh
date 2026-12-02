#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
src=corpora/utf16-classes
mkdir -p "$out"
asc=node_modules/.bin/asc
"$asc" "$src/plain.ts" --config none --enable simd -O3 -o "$out/classes-native.wasm"
"$asc" "$src/hand.ts" --config none --enable simd -O3 -o "$out/classes-hand.wasm"
AS_SIMD_PACK_PREDICATES=0 AS_SIMD_TARGET=x64 "$asc" "$src/plain.ts" --config none --enable simd -O3 --transform ./transform -o "$out/classes-isolated.wasm"
AS_SIMD_TARGET=x64 "$asc" "$src/plain.ts" --config none --enable simd -O3 --transform ./transform -o "$out/classes-x64.wasm"
node "$src/check.mjs" "$out"/classes-*.wasm
