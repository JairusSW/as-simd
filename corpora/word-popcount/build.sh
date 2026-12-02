#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/word-popcount
mkdir -p "$out"
for mode in plain hand off auto; do
  set --
  hand=0
  rule=1
  case $mode in
    hand) hand=1 ;;
    off) rule=0; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
  esac
  AS_SIMD_WORD_POPCOUNT=$rule node_modules/.bin/asc corpora/word-popcount/index.ts --config none -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm"
done
cmp "$out/plain.wasm" "$out/off.wasm"
node corpora/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm"
for mode in simd simd-off simd-auto split; do
  set --
  rule=0
  stores=0
  if [ "$mode" != simd ]; then set -- --transform ./transform; fi
  case $mode in simd-auto|split) rule=1 ;; esac
  if [ "$mode" = split ]; then stores=1; fi
  AS_SIMD_LANE_POPCOUNT=$rule AS_SIMD_POPCOUNT_STORES=$stores node_modules/.bin/asc corpora/word-popcount/simd.ts --config none --enable simd -O3 "$@" -o "$out/$mode.wasm"
done
node_modules/.bin/asc corpora/word-popcount/hand-lanes.ts --config none -O3 -o "$out/hand-lanes.wasm"
cmp "$out/simd.wasm" "$out/simd-off.wasm"
for check in corpora/check.mjs corpora/alu-mix/check-stores.mjs; do
  node "$check" "$out/simd.wasm" "$out/simd-auto.wasm" "$out/split.wasm" "$out/hand-lanes.wasm"
done
node corpora/word-popcount/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm" "$out/simd.wasm" "$out/simd-auto.wasm" "$out/split.wasm" "$out/hand-lanes.wasm"
for engine in v8 jsc; do
  (unset AS_SIMD_LANE_POPCOUNT AS_SIMD_POPCOUNT_STORES
   AS_SIMD_ENGINE=$engine AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/word-popcount/simd.ts --config none --enable simd -O3 --transform ./transform -o "$out/x64-$engine.wasm")
  cmp "$out/x64-$engine.wasm" "$out/split.wasm"
done
(unset AS_SIMD_LANE_POPCOUNT AS_SIMD_POPCOUNT_STORES
 AS_SIMD_TARGET=arm64 node_modules/.bin/asc corpora/word-popcount/simd.ts --config none --enable simd -O3 --transform ./transform -o "$out/arm64.wasm")
cmp "$out/arm64.wasm" "$out/simd.wasm"
