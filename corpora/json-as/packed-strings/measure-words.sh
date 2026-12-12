#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
out=build/json-word-writer
input=build/json-packed-strings
if [ "$#" -eq 0 ]; then set -- twitter; fi
parse_only=${AS_SIMD_JSON_PARSE_ONLY:-0}
roundtrip=${AS_SIMD_JSON_ROUNDTRIP:-0}
profiles="clean stream hybrid escape default"
base=0
stage=results
mode=
if [ "$roundtrip" = 1 ]; then
  stage=roundtrip
  mode=--roundtrip
fi
if [ "$parse_only" = 1 ]; then
  profiles="hybrid escape default"
  stage=parse-only
fi
if [ "${AS_SIMD_JSON_WORD_BASE:-0}" = hybrid ]; then
  profiles=escape
  if [ "${AS_SIMD_JSON_ESCAPE_SPLIT:-0}" = 1 ]; then profiles="$profiles escape-mask escape-copy"; fi
  base=hybrid
  stage=escape
  if [ "$roundtrip" = 1 ]; then stage=escape-roundtrip; fi
  if [ "$parse_only" = 1 ]; then stage=escape-parse; fi
fi
if [ "${AS_SIMD_JSON_WORD_BASE:-0}" = escape-mask ]; then
  profiles="escape-unicode escape-tiered"
  base=escape-mask
  stage=unicode
  if [ "$roundtrip" = 1 ]; then stage=unicode-roundtrip; fi
  if [ "$parse_only" = 1 ]; then stage=unicode-parse; fi
fi
if [ "${AS_SIMD_JSON_WORD_BASE:-0}" = escape-tiered ]; then
  profiles=escape-prefix
  base=escape-tiered
  stage=prefix
  if [ "$roundtrip" = 1 ]; then stage=prefix-roundtrip; fi
  if [ "$parse_only" = 1 ]; then stage=prefix-parse; fi
fi
for model in "$@"; do
  results="$out/$stage-$model"
  mkdir -p "$results"
  payload="$input/upstream/assembly/__benches__/payloads/$model.min.json"
  for engine in node bun; do
    for profile in $profiles; do
      for order in forward reverse; do
        set -- "$out/modules/$model-$base.wasm" "$out/modules/$model-$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        receipt="$results/$engine-$profile-$order.jsonl"
        if [ "$parse_only" = 1 ]; then
          "$engine" corpora/json-as/packed-strings/parse-only.mjs "$payload" "$@" > "$receipt"
        else
          "$engine" corpora/json-as/models.mjs "$@" "$payload" "--schema=$input/models/$model.schema.json" ${mode:+"$mode"} > "$receipt"
        fi
      done
    done
  done
done
