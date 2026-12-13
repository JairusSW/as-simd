#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
mkdir -p "$out/mx"
for profile in plain simd; do
  simd=--disable
  if [ "$profile" = simd ]; then simd=--enable; fi
  node_modules/.bin/asc corpora/float-formats/bench-mx.ts --config none "$simd" simd -O3 --exportRuntime \
    -o "$out/mx/$profile.wasm" -t "$out/mx/$profile.wat"
done
wasm-tools validate --features all,-simd,-relaxed-simd "$out/mx/plain.wasm"
node corpora/float-formats/input.mjs "$out/mx-input.bin" mx
