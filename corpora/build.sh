#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=build/corpora
mkdir -p "$out"
npm run build:transform
asc=node_modules/.bin/asc
for entry in applications/index json-scan/hand; do
  name=$(basename "$entry")
  "$asc" "corpora/$entry.ts" --config none --enable simd -O3 -o "$out/$name-native.wasm"
  AS_SIMD_TARGET=arm64 "$asc" "corpora/$entry.ts" --config none --enable simd -O3 --transform ./transform -o "$out/$name-arm64.wasm"
done
"$asc" corpora/applications/index.ts --config none -O3 --transform ./transform -o "$out/index-swar.wasm"
AS_SIMD_UNROLL=1 "$asc" corpora/applications/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/index-unroll.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-arm64.wasm" "$out/index-unroll.wasm" "$out/index-swar.wasm"
AS_SIMD_TARGET=x64 "$asc" corpora/applications/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/index-x64.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out/index-x64.wasm"
for variant in native bitmap; do
  "$asc" "corpora/mixed/$variant.ts" --config none --enable simd -O3 -o "$out/mixed-$variant.wasm"
done
for entry in ascii ascii-swar; do
  "$asc" "corpora/mixed/$entry.ts" --config none --enable simd -O3 -o "$out/$entry.wasm"
done
AS_SIMD_TARGET=x64 "$asc" corpora/mixed/ascii.ts --config none --enable simd -O3 --transform ./transform -o "$out/ascii-auto.wasm"
node corpora/check.mjs "$out/ascii.wasm" "$out/ascii-swar.wasm" "$out/ascii-auto.wasm"
