#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/alu-mix
mkdir -p "$out"
for gp in 0 1 2 3 4; do
  node_modules/.bin/asc corpora/alu-mix/index.ts --config none --enable simd -O3 --use AS_SIMD_GP_BLOCKS="$gp" -o "$out/gp-$gp.wasm"
done
node corpora/check.mjs "$out"/gp-*.wasm
for gp in 0 1 2 3 4; do
  node_modules/.bin/asc corpora/alu-mix/packed.ts --config none --enable simd -O3 --use AS_SIMD_GP_BLOCKS="$gp" -o "$out/packed-$gp.wasm"
done
node corpora/check.mjs "$out"/packed-*.wasm
