#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
for engine in v8 jsc wago; do
  out="build/signed-byte-dots/$arch/$engine"
  mkdir -p "$out"
  for profile in plain direct control hand auto; do
    fixture=corpora/dot/signed-byte.ts
    arithmetic=1; dot=0
    set -- --disable simd --transform ./transform
    case "$profile" in
      plain) set -- --enable simd ;;
      direct) arithmetic=0 ;;
      hand) fixture=corpora/dot/signed-byte-hand.ts; set -- --disable simd ;;
      auto) dot=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC="$arithmetic" AS_SIMD_WORD_BYTE_DOT="$dot" \
      node_modules/.bin/asc "$fixture" --config none -O3 --exportRuntime "$@" \
        -o "$out/dot-$profile.wasm" -t "$out/dot-$profile.wat"
    if [ "$profile" != plain ]; then
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/dot-$profile.wasm"
    fi
  done
  if cmp -s "$out/dot-control.wasm" "$out/dot-auto.wasm"; then
    echo "Expected signed byte dot lowering on $arch/$engine" >&2
    exit 1
  fi
  node corpora/dot/check-signed-byte.mjs "$out"/dot-*.wasm
done
