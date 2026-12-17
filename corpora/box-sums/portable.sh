#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${2:?arm64 or x64}
mode=${3:-portable}
case "$mode" in
  portable) suite=portable-box-sums; source=portable ;;
  portable-grouped) suite=portable-grouped-box-sums; source=grouped-portable ;;
  *) exit 2 ;;
esac
out=build/$suite/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "${1:?build, verify, measure, or report}" in
  build)
    for engine in v8 jsc wago; do
      mkdir -p "$out/$engine"
      for profile in plain native polyfill prior auto; do
        setting=--disable
        optimizer=1
        words=0
        grouped=1
        set -- --transform ./transform
        case "$profile" in
          plain) setting=--enable; set -- ;;
          native) setting=--enable ;;
          polyfill) optimizer=0 ;;
          prior) if [ "$mode" = portable-grouped ]; then words=2; grouped=0; fi ;;
          auto) words=2 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimizer" AS_SIMD_WORD_BOX_SUM="$words" \
          AS_SIMD_WORD_GROUPED_BOX="$grouped" node_modules/.bin/asc "corpora/box-sums/$source.ts" --config none "$setting" simd \
            --exportRuntime -O3 "$@" -o "$out/$engine/$profile.wasm"
      done
    done
    node corpora/float-formats/input.mjs "$out/input.bin" fp8-convert
    if [ ! -x "$out/runner/wago" ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify)
    for engine in v8 jsc wago; do
      for profile in polyfill prior auto; do
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/$engine/$profile.wasm"
      done
      node corpora/box-sums/check.mjs "--$mode" "$out/$engine/"*.wasm
    done
    ;;
  measure)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_INPUT_HALO=32 AS_SIMD_PAIRED_BASELINES="plain native polyfill prior"
    sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" auto
    ;;
  report)
    node corpora/box-sums/report.mjs "$out/results" "$out" 0 "$mode"
    ;;
  *) exit 2 ;;
esac
