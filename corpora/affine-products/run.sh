#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?pass a build, verify or measure action}
arch=${2:?arm64 or x64}
out=${AS_SIMD_AFFINE_PRODUCTS_DIR:-build/affine-products/$arch}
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
  verify-portable|build-portable|verify-unboxed|build-unboxed)
    layout=portable
    baseline=polyfill
    case "$action" in *-unboxed) layout=unboxed; baseline=word-boxed ;; esac
    out=${AS_SIMD_AFFINE_PRODUCTS_DIR:-build/affine-products/$layout-$arch}
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain "$baseline" word-control word-factored; do
        optimize=1 factor=0 constants=1
        set -- --disable simd --transform ./transform
        if [ "$profile" = plain ]; then set -- --enable simd; fi
        if [ "$profile" = polyfill ]; then optimize=0; fi
        if [ "$profile" = word-factored ]; then factor=1; fi
        if [ "$profile" = word-boxed ]; then factor=1; constants=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
          AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_FACTOR_INTEGER_PRODUCTS="$factor" AS_SIMD_PACKED_PRODUCT_CONSTANTS="$constants" \
          node_modules/.bin/asc corpora/affine-products/kernels.ts --config none \
          --disable relaxed-simd -O3 --exportRuntime --use HAND=0 "$@" -o "$dir/$profile.wasm"
        if [ "$profile" != plain ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"; fi
      done
      node corpora/affine-products/check.mjs "$dir" "$out/input.bin" "$layout"
    done
    if [ "$action" = build-portable ] || [ "$action" = build-unboxed ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify-default)
    unset AS_SIMD_FACTOR_INTEGER_PRODUCTS AS_SIMD_I64_PRODUCT AS_SIMD_MIXED_LANES
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/affine-products/kernels.ts --config none --enable simd \
        --disable relaxed-simd -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/selected.wasm"
      node corpora/affine-products/check.mjs "$dir" "$out/input.bin" selected "$arch" "$engine"
    done
    ;;
  verify-unboxed-default)
    unset AS_SIMD_OPTIMIZE AS_SIMD_FACTOR_INTEGER_PRODUCTS AS_SIMD_PACKED_PRODUCT_CONSTANTS
    out=${AS_SIMD_AFFINE_PRODUCTS_DIR:-build/affine-products/unboxed-$arch}
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/affine-products/kernels.ts --config none --disable simd \
        --disable relaxed-simd -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/default.wasm" "$dir/word-factored.wasm"
      echo "$arch/$engine: portable default matches the measured allocation-free module."
    done
    ;;
  verify-cohort)
    unset AS_SIMD_FACTOR_INTEGER_PRODUCTS AS_SIMD_I64_PRODUCT AS_SIMD_MIXED_LANES
    for engine in v8 jsc wago; do
      dir="build/affine-products/qualification/$arch/$engine"
      mkdir -p "$dir"
      for profile in before after; do
        (
          if [ "$profile" = before ]; then export AS_SIMD_FACTOR_INTEGER_PRODUCTS=0; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
            node_modules/.bin/asc corpora/applications/index.ts --config none --enable simd \
            -O3 --exportRuntime --transform ./transform -o "$dir/$profile.wasm"
        )
      done
      if cmp -s "$dir/before.wasm" "$dir/after.wasm"; then
        echo "$arch/$engine cohort is byte-identical."
      else
        echo "$arch/$engine cohort module changed."
      fi
      node corpora/check.mjs "$dir/before.wasm" "$dir/after.wasm"
    done
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" affine-products "$revision" factored mixed
    done
    ;;
  measure-portable|measure-unboxed)
    layout=${action#measure-}
    out=${AS_SIMD_AFFINE_PRODUCTS_DIR:-build/affine-products/$layout-$arch}
    baseline=polyfill
    if [ "$layout" = unboxed ]; then baseline=word-boxed; fi
    export AS_SIMD_PAIRED_BASELINES="plain $baseline word-control"
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" "affine-products-$layout" "$revision" word-factored
    done
    ;;
  *) exit 2 ;;
esac
