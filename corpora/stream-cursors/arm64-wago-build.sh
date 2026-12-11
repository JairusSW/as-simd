#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
suite=${1:-streams}
case "$suite" in streams|unary|swizzle|memory|chacha);; *) exit 2;; esac
dir="build/window-native/cohort/wago-arm64-$suite"
asc=node_modules/.bin/asc
mkdir -p "$dir"
for name in plain hand control auto; do
  source=corpora/applications/index.ts
  set --
  if [ "$name" = hand ]; then source=corpora/handwritten/index.ts; fi
  if [ "$name" = auto ] || [ "$name" = control ]; then set -- --transform ./transform; fi
  if [ "$suite" = chacha ]; then
    source=corpora/chacha20/index.ts
    form=1
    if [ "$name" = hand ]; then form=0; fi
    set -- "$@" --use HAND="$form"
  fi
  unset AS_SIMD_PORTABLE_STREAMS AS_SIMD_STREAM_FACTOR AS_SIMD_ONE_INPUT_SWIZZLE AS_SIMD_GROUPED_STORES
  case "$suite" in streams|unary) export AS_SIMD_ONE_INPUT_SWIZZLE=0;; esac
  if { [ "$suite" = swizzle ] || [ "$suite" = chacha ]; } && [ "$name" = control ]; then
    export AS_SIMD_ONE_INPUT_SWIZZLE=0
  fi
  if [ "$suite" != memory ] || [ "$name" = control ]; then export AS_SIMD_GROUPED_STORES=0; fi
  if [ "$suite" = streams ]; then
    export AS_SIMD_STREAM_FACTOR=4
    if [ "$name" = control ]; then export AS_SIMD_PORTABLE_STREAMS=0; fi
  elif [ "$suite" = unary ] && [ "$name" = control ]; then
    export AS_SIMD_STREAM_FACTOR=4
  fi
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago \
    "$asc" "$source" --config none --enable simd -O3 --exportRuntime "$@" -o "$dir/$name.wasm"
done
if [ "$suite" = chacha ]; then
  node corpora/chacha20/check.mjs "$dir"/*.wasm
else
  node corpora/check.mjs "$dir"/*.wasm
  node corpora/stream-order/traps.mjs "$dir"/*.wasm
fi
