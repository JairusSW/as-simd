#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/alu-mix
mkdir -p "$out"
unset AS_SIMD_LOOP_CONSTANTS AS_SIMD_MIXED_LANES
for mode in plain mixed gp; do
  set --
  rule=0
  if [ "$mode" != plain ]; then set -- --transform ./transform; fi
  if [ "$mode" = gp ]; then rule=1; fi
  AS_SIMD_ENGINE=jsc AS_SIMD_TARGET=x64 AS_SIMD_JSC_MUL_PAIR=$rule node_modules/.bin/asc corpora/alu-mix/finalizers.ts --config none --enable simd -O3 "$@" -o "$out/finalizers-$mode.wasm"
done
node_modules/.bin/asc corpora/alu-mix/hand-finalizers.ts --config none -O3 -o "$out/finalizers-hand.wasm"
node corpora/check.mjs "$out/finalizers-plain.wasm" "$out/finalizers-mixed.wasm" "$out/finalizers-gp.wasm" "$out/finalizers-hand.wasm"
node corpora/alu-mix/check-finalizers.mjs "$out/finalizers-plain.wasm" "$out/finalizers-mixed.wasm" "$out/finalizers-gp.wasm" "$out/finalizers-hand.wasm"
