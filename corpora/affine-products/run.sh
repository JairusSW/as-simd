#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-portable or measure}
arch=${2:?arm64 or x64}
out="build/affine-products/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  verify|build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand factored mixed; do
        hand=0 factor=0 lanes=0 product=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          control) factor=expose ;;
          factored) factor=1 ;;
          mixed) factor=1; lanes=1; product=mixed ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
          AS_SIMD_FACTOR_INTEGER_PRODUCTS="$factor" AS_SIMD_MIXED_LANES="$lanes" AS_SIMD_I64_PRODUCT="$product" \
          node_modules/.bin/asc corpora/affine-products/kernels.ts --config none --enable simd \
          --disable relaxed-simd -O3 --exportRuntime --use "HAND=$hand" "$@" -o "$dir/$profile.wasm"
      done
      node corpora/affine-products/check.mjs "$dir" "$out/input.bin"
    done
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify-portable)
    out="build/affine-products/portable-$arch"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in polyfill word-control word-factored; do
        optimize=1 factor=0
        if [ "$profile" = polyfill ]; then optimize=0; fi
        if [ "$profile" = word-factored ]; then factor=1; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
          AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_FACTOR_INTEGER_PRODUCTS="$factor" \
          node_modules/.bin/asc corpora/affine-products/kernels.ts --config none --disable simd \
          --disable relaxed-simd -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/$profile.wasm"
        wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
      done
      node corpora/affine-products/check.mjs "$dir" "$out/input.bin" portable
    done
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" affine-products "$revision" factored mixed
    done
    ;;
  *) exit 2 ;;
esac
