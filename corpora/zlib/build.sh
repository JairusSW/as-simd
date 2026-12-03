#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/zlib
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain off auto hand mixed pairs; do
  hand=0; set --
  case "$mode" in
    off) export AS_SIMD_WEIGHTED_BYTES=0; set -- --transform ./transform;;
    auto) export AS_SIMD_WEIGHTED_BYTES=1; set -- --transform ./transform;;
    hand) hand=1;;
    mixed) hand=2;;
    pairs) hand=3;;
  esac
  for entry in encode app; do
    node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$entry-$mode.wasm" -t "$out/$entry-$mode.wat"
  done
done
node corpora/zlib/check.mjs
unset AS_SIMD_WEIGHTED_BYTES
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/zlib/app.ts --config none --enable simd -O3 --transform ./transform --use HAND=0 -o "$out/x64.wasm"
cmp "$out/x64.wasm" "$out/app-auto.wasm"
