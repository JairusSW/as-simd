#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:?engine profile}
mode=${3:-}
out="build/float-formats/signal/$arch/$engine"
profiles="plain direct packed auto"
if [ "$mode" = memory ]; then
  out="build/float-formats/signal-memory/$arch/$engine"
  profiles="plain auto direct-store direct-memory default"
fi
if [ "$mode" = stream ]; then
  out="build/float-formats/signal-stream/$arch/$engine"
  profiles="plain auto direct2 direct4 direct8 words4 default"
fi
mkdir -p "$out"
for profile in $profiles; do
  simd=--disable
  optimize=1
  unset AS_SIMD_WORD_FLOAT_LANES AS_SIMD_WORD_FLOAT_MEMORY
  export AS_SIMD_WORD_FLOAT_BINARY_STREAM=0
  unset AS_SIMD_WORD_FLOAT_BINARY_MEMORY
  set -- --transform ./transform
  case "$profile" in
    plain) simd=--enable; set -- ;;
    direct) optimize=0 ;;
    packed) export AS_SIMD_WORD_FLOAT_LANES=0 ;;
    auto) if [ "$mode" != stream ]; then export AS_SIMD_WORD_FLOAT_MEMORY=0; fi ;;
    direct-store) export AS_SIMD_WORD_FLOAT_MEMORY=store ;;
    direct-memory) export AS_SIMD_WORD_FLOAT_MEMORY=direct ;;
    direct[248]) export AS_SIMD_WORD_FLOAT_BINARY_STREAM="${profile#direct}" AS_SIMD_WORD_FLOAT_BINARY_MEMORY=direct ;;
    words4) export AS_SIMD_WORD_FLOAT_BINARY_STREAM=4 AS_SIMD_WORD_FLOAT_BINARY_MEMORY=words ;;
    default) if [ "$mode" = stream ]; then unset AS_SIMD_WORD_FLOAT_BINARY_STREAM; fi ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_FLOAT_ROUNDING=0 \
    node_modules/.bin/asc corpora/float-formats/signal.ts \
      --config none "$simd" simd -O3 --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  if [ "$profile" != plain ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
  fi
done
node corpora/float-formats/input.mjs "$out/input.bin" signal
