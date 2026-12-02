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
src=corpora/first-match/json-string.ts
node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 -o build/corpora/json-string-native.wasm
for mode in 0 1; do
  AS_SIMD_TARGET=x64 AS_SIMD_GROUP_SCANS="$mode" node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "build/corpora/json-string-x64-$mode.wasm"
done
src=corpora/first-match/json-token.ts
node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 -o build/corpora/json-token-native.wasm
AS_SIMD_TARGET=x64 node_modules/.bin/asc "$src" --config none --enable simd --exportRuntime -O3 --transform ./transform -o build/corpora/json-token-x64.wasm
for adapter in string token; do
  AS_SIMD_TARGET=arm64 AS_SIMD_GROUP_SCANS=1 "$PWD/node_modules/.bin/asc" "corpora/first-match/json-$adapter.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "build/corpora/json-$adapter-arm64-grouped.wasm"
done
