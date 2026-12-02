#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/xxhash64
mkdir -p "$out"
for mode in simd mixed gp control auto; do
  pairs=0
  set --
  case $mode in
    mixed) pairs=1 ;;
    gp) pairs=2 ;;
    control|auto) set -- --transform ./transform ;;
  esac
  for entry in hash bench; do
    rule=1; if test "$mode" = control; then rule=0; fi
    AS_SIMD_WORD_RECURRENCES=$rule AS_SIMD_TARGET=x64 node_modules/.bin/asc "corpora/xxhash64/$entry.ts" --enable simd --config none -O3 --use "GP_PAIRS=$pairs" "$@" -o "$out/$entry-$mode.wasm"
  done
done
node corpora/xxhash64/check.mjs "$out/hash-simd.wasm" "$out/hash-mixed.wasm" "$out/hash-gp.wasm" "$out/hash-control.wasm" "$out/hash-auto.wasm"
