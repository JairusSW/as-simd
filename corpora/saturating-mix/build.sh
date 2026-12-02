#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/saturating-mix
mkdir -p "$out"
npm run build:transform
for mode in plain auto hand; do
  hand=0
  set --
  case $mode in
    hand) hand=1 ;;
    auto) set -- --transform ./transform ;;
  esac
  node_modules/.bin/asc corpora/saturating-mix/index.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
  node_modules/.bin/asc corpora/saturating-mix/stereo.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/stereo-$mode.wasm" -t "$out/stereo-$mode.wat"
done
for engine in v8 jsc; do
  AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/saturating-mix/stereo.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/stereo-$engine.wasm"
done
node corpora/saturating-mix/check.mjs
