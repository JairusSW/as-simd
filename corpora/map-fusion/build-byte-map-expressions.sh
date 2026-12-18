#!/bin/sh
set -eu
arch=${1:?pass arm64 or x64}
prior=${2:?pass the baseline transform entry point}
out=${AS_SIMD_MAP_BUILD_DIR:-build/byte-map-expressions}
src=corpora/map-fusion/byte-map-expressions.ts
asc=node_modules/.bin/asc

for engine in v8 jsc wago; do
  dir=$out/$arch-$engine
  mkdir -p "$dir"
  for mode in plain hand control auto; do
    hand=0
    case "$mode" in
      plain) set -- ;;
      hand) hand=1; set -- ;;
      control) set -- --transform "$prior" ;;
      auto) set -- --transform ./transform ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$src" --config none --enable simd \
      --exportRuntime -O3 --use "HANDWRITTEN=$hand" "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
  done
  node corpora/map-fusion/check-byte-map-expressions.mjs "$dir"
done
