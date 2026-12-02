#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
mkdir -p "$out"
asc=node_modules/.bin/asc
src=corpora/generic-memory/records.ts
"$asc" "$src" --config none --exportRuntime --enable simd -O3 -o "$out/generic-native.wasm"
"$asc" corpora/generic-memory/hand.ts --config none --exportRuntime -O3 -o "$out/generic-hand.wasm"
"$asc" corpora/generic-memory/bulk.ts --config none --exportRuntime -O3 -o "$out/generic-bulk.wasm"
for mode in 0 1; do
  AS_SIMD_GENERIC_COPY="$mode" "$asc" "$src" --config none --exportRuntime -O3 --transform ./transform -o "$out/generic-swar-$mode.wasm"
done
node corpora/check.mjs "$out/generic-native.wasm" "$out/generic-hand.wasm" "$out/generic-bulk.wasm" "$out/generic-swar-0.wasm" "$out/generic-swar-1.wasm"
