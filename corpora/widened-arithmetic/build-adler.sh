#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-adler-pairwise}
profiles="plain control auto"
case "$suite" in
  adler-pairwise) ;;
  adler-word-locals) profiles="$profiles hand" ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do
    packed=0; reads=0; hand=3
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      auto) packed=1 ;;
      hand) hand=4 ;;
    esac
    if [ "$suite" = adler-word-locals ]; then
      packed=1
      if [ "$profile" = auto ]; then reads=1; fi
    fi
    AS_SIMD_WORD_SCALAR_READS="$reads" AS_SIMD_WORD_PAIRWISE_SUMS="$packed" \
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 \
      node_modules/.bin/asc corpora/zlib/app.ts --config none -O3 --use "HAND=$hand" --exportRuntime \
      "$@" -o "$out/app-$profile.wasm"
  done
  if cmp -s "$out/app-control.wasm" "$out/app-auto.wasm"; then
    echo "Expected $suite to change the zlib module for $arch/$engine" >&2
    exit 1
  fi
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_WORD_PAIRWISE_SUMS
      unset AS_SIMD_WORD_SCALAR_READS
      if [ "$suite" = adler-pairwise ]; then export AS_SIMD_WORD_SCALAR_READS=0; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC=1 \
        node_modules/.bin/asc corpora/zlib/app.ts --config none -O3 --use HAND=3 --exportRuntime \
        --disable simd --transform ./transform -o "$out/app-default.wasm"
    )
    cmp "$out/app-default.wasm" "$out/app-auto.wasm"
  fi
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/app-auto.wasm"
  node corpora/widened-arithmetic/check-adler.mjs "$out"/app-*.wasm
done
