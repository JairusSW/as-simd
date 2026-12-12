#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
out=build/json-word-writer
input=build/json-packed-strings
if [ "$#" -eq 0 ]; then set -- twitter; fi
parse_only=${AS_SIMD_JSON_PARSE_ONLY:-0}
profiles="clean stream hybrid default"
stage=results
if [ "$parse_only" = 1 ]; then
  profiles="hybrid default"
  stage=parse-only
fi
for model in "$@"; do
  results="$out/$stage-$model"
  mkdir -p "$results"
  payload="$input/upstream/assembly/__benches__/payloads/$model.min.json"
  for engine in node bun; do
    for profile in $profiles; do
      for order in forward reverse; do
        set -- "$out/modules/$model-0.wasm" "$out/modules/$model-$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        receipt="$results/$engine-$profile-$order.jsonl"
        if [ "$parse_only" = 1 ]; then
          "$engine" corpora/json-as/packed-strings/parse-only.mjs "$payload" "$@" > "$receipt"
        else
          "$engine" corpora/json-as/models.mjs "$@" "$payload" "--schema=$input/models/$model.schema.json" > "$receipt"
        fi
      done
    done
  done
done
