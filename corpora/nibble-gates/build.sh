#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/nibble-gates
mkdir -p "$out"
export AS_SIMD_LOOP_CONSTANTS=1
asc=node_modules/.bin/asc
for program in substitution present; do
  src=corpora/nibble-gates/$program.ts
  prefix=$out/
  if [ "$program" = present ]; then prefix=$out/cipher-; fi
  for mode in plain hand default x64; do
    set -- --config none --enable simd -O3
    hand=0
    if [ "$mode" = hand ]; then hand=1; fi
    if [ "$mode" = default ] || [ "$mode" = x64 ]; then set -- "$@" --transform ./transform; fi
    target=; if [ "$mode" = x64 ]; then target=x64; fi
    AS_SIMD_TARGET="$target" "$asc" "$src" "$@" --use HAND_LOOKUP="$hand" -o "$prefix$mode.wasm"
  done
  node corpora/check.mjs "${prefix}plain.wasm" "${prefix}hand.wasm" "${prefix}default.wasm" "${prefix}x64.wasm"
done
node corpora/nibble-gates/check.mjs
AS_SIMD_TARGET= "$asc" corpora/alu-mix/automatic-packed.ts --config none --enable simd -O3 \
  --transform ./transform -o "$out/field.wasm"
node corpora/check.mjs "$out/field.wasm" build/corpora/alu-mix/packed-2.wasm
