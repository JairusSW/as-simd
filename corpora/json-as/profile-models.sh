#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
iterations=${2:-2200}
out=build/json-model-profile
existing=build/json-packed-strings
payloads="$existing/upstream/assembly/__benches__/payloads"
mkdir -p "$out"
AS_SIMD_MODEL_PREPARE_ONLY=1 node corpora/json-as/packed-strings/build.mjs "$arch"
for model in twitter canada citm_catalog; do
  JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
    node_modules/.bin/asc "$existing/models/$model.ts" --config none --enable simd -O3 --exportRuntime \
    --transform "./$existing/upstream/transform" --transform ./transform \
    -o "$out/$model.wasm" -t "$out/$model.wat"
  for phase in parse serialize; do
    node corpora/json-as/profile-model.mjs "$out/$model.wasm" "$payloads/$model.min.json" "$phase" \
      "$out/$model.wat" "$iterations" > "$out/$model-$phase.json"
  done
done
