#!/bin/sh
set -eu
out=build/corpora/chacha20
mkdir -p "$out"
for profile in values assignments reuse; do
  assignments=0
  reuse=0
  if [ "$profile" != values ]; then assignments=1; fi
  if [ "$profile" = reuse ]; then reuse=1; fi
  AS_SIMD_WORD_VALUES=1 AS_SIMD_WORD_SHUFFLE_VALUES=1 AS_SIMD_WORD_ASSIGNMENTS=$assignments AS_SIMD_WORD_REUSE_RESULTS=$reuse \
    node_modules/.bin/asc corpora/chacha20/index.ts --config none --disable simd --exportRuntime -O3 \
    --use HAND=0 --transform ./transform -o "$out/swar-$profile.wasm"
done
node corpora/chacha20/check.mjs "$out/swar-values.wasm" "$out/swar-assignments.wasm" "$out/swar-reuse.wasm"
node corpora/check.mjs "$out/plain.wasm" "$out/swar-values.wasm" "$out/swar-assignments.wasm" "$out/swar-reuse.wasm"
