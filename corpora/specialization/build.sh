#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/specialization
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
export AS_SIMD_HORIZONTAL_SUM=0
for name in canada citm_catalog twitter; do
  for mode in off on; do
    set --
    if [ "$mode" = on ]; then set -- --transform ./corpora/specialization/inject.mjs; fi
    AS_SIMD_TARGET=x64 JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 node_modules/.bin/asc "build/corpora/models/$name.ts" --config none --enable simd --exportRuntime -O3 --transform ../json-as/transform "$@" --transform ./transform -o "$out/$name-$mode.wasm"
  done
  node corpora/json-as/models.mjs "$out/$name-off.wasm" "$out/$name-on.wasm" "../json-as/assembly/__benches__/payloads/$name.min.json" "--schema=build/corpora/models/$name.schema.json" --verify
done
