#!/bin/sh
set -eu
out=build/corpora/chacha20
mkdir -p "$out"
for profile in values assignments reuse locals; do
  assignments=0
  reuse=0
  locals=0
  if [ "$profile" != values ]; then assignments=1; fi
  if [ "$profile" = reuse ] || [ "$profile" = locals ]; then reuse=1; fi
  if [ "$profile" = locals ]; then locals=1; fi
  AS_SIMD_WORD_VALUES=1 AS_SIMD_WORD_SHUFFLE_VALUES=1 AS_SIMD_WORD_ASSIGNMENTS=$assignments \
    AS_SIMD_WORD_REUSE_RESULTS=$reuse AS_SIMD_WORD_LOCALS=$locals \
    node_modules/.bin/asc corpora/chacha20/index.ts --config none --disable simd --exportRuntime -O3 \
    --use HAND=0 --transform ./transform -o "$out/swar-$profile.wasm"
done
set -- "$out/swar-values.wasm" "$out/swar-assignments.wasm" "$out/swar-reuse.wasm" "$out/swar-locals.wasm"
node corpora/chacha20/check.mjs "$@"
node corpora/check.mjs "$out/plain.wasm" "$@"
