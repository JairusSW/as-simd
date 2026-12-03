#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/horizontal-sum
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain off auto grouped; do
  grouped=0; enabled=1; set -- --transform ./transform
  case $mode in plain) set -- ;; off) enabled=0 ;; grouped) grouped=1 ;; esac
  AS_SIMD_TARGET=x64 AS_SIMD_HORIZONTAL_SUM=$enabled node_modules/.bin/asc corpora/horizontal-sum/association.ts --config none -O3 --enable simd --use GROUPED=$grouped "$@" -o "$out/assoc-$mode.wasm"
done
cmp "$out/assoc-auto.wasm" "$out/assoc-grouped.wasm"
node corpora/horizontal-sum/association.mjs
