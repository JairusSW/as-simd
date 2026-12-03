#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/horizontal-sum
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain off on auto hand direct; do
  hand=0; enabled=0; schedule=0; set -- --transform ./transform
  case $mode in plain) set -- ;; on) enabled=1 ;; auto) enabled=1; schedule=1 ;; hand) hand=1; set -- ;; direct) hand=1 ;; esac
  AS_SIMD_SUM_UNROLL=$schedule AS_SIMD_HORIZONTAL_SUM=$enabled node_modules/.bin/asc corpora/horizontal-sum/index.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
for mode in plain auto; do
  set --
  if [ "$mode" = auto ]; then set -- --transform ./transform; fi
  AS_SIMD_HORIZONTAL_SUM=1 AS_SIMD_SUM_UNROLL=1 node_modules/.bin/asc corpora/horizontal-sum/live.ts --config none --enable simd -O3 "$@" -o "$out/live-$mode.wasm"
done
node corpora/horizontal-sum/check.mjs
