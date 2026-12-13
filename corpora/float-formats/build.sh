#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
mkdir -p "$out"
for mode in scalar simd relaxed transformed; do
  simd=--disable
  set --
  case "$mode" in
    simd) simd=--enable ;;
    relaxed) simd=--enable; set -- --enable relaxed-simd --use AS_SIMD_FP4_RELAXED=1 ;;
    transformed) set -- --transform ./transform ;;
  esac
  node_modules/.bin/asc corpora/float-formats/index.ts --config none "$simd" simd -O3 --exportRuntime \
    "$@" -o "$out/$mode.wasm"
  case "$mode" in
    relaxed) wasm-tools validate "$out/$mode.wasm" ;;
    simd) wasm-tools validate --features all,-relaxed-simd "$out/$mode.wasm" ;;
    *) wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode.wasm" ;;
  esac
done
set -- "$out/scalar.wasm" "$out/simd.wasm" "$out/relaxed.wasm" "$out/transformed.wasm"
node corpora/float-formats/check.mjs "$@"
node corpora/float-formats/check-mx.mjs "$@"

for mode in plain simd; do
  simd=--disable
  if [ "$mode" = simd ]; then simd=--enable; fi
  node_modules/.bin/asc corpora/float-formats/bench.ts --config none "$simd" simd -O3 --exportRuntime \
    -o "$out/bench/$mode.wasm" -t "$out/bench/$mode.wat"
done
node corpora/float-formats/input.mjs "$out/input.bin"
