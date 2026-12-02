#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/erasure
mkdir -p "$out"
for mode in plain 0 1 jsc jsc-trial; do
  set --
  if [ "$mode" != plain ]; then set -- --transform ./transform; fi
  engine=$mode
  trial=0
  if [ "$mode" = jsc-trial ]; then engine=jsc; trial=1; fi
  AS_SIMD_NIBBLE_TABLES=0 AS_SIMD_MIXED_TWO_LOADS="$trial" AS_SIMD_TARGET=x64 AS_SIMD_MIXED_LANES="$mode" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 "$@" -o "$out/$mode.wasm"
done
node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --use AS_SIMD_HAND_NIBBLES=1 -o "$out/hand.wasm"
for engine in v8 jsc; do
  stem=all
  if [ "$engine" = jsc ]; then stem=table; fi
  AS_SIMD_ENGINE="$engine" AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/$stem.wasm"
done
for mode in off on; do
  flag=0
  if [ "$mode" = on ]; then flag=1; fi
  AS_SIMD_NIBBLE_TABLES="$flag" node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/portable-$mode.wasm"
done
node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/default.wasm"
cmp "$out/default.wasm" "$out/portable-on.wasm"
node corpora/erasure/check.mjs "$out"/*.wasm

for form in bytes lanes; do
  out=build/corpora/erasure-$form
  mkdir -p "$out"
  for mode in plain hand v8 jsc; do
    set -- --use AS_SIMD_GF256=1
    if [ "$form" = lanes ]; then set -- "$@" --use AS_SIMD_BYTE_LANES=1; fi
    case "$mode" in
      hand) set -- "$@" --use AS_SIMD_HAND_NIBBLES=1 ;;
      v8|jsc) set -- "$@" --transform ./transform ;;
    esac
    AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$mode" node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 "$@" -o "$out/$mode.wasm"
  done
  node corpora/erasure/check.mjs --bytes "$out"/*.wasm
done

out=build/corpora/erasure-swar
mkdir -p "$out"
for mode in plain auto jsc; do
  set --
  if [ "$mode" != plain ]; then set -- --transform ./transform; fi
  AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$mode" node_modules/.bin/asc corpora/erasure/swar.ts --config none --enable simd -O3 "$@" -o "$out/$mode.wasm"
done
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/erasure/swar.ts --config none --disable simd -O3 --transform ./transform -o "$out/no-simd.wasm"
node corpora/erasure/check.mjs --bytes "$out"/*.wasm
