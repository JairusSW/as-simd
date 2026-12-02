#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
mkdir -p build/corpora
npm run build:transform
for variant in native arm64 x64; do
  set --
  if [ "$variant" != native ]; then set -- --transform ./transform; fi
  JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$variant" \
    node_modules/.bin/asc corpora/json-as/index.ts --config none --enable simd \
    --transform ../json-as/transform "$@" --exportRuntime -O3 -o "build/corpora/json-$variant.wasm"
done
