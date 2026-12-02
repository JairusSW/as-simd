#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/lane-magnitude
mkdir -p "$out"
unset AS_SIMD_LOOP_CONSTANTS AS_SIMD_TARGET AS_SIMD_ENGINE
for mode in plain hand hand-auto auto control; do
  set --
  hand=0
  clamps=1
  case $mode in
    hand) hand=1 ;;
    hand-auto) hand=1; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
    control) clamps=0; set -- --transform ./transform ;;
  esac
  AS_SIMD_LANE_MAGNITUDE=$clamps node_modules/.bin/asc corpora/lane-magnitude/index.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
cmp "$out/auto.wasm" "$out/hand-auto.wasm"
node corpora/lane-magnitude/check.mjs
