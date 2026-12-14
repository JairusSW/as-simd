#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/compare-scan
mkdir -p "$out"
for variant in plain control hand simd mixed auto shared; do
  set --
  case "$variant" in
    plain) schedule=0 ;;
    control) schedule=0; set -- --transform ./transform ;;
    hand) schedule=0; set -- --use COMPARE_HAND=1 ;;
    simd|mixed) schedule=$variant; set -- --transform ./transform ;;
    auto) schedule=""; set -- --transform ./transform ;;
    shared) schedule=mixed; set -- --transform ./transform --enable threads --sharedMemory --maximumMemory 200 ;;
  esac
  if [ "$variant" = auto ]; then
    unset AS_SIMD_COMPARE_SCANS
  else
    export AS_SIMD_COMPARE_SCANS=$schedule
  fi
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 node_modules/.bin/asc \
    corpora/compare-scan/index.ts --config none -O3 --enable simd --exportRuntime \
    "$@" -o "$out/$variant.wasm" -t "$out/$variant.wat"
  wasm-tools validate "$out/$variant.wasm"
  case "$variant" in
    simd|mixed|auto) test "$(rg -c 'loop .*as-simd-compare' "$out/$variant.wat")" = 3 ;;
    *) if rg -q 'loop .*as-simd-compare' "$out/$variant.wat"; then exit 1; fi ;;
  esac
done
cmp "$out/simd.wasm" "$out/auto.wasm"
