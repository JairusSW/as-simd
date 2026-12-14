#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
target=${1:?set target to arm64 or x64}
engine=${2:?set engine to v8, jsc or wago}
out=build/pixels-widen/$engine
mkdir -p "$out"
export AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine"
# Keep the native schedule used in the archived SIMD-free comparison.
export AS_SIMD_WIDEN_STREAM=0
for profile in plain simd hand control auto; do
  entry=corpora/pixels/expand.ts
  feature=--enable
  set --
  case "$profile" in
    hand) entry=corpora/pixels/hand.ts ;;
    simd) set -- --transform ./transform ;;
    control|auto) feature=--disable; set -- --transform ./transform ;;
  esac
  constructors=1
  if [ "$profile" = control ]; then constructors=0; fi
  AS_SIMD_WORD_LOAD_CONSTRUCTORS="$constructors" node_modules/.bin/asc "$entry" \
    --config none "$feature" simd --exportRuntime -O3 "$@" \
    -o "$out/$profile.wasm" -t "$out/$profile.wat"
  if [ "$feature" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
  else
    wasm-tools validate --features all,-relaxed-simd "$out/$profile.wasm"
  fi
done
