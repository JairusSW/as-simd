#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=${AS_SIMD_SPACE_EXIT_DIR:-build/json-space-exit}
export JSON_AS_DIR="${AS_SIMD_CLASSIC_SOURCE_DIR:-build/json-classic}/upstream"
export AS_SIMD_MODEL_OUT="$root/models" AS_SIMD_CLASSIC=1
export AS_SIMD_MODEL_VARIANTS="${AS_SIMD_MODEL_VARIANTS:-classic-v8,classic-jsc,classic-wago}"
if [ "${AS_SIMD_SPACE_EXIT_MAIN:-0}" = 1 ]; then
  AS_SIMD_MODEL_VARIANTS=native node corpora/json-as/build-models.mjs "$@"
  for wasm in "$AS_SIMD_MODEL_OUT"/*-native.wasm; do
    wasm-opt "$wasm" -o "$wasm.tmp" -O4 -tnh -iit -ifwl -s 0 \
      --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int \
      --enable-tail-call --enable-sign-ext --enable-mutable-globals
    mv "$wasm.tmp" "$wasm"
  done
fi
for mode in 0 mask word; do
  AS_SIMD_JSON_SPACE_EXIT="$mode" node corpora/json-as/build-models.mjs "$@"
  for wasm in "$AS_SIMD_MODEL_OUT"/*-classic-*.wasm; do
    name=${wasm%-classic-*}
    engine=${wasm##*-classic-}
    wasm-opt "$wasm" -o "$name-space-$mode-$engine" -O4 -tnh -iit -ifwl -s 0 \
      --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int \
      --enable-tail-call --enable-sign-ext --enable-mutable-globals
    rm "$wasm"
  done
done
