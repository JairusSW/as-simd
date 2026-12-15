#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=${JSON_RAW_STAGE:-build/json-source-ranges}
if [ ! -f "$root/upstream/assembly/serialize/index/source-range.ts" ]; then
  JSON_PACKED_ROOT="$root" JSON_PACKED_MODELS=twitter AS_SIMD_MODEL_PREPARE_ONLY=1 \
    node corpora/json-as/packed-strings/build.mjs arm64 --quoted
fi
root=$(cd "$root" && pwd)
out="$root/source-ranges"
mkdir -p "$out"
cp corpora/json-as/source-ranges/index.ts corpora/json-as/source-ranges/forward.ts "$out/"
for mode in 0 1 fast signed; do
  JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
  AS_SIMD_JSON_RAW_RANGES="$mode" AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 AS_SIMD_OPTIMIZE_DEBUG=1 \
    node_modules/.bin/asc "$out/index.ts" --config none --enable simd -O3 --exportRuntime \
    --transform "$root/upstream/transform" --transform ./transform \
    --transform ./corpora/json-as/source-ranges/transform.mjs -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
for mode in 1 fast signed; do
  if cmp -s "$out/0.wasm" "$out/$mode.wasm"; then
    echo "The $mode range optimization did not change the module" >&2
    exit 1
  fi
done
rg -q 'i8x16\.bitmask' "$out/1.wat"
node corpora/json-as/source-ranges/check.mjs "$out"
