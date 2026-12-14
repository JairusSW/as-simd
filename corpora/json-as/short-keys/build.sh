#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
original=$(cd "${AS_SIMD_CLASSIC_SOURCE_DIR:-build/json-classic}" && pwd)
out=${AS_SIMD_SHORT_KEYS_DIR:-build/json-short-keys/classic}
if [ "${1:-}" = --compile ]; then
  model=$2
  engine=$3
  mode=$4
  if [ "$mode" = 0 ]; then profile="control-$engine"; else profile="classic-$engine"; fi
  path="$out/models/$model-$profile.wasm"
  AS_SIMD_JSON_SHORT_KEYS="$mode" AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
    JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
    node_modules/.bin/asc "$original/models/$model.ts" --config none --enable simd --exportRuntime \
      -O3 --enable bulk-memory --noAssert --uncheckedBehavior always \
      --transform "$original/upstream/transform" --transform ./transform -o "$path.tmp"
  wasm-opt "$path.tmp" -o "$path" -O4 -tnh -iit -ifwl -s 0 --enable-simd \
    --enable-bulk-memory --enable-nontrapping-float-to-int --enable-tail-call \
    --enable-sign-ext --enable-mutable-globals
  rm "$path.tmp"
  exit
fi
mkdir -p "$out/models"
ln -sfn "$original/upstream" "$out/upstream"
for file in "$original/models"/check-model.py "$original/models"/*.schema.json; do
  ln -sfn "$file" "$out/models/"
done
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  const { corpora } = JSON.parse(readFileSync(process.argv[1], "utf8"));
  for (const { name } of corpora) console.log(name);
' "$out/upstream/bench/simdjson/workloads.json" |
while IFS= read -r model; do
  for engine in v8 jsc wago; do
    printf '%s %s %s\n' "$model" "$engine" 0 "$model" "$engine" "${AS_SIMD_SHORT_KEYS_MODE:-1}"
  done
done | xargs -n 3 -P "${AS_SIMD_SHORT_KEYS_JOBS:-2}" sh "$0" --compile
