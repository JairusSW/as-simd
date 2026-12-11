#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
suite=${1:-streams}
case "$suite" in streams|unary);; *) exit 2;; esac
dir="build/window-native/cohort/wago-arm64-$suite"
asc=node_modules/.bin/asc
mkdir -p "$dir"
for name in plain hand control auto; do
  source=corpora/applications/index.ts
  set --
  if [ "$name" = hand ]; then source=corpora/handwritten/index.ts; fi
  if [ "$name" = auto ] || [ "$name" = control ]; then set -- --transform ./transform; fi
  unset AS_SIMD_PORTABLE_STREAMS AS_SIMD_STREAM_FACTOR
  if [ "$suite" = streams ]; then
    export AS_SIMD_STREAM_FACTOR=4
    if [ "$name" = control ]; then export AS_SIMD_PORTABLE_STREAMS=0; fi
  elif [ "$name" = control ]; then
    export AS_SIMD_STREAM_FACTOR=4
  fi
  AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago \
    "$asc" "$source" --config none --enable simd -O3 --exportRuntime "$@" -o "$dir/$name.wasm"
done
node corpora/check.mjs "$dir"/*.wasm
node corpora/stream-order/traps.mjs "$dir"/*.wasm
