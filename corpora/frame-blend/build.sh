#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
npm run build:transform
out=build/corpora/frame-blend
mkdir -p "$out"
for mode in plain auto hand; do
  src=corpora/frame-blend/plain.ts
  set --
  case $mode in
    auto) set -- --transform ./transform ;;
    hand) src=corpora/frame-blend/hand.ts ;;
  esac
  node_modules/.bin/asc "$src" --config none --enable simd -O3 "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
node corpora/frame-blend/check.mjs
