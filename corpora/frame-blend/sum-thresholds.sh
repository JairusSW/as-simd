#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out=${2:?output directory}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
for engine in v8 jsc wago; do
  dir="$out/$engine"
  mkdir -p "$dir"
  for profile in plain polyfill control hand auto; do
    src=corpora/frame-blend/sum-thresholds.ts
    simd=--disable
    fold=0
    optimize=1
    set -- --transform ./transform
    case "$profile" in
      plain) simd=--enable; set -- ;;
      polyfill) optimize=0 ;;
      hand) src=corpora/frame-blend/sum-thresholds-hand.ts; set -- ;;
      auto) fold=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
      AS_SIMD_RANGE_POPCOUNT=1 AS_SIMD_WORD_SUM_THRESHOLDS="$fold" \
      node_modules/.bin/asc "$src" --config none "$simd" simd --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    if [ "$profile" != plain ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    fi
  done
  if cmp -s "$dir/auto.wasm" "$dir/control.wasm"; then
    echo "The sum-threshold optimizer made no change for $arch/$engine." >&2
    exit 1
  fi
  node corpora/frame-blend/check-sum-thresholds.mjs "$dir"
  node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
done
if [ "${AS_SIMD_SUM_THRESHOLD_BUILD_RUNNER:-1}" = 1 ]; then
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
fi
