#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/horizontal-sum
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain off auto hand direct; do
  hand=0; enable=0; set -- --transform ./transform
  case $mode in plain) set -- ;; auto) enable=1 ;; hand) hand=1; set -- ;; direct) hand=1 ;; esac
  AS_SIMD_TARGET=x64 AS_SIMD_BITWISE_REDUCTIONS=$enable node_modules/.bin/asc corpora/horizontal-sum/bitwise.ts --config none -O3 --enable simd --use HAND=$hand "$@" -o "$out/bits-$mode.wasm" -t "$out/bits-$mode.wat"
done
node_modules/.bin/asc corpora/horizontal-sum/bitwise.ts --config none -O3 --disable simd --use HAND=0 --transform ./transform --exportRuntime -o "$out/bits-fallback.wasm"
node corpora/horizontal-sum/bitwise.mjs
for target in portable arm64 x64; do
  AS_SIMD_TARGET=$target node_modules/.bin/asc corpora/horizontal-sum/bitwise.ts --config none -O3 --enable simd --use HAND=0 --transform ./transform -o "$out/bits-$target.wasm"
  cmp "$out/bits-auto.wasm" "$out/bits-$target.wasm"
done
for mode in plain auto; do
  set --
  if [ "$mode" = auto ]; then set -- --transform ./transform; fi
  node_modules/.bin/asc corpora/horizontal-sum/bitwise-live.ts --config none -O3 --enable simd "$@" -o "$out/bits-live-$mode.wasm"
done
node corpora/horizontal-sum/bitwise-live.mjs
