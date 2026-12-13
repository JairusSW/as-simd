#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
mkdir -p "$out"
for mode in scalar simd transformed; do
  simd=--disable
  set --
  case "$mode" in
    simd) simd=--enable ;;
    transformed) set -- --transform ./transform ;;
  esac
  node_modules/.bin/asc corpora/float-formats/index.ts --config none "$simd" simd -O3 --exportRuntime \
    "$@" -o "$out/$mode.wasm"
  if [ "$mode" != simd ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode.wasm"
  fi
done
node corpora/float-formats/check.mjs "$out/scalar.wasm" "$out/simd.wasm" "$out/transformed.wasm"
node corpora/float-formats/check-mx.mjs "$out/scalar.wasm" "$out/simd.wasm" "$out/transformed.wasm"

for mode in plain simd; do
  simd=--disable
  if [ "$mode" = simd ]; then simd=--enable; fi
  node_modules/.bin/asc corpora/float-formats/bench.ts --config none "$simd" simd -O3 --exportRuntime \
    -o "$out/bench/$mode.wasm" -t "$out/bench/$mode.wat"
done
node corpora/float-formats/input.mjs "$out/input.bin"
