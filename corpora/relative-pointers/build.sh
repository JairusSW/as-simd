#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
npm run build:transform
out=build/corpora/relative-pointers
mkdir -p "$out"
src=corpora/relative-pointers/index.ts
asc=node_modules/.bin/asc
"$asc" "$src" --config none --enable simd -O3 -o "$out/plain.wasm"
for layout in separate relative; do
  relative=0
  [ "$layout" != relative ] || relative=1
  for factor in 2 4 8; do
    AS_SIMD_TARGET=x64 AS_SIMD_RELATIVE_POINTERS="$relative" AS_SIMD_UNROLL_FACTOR="$factor" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/$layout-$factor.wasm"
  done
done
node corpora/check.mjs "$out/plain.wasm" "$out"/relative-*.wasm "$out"/separate-*.wasm

export AS_SIMD_LOOP_CONSTANTS=1
for mode in plain hand control candidate; do
  src=corpora/applications/index.ts
  streams=0
  set --
  case $mode in
    hand) src=corpora/handwritten/index.ts ;;
    control) set -- --transform ./transform ;;
    candidate) streams=1; set -- --transform ./transform ;;
  esac
  AS_SIMD_TARGET= AS_SIMD_PORTABLE_STREAMS="$streams" "$asc" "$src" --config none --enable simd -O3 "$@" -o "$out/cohort-$mode.wasm"
done
node corpora/check.mjs "$out"/cohort-*.wasm
