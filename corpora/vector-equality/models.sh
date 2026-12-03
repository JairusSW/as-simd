#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
for name in canada citm_catalog twitter; do
  for mode in off late combined; do
    late=0; eq=0
    case $mode in late) late=1 ;; combined) late=1; eq=1 ;; esac
    AS_SIMD_LATE_LOOPS=$late AS_SIMD_WHOLE_EQUALITY=$eq JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 node_modules/.bin/asc "build/corpora/models/$name.ts" --config none --enable simd --exportRuntime -O3 --transform ../json-as/transform --transform ./transform -o "build/corpora/vector-equality/$name-$mode.wasm"
  done
  for mode in late combined; do
    node corpora/json-as/models.mjs "build/corpora/vector-equality/$name-off.wasm" "build/corpora/vector-equality/$name-$mode.wasm" "../json-as/assembly/__benches__/payloads/$name.min.json" "--schema=build/corpora/models/$name.schema.json" --verify
  done
done
