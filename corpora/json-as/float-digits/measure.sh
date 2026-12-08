#!/bin/sh
set -eu
modules=$1
payloads=$2
schema=$3
output=$4
runner=${5:-}
mkdir -p "$output"
for order in forward reverse; do
  for variant in plain gp mixed packed32 layout; do
    set -- "$modules/canada-current.wasm" "$modules/canada-$variant.wasm"
    if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
    for engine in node bun; do
      "$engine" corpora/json-as/models.mjs "$@" "$payloads/canada.min.json" \
        --schema="$schema/canada.schema.json" > "$output/$engine-$variant-$order.jsonl"
    done
  done
  if [ -n "$runner" ]; then
    AS_SIMD_JSON_PHASE=serialize "$runner" "$modules" "$payloads" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 canada plain current gp mixed packed32 layout \
      > "$output/wago-$order.jsonl"
  fi
done
