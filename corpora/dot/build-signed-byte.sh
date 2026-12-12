#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-signed-byte-dots}
case "$suite" in
  signed-byte-dots) profiles="plain direct control hand auto" ;;
  native-byte-differences) profiles="plain control auto" ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do
    fixture=corpora/dot/signed-byte.ts
    arithmetic=1; dot=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      direct) arithmetic=0 ;;
      hand) fixture=corpora/dot/signed-byte-hand.ts; set -- --disable simd ;;
      auto) dot=1 ;;
    esac
    differences=0
    if [ "$suite" = native-byte-differences ] && [ "$profile" != plain ]; then
      set -- --enable simd --transform ./transform
      differences=$dot
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC="$arithmetic" \
      AS_SIMD_WORD_BYTE_DOT="$dot" AS_SIMD_BYTE_DIFFERENCES="$differences" \
      node_modules/.bin/asc "$fixture" --config none -O3 --exportRuntime "$@" \
        -o "$out/dot-$profile.wasm" -t "$out/dot-$profile.wat"
    if [ "$suite" = signed-byte-dots ] && [ "$profile" != plain ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/dot-$profile.wasm"
    fi
  done
  if cmp -s "$out/dot-control.wasm" "$out/dot-auto.wasm"; then
    echo "Expected $suite lowering on $arch/$engine" >&2
    exit 1
  fi
  if [ "$suite" = native-byte-differences ] && [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_BYTE_DIFFERENCES
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/dot/signed-byte.ts --config none -O3 --exportRuntime \
          --enable simd --transform ./transform -o "$out/default.wasm"
    )
    cmp "$out/dot-auto.wasm" "$out/default.wasm"
  fi
  node corpora/dot/check-signed-byte.mjs "$out"/dot-*.wasm
done
