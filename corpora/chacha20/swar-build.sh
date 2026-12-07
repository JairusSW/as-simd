#!/bin/sh
set -eu
out=build/corpora/chacha20
mkdir -p "$out"
for profile in values assignments; do
  assignments=0
  if [ "$profile" = assignments ]; then assignments=1; fi
  AS_SIMD_WORD_VALUES=1 AS_SIMD_WORD_SHUFFLE_VALUES=1 AS_SIMD_WORD_ASSIGNMENTS=$assignments \
    node_modules/.bin/asc corpora/chacha20/index.ts --config none --disable simd --exportRuntime -O3 \
    --use HAND=0 --transform ./transform -o "$out/swar-$profile.wasm"
done
node corpora/chacha20/check.mjs "$out/swar-values.wasm" "$out/swar-assignments.wasm"
node corpora/check.mjs "$out/plain.wasm" "$out/swar-values.wasm" "$out/swar-assignments.wasm"
