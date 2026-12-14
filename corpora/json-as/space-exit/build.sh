#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=${AS_SIMD_SPACE_EXIT_DIR:-build/json-space-exit}
export JSON_AS_DIR="${AS_SIMD_CLASSIC_SOURCE_DIR:-build/json-classic}/upstream"
export AS_SIMD_MODEL_OUT="$root/models" AS_SIMD_CLASSIC=1
if [ "${1:-}" = --compile ]; then
  mode=$2
  model=$3
  variant=$4
  object_dir="$root/objects/$mode/$model/$variant"
  if [ "$variant" = native ]; then
    output="$AS_SIMD_MODEL_OUT/$model-native.wasm"
  else
    output="$AS_SIMD_MODEL_OUT/$model-space-$mode-${variant#classic-}.wasm"
  fi
  AS_SIMD_MODEL_COMPILE_ONLY=1 AS_SIMD_MODEL_PREPARE_ONLY=0 AS_SIMD_MODEL_WASM_OUT="$object_dir" \
    AS_SIMD_JSON_SPACE_EXIT="$mode" AS_SIMD_MODEL_VARIANTS="$variant" \
    node corpora/json-as/build-models.mjs "$model"
  wasm-opt "$object_dir/$model-$variant.wasm" -o "$output.tmp" -O4 -tnh -iit -ifwl -s 0 \
    --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int \
    --enable-tail-call --enable-sign-ext --enable-mutable-globals
  mv "$output.tmp" "$output"
  exit
fi
if [ "$#" -eq 0 ]; then
  set -- $(node --input-type=module -e '
    import {readFileSync} from "node:fs";
    for (const {name} of JSON.parse(readFileSync(process.argv[1], "utf8")).corpora) console.log(name);
  ' "$JSON_AS_DIR/bench/simdjson/workloads.json")
fi
if [ "${AS_SIMD_SPACE_EXIT_EXISTING_MODELS:-0}" = 0 ]; then
  AS_SIMD_MODEL_COMPILE_ONLY=0 AS_SIMD_MODEL_PREPARE_ONLY=1 node corpora/json-as/build-models.mjs "$@"
fi
variants=$(printf '%s' "${AS_SIMD_MODEL_VARIANTS:-classic-v8,classic-jsc,classic-wago}" | tr ',' ' ')
{
  for model in "$@"; do
    if [ "${AS_SIMD_SPACE_EXIT_MAIN:-0}" = 1 ]; then printf '0 %s native\n' "$model"; fi
    for mode in ${AS_SIMD_SPACE_EXIT_MODES:-0 mask word}; do
      for variant in $variants; do printf '%s %s %s\n' "$mode" "$model" "$variant"; done
    done
  done
} | xargs -n 3 -P "${AS_SIMD_SPACE_EXIT_JOBS:-2}" sh corpora/json-as/space-exit/build.sh --compile
