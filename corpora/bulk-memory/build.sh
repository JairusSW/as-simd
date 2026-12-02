#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
npm run build:transform
out=build/corpora
mkdir -p "$out"
asc=node_modules/.bin/asc
"$asc" corpora/bulk-memory/hand.ts --config none --enable simd -O3 -o "$out/bulk-hand.wasm"
src=corpora/bulk-memory/plain.ts
"$asc" "$src" --config none --enable simd -O3 -o "$out/bulk-native.wasm"
for target in x64 arm64; do
  AS_SIMD_TARGET="$target" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/bulk-$target.wasm" -t "$out/bulk-$target.wat"
done
node corpora/bulk-memory/run.mjs "$out/bulk-native.wasm" "$out/bulk-x64.wasm" --verify
src=corpora/bulk-memory/indexed.ts
"$asc" "$src" --config none --enable simd -O3 -o "$out/indexed-plain.wasm"
"$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/indexed-auto.wasm"
AS_SIMD_INDEXED_BULK_UNROLL=1 "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/indexed-unrolled.wasm"
node corpora/bulk-memory/run.mjs "$out/indexed-plain.wasm" "$out/indexed-auto.wasm" --verify
