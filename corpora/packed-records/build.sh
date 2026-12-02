#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
mkdir -p "$out"
npm run build:transform
asc=node_modules/.bin/asc
src=corpora/packed-records/reverse.ts
"$asc" "$src" --config none --exportRuntime --enable simd -O3 -o "$out/records-native.wasm"
AS_SIMD_TARGET=x64 "$asc" "$src" --config none --exportRuntime --enable simd -O3 --transform ./transform -o "$out/records-x64.wasm"
for mode in 0 1; do
  AS_SIMD_PACKED_TRANSFERS="$mode" "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/records-swar-$mode.wasm" -t "$out/records-swar-$mode.wat"
done
"$asc" corpora/packed-records/hand.ts --config none --exportRuntime -O3 -o "$out/records-hand.wasm"
node corpora/packed-records/check.mjs "$out"/records-*.wasm
