#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
export JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0
export AS_SIMD_TARGET=x64 AS_SIMD_LOOP_CONSTANTS=1
unset AS_SIMD_PACK_PREFIX AS_SIMD_PERMUTATIONS AS_SIMD_FLAG_COUNTS AS_SIMD_ENGINE
if [ "$#" -eq 0 ]; then set -- canada citm_catalog twitter; fi
for name in "$@"; do
  model=build/corpora/models/$name
  for mode in store both; do
    AS_SIMD_COLLECTOR_LINKS=$mode node_modules/.bin/asc "$model.ts" --config none --enable simd --exportRuntime -O3 \
      --transform ../json-as/transform --transform ./corpora/json-as/collector-links/inject.mjs --transform ./transform \
      -o "$model-links-$mode.wasm"
  done
done
node corpora/json-as/collector-links/check.mjs "$@"
