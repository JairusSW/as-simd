#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/frame-difference
mkdir -p "$out"
npm run build:transform
for mode in plain hand auto; do
  hand=0
  set --
  case $mode in
    hand) hand=1 ;;
    auto) set -- --transform ./transform ;;
  esac
  node_modules/.bin/asc corpora/frame-difference/index.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
node_modules/.bin/asc corpora/frame-difference/saturated.ts --config none --enable simd -O3 -o "$out/saturated.wasm"
node corpora/frame-difference/check.mjs
