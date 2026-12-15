#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${1:-build/utf16-structural}
mkdir -p "$out"
asc=node_modules/.bin/asc
source=corpora/utf16-classes/structural.ts
"$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$out/plain.wasm"
"$asc" "$source" --config none --enable simd --exportRuntime -O3 --use HAND=1 -o "$out/hand.wasm"
for engine in v8 jsc wago; do
  for mode in 0 1; do
    AS_SIMD_LANE_EQUALITY="$mode" AS_SIMD_TARGET="${AS_SIMD_TARGET:-arm64}" AS_SIMD_ENGINE="$engine" \
      "$asc" "$source" --config none --enable simd --exportRuntime -O3 --transform ./transform \
      -o "$out/$engine-$mode.wasm" -t "$out/$engine-$mode.wat"
  done
done
node corpora/utf16-classes/check-structural.mjs "$out"/*.wasm
