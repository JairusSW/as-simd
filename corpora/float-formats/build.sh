#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
mkdir -p "$out"
for mode in scalar simd relaxed auto-dot transformed transformed-simd grouped arm64-v8 arm64-jsc arm64-wago x64-v8 fp4-sign-fold; do (
  simd=--disable
  set --
  case "$mode" in
    simd) simd=--enable ;;
    grouped) simd=--enable; set -- --use AS_SIMD_COMPACT_GROUP_DECODE=1 ;;
    relaxed) simd=--enable; set -- --enable relaxed-simd --use AS_SIMD_FP4_RELAXED=1 ;;
    auto-dot) simd=--enable; set -- --enable relaxed-simd --use AS_SIMD_FP4_RELAXED=2 --transform ./transform ;;
    transformed) set -- --transform ./transform ;;
    transformed-simd) simd=--enable; set -- --transform ./transform ;;
    arm64-*) simd=--enable; export AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="${mode#arm64-}"; set -- --transform ./transform ;;
    x64-v8) simd=--enable; export AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=v8; set -- --transform ./transform ;;
    fp4-sign-fold) export AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago; set -- --transform ./transform ;;
  esac
  AS_SIMD_BYTE_DOT=1 node_modules/.bin/asc corpora/float-formats/index.ts --config none "$simd" simd -O3 --exportRuntime \
    "$@" -o "$out/$mode.wasm"
  case "$mode" in
    relaxed|auto-dot) wasm-tools validate "$out/$mode.wasm" ;;
    simd|transformed-simd|grouped|arm64-*|x64-v8) wasm-tools validate --features all,-relaxed-simd "$out/$mode.wasm" ;;
    *) wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode.wasm" ;;
  esac
) done
set -- "$out/scalar.wasm" "$out/simd.wasm" "$out/relaxed.wasm" "$out/auto-dot.wasm" "$out/transformed.wasm" "$out/transformed-simd.wasm" "$out/grouped.wasm" \
  "$out/arm64-v8.wasm" "$out/arm64-jsc.wasm" "$out/arm64-wago.wasm" "$out/x64-v8.wasm" "$out/fp4-sign-fold.wasm"
node corpora/float-formats/check.mjs "$@"
node corpora/float-formats/check-mx.mjs "$@"
node transform/__tests__/fp4-source.test.mjs
node transform/__tests__/float-tuning.test.mjs
node corpora/float-formats/check-relocated-dot.mjs
node corpora/float-formats/check-relocated-tuning.mjs
sh corpora/float-formats/build-strict-dot.sh
sh corpora/float-formats/build-native-strict-dot.sh

for mode in plain simd; do
  simd=--disable
  if [ "$mode" = simd ]; then simd=--enable; fi
  node_modules/.bin/asc corpora/float-formats/bench.ts --config none "$simd" simd -O3 --exportRuntime \
    -o "$out/bench/$mode.wasm" -t "$out/bench/$mode.wat"
done
node corpora/float-formats/input.mjs "$out/input.bin"
