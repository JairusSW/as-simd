#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
asc=node_modules/.bin/asc
mkdir -p "$out"
"$asc" corpora/sign-counts/plain.ts --config none --enable simd -O3 -o "$out/signs-native.wasm"
"$asc" corpora/sign-counts/hand.ts --config none -O3 -o "$out/signs-hand.wasm"
"$asc" corpora/sign-counts/hand.ts --config none -O3 --use AS_SIMD_SEPARATE_COUNTS=1 -o "$out/signs-separate.wasm"
for mode in 0 1; do
  AS_SIMD_WORD_COUNTS="$mode" "$asc" corpora/sign-counts/plain.ts --config none --exportRuntime --transform ./transform -O3 -o "$out/signs-swar-$mode.wasm"
done
node corpora/check.mjs "$out"/signs-*.wasm
