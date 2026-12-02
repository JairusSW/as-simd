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
for entry in automatic automatic-packed; do
  stem=auto
  reference=gp
  if [ "$entry" = automatic-packed ]; then stem=auto-packed; reference=packed; fi
  node_modules/.bin/asc "corpora/alu-mix/$entry.ts" --config none --enable simd -O3 -o "$out/$stem-plain.wasm"
  for mode in 0 1 jsc; do
    AS_SIMD_NIBBLE_TABLES=0 AS_SIMD_MIXED_LANES="$mode" AS_SIMD_ENGINE="$mode" AS_SIMD_TARGET=x64 node_modules/.bin/asc "corpora/alu-mix/$entry.ts" --config none --enable simd -O3 --transform ./transform -o "$out/$stem-$mode.wasm"
  done
  node corpora/check.mjs "$out/$reference-0.wasm" "$out/$stem-plain.wasm" "$out/$stem-0.wasm" "$out/$stem-1.wasm" "$out/$stem-jsc.wasm"
done
node corpora/alu-mix/check-stores.mjs
