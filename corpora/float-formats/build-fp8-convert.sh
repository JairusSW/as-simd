#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
mkdir -p "$out/fp8-convert"
for profile in prior packed; do
  simd=--disable
  if [ "$profile" = packed ]; then simd=--enable; fi
  node_modules/.bin/asc corpora/float-formats/bench-fp8-convert.ts --config none "$simd" simd -O3 \
    --exportRuntime -o "$out/fp8-convert/$profile.wasm"
done
wasm-tools validate --features all,-simd,-relaxed-simd "$out/fp8-convert/prior.wasm"
node corpora/float-formats/input.mjs "$out/fp8-convert-input.bin" fp8-convert
