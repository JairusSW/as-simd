#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
export AS_SIMD_TARGET=x64 AS_SIMD_LOOP_CONSTANTS=1 AS_SIMD_FOLDED_RANGES=0
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0
model=build/corpora/models/twitter
for mode in swar vector; do
  node_modules/.bin/asc "corpora/json-as/string-entry/$mode.ts" --config none --enable simd -O3 -o "build/corpora/string-entry-$mode.wasm"
  AS_SIMD_STRING_ENTRY="$mode" node_modules/.bin/asc "$model.ts" --config none --enable simd --exportRuntime -O3 \
    --transform ../json-as/transform --transform ./corpora/json-as/string-entry/inject.mjs --transform ./transform \
    -o "$model-entry-$mode.wasm"
done
node corpora/json-as/string-entry/check.mjs
