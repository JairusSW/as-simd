#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export AS_SIMD_TARGET=x64 AS_SIMD_LOOP_CONSTANTS=1 AS_SIMD_FOLDED_RANGES=0
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0
model=build/corpora/models/twitter
node_modules/.bin/asc "$model.ts" --config none --enable simd --exportRuntime -O3 \
  --transform ../json-as/transform --transform ./transform \
  --transform ./corpora/literal-pairs/transform.mjs -o "$model-literal.wasm"
