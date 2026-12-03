#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/horizontal-sum
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain auto hand direct fallback; do
  hand=0; set -- --enable simd
  case $mode in auto) set -- "$@" --transform ./transform ;; hand) hand=1 ;;
    direct) hand=1; set -- "$@" --transform ./transform ;;
    fallback) set -- --disable simd --transform ./transform --exportRuntime ;; esac
  AS_SIMD_NARROW_ENTRY_COUNT=0 node_modules/.bin/asc corpora/horizontal-sum/narrow-bits.ts --config none -O3 --use HAND=$hand "$@" -o "$out/narrow-$mode.wasm"
done
node_modules/.bin/asc corpora/horizontal-sum/narrow-bits.ts --config none -O3 --enable simd --use HAND=0 --transform ./transform -o "$out/narrow-count.wasm"
node corpora/horizontal-sum/narrow-bits.mjs
node corpora/horizontal-sum/narrow-matrix.mjs
