#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
suite=${1:-default}
out=build/compare-scan
case "$suite" in
  default) ;;
  all-true) out=build/compare-scan-all-true ;;
  *) exit 2 ;;
esac
mkdir -p "$out"
for variant in plain control hand simd mixed offset end-index auto auto-wago shared; do
  set --
  engine=v8
  case "$variant" in
    plain) schedule=0 ;;
    control) schedule=0; set -- --transform ./transform ;;
    hand) schedule=0; set -- --use COMPARE_HAND=1 ;;
    simd|mixed|offset|end-index) schedule=$variant; set -- --transform ./transform ;;
    auto) schedule=""; set -- --transform ./transform ;;
    auto-wago) schedule=""; engine=wago; set -- --transform ./transform ;;
    shared) schedule=mixed; set -- --transform ./transform --enable threads --sharedMemory --maximumMemory 200 ;;
  esac
  if [ -z "$schedule" ]; then
    unset AS_SIMD_COMPARE_SCANS
  else
    export AS_SIMD_COMPARE_SCANS=$schedule
  fi
  if [ "$suite" = all-true ]; then set -- "$@" --use COMPARE_ALL_TRUE=1; fi
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=$engine node_modules/.bin/asc \
    corpora/compare-scan/index.ts --config none -O3 --enable simd --exportRuntime \
    "$@" -o "$out/$variant.wasm" -t "$out/$variant.wat"
  wasm-tools validate "$out/$variant.wasm"
  case "$variant" in
    simd|mixed|offset|end-index|auto|auto-wago) test "$(rg -c 'loop .*as-simd-compare' "$out/$variant.wat")" = 3 ;;
    *) if rg -q 'loop .*as-simd-compare' "$out/$variant.wat"; then exit 1; fi ;;
  esac
done
cmp "$out/simd.wasm" "$out/auto.wasm"
cmp "$out/end-index.wasm" "$out/auto-wago.wasm"
if [ "$suite" = all-true ]; then
  unset AS_SIMD_COMPARE_SCANS
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=jsc node_modules/.bin/asc corpora/compare-scan/index.ts \
    --config none -O3 --enable simd --exportRuntime --use COMPARE_ALL_TRUE=1 --transform ./transform \
    -o "$out/auto-jsc.wasm"
  cmp "$out/auto.wasm" "$out/auto-jsc.wasm"
fi
