#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
original=$(cd "${AS_SIMD_CLASSIC_SOURCE_DIR:-build/json-classic}" && pwd)
out=build/json-short-keys/classic
mkdir -p "$out/models"
ln -sfn "$original/upstream" "$out/upstream"
for file in "$original/models"/check-model.py "$original/models"/*.schema.json; do
  ln -sfn "$file" "$out/models/"
done
build() {
  model=$1
  for engine in v8 jsc wago; do
    for mode in 0 1; do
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
    done
  done
}
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  const { corpora } = JSON.parse(readFileSync(process.argv[1], "utf8"));
  for (const { name } of corpora) console.log(name);
' "$out/upstream/bench/simdjson/workloads.json" |
while IFS= read -r model; do
  build "$model"
done
