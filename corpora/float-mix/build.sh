#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/float-mix
mkdir -p "$out"
for mode in 0 1 2 12 111 222; do
  node_modules/.bin/asc corpora/float-mix/index.ts --config none --enable simd -O3 --use AS_SIMD_FLOAT_SCHEDULE="$mode" -o "$out/$mode.wasm"
done
node corpora/check.mjs "$out"/*.wasm
node corpora/float-mix/check.mjs "$out"/*.wasm
