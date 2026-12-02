#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/record-copy
mkdir -p "$out"
npm run build:transform
for mode in plain hand boxed clear auto stub bulk; do
  set --
  src=corpora/record-copy/index.ts
  hand=0
  copies=1
  case "$mode" in
    plain) set -- --enable simd ;;
    hand) hand=1; set -- --enable simd ;;
    boxed) copies=0; set -- --transform ./transform ;;
    clear) copies=clear; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
    bulk) src=corpora/record-copy/bulk.ts; set -- --transform ./transform ;;
    stub) set -- --transform ./transform --runtime stub ;;
  esac
  AS_SIMD_FIELD_COPIES="$copies" node_modules/.bin/asc "$src" --config none --exportRuntime -O3 --use "HAND=$hand" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
node corpora/record-copy/check.mjs
