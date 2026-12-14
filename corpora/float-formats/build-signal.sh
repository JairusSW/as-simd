#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:?engine profile}
out="build/float-formats/signal/$arch/$engine"
mkdir -p "$out"
for profile in plain direct packed auto; do
  simd=--disable
  optimize=1
  unset AS_SIMD_WORD_FLOAT_LANES
  set -- --transform ./transform
  case "$profile" in
    plain) simd=--enable; set -- ;;
    direct) optimize=0 ;;
    packed) export AS_SIMD_WORD_FLOAT_LANES=0 ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
    node_modules/.bin/asc corpora/float-formats/signal.ts \
      --config none "$simd" simd -O3 --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  if [ "$profile" != plain ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
  fi
done
node corpora/float-formats/input.mjs "$out/input.bin" signal
