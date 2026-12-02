#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0
export AS_SIMD_TARGET=x64 AS_SIMD_LOOP_CONSTANTS=1
unset AS_SIMD_PACK_PREFIX AS_SIMD_PERMUTATIONS AS_SIMD_FLAG_COUNTS
model=build/corpora/models/canada
src=corpora/json-as/decimal-block
node_modules/.bin/asc "$src/vector.ts" --config none --enable simd -O3 -o build/corpora/decimal-block.wasm
node_modules/.bin/asc "$model.ts" --config none --enable simd --exportRuntime -O3 \
  --transform ../json-as/transform --transform "./$src/inject.mjs" --transform ./transform -o "$model-decimal.wasm"
node corpora/json-as/decimal-block/check.mjs
