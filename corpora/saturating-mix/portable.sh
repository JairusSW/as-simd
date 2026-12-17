#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, runner, measure or qualify}
out=${AS_SIMD_PORTABLE_SATURATION_DIR:-build/portable-saturation}
source=corpora/saturating-mix/portable.ts
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

compile() (
  profile=$1
  simd=--disable
  optimize=1
  narrow=0
  signed=0
  set -- --transform ./transform
  case "$profile" in
    plain) simd=--enable; set -- ;;
    polyfill) optimize=0 ;;
    narrow) narrow=1 ;;
    swar) narrow=1; signed=1 ;;
  esac
  unset AS_SIMD_TARGET AS_SIMD_ENGINE
  AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_CROSS_SIGN_SATURATION="$narrow" \
    AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP="$narrow" AS_SIMD_WORD_WIDENED_SATURATION="$narrow" \
    AS_SIMD_WORD_SIGNED_SATURATION="$signed" node_modules/.bin/asc "$source" --config none "$simd" simd \
      -O3 --exportRuntime "$@" -o "$out/modules/$profile.wasm" -t "$out/modules/$profile.wat"
  if [ "$simd" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/modules/$profile.wasm"
  fi
)

case "$action" in
  build)
    input=${2:?input fixture}
    mkdir -p "$out/modules"
    cp "$input" "$out/input.bin"
    for profile in plain polyfill control narrow swar; do compile "$profile"; done
    for engine in v8 jsc wago; do
      if [ ! -L "$out/$engine" ]; then ln -s modules "$out/$engine"; fi
    done
    node corpora/saturating-mix/cross-sign.mjs check-portable "$out/modules"
    node corpora/check.mjs "$out/modules/plain.wasm" "$out/modules/narrow.wasm" "$out/modules/swar.wasm"
    node corpora/stream-order/traps.mjs --large-groups "$out/modules/plain.wasm" "$out/modules/swar.wasm"
    git rev-parse HEAD > "$out/source-revision"
    node_modules/.bin/asc --version > "$out/compiler-version"
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  measure)
    AS_SIMD_PAIRED_BASELINES="plain control narrow" \
      sh corpora/measure-paired-streams.sh "$out" portable-saturation "$revision" swar
    node corpora/saturating-mix/cross-sign.mjs report-portable "$out" > "$out/summary.md"
    ;;
  qualify)
    (
      unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_OPTIMIZE AS_SIMD_WORD_WIDENED_SATURATION \
        AS_SIMD_CROSS_SIGN_SATURATION AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP AS_SIMD_WORD_SIGNED_SATURATION
      node_modules/.bin/asc "$source" --config none --disable simd -O3 --exportRuntime --transform ./transform \
        -o "$out/modules/default.wasm"
      AS_SIMD_TARGET=portable node_modules/.bin/asc "$source" --config none --disable simd -O3 --exportRuntime \
        --transform ./transform -o "$out/modules/explicit-portable.wasm"
    )
    cmp "$out/modules/swar.wasm" "$out/modules/default.wasm"
    cmp "$out/modules/swar.wasm" "$out/modules/explicit-portable.wasm"
    ;;
  *) exit 2 ;;
esac
