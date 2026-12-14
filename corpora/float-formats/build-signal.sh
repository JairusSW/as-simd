#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
engine=${2:?engine profile}
out="build/float-formats/signal/$arch/$engine"
profiles="plain direct packed auto"
if [ "${3:-}" = memory ]; then
  out="build/float-formats/signal-memory/$arch/$engine"
  profiles="plain auto direct-store direct-memory default"
fi
mkdir -p "$out"
for profile in $profiles; do
  simd=--disable
  optimize=1
  unset AS_SIMD_WORD_FLOAT_LANES AS_SIMD_WORD_FLOAT_MEMORY
  set -- --transform ./transform
  case "$profile" in
    plain) simd=--enable; set -- ;;
    direct) optimize=0 ;;
    packed) export AS_SIMD_WORD_FLOAT_LANES=0 ;;
    auto) export AS_SIMD_WORD_FLOAT_MEMORY=0 ;;
    direct-store) export AS_SIMD_WORD_FLOAT_MEMORY=store ;;
    direct-memory) export AS_SIMD_WORD_FLOAT_MEMORY=direct ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
    node_modules/.bin/asc corpora/float-formats/signal.ts \
      --config none "$simd" simd -O3 --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  if [ "$profile" != plain ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
  fi
done
node corpora/float-formats/input.mjs "$out/input.bin" signal
