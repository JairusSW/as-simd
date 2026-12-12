#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
for engine in v8 jsc wago; do
  out="build/adler-pairwise/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control auto; do
    packed=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      auto) packed=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_PAIRWISE_SUMS="$packed" \
      node_modules/.bin/asc corpora/zlib/app.ts --config none -O3 --use HAND=3 --exportRuntime \
      "$@" -o "$out/app-$profile.wasm"
  done
  if cmp -s "$out/app-control.wasm" "$out/app-auto.wasm"; then
    echo "Expected packed sums to change the zlib module for $arch/$engine" >&2
    exit 1
  fi
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_WORD_PAIRWISE_SUMS
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 \
        node_modules/.bin/asc corpora/zlib/app.ts --config none -O3 --use HAND=3 --exportRuntime \
        --disable simd --transform ./transform -o "$out/app-default.wasm"
    )
    cmp "$out/app-default.wasm" "$out/app-auto.wasm"
  fi
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/app-auto.wasm"
  node corpora/widened-arithmetic/check-adler.mjs "$out"/app-*.wasm
done
