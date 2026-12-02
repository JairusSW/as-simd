#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
mkdir -p "$out"
npm run build:transform
src=corpora/packed-records/chained.ts
asc=node_modules/.bin/asc
"$asc" "$src" --config none --enable simd --exportRuntime -O3 -o "$out/chains-native.wasm"
"$asc" corpora/packed-records/chained-hand.ts --config none --enable simd --exportRuntime -O3 -o "$out/chains-hand.wasm"
for mode in 0 1; do
  AS_SIMD_PACKED_METHODS="$mode" "$asc" "$src" --config none --transform ./transform --exportRuntime -O3 -o "$out/chains-swar-$mode.wasm"
done
node corpora/check.mjs "$out"/chains-*.wasm
